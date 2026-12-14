"""Cross-check Monoprism against the supported Pixi CLI without downloading or installing."""

import json
import os
import shutil
import subprocess
from collections import defaultdict
from pathlib import Path

import pytest

from monoprism.analysis.workspace import inspect
from monoprism.manifest import read_workspace
from monoprism.safety import channel_name

DEMO = Path(__file__).parents[1] / "examples/resonance/pixi.toml"


@pytest.mark.skipif(not shutil.which("pixi"), reason="requires Pixi on PATH")
def test_resonance_matches_frozen_pixi_listing_across_every_target(tmp_path):
    files = read_workspace(DEMO)
    snapshot = inspect(files)
    (tmp_path / "pixi.toml").write_bytes(files.manifest)
    (tmp_path / "pixi.lock").write_bytes(files.lock)
    assert len(snapshot.resolutions) == 22
    for scope in snapshot.resolutions:
        raw = subprocess.run(
            [
                "pixi",
                "list",
                "--frozen",
                "--no-config",
                "--no-install",
                "--json",
                "-e",
                scope.environment,
                "--platform",
                scope.platform,
            ],
            cwd=tmp_path,
            env={
                **os.environ,
                "PIXI_OFFLINE": "true",
                "PIXI_NO_TELEMETRY": "1",
                "DO_NOT_TRACK": "1",
                "PIXI_HOME": str(tmp_path / "home"),
            },
            check=True,
            capture_output=True,
            timeout=20,
        )
        actual = json.loads(raw.stdout)
        assert len(actual) == len(scope.records)
        direct = {r.record for r in scope.roots if not r.constraint_only and r.status == "resolved"}
        dependencies = defaultdict(set)
        for edge in scope.edges:
            dependencies[edge.parent].add(edge.requirement)
        indexed = {
            (snapshot.packages[key].ecosystem, snapshot.packages[key].name): key
            for key in scope.records
        }
        for row in actual:
            key = indexed[row["kind"], row["name"]]
            p = snapshot.packages[key]
            assert (p.version, p.build, p.sha256, p.channel) == (
                row["version"],
                row["build"],
                row["sha256"],
                channel_name(row["source"]),
            )
            assert (key in direct) == row["is_explicit"]
            assert dependencies[key] == set(row["depends"])
    assert files == read_workspace(tmp_path / "pixi.toml") == read_workspace(DEMO)
    assert not (tmp_path / ".pixi/envs").exists()
