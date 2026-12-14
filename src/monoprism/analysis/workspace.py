"""Build deterministic target-local snapshots, without invoking the resolver."""

from collections import defaultdict

from rattler import LockedPackage, LockPlatform, PypiLockedPackage

from ..lockfile import entry, parse_lock
from ..manifest import Definition, Files, applicable, parse_manifest
from ..models import Divergence, Ecosystem, Environment, Package, Resolution, Selection, Snapshot
from ..safety import PrismError, channel_name, clean, digest, label
from .graph import TargetGraph


def divergence(
    packages: dict[str, Package], scopes: tuple[Resolution, ...]
) -> tuple[Divergence, ...]:
    groups: dict[tuple[Ecosystem, str], set[str]] = defaultdict(set)
    memberships: dict[str, set[str]] = defaultdict(set)
    for scope in scopes:
        for key in scope.records:
            p = packages[key]
            groups[p.ecosystem, p.name].add(key)
            memberships[key].add(scope.environment)

    observations = []
    for (ecosystem, name), ids in sorted(groups.items()):
        if len(ids) < 2:
            continue
        rows = [packages[key] for key in ids]
        platforms = {row.platform for row in rows}
        fields = ("version", "build", "channel", "source")
        dimensions = [field for field in fields if len({getattr(row, field) for row in rows}) > 1]
        if not dimensions and len({row.artifact for row in rows}) > 1:
            dimensions.append("artifact")
        if not dimensions and len({row.sha256 for row in rows}) > 1:
            dimensions.append("hash")
        if not dimensions:
            continue
        # The same noarch artifact appears once per target, without implying divergence.
        within = len(rows) > len(platforms)
        if not within:
            dimensions.append("platform")
        observations.append(
            Divergence(
                name=name,
                ecosystem=ecosystem,
                dimensions=tuple(dimensions),
                versions=tuple(sorted({row.version for row in rows if row.version})),
                platforms=tuple(sorted(platforms)),
                environments=tuple(sorted(set.union(*(memberships[key] for key in ids)))),
                records=tuple(sorted(ids)),
                within_platform=within,
            )
        )
    return tuple(observations)


def _resolution(
    env: str,
    definition: Definition,
    platform: str,
    target: LockPlatform | None,
    raw: list[LockedPackage],
    packages: dict[str, Package],
    notes: set[str],
) -> Resolution:
    subdir = str(target.subdir) if target else platform
    declarations = applicable(definition, platform, subdir)
    mixed = any(isinstance(pkg, PypiLockedPackage) for pkg in raw) or any(
        d.ecosystem == "pypi" for d in declarations
    )
    entries = [entry(pkg, platform, mixed=mixed) for pkg in raw]
    entries.sort(key=lambda item: (item.record.name, item.record.ecosystem))
    graph = TargetGraph(entries, subdir)
    for item in entries:
        packages[item.id] = item.record
        if item.record.source == "source":
            notes.add("Source packages may have incomplete metadata. Their locations are withheld.")
    roots = tuple(
        root for declaration in declarations if (root := graph.root(declaration)) is not None
    )
    edges = graph.edges()
    if any(r.status in ("unresolved", "mismatch") and not r.constraint_only for r in roots):
        notes.add(
            "Some direct requirements are missing or mismatched. Check the manifest against pixi.lock."
        )
    if any(e.status in ("unresolved", "mismatch") for e in edges):
        notes.add("Some dependency edges could not be confirmed from the locked metadata.")
    if any(x.status == "conditional" for x in roots) or any(
        x.status == "conditional" for x in edges
    ):
        notes.add(
            "Conditional requirements with unknown markers or extras are excluded from confirmed paths."
        )
    return Resolution(
        environment=env,
        platform=platform,
        subdir=subdir,
        locked=target is not None,
        virtual_packages=tuple(sorted(clean(s) for s in target.virtual_packages)) if target else (),
        records=tuple(item.id for item in entries),
        roots=roots,
        edges=edges,
    )


def inspect(
    files: Files,
    *,
    environment: str | None = None,
    platform: str | None = None,
    allow_empty: bool = False,
) -> Snapshot:
    """Inspect one immutable pair of files. No working directory, network or Pixi required."""
    if environment is not None:
        label(environment, "environment filter")
    if platform is not None:
        label(platform, "platform filter")
    manifest = parse_manifest(files)
    version, lock = parse_lock(files.lock)
    notes = set(manifest.limitations)
    packages: dict[str, Package] = {}
    environments = []
    scopes = []
    locked = dict(lock.environments())
    if set(locked) != set(manifest.environments):
        notes.add(
            "Environment membership differs between manifest and lock. Missing targets are marked unlocked."
        )
    for name in sorted(set(locked) | set(manifest.environments)):
        if environment and name != environment:
            continue
        label(name, "locked environment")
        actual = locked.get(name)
        definition = manifest.environments.get(name, Definition((), None, (), (), ()))
        targets = (
            {
                label(p.name, "locked platform"): (p, items)
                for p, items in actual.packages_by_platform().items()
            }
            if actual
            else {}
        )
        expected = set(definition.platforms)
        if set(targets) != expected and definition.declarations and actual:
            notes.add(
                "Platform coverage differs between manifest and lock. Missing targets are marked unlocked."
            )
        selected = tuple(
            sorted(p for p in set(targets) | expected if not platform or platform == p)
        )
        if not selected and platform:
            continue
        channels = definition.channels or (
            tuple(channel_name(str(c)) for c in actual.channels()) if actual else ()
        )
        environments.append(
            Environment(
                name=name,
                features=definition.features,
                solve_group=definition.group,
                platforms=selected,
                declared=name in manifest.environments,
                declared_platforms=tuple(p for p in selected if p in expected),
                locked_platforms=tuple(p for p in selected if p in targets),
                channels=channels,
            )
        )
        for key in selected:
            target, items = targets.get(key, (None, []))
            scopes.append(_resolution(name, definition, key, target, items, packages, notes))
    if not environments and not allow_empty:
        raise PrismError(
            "No matching environment and platform. Check filter names against the workspace."
        )
    return Snapshot(
        name=manifest.name,
        selection=Selection(environment=environment, platform=platform),
        manifest=files.filename,
        manifest_sha256=digest(files.manifest),
        lock_sha256=digest(files.lock),
        lock_version=version,
        environments=tuple(environments),
        platforms=tuple(sorted({scope.platform for scope in scopes})),
        packages=packages,
        resolutions=tuple(scopes),
        divergence=divergence(packages, tuple(scopes)),
        limitations=tuple(sorted(notes)),
    )
