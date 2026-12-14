"""Regenerate the four recorded Pixi runs, or audit their provenance offline."""

import argparse
import asyncio
import gzip
import json
import platform
import sys
from datetime import UTC, datetime
from pathlib import Path

from monoprism.analysis.compare import compare
from monoprism.analysis.workspace import inspect
from monoprism.integrations.pixi import TESTED_PIXI
from monoprism.manifest import read_workspace
from monoprism.models import Report
from monoprism.safety import digest
from monoprism.simulation import simulate

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / "examples/resonance/pixi.toml"
DESTINATION = ROOT / "frontend/public/data"
SCENARIOS = [
    ("numpy", "NumPy 2.2", "analysis", "numpy=2.2", "solved"),
    ("legacy", "NumPy 2 on legacy", "legacy", "numpy>=2", "unsatisfiable"),
    ("python", "Python 3.13", "serving", "python=3.13", "solved"),
    ("ffmpeg", "FFmpeg 7.1", "media", "ffmpeg=7.1", "solved"),
]


def pack(report: Report) -> bytes:
    return gzip.compress(report.model_dump_json().encode(), compresslevel=9, mtime=0)


def verify() -> None:
    catalog = json.loads((DESTINATION / "catalog.json").read_bytes())
    base = inspect(read_workspace(MANIFEST))
    assert catalog["solver_version"] == TESTED_PIXI
    recordings = catalog["recordings"]
    assert len(recordings) == len(SCENARIOS) + 1
    expected = [("baseline", "Workspace lock", None, None, "not_run"), *SCENARIOS]
    for item, (key, title, feature, request, status) in zip(recordings, expected, strict=True):
        assert (item["id"], item["title"], item["feature"], item["request"], item["status"]) == (
            key,
            title,
            feature,
            request,
            status,
        )
        assert item["file"] == key + ".json.gz"
        data = (DESTINATION / item["file"]).read_bytes()
        assert digest(data) == item["sha256"]
        report = Report.model_validate_json(gzip.decompress(data))
        assert report.snapshot.manifest_sha256 == item["manifest_sha256"]
        assert report.snapshot.lock_sha256 == item["lock_sha256"]
        assert report.solver.status == item["status"]
        assert item["attempted_manifest_sha256"] == report.solver.attempted_manifest_sha256
        assert item["changes"] == (len(report.diff.resolved) if report.diff else 0)
        if report.diff:
            assert report.before is not None
            assert item["attempted_manifest_sha256"] == report.snapshot.manifest_sha256
            assert (
                compare(report.before, report.snapshot, base=report.diff.base, solver=report.solver)
                == report
            )
        assert (report.before or report.snapshot) == base
        if item["id"] != "baseline":
            assert report.solver.version == TESTED_PIXI
            assert (
                report.solver.request == item["request"]
                and report.solver.feature == item["feature"]
            )
            assert (item["status"] == "solved") == bool(report.diff)
        print(item["id"], item["status"], item["changes"], "record changes")


async def record() -> None:
    files = read_workspace(MANIFEST)
    reports = [("baseline", "Workspace lock", Report(snapshot=inspect(files)))]
    for key, title, feature, request, expected in SCENARIOS:
        result = await simulate(MANIFEST, request, feature=feature, timeout=240)
        if result.solver.status != expected:
            sys.exit(
                f"{key} failed verification: {result.solver.status}\n"
                + "\n".join(result.solver.diagnostics)
            )
        if result.diff and not result.diff.resolved:
            sys.exit(f"{key} produced no record changes. Check the fixture.")
        if files != read_workspace(MANIFEST):
            sys.exit("Baseline changed. Recordings will not be replaced.")
        reports.append((key, title, result))
    DESTINATION.mkdir(exist_ok=True, parents=True)
    recordings = []
    for key, title, report in reports:
        filename = key + ".json.gz"
        payload = pack(report)
        (DESTINATION / filename).write_bytes(payload)
        recordings.append(
            dict(
                id=key,
                title=title,
                file=filename,
                sha256=digest(payload),
                manifest_sha256=report.snapshot.manifest_sha256,
                attempted_manifest_sha256=report.solver.attempted_manifest_sha256,
                lock_sha256=report.snapshot.lock_sha256,
                status=report.solver.status,
                feature=report.solver.feature,
                request=report.solver.request,
                changes=report.diff.summary.resolved_changes if report.diff else 0,
            )
        )
    catalog = dict(
        mode="demo",
        generated_at=datetime.now(UTC).isoformat(timespec="seconds"),
        host=platform.system() + " " + platform.machine(),
        solver_version=TESTED_PIXI,
        lock_version=reports[0][2].snapshot.lock_version,
        recordings=recordings,
    )
    (DESTINATION / "catalog.json").write_text(json.dumps(catalog, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--check", action="store_true", help="check the committed data without running Pixi"
    )
    if not parser.parse_args().check:
        asyncio.run(record())
    verify()
