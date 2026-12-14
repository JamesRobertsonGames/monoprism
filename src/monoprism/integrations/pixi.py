"""The only interface to the resolver. Never call install, run, or workspace tasks."""

import json
import os
import re
from pathlib import Path

from ..models import Solver, Status
from ..safety import PrismError, clean
from .process import run

TESTED_PIXI = "0.86.0"


def classify(stderr: str) -> Status:
    """Pixi has JSON changes but no stable error enum. Prefer uncertainty to false conflicts."""
    text = " ".join(stderr.lower().replace("│", " ").split())
    if any(
        word in text
        for word in (
            "offline mode",
            "not available locally",
            "network",
            "error sending request",
            "failed to download",
            "failed to fetch",
            "connection",
            "dns error",
            "certificate",
            "http status",
            "error downloading",
            "failed to load repodata",
            "failed to get repodata",
            "failed to query",
        )
    ):
        return "network_error"
    if "timed out" in text or "timeout" in text:
        return "timeout"
    if any(
        t in text
        for t in ("conflicts with", "are incompatible", "conflicting requirements", "unsatisfiable")
    ):
        return "unsatisfiable"
    if any(
        t in text
        for t in (
            "no candidates were found",
            "not found in any",
            "no matching",
            "not available for",
            "not found in the available",
        )
    ):
        return "unavailable"
    if "cannot solve the request" in text and "no viable options" in text:
        return "unsatisfiable"
    return "error"


def diagnostics(stderr: str) -> tuple[str, ...]:
    # Keep both the target context and the solver's terminal conflict chain.
    lines = [line for raw in stderr.splitlines() if (line := clean(raw).strip(" │"))]
    if len(lines) > 80:
        lines = [*lines[:15], "… output shortened …", *lines[-64:]]
    return tuple(lines) or ("Pixi exited without diagnostics.",)


async def resolve(
    directory: Path, request: str, feature: str, timeout: float, *, offline: bool = False
) -> Solver:
    env = {
        "PIXI_NO_TELEMETRY": "1",
        "DO_NOT_TRACK": "1",
        "PIXI_HOME": str(directory / ".home"),
        "PIXI_NO_PROGRESS": "true",
        "COLUMNS": "160",
    }
    version = None

    def outcome(status: Status, *messages: str) -> Solver:
        return Solver(
            status=status, version=version, request=request, feature=feature, diagnostics=messages
        )

    try:
        info = await run(["pixi", "--version"], directory, timeout=min(timeout, 10), env=env)
        match = re.fullmatch(rb"pixi (\d+\.\d+\.\d+)\s*", info.stdout)
        if info.code or not match:
            return outcome("unsupported", "Cannot identify Pixi. Use Pixi " + TESTED_PIXI + ".")
        version = match[1].decode()
        if version != TESTED_PIXI:
            return outcome(
                "unsupported", f"Use Pixi {TESTED_PIXI} for verified simulation semantics."
            )
        auth = directory / "auth.json"
        auth.write_text("{}", encoding="utf8")
        cmd = [
            "pixi",
            "lock",
            "--no-install",
            "--no-config",
            "--json",
            "--color",
            "never",
            "--auth-file",
            os.fspath(auth),
            "--manifest-path",
            "pixi.toml",
        ]
        if offline:
            cmd.append("--offline")
        result = await run(cmd, directory, timeout=timeout, limit=32 * 1024**2, env=env)
    except FileNotFoundError:
        return outcome("missing_pixi", f"Pixi is missing. Put pixi {TESTED_PIXI} on PATH.")
    except TimeoutError:
        return outcome("timeout", f"Pixi exceeded the {timeout:g}s timeout. Retry with --timeout.")
    except (OSError, PrismError):
        return outcome("error", "Pixi could not run or exceeded the local resource limits.")
    if result.code:
        error = result.stderr.decode("utf8", "replace")
        return outcome(classify(error), *diagnostics(error))
    try:
        output = json.loads(result.stdout)
        if (
            not isinstance(output, dict)
            or output.get("version") != 1
            or not isinstance(output.get("environment"), dict)
        ):
            raise ValueError
    except (ValueError, RecursionError):
        return outcome(
            "error", "Pixi returned an unrecognized lock JSON format. No result accepted."
        )
    return outcome("solved")
