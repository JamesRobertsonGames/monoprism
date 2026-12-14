import json

import pytest
from conftest import fixture, git, pkg
from typer.testing import CliRunner

from monoprism import __version__
from monoprism.cli import app
from monoprism.models import Report
from monoprism.reporting import save
from monoprism.safety import PrismError
from monoprism.viewer import STATIC, assets, demo_report

cli = CliRunner()
demo_built = pytest.mark.skipif(
    not (STATIC / "index.html").exists(), reason="build frontend before viewer tests"
)


def test_help_version():
    result = cli.invoke(app, ["--help"])
    assert result.exit_code == 0
    for command in ("inspect", "diff", "simulate", "demo"):
        assert command in result.output
    assert cli.invoke(app, ["--version"]).stdout.strip() == "monoprism " + __version__


def test_no_args_opens_viewer(workspace, monkeypatch):
    seen = []
    monkeypatch.chdir(workspace.parent)
    monkeypatch.setattr(
        "monoprism.cli.serve",
        lambda report, launch, bound: seen.append((report.snapshot.name, launch)),
    )
    result = cli.invoke(app, [])
    assert result.exit_code == 0 and "stereo" in result.stdout
    assert seen == [("stereo", True)]
    assert cli.invoke(app, ["inspect", "--no-browser", "--serve"]).exit_code == 0
    assert seen[-1] == ("stereo", False)


def test_machine_output_is_only_utf8_json(workspace):
    result = cli.invoke(
        app, ["--manifest-path", str(workspace), "inspect", "--json", "--verbose"], color=True
    )
    assert result.exit_code == 0 and not result.stderr
    assert "\x1b" not in result.stdout
    report = Report.model_validate_json(result.stdout)
    assert report.snapshot.name == "stereo" and report.kind == "inspect"


def test_output_exclusive(workspace):
    out = workspace.parent / "report.json"
    args = ["inspect", "-m", str(workspace), "--output", str(out)]
    assert cli.invoke(app, args).exit_code == 0
    data = out.read_bytes()
    report = Report.model_validate_json(data)
    assert cli.invoke(app, args).exit_code == 2 and out.read_bytes() == data
    with pytest.raises(PrismError, match="json"):
        save(workspace, report)
    link = out.with_name("link.json")
    link.symlink_to(workspace)
    with pytest.raises(PrismError, match="symlinks"):
        save(link, report)
    with pytest.raises(PrismError, match="permissions"):
        save(out.parent / "missing" / "new.json", report)


@pytest.mark.parametrize(
    "args", [["inspect", "--platform", "unsupported"], ["simulate", "bad"], ["diff", "HEAD"]]
)
def test_machine_input_errors(workspace, args):
    result = cli.invoke(app, [*args, "-m", str(workspace), "--json"])
    assert result.exit_code == 2
    assert json.loads(result.stdout)["error"] and not result.stderr


def test_missing_pixi_cli(workspace, monkeypatch):
    monkeypatch.setenv("PATH", "")
    result = cli.invoke(app, ["simulate", "audio=2", "-m", str(workspace), "--json"])
    assert result.exit_code == 4
    assert json.loads(result.stdout)["solver"]["status"] == "missing_pixi"
    result = cli.invoke(app, ["simulate", "audio=2", "-m", str(workspace), "--no-browser"])
    assert "missing" in result.output and result.exit_code == 4


def test_real_git_cli(workspace):
    folder = workspace.parent
    git(folder, "init", "-b", "main")
    git(folder, "add", "--", "pixi.toml", "pixi.lock")
    git(folder, "commit", "-m", "baseline")
    workspace.write_text(workspace.read_text().replace(">=1", ">=2"))
    workspace.with_name("pixi.lock").write_bytes(fixture([pkg("audio", "2")]).lock)
    args = ["diff", "main", "--manifest-path", str(workspace)]
    result = cli.invoke(app, [*args, "--json"])
    assert result.exit_code == 0
    report = Report.model_validate_json(result.stdout)
    assert report.diff.summary.resolved_changes == report.diff.summary.direct_changes == 1
    result = cli.invoke(app, [*args, "--no-browser"])
    assert "upgrade" in result.stdout and "audio" in result.stdout


@demo_built
def test_demo_offline_cli_and_assets(monkeypatch):
    seen = []
    monkeypatch.setattr(
        "monoprism.cli.serve", lambda report, launch, bound: seen.append((report, launch))
    )
    report = demo_report()
    result = cli.invoke(app, ["demo", "--no-browser"])
    assert result.exit_code == 0 and "Resonance" in result.stdout
    assert seen == [(None, False)]
    assert Report.model_validate_json(cli.invoke(app, ["demo", "--json"]).stdout) == report
    assert "data/baseline.json.gz" in assets(None)
    local = assets(report)
    assert "data/baseline.json.gz" not in local
    assert Report.model_validate_json(local["data/report.json"]) == report
    assert json.loads(local["data/catalog.json"])["mode"] == "local"


def test_missing_assets(tmp_path, monkeypatch):
    monkeypatch.setattr("monoprism.viewer.STATIC", tmp_path)
    for args in (["demo", "--json"], ["demo", "--no-browser"]):
        assert cli.invoke(app, args).exit_code == 2
    with pytest.raises(PrismError, match="assets"):
        assets(None)


def test_read_only_loopback_server(monkeypatch):
    import http.client
    import threading
    from urllib.parse import urlsplit

    from monoprism.viewer import server

    monkeypatch.setattr(
        "monoprism.viewer.assets",
        lambda _: {"index.html": b"application", "data/report.json": b"{}"},
    )
    try:
        httpd, url = server(None)
    except PermissionError:
        pytest.skip("sandbox blocks loopback")
    with httpd:
        assert httpd.server_address[0] == "127.0.0.1"
        thread = threading.Thread(target=httpd.serve_forever)
        thread.start()
        try:

            def request(method="GET", name="", **headers):
                client = http.client.HTTPConnection(*httpd.server_address, timeout=2)
                client.request(method, urlsplit(url).path + name, headers=headers)
                response = client.getresponse()
                body = response.read()
                client.close()
                return response, body

            response, body = request()
            assert response.status == 200 and body == b"application"
            assert response.headers["Cache-Control"] == "no-store"
            assert "frame-ancestors 'none'" in response.headers["Content-Security-Policy"]
            assert request(name="data/report.json")[1] == b"{}"
            assert request(name="../pixi.toml")[0].status == 404
            assert (
                request(name="data/report.json", Origin="http://example.invalid")[0].status == 403
            )
            assert request(Host="example.invalid")[0].status == 403
            assert request(**{"Sec-Fetch-Site": "cross-site"})[0].status == 403
            assert request(method="POST", name="solve")[0].status == 404
        finally:
            httpd.shutdown()
            thread.join(timeout=3)


def test_console_shows_build_and_channel_when_version_is_unchanged(workspace, monkeypatch):
    monkeypatch.setenv("COLUMNS", "160")
    folder = workspace.parent
    git(folder, "init", "-b", "main")
    git(folder, "add", "--", "pixi.toml", "pixi.lock")
    git(folder, "commit", "-m", "original build")
    workspace.with_name("pixi.lock").write_bytes(
        fixture([pkg("audio", build="other_2", channel="different")]).lock
    )
    result = cli.invoke(app, ["diff", "main", "-m", str(folder), "--no-browser"])
    assert result.exit_code == 0
    assert all(
        piece in result.stdout
        for piece in (
            "h0_0",
            "other_2",
            "conda-forge",
            "different",
            "1 resolved change",
            "working tree",
        )
    )
    assert "1 resolved changes" not in result.stdout


@pytest.mark.parametrize(
    "args", [["diff"], ["simulate", "numpy>=2", "--timeout", "-1"], ["inspect", "--bogus"]]
)
def test_machine_cli_argument_errors(monkeypatch, capsys, args):
    import sys

    from monoprism.cli import main

    monkeypatch.setattr(sys, "argv", ["monoprism", *args, "--json"])
    with pytest.raises(SystemExit) as exc:
        main()
    out = capsys.readouterr()
    assert exc.value.code == 2 and not out.err
    assert json.loads(out.out)["error"].startswith("Invalid arguments")


@demo_built
def test_solve_boundary(workspace):
    import http.client
    import threading
    from urllib.parse import urlsplit

    from monoprism.analysis.workspace import inspect
    from monoprism.manifest import read_workspace
    from monoprism.viewer import Workspace, server

    snapshot = inspect(read_workspace(workspace))
    try:
        httpd, url = server(Report(snapshot=snapshot), Workspace(workspace, snapshot))
    except PermissionError:
        pytest.skip("sandbox blocks loopback")
    with httpd:
        thread = threading.Thread(target=httpd.serve_forever)
        thread.start()
        try:

            def post(**kwargs):
                headers = {
                    "Origin": urlsplit(url).scheme + "://" + urlsplit(url).netloc,
                    "X-Prism": "solve",
                    "Content-Type": "application/json",
                }
                headers.update(kwargs.pop("headers", {}))
                body = {"requests": ["audio=2"], "feature": "default", **kwargs}
                client = http.client.HTTPConnection(*httpd.server_address, timeout=5)
                client.request("POST", urlsplit(url).path + "solve", json.dumps(body), headers)
                response = client.getresponse()
                data = response.read()
                client.close()
                return response.status, data

            assert post(headers={"Origin": "https://example.invalid"})[0] == 403
            assert post(headers={"Sec-Fetch-Site": "cross-site"})[0] == 403
            assert post(headers={"X-Prism": ""})[0] == 403
            assert post(path="../pixi.toml")[0] == 400
            assert post(requests=["--manifest-path"])[0] == 422
            assert post(requests=["audio=2", "audio=1"])[0] == 422
            assert post(requests=["audio=1"] * 9)[0] == 400
            workspace.write_bytes(workspace.read_bytes() + b"\n")
            status, data = post()
            assert status == 422 and b"Workspace changed" in data
        finally:
            httpd.shutdown()
            thread.join(timeout=3)
