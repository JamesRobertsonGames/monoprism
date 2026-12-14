"""Command-line entry points. All analysis paths produce the same v1 report."""

import asyncio
import json
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Annotated

import typer
from rich.console import Console
from typer.exceptions import TyperException

from . import __version__
from .analysis.compare import compare
from .analysis.workspace import inspect
from .integrations.git import revision_files
from .manifest import discover, read_workspace
from .models import Report
from .reporting import EXIT_CODES, render, save
from .safety import PrismError
from .simulation import simulate
from .viewer import STATIC, Workspace, demo_report, serve

app = typer.Typer(
    name="monoprism",
    help="See what changes before you ship. Inspect a Pixi workspace or explore a recorded solve.",
    no_args_is_help=False,
    add_completion=False,
    pretty_exceptions_show_locals=False,
)
Manifest = Annotated[
    Path | None,
    typer.Option(
        "--manifest-path", "-m", help="Workspace directory, pixi.toml or Pixi pyproject.toml."
    ),
]
Environment = Annotated[
    str | None, typer.Option("--environment", "-e", help="Limit the report to one environment.")
]
Platform = Annotated[
    str | None, typer.Option("--platform", "-p", help="Limit the report to one platform.")
]
Machine = Annotated[bool, typer.Option("--json", help="Write only v1 JSON to stdout and exit.")]
Output = Annotated[
    Path | None, typer.Option("--output", "-o", help="Save to a new JSON file and exit.")
]
Plain = Annotated[
    bool,
    typer.Option(
        "--no-browser",
        help="Print the summary without opening a browser. Demo still serves locally.",
    ),
]
Verbose = Annotated[
    bool, typer.Option("--verbose", "-v", help="Include the full change list and diagnostics.")
]
Listen = Annotated[bool, typer.Option("--serve", help="Serve on loopback even with --no-browser.")]


@dataclass(frozen=True)
class Options:
    manifest: Path | None = None
    env: str | None = None
    platform: str | None = None
    machine: bool = False
    output: Path | None = None
    plain: bool = False
    verbose: bool = False
    listen: bool = False


def _version(value: bool) -> None:
    if value:
        typer.echo(f"monoprism {__version__}")
        raise typer.Exit()


@app.callback(invoke_without_command=True)
def root(
    ctx: typer.Context,
    manifest_path: Manifest = None,
    environment: Environment = None,
    platform: Platform = None,
    machine: Machine = False,
    output: Output = None,
    no_browser: Plain = False,
    verbose: Verbose = False,
    listen: Listen = False,
    version: Annotated[
        bool,
        typer.Option(
            "--version", callback=_version, is_eager=True, help="Print the installed version."
        ),
    ] = False,
) -> None:
    """With no subcommand, inspect the nearest workspace and open the local explorer."""
    ctx.obj = Options(
        manifest_path, environment, platform, machine, output, no_browser, verbose, listen
    )
    if ctx.invoked_subcommand is None:
        _execute(ctx)


def _execute(
    ctx: typer.Context,
    local: Options = Options(),
    *,
    revision: str | None = None,
    request: str | None = None,
    feature: str | None = None,
    timeout: int = 120,
    offline: bool = False,
    demo: bool = False,
) -> None:
    shared: Options = ctx.obj
    machine = local.machine or shared.machine
    output = local.output or shared.output
    plain = local.plain or shared.plain
    env = local.env or shared.env
    platform = local.platform or shared.platform
    try:
        if demo:
            if env or platform or shared.manifest:
                raise PrismError(
                    "Demo is precomputed. Use the viewer controls or inspect a workspace to filter it."
                )
            report = demo_report()
            path = STATIC / "resonance" / "pixi.toml"
        else:
            path = discover(local.manifest or shared.manifest)
            if revision is not None:
                oid, prior = asyncio.run(revision_files(path, revision))
                report = compare(
                    inspect(prior, environment=env, platform=platform, allow_empty=True),
                    inspect(
                        read_workspace(path), environment=env, platform=platform, allow_empty=True
                    ),
                    base=oid,
                )
            elif request is not None:
                report = asyncio.run(
                    simulate(
                        path,
                        request,
                        feature=feature,
                        environment=env,
                        platform=platform,
                        timeout=timeout,
                        offline=offline,
                    )
                )
            else:
                report = Report(
                    snapshot=inspect(read_workspace(path), environment=env, platform=platform)
                )
        if output:
            save(output, report)
        if machine:
            typer.echo(report.model_dump_json())
        else:
            render(report, verbose=local.verbose or shared.verbose)
            if output:
                typer.echo("Saved the JSON report.")
            elif (
                demo
                or local.listen
                or shared.listen
                or (not plain and EXIT_CODES[report.solver.status] in (0, 3))
            ):
                bound = (
                    None
                    if revision is not None
                    else Workspace(path, report.before or report.snapshot, timeout, offline)
                )
                serve(None if demo else report, launch=not plain, bound=bound)
        raise typer.Exit(EXIT_CODES[report.solver.status])
    except (PrismError, OSError) as exc:
        message = (
            str(exc)
            if isinstance(exc, PrismError)
            else "Local I/O failed. Check permissions or use --no-browser."
        )
        if machine:
            typer.echo(json.dumps({"schema_version": 1, "error": message}))
        else:
            Console(stderr=True, markup=False).print("Monoprism · " + message, style="bold red")
        raise typer.Exit(2) from None


@app.command("inspect")
def inspect_command(
    ctx: typer.Context,
    manifest_path: Manifest = None,
    environment: Environment = None,
    platform: Platform = None,
    machine: Machine = False,
    output: Output = None,
    no_browser: Plain = False,
    verbose: Verbose = False,
    listen: Listen = False,
) -> None:
    """Read manifest and lock records offline. No Pixi installation required."""
    _execute(
        ctx,
        Options(manifest_path, environment, platform, machine, output, no_browser, verbose, listen),
    )


@app.command("diff")
def diff_command(
    ctx: typer.Context,
    revision: Annotated[
        str, typer.Argument(help="Commit, branch or tag to compare with the working files.")
    ],
    manifest_path: Manifest = None,
    environment: Environment = None,
    platform: Platform = None,
    machine: Machine = False,
    output: Output = None,
    no_browser: Plain = False,
    verbose: Verbose = False,
    listen: Listen = False,
) -> None:
    """Compare Git blobs against the current files, including uncommitted edits."""
    _execute(
        ctx,
        Options(manifest_path, environment, platform, machine, output, no_browser, verbose, listen),
        revision=revision,
    )


@app.command("simulate")
def simulate_command(
    ctx: typer.Context,
    request: Annotated[str, typer.Argument(help='Conda expression such as "numpy>=2".')],
    feature: Annotated[
        str | None,
        typer.Option("--feature", "-f", help="Feature containing the declaration to replace."),
    ] = None,
    timeout: Annotated[
        int, typer.Option(min=1, max=3600, help="Maximum solve time in seconds.")
    ] = 120,
    offline: Annotated[
        bool, typer.Option("--offline", help="Only use data available in the Pixi cache.")
    ] = False,
    manifest_path: Manifest = None,
    environment: Environment = None,
    platform: Platform = None,
    machine: Machine = False,
    output: Output = None,
    no_browser: Plain = False,
    verbose: Verbose = False,
    listen: Listen = False,
) -> None:
    """Change one direct dependency in a temporary copy. Pixi locks the complete workspace."""
    _execute(
        ctx,
        Options(manifest_path, environment, platform, machine, output, no_browser, verbose, listen),
        request=request,
        feature=feature,
        timeout=timeout,
        offline=offline,
    )


@app.command("demo")
def demo_command(
    ctx: typer.Context,
    machine: Machine = False,
    output: Output = None,
    no_browser: Plain = False,
    verbose: Verbose = False,
) -> None:
    """Explore Resonance offline. With --json or --output, return its baseline."""
    _execute(
        ctx, Options(machine=machine, output=output, plain=no_browser, verbose=verbose), demo=True
    )


def main() -> None:
    """Use Typer's normal human errors except when machine output was requested."""
    if "--json" not in sys.argv[1:]:
        app()
        return
    try:
        code = app(standalone_mode=False)
    except TyperException as exc:
        typer.echo(
            json.dumps({"schema_version": 1, "error": "Invalid arguments. Use --help for syntax."})
        )
        raise SystemExit(exc.exit_code) from None
    raise SystemExit(code or 0)
