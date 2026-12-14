"""Conservative simulation boundary for binary Conda-only workspaces."""

import re
import tempfile
from dataclasses import replace
from pathlib import Path
from typing import Any

import tomlkit
from rattler import CondaLockedBinaryPackage, MatchSpec
from rattler.exceptions import InvalidMatchSpecError

from .analysis.compare import compare
from .analysis.workspace import inspect
from .integrations.pixi import resolve
from .lockfile import parse_lock
from .manifest import Files, parse_toml, read_workspace, table
from .models import Report, Snapshot, Solver
from .safety import PrismError, check_path, digest, label, read_file

_ALLOWED_CHANNELS = {
    "conda-forge",
    "https://conda.anaconda.org/conda-forge",
    "https://conda.anaconda.org/conda-forge/",
}
_UNSAFE = {
    "path",
    "git",
    "url",
    "workspace-path",
    "pypi-dependencies",
    "pypi-options",
    "pypi-constraints",
    "build-backend",
    "package",
    "packages",
    "members",
    "preview",
    "dev-dependencies",
    "activation",
    "pypi-mapping",
    "conda-pypi-map",
    "pypi-dependency-overrides",
    "dependency-overrides",
    "virtual-package-detectors",
    "s3-options",
    "build-variants",
}
_EXPRESSION = re.compile(
    r"[a-zA-Z0-9_][a-zA-Z0-9._-]*(?:==|=|>=|<=|>|<|!=|~=)[a-zA-Z0-9*][a-zA-Z0-9.!*+,<>=_~-]*"
)


def request_spec(request: str) -> tuple[str, str]:
    if len(request) > 200 or not _EXPRESSION.fullmatch(request):
        raise PrismError(
            'Specify a Conda name and version, for example "python=3.13" or "numpy>=2".'
        )
    try:
        spec = MatchSpec(request)
    except InvalidMatchSpecError:
        raise PrismError("Invalid Conda version constraint. Check operators and commas.") from None
    if not spec.version or spec.build or spec.channel or spec.name.normalized.startswith("__"):
        raise PrismError("Only version changes to direct binary Conda dependencies are supported.")
    return spec.name.normalized, spec.version


_BINARY_FIELDS = {
    "version",
    "build",
    "build-number",
    "channel",
    "subdir",
    "workspace",
    "md5",
    "sha256",
    "license",
    "track-features",
}


def _binary_specs(dependencies: Any) -> None:
    # Names like "git" and "tasks" are valid package names. Only inspect the value.
    for spec in table(dependencies).values():
        if isinstance(spec, dict):
            if spec.keys() - _BINARY_FIELDS:
                raise PrismError(
                    "Only binary Conda selectors are supported. Use inspect for source or unknown specifications."
                )
            for field, value in spec.items():
                if field == "channel":
                    if not isinstance(value, str) or value not in _ALLOWED_CHANNELS:
                        raise PrismError("Simulation cannot use a custom channel.")
                else:
                    _preflight(value)
        elif isinstance(spec, str):
            _preflight(spec)
        else:
            raise PrismError("Expected a binary dependency specification.")


def _preflight(value: Any) -> None:
    if isinstance(value, list):
        for child in value:
            _preflight(child)
    elif isinstance(value, dict):
        for key, child in value.items():
            if key in ("feature", "environments", "target"):
                for block in table(child).values():
                    _preflight(block)
                continue
            if key in ("dependencies", "constraints", "host-dependencies", "build-dependencies"):
                _binary_specs(child)
                continue
            if key in _UNSAFE:
                raise PrismError(
                    "Simulation supports binary Conda workspaces without sources, activation, plugins or PyPI. Use inspect for this workspace."
                )
            if key in (
                "tasks",
                "description",
                "authors",
                "license",
                "homepage",
                "repository",
                "documentation",
            ):
                continue
            if key == "channels":
                if not isinstance(child, list) or any(
                    not isinstance(c, str) or c not in _ALLOWED_CHANNELS for c in child
                ):
                    raise PrismError(
                        "Only explicit conda-forge channels are supported for simulation."
                    )
                continue
            if key == "channel" and isinstance(child, str) and child in _ALLOWED_CHANNELS:
                continue
            if key == "channel":
                raise PrismError("Simulation cannot use a custom channel.")
            _preflight(child)
    elif isinstance(value, str) and any(t in value for t in ("::", "/", "\\", "@", "$", "file:")):
        raise PrismError("A workspace locator cannot be reproduced safely. Use inspect.")


def _configuration(manifest: Path) -> bytes | None:
    path = manifest.parent / ".pixi" / "config.toml"
    check_path(path)
    if not path.exists():
        return None
    content = read_file(path)
    allowed = {
        "concurrent-solves",
        "concurrent-downloads",
        "offline",
        "pinning-strategy",
        "tls-root-certs",
    }
    if parse_toml(content).keys() - allowed:
        raise PrismError(
            "Unsupported .pixi/config.toml. Mirrors, auth and custom resolver configuration are not copied."
        )
    return content


def _validate(files: Files) -> None:
    if files.filename != "pixi.toml":
        raise PrismError(
            "Use inspect for pyproject.toml. Simulation currently edits pixi.toml only."
        )
    doc = parse_toml(files.manifest)
    _preflight(doc)
    if not table(doc.get("workspace", doc.get("project", {}))).get("channels"):
        raise PrismError("Declare conda-forge explicitly before simulating.")
    _, lock = parse_lock(files.lock)
    for _, env in lock.environments():
        if any(str(c) not in _ALLOWED_CHANNELS for c in env.channels()):
            raise PrismError("Simulation cannot reproduce private or custom channels.")
        for packages in env.packages_by_platform().values():
            for pkg in packages:
                if not isinstance(pkg, CondaLockedBinaryPackage) or not re.fullmatch(
                    r"https://conda\.anaconda\.org/conda-forge/[a-z0-9-]+/[A-Za-z0-9_+.!-]+\.(?:conda|tar\.bz2)",
                    pkg.location,
                ):
                    raise PrismError(
                        "Simulation accepts conda-forge binary locks only. Use inspect for source or mixed locks."
                    )


def _edit(
    files: Files, snapshot: Snapshot, name: str, spec: str, selected: str | None
) -> tuple[str, bytes]:
    candidates = {
        r.feature
        for s in snapshot.resolutions
        for r in s.roots
        if r.name == name
        and r.ecosystem == "conda"
        and r.section == "dependencies"
        and not r.selector
    }
    if not candidates:
        raise PrismError(
            "Select an existing direct Conda dependency declared outside target tables."
        )
    if selected is None and len(candidates) > 1:
        raise PrismError(
            "Choose one declaration with --feature from " + ", ".join(sorted(candidates)) + "."
        )
    feature = selected or next(iter(candidates))
    if feature not in candidates:
        raise PrismError("That feature does not declare this dependency in the selected scope.")
    doc = tomlkit.parse(files.manifest.decode("utf-8-sig"))
    block: Any = doc
    if feature.startswith("environment:"):
        block = block["environments"][label(feature.split(":", 1)[1])]
    elif feature != "default":
        block = block["feature"][label(feature)]
    deps = block["dependencies"]
    key = next(k for k in deps if k.lower() == name)
    if isinstance(deps[key], str):
        deps[key] = spec
    elif isinstance(deps[key], dict) and not set(deps[key]) - {
        "version",
        "build",
        "build-number",
        "channel",
        "subdir",
    }:
        deps[key]["version"] = spec
    else:
        raise PrismError(
            "Cannot safely replace this dependency specification. Use a plain version or binary selector."
        )
    return feature, tomlkit.dumps(doc).encode()


async def simulate(
    manifest: Path,
    request: str,
    *,
    feature: str | None = None,
    environment: str | None = None,
    platform: str | None = None,
    timeout: float = 120,
    offline: bool = False,
    additional: tuple[str, ...] = (),
    baseline: Snapshot | None = None,
) -> Report:
    """Edit direct dependencies in a single feature, preserving every environment and solve group in the solve."""
    requests = (request, *additional)
    edits = [request_spec(item) for item in requests]
    if len(edits) > 8 or len({name for name, _ in edits}) != len(edits):
        raise PrismError("Choose up to eight distinct dependencies.")
    request = " + ".join(requests)
    return await solve_edits(
        manifest,
        [(feature, name, spec) for name, spec in edits],
        request,
        baseline,
        timeout,
        offline,
        environment,
        platform,
    )


async def solve_edits(
    manifest: Path,
    changes: list[tuple[str | None, str, str]],
    request: str,
    baseline: Snapshot | None,
    timeout: float,
    offline: bool,
    environment: str | None = None,
    platform: str | None = None,
) -> Report:
    """Apply validated declarations in one isolated, whole-workspace solve."""
    feature = changes[0][0]
    files = read_workspace(manifest)
    if baseline and (
        digest(files.manifest) != baseline.manifest_sha256
        or digest(files.lock) != baseline.lock_sha256
    ):
        raise PrismError("Workspace changed. Restart the viewer to load the new baseline.")
    before = inspect(files, environment=environment, platform=platform)
    try:
        _validate(files)
        config = _configuration(manifest)
        edited = files.manifest
        features: set[str] = set()
        for selected, name, spec in changes:
            feature, edited = _edit(
                replace(files, manifest=edited), before, name, spec, selected or feature
            )
            features.add(feature)
        feature = ", ".join(sorted(features))
    except PrismError as exc:
        return Report(
            kind="simulate",
            snapshot=before,
            solver=Solver(
                status="unsupported", request=request, feature=feature, diagnostics=(str(exc),)
            ),
        )
    with tempfile.TemporaryDirectory(prefix="monoprism-") as folder:
        root = Path(folder)
        if config is not None:
            (root / ".pixi").mkdir()
            (root / ".pixi" / "config.toml").write_bytes(config)
        (root / "pixi.toml").write_bytes(edited)
        (root / "pixi.lock").write_bytes(files.lock)
        result = await resolve(root, request, feature, timeout, offline=offline)
        result = result.model_copy(update={"attempted_manifest_sha256": digest(edited)})
        if result.status != "solved":
            return Report(
                kind="simulate",
                snapshot=before,
                solver=result,
                limitations=(
                    "The graph shows the original lock. No complete replacement resolution was obtained.",
                ),
            )
        solved = read_workspace(root / "pixi.toml")
        after = inspect(solved, environment=environment, platform=platform)
        if solved.manifest != edited or any(
            r.status in ("unresolved", "mismatch") and not r.constraint_only
            for target in after.resolutions
            for r in target.roots
        ):
            return Report(
                kind="simulate",
                snapshot=before,
                solver=Solver(
                    status="error",
                    request=request,
                    feature=feature,
                    version=result.version,
                    attempted_manifest_sha256=digest(edited),
                    diagnostics=(
                        "The resulting lock could not be verified against the requested manifest.",
                    ),
                ),
            )
    return compare(before, after, base="Original lock", solver=result)
