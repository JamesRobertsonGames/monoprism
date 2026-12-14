"""Bounded file reads and conservative presentation of untrusted metadata."""

import hashlib
import os
import re
import stat
from pathlib import Path
from urllib.parse import urlsplit


class PrismError(Exception):
    """An actionable, safe-to-print analysis error."""


MANIFEST_LIMIT = 2 * 1024 * 1024
LOCK_LIMIT = 64 * 1024 * 1024
_LABEL = re.compile(r"[A-Za-z0-9_.+-]{1,200}")
_URL = re.compile(r"(?i)(?:[a-z][a-z0-9+.\-]*://|git@)[^\s'\"<>]+")
_PATH = re.compile(r"(?<![\w.])(?:[A-Za-z]:[\\/]|/|~[/\\]|\.\.?[/\\])[^\s,'\"<>]*")
_SECRET = re.compile(
    r"(?i)\b((?:access[-_]?|refresh[-_]?)?token|api[-_]?key|secret|password|authorization|access[-_]?key)[\x22']?\s*[=:]\s*(?:(?:bearer|basic)\s+)?(?:[\x22'][^\x22']*[\x22']|\S+)"
)


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def clean(value: str) -> str:
    """Remove complete locators, including paths, query strings and userinfo."""
    value = value[:4096]
    value = re.sub(r"\x1b\[[0-?]*[ -/]*[@-~]", "", value)
    value = re.sub(r"[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]", " ", value)
    value = _URL.sub("[url]", value)
    value = _SECRET.sub("[redacted]", value)
    value = re.sub(r"(?i)\b(?:bearer|basic)\s+\S+|\S+@[^\s]+", "[redacted]", value)
    return _PATH.sub("[path]", value).strip()[:1000]


def label(value: object, what: str = "name") -> str:
    if not isinstance(value, str) or not _LABEL.fullmatch(value) or value in (".", ".."):
        raise PrismError(f"Invalid {what}. Expected a simple name without paths or URLs.")
    return value


def channel_name(url: str) -> str:
    if _LABEL.fullmatch(url):
        return url
    try:
        parts = urlsplit(url)
        path = re.sub(r"^/t/[^/]+/", "/", parts.path).strip("/")
        if parts.hostname == "conda.anaconda.org" and _LABEL.fullmatch(path):
            return path
        if parts.hostname == "repo.anaconda.com" and path in ("pkgs/main", "pkgs/r", "pkgs/msys2"):
            return path
        if parts.hostname in ("pypi.org", "files.pythonhosted.org"):
            return "pypi.org"
        if parts.scheme in ("http", "https", "s3"):
            # Disambiguate private endpoints without exporting their hostnames or paths.
            return "private-" + digest(f"{parts.hostname}/{path}".encode())[:10]
    except ValueError:
        pass
    return "local-or-unknown"


def check_path(path: Path) -> None:
    if ".." in path.parts or any(p.is_symlink() for p in (path, *path.parents)):
        raise PrismError("Use a real path without symlinks or traversal components.")


def read_file(path: Path, limit: int = MANIFEST_LIMIT) -> bytes:
    check_path(path)
    try:
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_NONBLOCK", 0)
        with os.fdopen(os.open(path, flags | getattr(os, "O_BINARY", 0)), "rb") as stream:
            if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
                raise PrismError("Expected a regular workspace file.")
            data = stream.read(limit + 1)
    except OSError:
        raise PrismError(
            f"Cannot read {path.name}. Check permissions and run pixi lock if needed."
        ) from None
    if len(data) > limit:
        raise PrismError(f"{path.name} exceeds the {limit // 1024**2} MiB input limit.")
    return data
