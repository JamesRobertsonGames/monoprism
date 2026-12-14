"""Compare intent and observations independently. An observed delta is not a cause."""

from collections import defaultdict

from packaging.version import InvalidVersion
from packaging.version import Version as PythonVersion
from rattler import Version as CondaVersion
from rattler.exceptions import InvalidVersionError

from ..models import (
    Change,
    Comparison,
    Declaration,
    EnvironmentChange,
    ManifestChange,
    Package,
    Report,
    Resolution,
    Snapshot,
    Solver,
    Summary,
    VirtualChange,
)
from ..safety import PrismError


def version_direction(old: Package, new: Package) -> str:
    if not old.version or not new.version or old.ecosystem != new.ecosystem:
        return "version"
    try:
        if old.ecosystem == "conda":
            a, b = CondaVersion(old.version), CondaVersion(new.version)
            return "upgrade" if a < b else "downgrade" if b < a else "version"
        x, y = PythonVersion(old.version), PythonVersion(new.version)
        return "upgrade" if x < y else "downgrade" if y < x else "version"
    except (InvalidVersion, InvalidVersionError):
        return "version"


def _kinds(a: Package, b: Package) -> tuple[str, ...]:
    kinds = []
    if a.version != b.version:
        kinds.append(version_direction(a, b))
    if a.build != b.build:
        kinds.append("build")
    if a.channel != b.channel:
        kinds.append("channel")
    if (a.ecosystem, a.source) != (b.ecosystem, b.source):
        kinds.append("source")
    if a.subdir != b.subdir:
        kinds.append("subdir")
    if not kinds:
        kinds.append("artifact" if a.artifact != b.artifact else "hash")
    return tuple(kinds)


def _record_map(snapshot: Snapshot, scope: Resolution | None) -> dict[tuple[str, str], str]:
    if not scope:
        return {}
    return {(snapshot.packages[r].name, snapshot.packages[r].ecosystem): r for r in scope.records}


def _record_changes(
    old: Snapshot,
    new: Snapshot,
    left: Resolution | None,
    right: Resolution | None,
    env: str,
    platform: str,
) -> list[Change]:
    before, after = _record_map(old, left), _record_map(new, right)
    direct = {
        r.record for scope in (left, right) if scope for r in scope.roots if not r.constraint_only
    }
    pairs: list[tuple[str | None, str | None]] = []
    for key in sorted(before.keys() & after.keys()):
        a, b = before.pop(key), after.pop(key)
        if a != b:
            pairs.append((a, b))
    # Only match across ecosystems when each side has one unambiguous unmatched name.
    for (name, eco), record in sorted(before.items()):
        counterpart = (name, "conda" if eco == "pypi" else "pypi")
        pairs.append((record, after.pop(counterpart, None)))
    pairs.extend((None, after[key]) for key in sorted(after))
    changes = []
    for previous, current in pairs:
        if previous and current:
            kinds = _kinds(old.packages[previous], new.packages[current])
        else:
            kinds = ("added",) if current else ("removed",)
        package = new.packages[current] if current else old.packages[str(previous)]
        changes.append(
            Change(
                name=package.name,
                environment=env,
                platform=platform,
                before=previous,
                after=current,
                direct=any(r in direct for r in (previous, current) if r),
                kinds=kinds,
            )
        )
    return changes


def _intent(scope: Resolution | None) -> dict[tuple[str, ...], Declaration]:
    result: dict[tuple[str, ...], Declaration] = {}
    if scope:
        for r in scope.roots:
            key: tuple[str, ...] = (r.ecosystem, r.name, r.feature, r.section, r.selector or "")
            if key in result:
                key = (*key, r.spec)
            result[key] = Declaration.model_validate(r.model_dump(exclude={"record", "status"}))
    return result


def compare(
    before: Snapshot, after: Snapshot, *, base: str, solver: Solver | None = None
) -> Report:
    """Count one record delta per environment, target and logical package slot."""
    if not before.environments and not after.environments:
        raise PrismError("No matching environment and platform in either snapshot.")
    left = {(s.environment, s.platform): s for s in before.resolutions}
    right = {(s.environment, s.platform): s for s in after.resolutions}
    changes = []
    changed_envs: set[str] = set()
    changed_platforms: set[str] = set()
    # Project each declaration onto its set of targets first. Adding another member to a
    # shared feature is an environment edit, not a second edit of its version constraints.
    old_specs: dict[tuple[str, ...], Declaration] = {}
    new_specs: dict[tuple[str, ...], Declaration] = {}
    coverage: dict[tuple[str, ...], set[tuple[str, str]]] = defaultdict(set)
    virtual = []
    for env, platform in sorted(left.keys() | right.keys()):
        old, new = left.get((env, platform)), right.get((env, platform))
        rows = _record_changes(before, after, old, new, env, platform)
        changes.extend(rows)
        prior, current = _intent(old), _intent(new)
        if old and new and old.virtual_packages != new.virtual_packages:
            virtual.append(
                VirtualChange(
                    environment=env,
                    platform=platform,
                    before=old.virtual_packages,
                    after=new.virtual_packages,
                )
            )
            changed_envs.add(env)
            changed_platforms.add(platform)
        if rows or prior != current or not old or not new or old.locked != new.locked:
            changed_envs.add(env)
            changed_platforms.add(platform)
        old_specs.update(prior)
        new_specs.update(current)
        for key in prior.keys() | current.keys():
            coverage[key].add((env, platform))
    intent = tuple(
        ManifestChange(
            before=old_specs.get(key),
            after=new_specs.get(key),
            environments=tuple(sorted({k[0] for k in coverage[key]})),
            platforms=tuple(sorted({k[1] for k in coverage[key]})),
        )
        for key in sorted(coverage)
        if old_specs.get(key) != new_specs.get(key)
    )
    old_env = {e.name: e for e in before.environments}
    new_env = {e.name: e for e in after.environments}
    envs = []
    for name in sorted(old_env.keys() | new_env.keys()):
        first, last = old_env.get(name), new_env.get(name)
        if first == last:
            continue
        changed_envs.add(name)
        if first and last:
            kinds = tuple(
                f
                for f in (
                    "solve_group",
                    "features",
                    "platforms",
                    "channels",
                    "declared_platforms",
                    "locked_platforms",
                    "declared",
                )
                if getattr(first, f) != getattr(last, f)
            )
            if "platforms" in kinds:
                kinds = tuple(
                    k for k in kinds if k not in ("declared_platforms", "locked_platforms")
                )
            changed_platforms.update(set(first.declared_platforms) ^ set(last.declared_platforms))
            changed_platforms.update(set(first.locked_platforms) ^ set(last.locked_platforms))
            if set(kinds) - {"platforms", "declared_platforms", "locked_platforms"}:
                changed_platforms.update((*first.platforms, *last.platforms))
        else:
            kinds = ("added",) if last else ("removed",)
        envs.append(EnvironmentChange(name=name, before=first, after=last, kinds=kinds))
    summary = Summary(
        direct_changes=sum(
            1 for item in intent if (decl := item.after or item.before) and not decl.constraint_only
        ),
        resolved_changes=len(changes),
        affected_environments=tuple(sorted(changed_envs)),
        affected_platforms=tuple(sorted(changed_platforms)),
    )
    return Report(
        kind="simulate" if solver else "diff",
        snapshot=after,
        before=before,
        solver=solver or Solver(),
        diff=Comparison(
            base=base,
            manifest=intent,
            resolved=tuple(changes),
            environments=tuple(envs),
            summary=summary,
            virtual_packages=tuple(virtual),
        ),
        limitations=(
            "Resolved changes are observations. The cause of a transitive change is not inferred.",
        ),
    )
