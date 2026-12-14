"""Report v1. A record identifies an artifact for one target, never a global package name."""

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from . import __version__

Ecosystem = Literal["conda", "pypi"]
Status = Literal[
    "not_run",
    "solved",
    "unsatisfiable",
    "unavailable",
    "network_error",
    "timeout",
    "unsupported",
    "missing_pixi",
    "error",
]


class Model(BaseModel):
    model_config = ConfigDict(
        frozen=True, extra="forbid", json_schema_serialization_defaults_required=True
    )


class Environment(Model):
    name: str
    features: tuple[str, ...]
    solve_group: str | None
    platforms: tuple[str, ...]
    channels: tuple[str, ...]
    declared_platforms: tuple[str, ...]
    locked_platforms: tuple[str, ...]
    declared: bool


class Package(Model):
    name: str
    ecosystem: Ecosystem
    version: str | None
    build: str | None
    platform: str
    subdir: str | None
    channel: str | None
    source: str
    artifact: str
    sha256: str | None
    platform_specific: bool | None
    constrains: tuple[str, ...] = ()
    native_requirements: tuple[str, ...] = ()
    requires_python: str | None = None


class Declaration(Model):
    name: str
    ecosystem: Ecosystem
    feature: str
    section: str
    selector: str | None = None
    spec: str
    constraint_only: bool = False


class Root(Declaration):
    record: str | None
    status: Literal["resolved", "unresolved", "conditional", "mismatch"]


class Edge(Model):
    parent: str
    child: str | None
    requirement: str
    status: Literal["resolved", "virtual", "unresolved", "conditional", "mismatch"]


class Resolution(Model):
    environment: str
    platform: str
    subdir: str
    virtual_packages: tuple[str, ...]
    locked: bool
    records: tuple[str, ...]
    roots: tuple[Root, ...]
    edges: tuple[Edge, ...]


class Divergence(Model):
    name: str
    ecosystem: Ecosystem
    dimensions: tuple[str, ...]
    versions: tuple[str, ...]
    records: tuple[str, ...]
    environments: tuple[str, ...]
    platforms: tuple[str, ...]
    within_platform: bool
    compatibility: Literal["unknown"] = "unknown"


class Selection(Model):
    """Filters used to produce this snapshot, independent of any viewer filters."""

    environment: str | None
    platform: str | None


class Snapshot(Model):
    name: str
    selection: Selection
    manifest: str
    manifest_sha256: str
    lock_sha256: str
    lock_version: int
    environments: tuple[Environment, ...]
    platforms: tuple[str, ...]
    packages: dict[str, Package]
    resolutions: tuple[Resolution, ...]
    divergence: tuple[Divergence, ...]
    limitations: tuple[str, ...] = ()


class Change(Model):
    name: str
    environment: str
    platform: str
    before: str | None
    after: str | None
    direct: bool
    kinds: tuple[str, ...]


class ManifestChange(Model):
    before: Declaration | None
    after: Declaration | None
    environments: tuple[str, ...]
    platforms: tuple[str, ...]


class EnvironmentChange(Model):
    name: str
    before: Environment | None
    after: Environment | None
    kinds: tuple[str, ...]


class VirtualChange(Model):
    environment: str
    platform: str
    before: tuple[str, ...]
    after: tuple[str, ...]


class Summary(Model):
    direct_changes: int
    resolved_changes: int
    affected_environments: tuple[str, ...]
    affected_platforms: tuple[str, ...]


class Comparison(Model):
    base: str
    manifest: tuple[ManifestChange, ...]
    resolved: tuple[Change, ...]
    environments: tuple[EnvironmentChange, ...]
    virtual_packages: tuple[VirtualChange, ...]
    summary: Summary
    attribution: Literal["observed_only"] = "observed_only"


class Solver(Model):
    status: Status = "not_run"
    version: str | None = None
    request: str | None = None
    feature: str | None = None
    diagnostics: tuple[str, ...] = ()
    attempted_manifest_sha256: str | None = None
    runtime_verified: Literal[False] = False


class Report(Model):
    schema_version: Literal[1] = 1
    tool_version: str = __version__
    kind: Literal["inspect", "diff", "simulate"] = "inspect"
    snapshot: Snapshot
    before: Snapshot | None = None
    diff: Comparison | None = None
    solver: Solver = Field(default_factory=Solver)
    limitations: tuple[str, ...] = ()
