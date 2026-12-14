"""Bounded search over shared version pins observed in the original lock."""

import re
from collections import defaultdict
from pathlib import Path
from time import monotonic
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field
from rattler import Version

from .models import Report, Snapshot
from .safety import PrismError
from .simulation import request_spec, solve_edits


class Policy(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    strategy: Literal["conservative", "balanced", "aggressive"]
    protected: list[str] = Field(default_factory=list, max_length=100)
    excluded: list[str] = Field(default_factory=list, max_length=100)
    python_minor: bool = True
    cuda: bool = True
    downgrades: bool = False


class Trial(BaseModel):
    pins: list[str]
    outcome: str
    detail: str
    changes: int | None = None


class Alignment(BaseModel):
    report: Report | None = None
    trials: list[Trial] = Field(default_factory=list)
    reasons: dict[str, str] = Field(default_factory=dict)
    winner: int | None = None


type Pins = dict[tuple[str, str], str]


def versions(snapshot: Snapshot) -> dict[str, set[str]]:
    result: dict[str, set[str]] = defaultdict(set)
    for p in snapshot.packages.values():
        if p.version:
            result[p.name].add(p.version)
    return result


def locked(name: str, policy: Policy) -> bool:
    return name in policy.protected or (
        policy.cuda
        and (
            name.startswith(
                (
                    "cuda",
                    "libcuda",
                    "libcud",
                    "libcublas",
                    "libcufft",
                    "libcurand",
                    "libcusolver",
                    "libcusparse",
                )
            )
            or name in ("cudnn", "nccl")
        )
    )


def targets(snapshot: Snapshot, policy: Policy, result: Alignment) -> dict[str, list[Pins]]:
    all_versions = versions(snapshot)
    declarations: dict[str, dict[str, set[str]]] = defaultdict(lambda: defaultdict(set))
    blocked = set()
    for scope in snapshot.resolutions:
        for root in scope.roots:
            if (
                root.section != "dependencies"
                or root.selector
                or root.ecosystem != "conda"
                or root.constraint_only
            ):
                continue
            version = snapshot.packages[root.record].version if root.record else None
            if scope.environment in policy.excluded or not version or root.status != "resolved":
                blocked.add((root.feature, root.name))
            elif version:
                declarations[root.name][root.feature].add(version)
    options: dict[str, list[Pins]] = {}
    for name, values in sorted(all_versions.items()):
        if len(values) < 2:
            continue
        if locked(name, policy):
            result.reasons[name] = "Protected by policy"
            continue
        if not all(re.fullmatch(r"\d+(\.\d+)*", v) for v in values):
            result.reasons[name] = "Non-numeric versions require manual review"
            continue
        if not declarations.get(name):
            result.reasons[name] = "No editable direct declaration in scope"
            continue
        candidates = []
        for version in sorted(sorted(values), key=Version, reverse=True):
            pins: Pins = {}
            for feature, current in sorted(declarations[name].items()):
                if (feature, name) in blocked or current == {version}:
                    continue
                if not policy.downgrades and any(Version(v) > Version(version) for v in current):
                    continue
                digits = (
                    2
                    if name == "python" and policy.python_minor
                    else (0 if policy.strategy == "aggressive" else 1)
                )
                if any(v.split(".")[:digits] != version.split(".")[:digits] for v in current):
                    continue
                pins[feature, name] = version
            if pins and len(pins) <= 32:
                candidates.append(pins)
                if len(candidates) == 6:
                    break
        if candidates:
            options[name] = candidates
        else:
            result.reasons[name] = "No alternative within version and environment protections"
    return options


def plans(options: dict[str, list[Pins]], policy: Policy, snapshot: Snapshot) -> list[Pins]:
    primary = [choices[0] for choices in options.values()]
    combined = {k: v for p in primary for k, v in p.items()}
    secondary = {
        k: v for choices in options.values() for k, v in choices[min(1, len(choices) - 1)].items()
    }
    singles = sorted(primary, key=len)
    # Pins touching platform-specific splits can make a joint solve impossible.
    versions_by_key: dict[tuple[str, str], set[str | None]] = defaultdict(set)
    for target in snapshot.resolutions:
        for root in target.roots:
            if root.record:
                versions_by_key[root.feature, root.name].add(snapshot.packages[root.record].version)
    uniform = {k for k, v in versions_by_key.items() if len(v) == 1}
    stable = {k: v for k, v in combined.items() if k in uniform}
    # Also try changing fewer declarations per family while retaining the newest targets elsewhere.
    partial = {
        k: v
        for choices in options.values()
        for k, v in min(choices, key=len).items()
        if k in uniform
    }
    # Replace only a multi-feature target where a narrower pin exists.
    hybrids = [
        {
            **{k: v for k, v in stable.items() if k[1] != name},
            **{k: v for k, v in partial.items() if k[1] == name},
        }
        for name in (list(options) if len(stable) <= 64 else [])
        if any(k[1] == name and k not in partial for k in stable)
    ]
    proposals = [combined, stable, partial, *reversed(hybrids), *singles, secondary]
    if policy.strategy == "conservative":
        proposals = [*singles, partial, combined, secondary]
    if policy.downgrades:
        # Include a lower shared target even if the normal candidate budget fills first.
        proposals.insert(1, {k: v for k, v in secondary.items() if k in uniform})
    unique: list[Pins] = []
    for proposal in proposals + [p for choices in options.values() for p in choices[1:]]:
        if 0 < len(proposal) <= 32 and proposal not in unique:
            unique.append(proposal)
        if len(unique) == 6:
            break
    return unique


def violation(report: Report, policy: Policy) -> str | None:
    assert report.diff and report.before
    excluded = set(report.diff.summary.affected_environments).intersection(policy.excluded)
    if excluded:
        return "Would change excluded environment " + min(excluded)
    for change in report.diff.resolved:
        name = change.name
        if locked(name, policy):
            return "Would change protected record " + name
        if (
            name == "python"
            and policy.python_minor
            and (
                not change.before
                or not change.after
                or (report.before.packages[change.before].version or "").split(".")[:2]
                != (report.snapshot.packages[change.after].version or "").split(".")[:2]
            )
        ):
            return "Would change Python minor"
        if change.direct and not policy.downgrades and "downgrade" in change.kinds:
            return "Would downgrade " + name
        if change.direct and change.before and change.after and policy.strategy != "aggressive":
            old = report.before.packages[change.before].version
            new = report.snapshot.packages[change.after].version
            if not old or not new or old.split(".")[0] != new.split(".")[0]:
                return "Would change major version of " + name
    return None


async def align(
    path: Path, baseline: Snapshot, policy: Policy, timeout: float = 120, offline: bool = False
) -> Alignment:
    if baseline.selection.environment or baseline.selection.platform:
        raise PrismError("Open the unfiltered workspace to align dependencies.")
    result = Alignment()
    options = targets(baseline, policy, result)
    original = versions(baseline)
    direct = {r.name for s in baseline.resolutions for r in s.roots if not r.constraint_only}
    best: tuple[int, ...] | None = None
    deadline = monotonic() + timeout
    attempts = plans(options, policy, baseline)
    for pins in attempts:
        edits: list[tuple[str | None, str, str]] = []
        for (feature, name), v in pins.items():
            edits.append((feature, *request_spec(name + "==" + v)))
        labels = [f"{feature} · {name}=={v}" for (feature, name), v in pins.items()]
        remaining_time = deadline - monotonic()
        if remaining_time <= 0:
            result.trials.append(
                Trial(
                    pins=labels,
                    outcome="timeout",
                    detail="Search budget exhausted before starting this candidate.",
                )
            )
            break
        report = await solve_edits(
            path, edits, "Alignment · " + policy.strategy, baseline, remaining_time, offline
        )
        trial = Trial(pins=labels, outcome=report.solver.status, detail="")
        result.trials.append(trial)
        if not report.diff:
            trial.detail = "\n".join(report.solver.diagnostics[-7:])
            if report.solver.status not in ("unsatisfiable", "unavailable"):
                break
            continue
        trial.changes = report.diff.summary.resolved_changes
        reason = violation(report, policy)
        if reason:
            trial.outcome = "protected"
            trial.detail = reason
            continue
        after = versions(report.snapshot)
        gain = sum(len(original[n]) - max(1, len(after[n])) for n in direct if n in original)
        trial.detail = f"Net reduction in distinct versions across direct dependency names: {gain}"
        if gain <= 0:
            continue
        cost = trial.changes
        score = (-cost, gain) if policy.strategy == "conservative" else (gain, -cost)
        if best is None or score > best:
            best = score
            result.winner = len(result.trials) - 1
            result.report = report
    remaining = versions(result.report.snapshot) if result.report else original
    for name in sorted(direct):
        values = remaining.get(name, set())
        if len(values) < 2 or name in result.reasons:
            continue
        related = [
            trial
            for trial, attempt in zip(result.trials, attempts, strict=False)
            if any(key[1] == name for key in attempt)
        ]
        notes = []
        if len(values) < len(original[name]):
            notes.append("Partially consolidated.")
        if name == "python" and policy.python_minor:
            notes.append("Python minor versions are preserved.")
        elif policy.strategy != "aggressive" and len({v.split(".")[0] for v in values}) > 1:
            notes.append("Direct major versions are preserved.")
        if not related:
            notes.append("No pin tested in this search.")
        else:
            notes.append(f"Targeted in {len(related)} of {len(result.trials)} proposals.")
            reasons = sorted({trial.detail for trial in related if trial.outcome == "protected"})
            notes.extend(reasons)
            if any(t.outcome in ("unsatisfiable", "unavailable") for t in related):
                notes.append("Some joint proposals failed. See candidate diagnostics.")
        result.reasons[name] = " ".join(notes)
    return result
