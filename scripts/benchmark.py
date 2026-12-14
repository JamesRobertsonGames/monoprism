"""Measure local analysis. The synthetic lock has no real packages and is never solved."""

import argparse
import json
import platform
import statistics
from collections.abc import Callable
from pathlib import Path
from time import perf_counter_ns

from monoprism.analysis.graph import _conda
from monoprism.analysis.workspace import inspect
from monoprism.manifest import Files, read_workspace
from monoprism.models import Report

ROOT = Path(__file__).resolve().parents[1]
ENVIRONMENTS = ["default", *(f"service-{i}" for i in range(1, 8))]


def synthetic() -> Files:
    """Eight disjoint service branches sharing a 1,000-package tree. Includes a cycle."""

    def name(i: int) -> str:
        return f"synth-{i:05d}"

    records = []
    for i in range(5000):
        start = 0 if i < 1000 else (i // 500) * 500
        limit = 1000 if i < 1000 else start + 500
        children = {
            child
            for child in (start + 2 * (i - start) + 1, start + 2 * (i - start) + 2)
            if child < limit
        }
        if i >= 1000:
            children.add((i * 37) % 1000)
        if i == 998:
            children.add(1)
        records.append(
            {
                "conda": f"https://synthetic.invalid/benchmark/linux-64/{name(i)}-1.0-h0_0.conda",
                "depends": [f"{name(j)} >=1" for j in sorted(children)],
            }
        )
    environments = {}
    manifest = [
        "[workspace]",
        'name = "synthetic-scale-test"',
        'channels = ["synthetic"]',
        'platforms = ["linux-64"]',
        "[dependencies]",
        'synth-00000 = "*"',
        "[environments]",
    ]
    for i, env in enumerate(ENVIRONMENTS):
        manifest.append(f'{env} = ["branch-{i}"]')
        start = 1000 + i * 500
        members = [*records[:1000], *records[start : start + 500]]
        environments[env] = {
            "channels": [],
            "packages": {"linux-64": [{"conda": r["conda"]} for r in members]},
        }
    for i in range(8):
        manifest.extend((f"[feature.branch-{i}.dependencies]", f'{name(1000 + i * 500)} = "*"'))
    lock = [
        "version: 7",
        'platforms: [{"name":"linux-64"}]',
        "environments: " + json.dumps(environments),
        "packages: " + json.dumps(records),
    ]
    return Files("pixi.toml", "\n".join(manifest).encode(), "\n".join(lock).encode())


def elapsed[T](operation: Callable[[], T]) -> tuple[float, T]:
    start = perf_counter_ns()
    result = operation()
    return (perf_counter_ns() - start) / 1e6, result


def measure(files: Files, runs: int) -> tuple[dict, Report]:
    _conda.cache_clear()

    def analysis() -> Report:
        return Report(snapshot=inspect(files))

    first, report = elapsed(analysis)
    snapshot = report.snapshot
    payload = report.model_dump_json().encode()
    timings = [elapsed(analysis)[0] for _ in range(runs)]
    serialization = [elapsed(report.model_dump_json)[0] for _ in range(runs)]
    return {
        "workspace": snapshot.name,
        "records": len(snapshot.packages),
        "memberships": sum(len(s.records) for s in snapshot.resolutions),
        "edges": sum(len(s.edges) for s in snapshot.resolutions),
        "report_bytes": len(payload),
        "cold_matchspec_cache_ms": round(first, 2),
        "warm_median_ms": round(statistics.median(timings), 2),
        "serialize_median_ms": round(statistics.median(serialization), 2),
    }, report


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--runs", type=int, default=7)
    parser.add_argument(
        "--output", type=Path, help="Write a local synthetic report for browser measurement."
    )
    parser.add_argument("--fixture-only", action="store_true")
    args = parser.parse_args()
    if args.runs <= 0:
        parser.error("provide at least one run")
    if args.fixture_only:
        report = Report(snapshot=inspect(synthetic()))
    else:
        real = read_workspace(ROOT / "examples/resonance/pixi.toml")
        result, _ = measure(real, args.runs)
        scale, report = measure(synthetic(), args.runs)
        print(
            json.dumps(
                {
                    "python": platform.python_version(),
                    "runs": args.runs,
                    "real": result,
                    "synthetic": scale,
                },
                indent=2,
            )
        )
    if args.output:
        args.output.parent.mkdir(parents=True, exist_ok=True)
        if args.output.suffix != ".json" or args.output.is_symlink():
            parser.error("use a plain .json file for --output")
        with args.output.open("x", encoding="utf8") as stream:
            stream.write(report.model_dump_json())


if __name__ == "__main__":
    main()
