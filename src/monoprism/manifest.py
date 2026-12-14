"""Discover workspace files and expand declarations in their feature and target context."""

import json
import tomllib
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from packaging.requirements import InvalidRequirement, Requirement
from packaging.utils import canonicalize_name

from .models import Declaration, Ecosystem
from .safety import LOCK_LIMIT, PrismError, channel_name, check_path, clean, label, read_file

type Table = dict[str, Any]


@dataclass(frozen=True)
class Files:
    filename: str
    manifest: bytes
    lock: bytes


@dataclass(frozen=True)
class Definition:
    features: tuple[str, ...]
    group: str | None
    platforms: tuple[str, ...]
    channels: tuple[str, ...]
    declarations: tuple[Declaration, ...]


@dataclass(frozen=True)
class Manifest:
    name: str
    environments: dict[str, Definition]
    limitations: tuple[str, ...]


def discover(path: Path | None = None) -> Path:
    """Search parents only when no explicit path is supplied."""
    start = (path or Path.cwd()).absolute()
    check_path(start)
    if start.name in ("pixi.toml", "pyproject.toml") and not start.is_dir():
        return start
    for directory in [start] if path else [start, *start.parents]:
        native = directory / "pixi.toml"
        project = directory / "pyproject.toml"
        if native.exists():
            check_path(native)
            return native
        if project.exists() and "pixi" in table(parse_toml(read_file(project)).get("tool", {})):
            return project
    raise PrismError(
        "No Pixi workspace found. Use --manifest-path with pixi.toml or a Pixi pyproject.toml."
    )


def read_workspace(path: Path) -> Files:
    if path.name not in ("pixi.toml", "pyproject.toml"):
        raise PrismError("Expected pixi.toml or pyproject.toml.")
    return Files(path.name, read_file(path), read_file(path.with_name("pixi.lock"), LOCK_LIMIT))


def parse_toml(data: bytes) -> Table:
    try:
        return tomllib.loads(data.decode("utf-8-sig"))
    except (ValueError, RecursionError):
        raise PrismError("Malformed TOML. Check syntax and UTF-8 encoding.") from None


def table(value: Any) -> Table:
    if not isinstance(value, dict):
        raise PrismError("Expected a TOML table in the Pixi manifest.")
    return value


def array(value: Any) -> list[Any]:
    if not isinstance(value, list):
        raise PrismError("Expected an array in the Pixi manifest.")
    return value


def _platforms(raw: Any) -> tuple[str, ...]:
    if isinstance(raw, dict):
        return tuple(label(k, "platform") for k in raw)
    return tuple(label(v.get("name") if isinstance(v, dict) else v, "platform") for v in array(raw))


def _channels(raw: Any) -> list[str]:
    result = []
    for item in array(raw):
        value = item.get("channel") if isinstance(item, dict) else item
        if not isinstance(value, str):
            raise PrismError("Invalid channel entry.")
        result.append(channel_name(value))
    return result


def _spec(value: Any) -> str:
    if isinstance(value, str):
        return clean(value)
    spec = table(value)
    if any(k in spec for k in ("path", "url", "git")):
        return "source dependency (location withheld)"
    safe: dict[str, Any] = {}
    for key in ("version", "build", "build-number", "subdir", "extras", "workspace", "markers"):
        if key in spec:
            v = spec[key]
            safe[key] = [clean(str(s)) for s in v] if isinstance(v, list) else clean(str(v))
    if "channel" in spec:
        safe["channel"] = channel_name(str(spec["channel"]))
    if set(safe) == {"version"}:
        return str(safe["version"])
    return json.dumps(safe, sort_keys=True, ensure_ascii=False) if safe else "unknown specification"


def _pep508(value: Any, feature: str, section: str) -> Declaration:
    try:
        req = Requirement(str(value))
    except InvalidRequirement:
        raise PrismError("Invalid PEP 508 requirement in pyproject.toml.") from None
    return Declaration(
        name=canonicalize_name(req.name),
        ecosystem="pypi",
        feature=feature,
        section=section,
        spec=clean(str(req)) if not req.url else "source dependency (location withheld)",
    )


def _project_declarations(doc: Table, feature: str, notes: set[str]) -> list[Declaration]:
    project = table(doc.get("project", {}))
    result = []
    if feature == "default":
        if py := project.get("requires-python"):
            result.append(
                Declaration(
                    name="python",
                    ecosystem="conda",
                    feature=feature,
                    section="project.requires-python",
                    spec=clean(str(py)),
                )
            )
        for req in array(project.get("dependencies", [])):
            result.append(_pep508(req, feature, "project.dependencies"))
    else:
        for req in array(table(project.get("optional-dependencies", {})).get(feature, [])):
            result.append(_pep508(req, feature, "project.optional-dependencies"))
        for dep in array(table(doc.get("dependency-groups", {})).get(feature, [])):
            if isinstance(dep, dict):
                notes.add(
                    "Nested pyproject dependency groups are not expanded. Inspect the lock for membership."
                )
            else:
                result.append(_pep508(dep, feature, "dependency-groups"))
    return result


def _declarations(
    block: Table, feature: str, workspace: Table, notes: set[str]
) -> list[Declaration]:
    result = []
    sections = (
        "dependencies",
        "host-dependencies",
        "build-dependencies",
        "pypi-dependencies",
        "constraints",
        "pypi-constraints",
    )
    targets = [
        (None, block),
        *[(label(k, "selector"), table(v)) for k, v in table(block.get("target", {})).items()],
    ]
    for selector, target in targets:
        for section in sections:
            ecosystem: Ecosystem = "pypi" if section.startswith("pypi") else "conda"
            for name, spec in table(target.get(section, {})).items():
                name = label(name, "package name")
                if isinstance(spec, dict) and spec.get("workspace") is True:
                    inherited = table(workspace.get(section, {})).get(name)
                    if inherited is not None and len(spec) == 1:
                        spec = inherited
                    else:
                        notes.add("Some inherited specifications could not be expanded.")
                if isinstance(spec, dict) and spec.keys() - {
                    "version",
                    "build",
                    "build-number",
                    "subdir",
                    "channel",
                    "extras",
                    "workspace",
                    "markers",
                    "path",
                    "url",
                    "git",
                }:
                    notes.add(
                        "Advanced specification fields are not evaluated. Verify the manifest with Pixi."
                    )
                result.append(
                    Declaration(
                        name=canonicalize_name(name) if ecosystem == "pypi" else name.lower(),
                        ecosystem=ecosystem,
                        feature=feature,
                        section=section,
                        selector=selector,
                        spec=_spec(spec),
                        constraint_only=section.endswith("constraints"),
                    )
                )
        if any(
            k in target
            for k in ("dev-dependencies", "dependency-overrides", "pypi-dependency-overrides")
        ):
            notes.add("Development sources and dependency overrides may require manual review.")
    return result


def parse_manifest(files: Files) -> Manifest:
    doc = parse_toml(files.manifest)
    is_project = files.filename == "pyproject.toml"
    data = table(table(doc.get("tool", {})).get("pixi", {})) if is_project else doc
    workspace = table(data.get("workspace", data.get("project", {})))
    if not workspace:
        raise PrismError("Missing Pixi [workspace] or [tool.pixi.workspace] table.")
    name = workspace.get("name", table(doc.get("project", {})).get("name"))
    notes: set[str] = set()
    if not name:
        notes.add("The workspace has no declared name.")
    platforms = _platforms(workspace.get("platforms", []))
    features = table(data.get("feature", {}))
    envs: dict[str, Definition] = {}
    raw_envs = table(data.get("environments", {}))
    if "default" not in raw_envs:
        raw_envs = {**raw_envs, "default": []}
    for env, raw in raw_envs.items():
        env = label(env, "environment")
        config = {"features": raw} if isinstance(raw, list) else table(raw)
        enabled = [label(item, "feature") for item in array(config.get("features", []))]
        if not isinstance(config.get("no-default-feature", False), bool):
            raise PrismError("no-default-feature must be a boolean.")
        if not config.get("no-default-feature") and "default" not in enabled:
            enabled.insert(0, "default")
        declarations: list[Declaration] = []
        channels = _channels(workspace.get("channels", []))
        supported: tuple[str, ...] | None = None
        for feature in [*enabled, f"environment:{env}"]:
            if feature.startswith("environment:"):
                block = config
                if "platforms" not in config:
                    block_platforms = None
                else:
                    block_platforms = _platforms(config["platforms"])
            else:
                if feature != "default" and feature not in features and not is_project:
                    raise PrismError(f"Environment {env} refers to undefined feature {feature}.")
                block = data if feature == "default" else table(features.get(feature, {}))
                block_platforms = (
                    _platforms(block["platforms"]) if "platforms" in block else platforms
                )
                if is_project:
                    declarations.extend(_project_declarations(doc, feature, notes))
            if block_platforms is not None:
                supported = (
                    block_platforms
                    if supported is None
                    else tuple(p for p in supported if p in block_platforms)
                )
            declarations.extend(_declarations(block, feature, workspace, notes))
            channels.extend(_channels(block.get("channels", [])))
        envs[env] = Definition(
            tuple(enabled),
            label(config["solve-group"], "solve group") if "solve-group" in config else None,
            platforms if supported is None else supported,
            tuple(dict.fromkeys(channels)),
            tuple(declarations),
        )
    return Manifest(label(name or "unnamed", "workspace name"), envs, tuple(sorted(notes)))


def applicable(definition: Definition, platform: str, subdir: str) -> list[Declaration]:
    """More specific targets override general requirements within one feature only."""
    selectors: list[str | None] = [None]
    os_name = subdir.split("-", 1)[0]
    if os_name in ("linux", "osx"):
        selectors.append("unix")
    selectors.extend([os_name, subdir, platform])
    chosen: dict[tuple[str, str, str], list[Declaration]] = {}
    for selector in dict.fromkeys(selectors):
        for decl in definition.declarations:
            if decl.selector != selector:
                continue
            key = decl.feature, decl.section, decl.name
            if key in chosen and chosen[key][0].selector == selector:
                chosen[key].append(decl)
            else:
                chosen[key] = [decl]
    return [item for group in chosen.values() for item in group]
