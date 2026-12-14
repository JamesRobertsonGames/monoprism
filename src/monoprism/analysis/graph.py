"""Join requirements in one environment/platform and walk only supported edges."""

import json
import re
from collections import deque
from functools import lru_cache
from typing import Literal

from packaging.markers import Marker, UndefinedComparison, UndefinedEnvironmentName
from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name
from packaging.version import InvalidVersion
from rattler import CondaLockedPackage, MatchSpec
from rattler.exceptions import InvalidMatchSpecError

from ..lockfile import Entry
from ..models import Declaration, Edge, Resolution, Root
from ..safety import PrismError, clean


def _active(marker: Marker | None, subdir: str, python: str | None) -> bool | None:
    """Evaluate only variables known for this lock. Never fall back to the host platform."""
    if not marker:
        return True
    variables = str(marker)
    if re.search(
        r"\b(extra|extras|dependency_groups|implementation_\w+|platform_(?:release|version|python_implementation))\b",
        variables,
    ):
        return None
    system, _, arch = subdir.partition("-")
    target = {
        "linux": ("linux", "Linux", "posix"),
        "osx": ("darwin", "Darwin", "posix"),
        "win": ("win32", "Windows", "nt"),
    }.get(system)
    if not target or (not python and "python" in variables):
        return None
    machine = {
        "64": "AMD64" if system == "win" else "x86_64",
        "32": "x86",
        "arm64": "ARM64" if system == "win" else "arm64",
    }.get(arch, arch)
    try:
        return marker.evaluate(
            environment={
                "sys_platform": target[0],
                "platform_system": target[1],
                "os_name": target[2],
                "platform_machine": machine,
                "python_full_version": python or "0.0.0",
                "python_version": ".".join((python or "0.0").split(".")[:2]),
            }
        )
    except (ValueError, KeyError, UndefinedComparison, UndefinedEnvironmentName):
        return None


@lru_cache(maxsize=8192)
def _conda(spec: str) -> MatchSpec:
    return MatchSpec(spec)


def _conda_constraint(decl: Declaration) -> MatchSpec:
    if not decl.spec.startswith("{"):
        return _conda(f"{decl.name} {decl.spec}")
    fields = json.loads(decl.spec)
    channel = fields.pop("channel", None)
    if any(
        k not in {"version", "build", "subdir", "build-number"}
        or not isinstance(v, str)
        or "'" in v
        for k, v in fields.items()
    ):
        raise ValueError
    if channel and channel.startswith(("private-", "local-")):
        raise ValueError
    prefix = f"{channel}::" if channel else ""
    selectors = ",".join(k.replace("-", "_") + "='" + v + "'" for k, v in fields.items())
    return _conda(prefix + decl.name + ("[" + selectors + "]" if selectors else ""))


def _pypi_constraint(decl: Declaration) -> Requirement:
    if decl.section not in ("pypi-dependencies", "pypi-constraints"):
        return Requirement(decl.spec)
    fields = json.loads(decl.spec) if decl.spec.startswith("{") else {"version": decl.spec}
    version = fields.get("version", "*")
    marker = fields.get("markers")
    return Requirement(
        decl.name + ("" if version == "*" else version) + (f"; {marker}" if marker else "")
    )


class TargetGraph:
    """All indexes are target-local. A Conda provider must have an explicit PyPI purl."""

    def __init__(self, entries: list[Entry], subdir: str) -> None:
        self.subdir = subdir
        self.by_name: dict[tuple[str, str], Entry] = {}
        self.providers: dict[str, Entry | None] = {}
        for item in entries:
            key = (item.record.ecosystem, item.record.name)
            if key in self.by_name:
                raise PrismError("Duplicate package in one ecosystem and target. Check pixi.lock.")
            self.by_name[key] = item
            for name in item.provides:
                self.providers[name] = None if name in self.providers else item
        python = self.by_name.get(("conda", "python"))
        self.python = python.record.version if python else None

    def lookup(self, ecosystem: str, name: str) -> Entry | None:
        item = self.by_name.get((ecosystem, name))
        if not item and ecosystem == "pypi":
            return self.providers.get(name)
        return item

    def root(self, declaration: Declaration) -> Root | None:
        item = self.lookup(declaration.ecosystem, declaration.name)
        status: Literal["resolved", "conditional", "unresolved", "mismatch"] = (
            "resolved" if item else "unresolved"
        )
        spec = declaration.spec
        if spec in ("source dependency (location withheld)", "unknown specification"):
            status = "conditional"
        elif declaration.ecosystem == "pypi":
            try:
                req = _pypi_constraint(declaration)
                active = _active(req.marker, self.subdir, self.python)
                if active is False:
                    return None
                if active is None:
                    status = "conditional"
                elif (
                    item
                    and item.record.version
                    and not req.specifier.contains(item.record.version, prereleases=True)
                ):
                    status = "mismatch"
            except (InvalidRequirement, InvalidVersion, ValueError, TypeError):
                status = "conditional"
        elif item and isinstance(item.raw, CondaLockedPackage) and spec != "*":
            try:
                if not item.raw.satisfies(_conda_constraint(declaration)):
                    status = "mismatch"
            except (InvalidMatchSpecError, ValueError):
                status = "conditional"
        return Root(**declaration.model_dump(), record=item.id if item else None, status=status)

    def edge(self, parent: Entry, text: str) -> Edge | None:
        requirement = clean(text)
        target: Entry | None = None
        status: Literal["resolved", "virtual", "unresolved", "conditional", "mismatch"] = (
            "unresolved"
        )
        try:
            if parent.record.ecosystem == "conda":
                spec = _conda(text)
                name = spec.name.normalized
                target = self.lookup("conda", name)
                if name.startswith("__"):
                    status = "virtual"
                elif target and isinstance(target.raw, CondaLockedPackage):
                    status = "resolved" if target.raw.satisfies(spec) else "mismatch"
            else:
                req = Requirement(text)
                active = _active(req.marker, self.subdir, self.python)
                if active is False:
                    return None
                target = self.lookup("pypi", canonicalize_name(req.name))
                if active is None or req.url:
                    status = "conditional"
                elif target and target.record.version:
                    status = (
                        "resolved"
                        if req.specifier.contains(target.record.version, prereleases=True)
                        else "mismatch"
                    )
        except (InvalidMatchSpecError, InvalidRequirement, InvalidVersion):
            status = "unresolved"
        return Edge(
            parent=parent.id,
            child=target.id if target else None,
            requirement=requirement,
            status=status,
        )

    def edges(self) -> tuple[Edge, ...]:
        return tuple(
            edge
            for parent in self.by_name.values()
            for text in parent.requirements
            if (edge := self.edge(parent, text)) is not None
        )


def paths(
    scope: Resolution, record: str, *, limit: int = 12, budget: int = 5000
) -> list[tuple[str, ...]]:
    """Find short simple paths back to declared roots, including direct membership."""
    roots = {
        root.record
        for root in scope.roots
        if not root.constraint_only and root.status == "resolved"
    }
    parents: dict[str, set[str]] = {}
    for edge in scope.edges:
        if edge.status == "resolved" and edge.child:
            parents.setdefault(edge.child, set()).add(edge.parent)
    queue: deque[tuple[str, ...]] = deque([(record,)])
    found: list[tuple[str, ...]] = []
    while queue and len(found) < limit:
        path = queue.popleft()
        if path[0] in roots:
            found.append(path)
        if len(path) > 256:
            continue
        for parent in sorted(parents.get(path[0], ())):
            if budget <= 0:
                break
            budget -= 1
            if parent not in path:
                queue.append((parent, *path))
    return found
