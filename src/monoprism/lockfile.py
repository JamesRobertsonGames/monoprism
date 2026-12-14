"""Read canonical Pixi locks using rattler, including fields elided from the YAML."""

import json
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.parse import unquote, urlsplit

from packaging.utils import canonicalize_name
from rattler import (
    CondaLockedBinaryPackage,
    CondaLockedPackage,
    LockedPackage,
    LockFile,
    PypiLockedPackage,
)

from .models import Package
from .safety import LOCK_LIMIT, PrismError, channel_name, clean, digest, label

SUPPORTED_LOCKS = (6, 7)
# Evidence from run dependencies, not a claim about the contents of a binary.
RUNTIMES = frozenset(
    {
        "__glibc",
        "libgcc",
        "libgcc-ng",
        "libstdcxx",
        "libstdcxx-ng",
        "libcxx",
        "libgfortran",
        "libgfortran5",
        "libgomp",
        "llvm-openmp",
        "intel-openmp",
        "vc",
        "vc14_runtime",
        "vs2015_runtime",
        "ucrt",
        "cuda-cudart",
        "cuda-version",
        "libblas",
        "liblapack",
        "libcblas",
        "mkl",
    }
)


@dataclass(frozen=True)
class Entry:
    id: str
    record: Package
    requirements: tuple[str, ...]
    provides: tuple[str, ...]
    raw: LockedPackage


def parse_lock(data: bytes) -> tuple[int, LockFile]:
    versions = re.findall(rb"(?m)^version:[ \t]*(\d{1,5})[ \t\r]*(?:#.*)?$", data)
    if len(versions) != 1 or len(data) > LOCK_LIMIT:
        raise PrismError(
            "Malformed or oversized pixi.lock. Generate a canonical lock with pixi lock."
        )
    version = int(versions[0])
    if version not in SUPPORTED_LOCKS:
        raise PrismError(f"Unsupported pixi.lock version {version}. Expected version 6 or 7.")
    # Rattler only accepts a path. A bounded snapshot avoids races with the working tree
    # and lets Git blobs and filesystem inputs use precisely the same code path.
    try:
        with tempfile.TemporaryDirectory(prefix="prism-lock-") as folder:
            path = Path(folder) / "pixi.lock"
            path.write_bytes(data)
            lock = LockFile.from_path(path)
        if not lock.environments():
            raise PrismError("pixi.lock has no environments. Run pixi lock.")
        return version, lock
    except PrismError:
        raise
    except Exception:
        raise PrismError(
            "Rattler could not parse pixi.lock. Check package references and run pixi lock."
        ) from None


def _purls(metadata: str) -> tuple[str, ...]:
    results = []
    for uri in json.loads(metadata).get("purls") or []:
        if uri.startswith("pkg:pypi/"):
            name = re.split(r"[?#@]", uri[9:])[0]
            results.append(canonicalize_name(label(unquote(name))))
    return tuple(sorted(results))


def entry(raw: LockedPackage, platform: str, *, mixed: bool) -> Entry:
    name = label(raw.name, "locked package")
    location = raw.location
    try:
        parts = urlsplit(location)
        # A locator fingerprint distinguishes archives, including otherwise identical builds.
        # Never include credentials, access tokens or query strings in the exported locator.
        path = re.sub(r"^/t/[^/]+/", "/", parts.path)
        artifact = digest(f"{parts.scheme}|{parts.hostname}|{parts.port}|{path}".encode())[:24]
    except ValueError:
        raise PrismError("Invalid package location in pixi.lock.") from None
    provides: tuple[str, ...] = ()
    if isinstance(raw, CondaLockedPackage):
        binary = isinstance(raw, CondaLockedBinaryPackage)
        record = raw.package_record
        if mixed and record:
            provides = _purls(record.to_json())
        requirements = tuple(record.depends) if record else ()
        package = Package(
            native_requirements=tuple(
                sorted({clean(s) for s in requirements if s.partition(" ")[0] in RUNTIMES})
            ),
            name=name.lower(),
            ecosystem="conda",
            platform=platform,
            # PackageRecord.version retains the exact spelling used by Pixi (e.g. 3.000).
            # LockedPackage.version alone normalizes it to 3.0.
            version=clean(str(record.version))
            if record
            else clean(str(raw.version))
            if raw.version is not None
            else None,
            build=clean(str(record.build)) if record else None,
            subdir=clean(record.subdir) if record else None,
            channel=channel_name(raw.repo_data_record().channel or "")
            if isinstance(raw, CondaLockedBinaryPackage)
            else None,
            artifact=artifact,
            source="binary" if binary else "source",
            sha256=record.sha256.hex() if record and record.sha256 else None,
            platform_specific=record.subdir != "noarch" if record else None,
            constrains=tuple(sorted(clean(s) for s in record.constrains)) if record else (),
        )
    elif isinstance(raw, PypiLockedPackage):
        wheel = parts.path.endswith(".whl")
        # py-rattler 0.30 can return a wrapper around a missing hashes object.
        sha256 = getattr(raw.hashes, "sha256", None)
        channel = channel_name(f"{parts.scheme}://{parts.netloc}") if parts.netloc else None
        package = Package(
            name=canonicalize_name(name),
            ecosystem="pypi",
            requires_python=clean(raw.requires_python) if raw.requires_python else None,
            version=clean(raw.version),
            platform=platform,
            build=None,
            subdir=None,
            channel=channel,
            artifact=artifact,
            source="wheel" if wheel else "source",
            sha256=sha256.hex() if sha256 else None,
            platform_specific=not parts.path.endswith("-any.whl") if wheel else None,
        )
        requirements = tuple(raw.requires_dist)
    else:
        raise PrismError("Unsupported locked package kind.")
    identity = package.model_dump_json(
        exclude={"constrains", "native_requirements", "requires_python"}
    )
    return Entry(
        digest(identity.encode())[:24], package, tuple(sorted(set(requirements))), provides, raw
    )
