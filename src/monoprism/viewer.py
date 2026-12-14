"""Serve fixed assets and optional workspace-bound solves over an unguessable loopback URL."""

import asyncio
import contextlib
import gzip
import json
import secrets
import threading
import webbrowser
from dataclasses import dataclass
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import ClassVar

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from .alignment import Alignment, Policy, align
from .models import Report, Snapshot
from .safety import PrismError
from .simulation import simulate

STATIC = Path(__file__).parent / "static"
TYPES = {
    ".html": "text/html; charset=utf-8",
    ".js": "text/javascript; charset=utf-8",
    ".css": "text/css",
    ".svg": "image/svg+xml",
    ".woff2": "font/woff2",
    ".gz": "application/gzip",
    ".json": "application/json",
}


def demo_report() -> Report:
    try:
        return Report.model_validate_json(
            gzip.decompress((STATIC / "data" / "baseline.json.gz").read_bytes())
        )
    except (OSError, ValueError):
        raise PrismError(
            "Demo data missing or invalid. Build the frontend with npm run build."
        ) from None


def assets(report: Report | None) -> dict[str, bytes]:
    if not (STATIC / "index.html").is_file():
        raise PrismError(
            "Viewer assets missing. Build frontend/ with npm run build or use --no-browser."
        )
    files = {
        "index.html": (STATIC / "index.html").read_bytes(),
        "prism.svg": (STATIC / "prism.svg").read_bytes(),
    }
    for path in (STATIC / "assets").iterdir():
        if path.is_file() and path.suffix in TYPES:
            files["assets/" + path.name] = path.read_bytes()
    if report is None:
        for path in (STATIC / "data").iterdir():
            if path.is_file() and path.suffix in (".json", ".gz"):
                files["data/" + path.name] = path.read_bytes()
    else:
        files["data/report.json"] = report.model_dump_json().encode()
        files["data/catalog.json"] = json.dumps(
            {
                "mode": "local",
                "generated_at": None,
                "solver_version": report.solver.version,
                "recordings": [
                    {
                        "id": "local",
                        "title": report.kind,
                        "file": "report.json",
                        "feature": report.solver.feature,
                        "request": report.solver.request,
                        "status": report.solver.status,
                        "changes": report.diff.summary.resolved_changes if report.diff else 0,
                    }
                ],
            }
        ).encode()
    return files


class Proposal(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    feature: str = Field(
        min_length=1, max_length=200, pattern=r"^(environment:)?[a-zA-Z0-9_][a-zA-Z0-9._-]*$"
    )
    requests: list[str] = Field(min_length=1, max_length=8)


@dataclass(frozen=True)
class Workspace:
    path: Path
    baseline: Snapshot
    timeout: int = 120
    offline: bool = False

    async def solve(self, proposal: Proposal) -> Report:
        selection = self.baseline.selection
        return await simulate(
            self.path,
            proposal.requests[0],
            additional=tuple(proposal.requests[1:]),
            feature=proposal.feature,
            baseline=self.baseline,
            environment=selection.environment,
            platform=selection.platform,
            timeout=self.timeout,
            offline=self.offline,
        )


class Handler(BaseHTTPRequestHandler):
    server: ThreadingHTTPServer
    files: ClassVar[dict[str, bytes]]
    prefix: ClassVar[str]

    workspace: ClassVar[Workspace | None]
    busy: ClassVar[threading.Lock]
    timeout = 10

    def allowed(self) -> bool:
        host = f"127.0.0.1:{self.server.server_port}"
        return not (
            self.headers.get("Host") != host
            or self.headers.get("Origin", "http://" + host) != "http://" + host
            or self.headers.get("Sec-Fetch-Site", "none") not in ("none", "same-origin")
            or not self.path.startswith(self.prefix)
        )

    def do_POST(self) -> None:
        host = f"http://127.0.0.1:{self.server.server_port}"
        alignment = self.path == self.prefix + "align"
        if not self.workspace or (not alignment and self.path != self.prefix + "solve"):
            self.send_error(404)
            return
        if (
            not self.allowed()
            or self.headers.get("Origin") != host
            or self.headers.get("X-Prism") != "solve"
        ):
            self.send_error(403)
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if (
                not 0 < length <= 4096
                or self.headers.get("Content-Type") != "application/json"
                or self.headers.get("Transfer-Encoding")
            ):
                raise ValueError
            data = self.rfile.read(length)
            proposal = (
                Policy.model_validate_json(data)
                if alignment
                else Proposal.model_validate_json(data)
            )
        except (ValueError, ValidationError):
            self.send_error(400)
            return
        if not self.busy.acquire(blocking=False):
            self.send_error(409)
            return
        try:
            report: Report | Alignment
            if isinstance(proposal, Policy):
                w = self.workspace
                report = asyncio.run(align(w.path, w.baseline, proposal, w.timeout, w.offline))
            else:
                report = asyncio.run(self.workspace.solve(proposal))
            self.respond("report.json", report.model_dump_json().encode())
        except PrismError as exc:
            self.respond("error.json", json.dumps({"error": str(exc)}).encode(), 422)
        except (OSError, ValueError):
            self.send_error(500)
        finally:
            self.busy.release()

    def do_GET(self) -> None:
        if not self.allowed():
            self.send_error(403)
            return
        name = self.path[len(self.prefix) :] or "index.html"
        data = self.files.get(name)
        if data is None:
            self.send_error(404)
            return
        self.respond(name, data)

    def respond(self, name: str, data: bytes, status: int = 200) -> None:
        self.send_response(status)
        self.send_header("Content-Type", TYPES[Path(name).suffix])
        self.send_header("Content-Length", str(len(data)))
        self.send_header(
            "Content-Security-Policy",
            "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
        )
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Cross-Origin-Resource-Policy", "same-origin")
        self.send_header("Referrer-Policy", "no-referrer")
        self.end_headers()
        with contextlib.suppress(BrokenPipeError, ConnectionResetError):
            self.wfile.write(data)

    def log_message(self, format: str, *args: object) -> None:
        """Keep the capability and untrusted request targets out of logs."""


def server(
    report: Report | None, bound: Workspace | None = None
) -> tuple[ThreadingHTTPServer, str]:
    class Session(Handler):
        workspace = bound
        busy = threading.Lock()
        files = assets(report)
        if bound:
            catalog = json.loads(files["data/catalog.json"])
            files["data/catalog.json"] = json.dumps({**catalog, "live": True}).encode()
        prefix = "/" + secrets.token_urlsafe(24) + "/"

    httpd = ThreadingHTTPServer(("127.0.0.1", 0), Session)
    httpd.daemon_threads = False
    return httpd, f"http://127.0.0.1:{httpd.server_port}{Session.prefix}"


def serve(report: Report | None, *, launch: bool, bound: Workspace | None = None) -> None:
    httpd, url = server(report, bound)
    with httpd:
        print(f"Open {url}\nPress Ctrl+C to stop the local viewer.", flush=True)
        if launch:
            with contextlib.suppress(webbrowser.Error):
                webbrowser.open(url)
        with contextlib.suppress(KeyboardInterrupt):
            httpd.serve_forever()
