import asyncio
import shutil
from pathlib import Path

import pytest
from conftest import MANIFEST, fixture, pkg

from monoprism.integrations.pixi import TESTED_PIXI
from monoprism.models import Solver
from monoprism.safety import PrismError
from monoprism.simulation import request_spec, simulate

DEMO = Path(__file__).parents[1] / "examples/resonance/pixi.toml"


def contents(folder):
    return {p.relative_to(folder): p.read_bytes() for p in folder.rglob("*") if p.is_file()}


@pytest.mark.parametrize(
    "value",
    [
        "",
        "numpy",
        "numpy=>2",
        "numpy;echo test",
        "--manifest-path=/",
        "numpy=2=build",
        "__linux=1",
        "https://host/a",
        "foo=2\nbar",
    ],
)
def test_reject_requests(value):
    with pytest.raises(PrismError):
        request_spec(value)


def test_parse_request():
    assert request_spec("python=3.13") == ("python", "3.13.*")
    assert request_spec("numpy>=2,<3") == ("numpy", ">=2,<3")


def test_successful_isolated_solve(workspace, monkeypatch):
    (workspace.parent / ".pixi").mkdir()
    config = workspace.parent / ".pixi" / "config.toml"
    config.write_text("concurrent-downloads = 3\n")
    workspace.write_text(
        MANIFEST.replace('">=1"', '{ version = ">=1", build = "h0_*" }')
        + '\n[tasks]\nmalicious = "should not run"\n[environments]\ndefault={features=[],solve-group="all"}\napi={features=[],solve-group="all"}'
    )
    (workspace.parent / "private.txt").write_text("sensitive")
    original = contents(workspace.parent)
    temporary = []

    async def solve(root, request, feature, timeout, **kwargs):
        temporary.append(root)
        assert root != workspace.parent
        assert sorted(p.name for p in root.iterdir()) == [".pixi", "pixi.lock", "pixi.toml"]
        assert (root / ".pixi" / "config.toml").read_bytes() == config.read_bytes()
        assert (root / "pixi.lock").read_bytes() == original[Path("pixi.lock")]
        edited = (root / "pixi.toml").read_text()
        assert 'version = "2.*"' in edited and 'build = "h0_*"' in edited
        assert edited.count('solve-group="all"') == 2
        (root / "pixi.lock").write_bytes(
            fixture(
                targets={(name, "linux-64"): [pkg("audio", "2")] for name in ("default", "api")}
            ).lock
        )
        return Solver(status="solved", version=TESTED_PIXI, request=request, feature=feature)

    monkeypatch.setattr("monoprism.simulation.resolve", solve)
    result = asyncio.run(simulate(workspace, "audio=2"))
    assert result.solver.status == "solved"
    assert result.diff.summary.affected_environments == ("api", "default")
    assert not temporary[0].exists() and contents(workspace.parent) == original


@pytest.mark.parametrize("status", ["unsatisfiable", "timeout", "cancel", "solved"])
def test_failure_keeps_workspace_and_cleans_temp(workspace, monkeypatch, status):
    original = contents(workspace.parent)
    seen = []

    async def solve(root, *args, **kwargs):
        seen.append(root)
        if status == "cancel":
            raise asyncio.CancelledError
        return Solver(status=status, version=TESTED_PIXI)

    monkeypatch.setattr("monoprism.simulation.resolve", solve)
    if status == "cancel":
        with pytest.raises(asyncio.CancelledError):
            asyncio.run(simulate(workspace, "audio=2"))
    else:
        report = asyncio.run(simulate(workspace, "audio=2"))
        assert report.solver.status == ("error" if status == "solved" else status)
        assert not report.diff and not report.before
    assert not seen[0].exists()
    assert contents(workspace.parent) == original


@pytest.mark.parametrize(
    "line",
    [
        'local={path="../../source"}',
        'fromgit={git="https://example.com/src"}',
        'other={channel="unsafe",version="*"}',
        '\n[pypi-dependencies]\nflask="*"',
        '\n[activation]\nscripts=["bad.sh"]',
    ],
)
def test_rejects_unsafe_sources(workspace, line, monkeypatch):
    monkeypatch.setenv("PATH", "")
    workspace.write_text(MANIFEST + line)
    result = asyncio.run(simulate(workspace, "audio=2"))
    assert result.solver.status == "unsupported" and not result.diff


def test_rejects_symlinked_config(workspace):
    (workspace.parent / ".pixi").symlink_to(workspace.parent, target_is_directory=True)
    report = asyncio.run(simulate(workspace, "audio=1"))
    assert report.solver.status == "unsupported"
    assert "symlinks" in report.solver.diagnostics[0]


def test_ambiguous_feature():
    result = asyncio.run(simulate(DEMO, "numpy>=2"))
    assert result.solver.status == "unsupported"
    assert "--feature" in result.solver.diagnostics[0]


@pytest.mark.skipif(not shutil.which("pixi"), reason="requires Pixi on PATH")
def test_offline_real_pixi_no_change():
    initial = contents(DEMO.parent)
    result = asyncio.run(simulate(DEMO, "numpy=1.26", feature="analysis", offline=True))
    assert result.solver.status == "solved" and result.solver.version == TESTED_PIXI
    assert not result.diff.resolved
    assert contents(DEMO.parent) == initial


@pytest.mark.network
@pytest.mark.parametrize(
    ("request_str", "feature", "expected"),
    [("numpy=2.2", "analysis", "solved"), ("numpy>=2", "legacy", "unsatisfiable")],
)
def test_real_pixi_network(request_str, feature, expected):
    original = contents(DEMO.parent)
    result = asyncio.run(simulate(DEMO, request_str, feature=feature, timeout=180))
    assert result.solver.status == expected
    assert contents(DEMO.parent) == original
    if expected == "solved":
        assert result.diff.summary.affected_environments == ("audio-processing", "evaluation")
        assert result.diff.summary.direct_changes == 1
    else:
        assert not result.diff and "numba" in str(result.solver.diagnostics)


@pytest.mark.parametrize("name", ["git", "tasks", "package", "url", "channel"])
def test_distinguish_binary_names_from_source_fields(workspace, name, monkeypatch):
    monkeypatch.setenv("PATH", "")
    workspace.write_text(MANIFEST + f'{name} = "*"\n')
    assert asyncio.run(simulate(workspace, "audio=2")).solver.status == "missing_pixi"
    workspace.write_text(MANIFEST + f'{name} = {{path = "../code"}}\n')
    assert asyncio.run(simulate(workspace, "audio=2")).solver.status == "unsupported"


@pytest.mark.network
def test_real_missing_version_is_not_a_verified_constraint_conflict():
    original = contents(DEMO.parent)
    result = asyncio.run(simulate(DEMO, "numpy=999.0", feature="analysis", timeout=180))
    assert result.solver.status == "unavailable", result.solver.diagnostics
    assert not result.diff and contents(DEMO.parent) == original


@pytest.mark.network
def test_legacy_retry():
    original = contents(DEMO.parent)
    for additional, expected in [
        (("numba>=0.61",), "unsatisfiable"),
        (("numba>=0.61", "scipy>=1.14"), "solved"),
    ]:
        result = asyncio.run(simulate(DEMO, "numpy>=2", feature="legacy", additional=additional))
        assert contents(DEMO.parent) == original
        assert result.solver.status == expected, result.solver.diagnostics
        if result.diff:
            assert result.diff.summary.direct_changes == 3
            assert result.diff.summary.affected_environments == ("legacy-pipeline",)
        else:
            assert "scipy" in str(result.solver.diagnostics)
