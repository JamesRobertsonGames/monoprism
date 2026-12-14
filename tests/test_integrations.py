import asyncio
import sys

import pytest
from conftest import fixture, git, pkg

from monoprism.integrations.git import revision_files
from monoprism.integrations.pixi import TESTED_PIXI, classify, diagnostics, resolve
from monoprism.integrations.process import Result, run
from monoprism.safety import PrismError


@pytest.fixture
def repo(tmp_path):
    git(tmp_path, "init", "-b", "main")
    project = tmp_path / "service with spaces"
    project.mkdir()
    data = fixture()
    manifest = project / "pixi.toml"
    manifest.write_bytes(data.manifest)
    (project / "pixi.lock").write_bytes(data.lock)
    git(tmp_path, "add", "--", "service with spaces")
    git(tmp_path, "commit", "-m", "initial")
    return manifest


def test_git_reads_commit_not_worktree(repo):
    (repo.parent / "pixi.lock").write_bytes(fixture([pkg("audio", "2")]).lock)
    repo.write_bytes(repo.read_bytes().replace(b">=1", b">=2"))
    dirty = git(repo.parent, "status", "--porcelain")
    assert dirty
    oid, prior = asyncio.run(revision_files(repo, "main"))
    assert oid == git(repo.parent, "rev-parse", "HEAD")
    assert prior == fixture()
    assert dirty == git(repo.parent, "status", "--porcelain")
    assert ">=2" in repo.read_text() and git(repo.parent, "branch", "--show-current") == "main"


@pytest.mark.parametrize("bad", ["--help", "a:b", "HEAD;echo", "foo..main", "$(pwd)", "none"])
def test_git_bad_revisions(repo, bad):
    with pytest.raises(PrismError, match="Git revision"):
        asyncio.run(revision_files(repo, bad))


def test_git_rejects_link_blob(repo):
    link = repo.with_name("pixi.lock")
    link.unlink()
    link.symlink_to("other.lock")
    git(repo.parent, "add", "pixi.lock")
    git(repo.parent, "commit", "-m", "unsafe")
    with pytest.raises(PrismError, match="unsafe"):
        asyncio.run(revision_files(repo, "HEAD"))


def test_git_unavailable(workspace, monkeypatch):
    with pytest.raises(PrismError, match="repository"):
        asyncio.run(revision_files(workspace, "HEAD"))
    monkeypatch.setenv("PATH", "")
    with pytest.raises(PrismError, match="Install Git"):
        asyncio.run(revision_files(workspace, "HEAD"))


def test_timeout(tmp_path):
    with pytest.raises(TimeoutError):
        asyncio.run(
            run([sys.executable, "-c", "import time; time.sleep(20)"], tmp_path, timeout=0.08)
        )


def test_subprocess_overflow(tmp_path):
    with pytest.raises(PrismError, match="limit"):
        asyncio.run(
            run(
                [sys.executable, "-c", "import time; print('x'*200000,flush=True); time.sleep(3)"],
                tmp_path,
                limit=100,
            )
        )


def test_subprocess_cancellation(tmp_path):
    async def cancel():
        task = asyncio.create_task(
            run([sys.executable, "-c", "import time; time.sleep(20)"], tmp_path)
        )
        await asyncio.sleep(0.05)
        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await task

    asyncio.run(cancel())


def test_subprocess_no_secrets_or_shell(tmp_path, monkeypatch):
    monkeypatch.setenv("PRISM_SECRET", "dont-export")
    res = asyncio.run(
        run(
            [
                sys.executable,
                "-c",
                "import os,sys; print(os.getenv('PRISM_SECRET'),sys.argv[1])",
                "$HOME; echo hi",
            ],
            tmp_path,
        )
    )
    assert res.code == 0
    assert res.stdout.strip() == b"None $HOME; echo hi"


@pytest.mark.parametrize(
    ("msg", "expected"),
    [
        (
            "Cannot solve the request because of: The following packages are incompatible",
            "unsatisfiable",
        ),
        ("Incompatible packages. Error sending request for URL", "network_error"),
        (
            "Cannot solve the request: packages are incompatible\nhelp: pixi is running in offline mode",
            "network_error",
        ),
        ("No candidates were found for platform 'win-64'", "unavailable"),
        ("Client timed out", "timeout"),
        ("unexpected exception", "error"),
    ],
)
def test_errors(msg, expected):
    assert classify(msg) == expected


def test_sanitize_diagnostics():
    messages = diagnostics(
        "https://login:secret@repo.invalid/t/token/channel\n" * 88 + "constraint conflict"
    )
    assert "secret" not in str(messages)
    assert "shortened" in str(messages) and messages[-1] == "constraint conflict"


@pytest.mark.parametrize(
    ("version", "lock", "expected"),
    [
        ("pixi 0.1.2", None, "unsupported"),
        ("pixi unknown", None, "unsupported"),
        (f"pixi {TESTED_PIXI}", b'{"version":1,"environment":{}}', "solved"),
        (f"pixi {TESTED_PIXI}", b'{"version":2}', "error"),
        (f"pixi {TESTED_PIXI}", b"invalid json", "error"),
        (f"pixi {TESTED_PIXI}", None, "network_error"),
    ],
)
def test_pixi_json(version, lock, expected, tmp_path, monkeypatch):
    async def fake(args, cwd, **kwargs):
        assert cwd == tmp_path
        if args[1] == "--version":
            return Result(0, version.encode(), b"")
        assert args[:4] == ["pixi", "lock", "--no-install", "--no-config"]
        assert "--offline" in args and "--json" in args
        assert kwargs["env"]["PIXI_NO_TELEMETRY"] == "1"
        return Result(1, b"", b"network error") if lock is None else Result(0, lock, b"")

    monkeypatch.setattr("monoprism.integrations.pixi.run", fake)
    outcome = asyncio.run(resolve(tmp_path, "python=3.13", "api", 30, offline=True))
    assert outcome.status == expected
    assert outcome.runtime_verified is False


@pytest.mark.parametrize(
    ("failure", "expected"),
    [(FileNotFoundError, "missing_pixi"), (TimeoutError, "timeout"), (OSError, "error")],
)
def test_pixi_process_errors(failure, expected, tmp_path, monkeypatch):
    async def fake(*args, **kwargs):
        raise failure

    monkeypatch.setattr("monoprism.integrations.pixi.run", fake)
    assert asyncio.run(resolve(tmp_path, "numpy>=2", "default", 1)).status == expected
