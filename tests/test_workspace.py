from dataclasses import replace
from pathlib import Path

import pytest
from conftest import MANIFEST, fixture, pkg, wheel

from monoprism.analysis.graph import paths
from monoprism.analysis.workspace import inspect
from monoprism.manifest import discover, parse_manifest, read_workspace
from monoprism.safety import PrismError, clean, read_file


def test_discovery(workspace, monkeypatch):
    sub = workspace.parent / "sub"
    sub.mkdir()
    (sub / "pyproject.toml").write_text("[project]\nname='unrelated'")
    monkeypatch.chdir(sub)
    assert discover() == discover(workspace.parent) == discover(workspace) == workspace
    with pytest.raises(PrismError, match="No Pixi"):
        discover(sub)
    with pytest.raises(PrismError, match="Expected pixi"):
        read_workspace(sub)
    with pytest.raises(PrismError, match="Cannot read"):
        read_file(sub / "missing")
    with pytest.raises(PrismError, match="limit"):
        read_file(workspace, 3)


def test_symlinks_are_rejected(workspace):
    link = workspace.parent / "sub"
    link.symlink_to(workspace.parent, target_is_directory=True)
    with pytest.raises(PrismError, match="symlink"):
        discover(link)
    with pytest.raises(PrismError, match="traversal"):
        read_workspace(link / ".." / "pixi.toml")


@pytest.mark.parametrize(
    "manifest",
    [
        "[bad",
        "a=3",
        MANIFEST + '\n[environments]\na=["bogus"]',
        MANIFEST + "\n[environments]\na=3",
        MANIFEST.replace('["linux-64"]', '"linux-64"'),
        MANIFEST.replace('"stereo"', '"../secrets"'),
        MANIFEST + "\n[environments]\na={no-default-feature=1}",
    ],
)
def test_invalid_manifests(manifest):
    with pytest.raises(PrismError):
        parse_manifest(fixture(manifest=manifest))


@pytest.mark.parametrize(
    "invalid",
    [
        b"",
        b"not yaml",
        b"version: 5",
        b"version: 7\nenvironments: {}\npackages: []",
        b"version: 7\n: [",
        b"version: 9",
        b"version: 6\nversion: 7",
    ],
)
def test_invalid_locks(invalid):
    with pytest.raises(PrismError, match="lock"):
        inspect(replace(fixture(), lock=invalid))


@pytest.mark.parametrize("version", [6, 7])
def test_graph_cycles_paths_and_virtuals(version):
    data = fixture(
        [
            pkg("audio", deps=["a", "b", "__glibc >=2", "unknown"]),
            pkg("a", deps=["c"]),
            pkg("b", deps=["c"]),
            pkg("c", deps=["a"]),
        ],
        version=version,
    )
    snapshot = inspect(data)
    assert snapshot.lock_version == version
    scope = snapshot.resolutions[0]

    def name(i):
        return snapshot.packages[i].name

    c = next(i for i in scope.records if name(i) == "c")
    assert {tuple(map(name, p)) for p in paths(scope, c)} == {
        ("audio", "a", "c"),
        ("audio", "b", "c"),
    }
    assert len(paths(scope, c, limit=1)) == 1
    assert paths(scope, c, budget=0) == []
    assert {e.status for e in scope.edges} == {"virtual", "unresolved", "resolved"}
    assert snapshot.limitations
    assert snapshot.model_dump_json() == inspect(data).model_dump_json()


def test_scope_and_target_override():
    manifest = (
        MANIFEST.replace('["linux-64"]', '["linux-64","win-64"]')
        + """
[target.win.dependencies]
audio = "2.*"
[feature.old.dependencies]
audio = "1.*"
[feature.old]
platforms = ["linux-64"]
[environments]
old = {features=["old"],no-default-feature=true,solve-group="testing"}
"""
    )
    data = fixture(
        manifest=manifest,
        targets={
            ("default", "linux-64"): [pkg("audio", deps=["only-old"])],
            ("default", "win-64"): [pkg("audio", "2.1", subdir="win-64")],
            ("old", "linux-64"): [pkg("audio", build="legacy_1"), pkg("only-old")],
        },
    )
    report = inspect(data)
    assert len(report.packages) == 4
    assert report.resolutions[0].edges[0].status == "unresolved"
    assert report.resolutions[1].roots[0].spec == "2.*"
    assert report.resolutions[2].roots[0].feature == "old"
    assert report.environments[1].solve_group == "testing"
    assert report.environments[1].features == ("old",)
    assert set(report.divergence[0].dimensions) == {"build", "version"}
    assert report.divergence[0].within_platform
    filtered = inspect(data, environment="default", platform="win-64")
    assert filtered.divergence == ()
    assert len(filtered.packages) == 1
    with pytest.raises(PrismError, match="No matching"):
        inspect(data, platform="osx-64")


def test_noarch_retains_platform_without_false_divergence():
    records = [pkg("audio", subdir="noarch")]
    s = inspect(fixture(targets={("default", "linux-64"): records, ("default", "win-64"): records}))
    assert len(s.packages) == 2 and not s.divergence
    assert not any(p.platform_specific for p in s.packages.values())
    assert s.limitations


def test_unlocked_and_stale():
    extra = MANIFEST + "\n[environments]\nnew = []"
    s = inspect(fixture([pkg("audio", version="0.5")], extra))
    assert s.resolutions[0].roots[0].status == "mismatch"
    assert not s.resolutions[1].locked and s.resolutions[1].roots[0].status == "unresolved"
    assert len(s.limitations) >= 2
    with pytest.raises(PrismError, match="Duplicate"):
        inspect(fixture([pkg("audio"), pkg("audio", "3")]))


def test_mixed_provider_and_extras():
    s = inspect(read_workspace(Path(__file__).parent / "fixtures/mixed/pixi.toml"))
    scope = s.resolutions[0]
    edges = [e for e in scope.edges if s.packages[e.parent].name == "httpx"]
    idna = next(e for e in edges if e.requirement == "idna")
    assert idna.status == "resolved" and s.packages[idna.child].ecosystem == "conda"
    assert all(e.status == "conditional" for e in edges if "extra" in e.requirement)
    assert not any("exceptiongroup" in e.requirement for e in scope.edges)


def test_pyproject_markers_and_dependency_groups(tmp_path):
    manifest = """[project]
name="project"
requires-python=">=3.12"
dependencies=["Foo_Bar>=1","winonly;sys_platform=='win32'"]
[dependency-groups]
test=["pytest"]
[tool.pixi.workspace]
platforms=["linux-64"]
[tool.pixi.environments]
default=["test"]
"""
    data = fixture(
        [pkg("python", "3.12.6"), wheel("foo-bar", "1.5", ["pytest>=7"]), wheel("pytest", "9")],
        manifest,
        filename="pyproject.toml",
    )
    (tmp_path / "pyproject.toml").write_bytes(data.manifest)
    assert discover(tmp_path).name == "pyproject.toml"
    report = inspect(data)
    scope = report.resolutions[0]
    assert {r.name for r in scope.roots} == {"foo-bar", "pytest", "python"}
    assert all(r.status == "resolved" for r in scope.roots)
    assert scope.edges[0].status == "resolved"


def test_private_data_is_not_exported():
    url = "https://alice:secretpw@private.invalid/t/secretname/packages?token=secretkey"
    item = pkg("audio")
    item["conda"] = url.split("?")[0] + "/linux-64/audio-1.0-h0_0.conda?token=secretkey"
    data = fixture(
        [item],
        MANIFEST.replace("conda-forge", url)
        + '\n[pypi-dependencies]\nlocal={path="/private/secretpath"}',
    )
    text = inspect(data).model_dump_json() + clean(
        f"bad {url} /home/secretname/foo token=secretkey"
    )
    assert all(piece not in text for piece in ("alice", "secret", "private.invalid", "/home/"))


def test_native_binary_evidence_and_matchspec():
    data = fixture(
        [pkg("audio", build="cpu_4", deps=["libgcc >=13", "__glibc >=2.17"]), pkg("libgcc", "14")],
        manifest=MANIFEST.replace('">=1"', '{version=">=1", build="cuda*"}'),
    )
    snapshot = inspect(data)
    root = snapshot.resolutions[0].roots[0]
    assert root.status == "mismatch"
    assert snapshot.packages[root.record].native_requirements == ("__glibc >=2.17", "libgcc >=13")
    assert snapshot.limitations


def test_pypi_declared_version_and_markers():
    data = fixture(
        [pkg("audio"), wheel("dep", "1.0")],
        manifest=MANIFEST
        + """
[pypi-dependencies]
dep=">=2"
onlywin={ version = ">=1", markers = "sys_platform == 'win32'" }
""",
    )
    s = inspect(data)
    assert {r.name: r.status for r in s.resolutions[0].roots} == {
        "audio": "resolved",
        "dep": "mismatch",
    }


@pytest.mark.parametrize(
    "message",
    [
        "Authorization: Bearer not-our-token",
        "authorization=Basic not-our-token",
        "access_token=not-our-token",
        '{"api_key": "not-our-token"}',
        "refresh-token: 'another not-our-token value'",
        "https://user:not-our-token@example.org/t/not-our-token/linux-64",
    ],
)
def test_secret_redaction_in_diagnostics(message):
    from monoprism.safety import clean

    assert "not-our-token" not in clean(message)


def test_spelling_and_generation_scope_are_preserved():
    snapshot = inspect(fixture([pkg("audio", "3.000")]), environment="default", platform="linux-64")
    assert next(iter(snapshot.packages.values())).version == "3.000"
    assert snapshot.selection.environment == "default"
    assert snapshot.selection.platform == "linux-64"
    with pytest.raises(PrismError, match="environment filter"):
        inspect(fixture(), environment="https://example.invalid/token", allow_empty=True)
