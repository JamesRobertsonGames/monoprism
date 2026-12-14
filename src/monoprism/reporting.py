"""Terminal and file output. Keep JSON free of presentation and progress messages."""

import os
from pathlib import Path

from rich.console import Console
from rich.table import Table
from rich.text import Text

from .models import Package, Report, Status
from .safety import PrismError, check_path

EXIT_CODES: dict[Status, int] = {
    "solved": 0,
    "not_run": 0,
    "unsupported": 2,
    "unsatisfiable": 3,
    "unavailable": 3,
    "network_error": 4,
    "timeout": 4,
    "missing_pixi": 4,
    "error": 4,
}


def save(path: Path, report: Report) -> None:
    """Create a new JSON file exclusively. Never truncate an input or follow a symlink."""
    check_path(path.absolute())
    if path.suffix.lower() != ".json":
        raise PrismError("Choose a new .json file for --output.")
    try:
        flags = (
            os.O_WRONLY
            | os.O_CREAT
            | os.O_EXCL
            | getattr(os, "O_BINARY", 0)
            | getattr(os, "O_NOFOLLOW", 0)
        )
        with os.fdopen(os.open(path, flags, 0o600), "wb") as stream:
            stream.write(report.model_dump_json().encode() + b"\n")
    except FileExistsError:
        raise PrismError("Output already exists. Choose a new .json path.") from None
    except OSError:
        raise PrismError(
            "Cannot create the JSON file. Check its parent directory and permissions."
        ) from None


def _count(count: int, noun: str) -> str:
    return f"{count:,} {noun}" + ("" if count == 1 else "s")


def _record(package: Package | None, kinds: tuple[str, ...], verbose: bool) -> str:
    """Show enough detail to distinguish a version-preserving change."""
    if package is None:
        return "—"
    parts = [package.version or "unknown"]
    if package.build and (
        verbose or ("build" in kinds and not {"upgrade", "downgrade"} & set(kinds))
    ):
        parts.append(package.build)
    if verbose or "channel" in kinds:
        parts.append(package.channel or "unknown channel")
    if verbose or "source" in kinds:
        parts.append(f"{package.ecosystem} {package.source}")
    if "hash" in kinds:
        parts.append((package.sha256 or "unknown hash")[:12])
    if "artifact" in kinds:
        parts.append(package.artifact[:12])
    if "subdir" in kinds:
        parts.append(package.subdir or "unknown target")
    return "\n".join(parts)


def render(report: Report, *, verbose: bool = False) -> None:
    console = Console(markup=False, highlight=False)
    s = report.snapshot
    title = Text("◭  Monoprism", style="bold bright_cyan")
    title.append("  /  " + s.name, style="bold")
    title.append("    pixi.lock v" + str(s.lock_version), style="dim")
    console.print(title)
    console.print(
        "  ·  ".join(
            (
                _count(len(s.environments), "environment"),
                _count(len(s.platforms), "platform"),
                _count(len(s.packages), "record"),
            )
        )
    )
    selected = [x for x in (s.selection.environment, s.selection.platform) if x]
    if selected:
        console.print("Filtered report  " + " · ".join(selected), style="bold yellow")
        if report.kind == "simulate":
            console.print(
                "Filters limit the report. Pixi resolves the complete workspace.", style="dim"
            )
    solver = report.solver
    if solver.status != "not_run":
        console.print(
            f"{solver.request}  ·  {solver.feature or 'workspace'}  ·  {solver.status.replace('_', ' ')}",
            style="green" if solver.status == "solved" else "yellow",
        )
        for line in solver.diagnostics if verbose else solver.diagnostics[-7:]:
            console.print(line)
    if diff := report.diff:
        summary = diff.summary
        if report.kind == "diff":
            console.print(f"Git {diff.base[:12]} → working tree", style="cyan")
        console.print(
            _count(summary.direct_changes, "direct change")
            + "  ·  "
            + _count(summary.resolved_changes, "resolved change"),
            style="bold",
        )
        console.print(
            "Affected environments  " + (", ".join(summary.affected_environments) or "none")
        )
        console.print("Affected platforms     " + (", ".join(summary.affected_platforms) or "none"))
        for d in diff.manifest:
            item = d.after or d.before
            if item:
                console.print(
                    f"  {item.feature} / {item.name}  {d.before.spec if d.before else '—'} → {d.after.spec if d.after else '—'}"
                )
        for change_env in diff.environments:
            console.print(f"  {change_env.name}  {', '.join(change_env.kinds)}")
        if report.before and diff.resolved:
            rows = Table(box=None, padding=(0, 1), header_style="bold cyan")
            for field in ("Package", "Environment", "Platform", "Before", "After", "Change"):
                rows.add_column(field, overflow="fold")
            prioritized = sorted(diff.resolved, key=lambda c: not c.direct)
            for change in prioritized if verbose else prioritized[:8]:
                a = report.before.packages[change.before] if change.before else None
                b = s.packages[change.after] if change.after else None
                rows.add_row(
                    change.name,
                    change.environment,
                    change.platform,
                    _record(a, change.kinds, verbose),
                    _record(b, change.kinds, verbose),
                    ", ".join(change.kinds),
                )
            console.print(rows)
            if not verbose and len(prioritized) > 8:
                console.print(
                    f"  + {len(prioritized) - 8} records. Use --verbose or --json for the full report.",
                    style="dim",
                )
    elif report.kind == "inspect":
        rows = Table(box=None, padding=(0, 1), header_style="bold cyan")
        for field in ("Environment", "Solve group", "Platforms", "Direct", "Members"):
            rows.add_column(field)
        for env in s.environments:
            scopes = [t for t in s.resolutions if t.environment == env.name]
            direct = {
                (r.name, r.ecosystem)
                for scope in scopes
                for r in scope.roots
                if not r.constraint_only
            }
            rows.add_row(
                env.name,
                env.solve_group or "—",
                ", ".join(env.platforms),
                str(len(direct)),
                str(sum(len(t.records) for t in scopes)),
            )
        console.print(rows)
        divergent = sorted(
            (d for d in s.divergence if len(d.versions) > 1),
            key=lambda d: (-len(d.versions), d.name),
        )
        console.print(_count(len(divergent), "package") + " with multiple versions", style="yellow")
        for observation in divergent if verbose else divergent[:4]:
            console.print(f"  {observation.name}  {', '.join(observation.versions)}")
    for note in (*report.limitations, *s.limitations):
        console.print(note, style="dim")
