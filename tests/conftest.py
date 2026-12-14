"""Synthetic v7 locks for small, precisely controlled graph tests."""

import json
import subprocess
from pathlib import Path

import pytest

from monoprism.manifest import Files

MANIFEST = """[workspace]
name = "stereo"
platforms = ["linux-64"]
channels = ["conda-forge"]
[dependencies]
audio = ">=1"
"""


def pkg(
    name, version="1.0", build="h0_0", deps=(), channel="conda-forge", subdir="linux-64", **attrs
):
    return {
        "conda": f"https://conda.anaconda.org/{channel}/{subdir}/{name}-{version}-{build}.conda",
        "depends": list(deps),
        **attrs,
    }


def wheel(name, version, requires=()):
    return {
        "pypi": f"https://files.pythonhosted.org/packages/{name}-{version}-py3-none-any.whl",
        "name": name,
        "version": version,
        "requires_dist": list(requires),
    }


def fixture(records=None, manifest=MANIFEST, *, targets=None, version=7, filename="pixi.toml"):
    targets = targets or {("default", "linux-64"): records or [pkg("audio")]}
    envs = {}
    unique = {}
    for (env, platform), items in targets.items():
        refs = []
        for item in items:
            key = "conda" if "conda" in item else "pypi"
            refs.append({key: item[key]})
            unique[item[key]] = item
        envs.setdefault(env, {"channels": [], "packages": {}})["packages"][platform] = refs
    lines = [f"version: {version}"]
    if version == 7:
        lines.append(
            "platforms: " + json.dumps([{"name": p} for p in sorted({p for _, p in targets})])
        )
    lines.extend(
        ["environments: " + json.dumps(envs), "packages: " + json.dumps(list(unique.values()))]
    )
    return Files(filename, manifest.encode(), "\n".join(lines).encode())


@pytest.fixture
def workspace(tmp_path: Path):
    data = fixture()
    (tmp_path / data.filename).write_bytes(data.manifest)
    (tmp_path / "pixi.lock").write_bytes(data.lock)
    return tmp_path / data.filename


def git(cwd, *args):
    return subprocess.run(
        ["git", "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", *args],
        cwd=cwd,
        check=True,
        capture_output=True,
        text=True,
        timeout=10,
    ).stdout.strip()
