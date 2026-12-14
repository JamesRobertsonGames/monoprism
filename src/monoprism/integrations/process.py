"""Bounded subprocesses with no shell, stdin, or inherited project activation."""

import asyncio
import os
import shutil
import signal
from dataclasses import dataclass
from pathlib import Path

from ..safety import PrismError


@dataclass(frozen=True)
class Result:
    code: int
    stdout: bytes
    stderr: bytes


async def _read(stream: asyncio.StreamReader, limit: int) -> bytes:
    data = bytearray()
    while chunk := await stream.read(65536):
        data.extend(chunk)
        if len(data) > limit:
            raise PrismError("Subprocess exceeded its output limit.")
    return bytes(data)


async def run(
    args: list[str],
    cwd: Path,
    *,
    timeout: float = 15,
    limit: int = 1024**2,
    env: dict[str, str] | None = None,
) -> Result:
    program = shutil.which(args[0])
    if not program:
        raise FileNotFoundError(args[0])
    # Resolve before changing directories. Do not accept executables from relative PATH entries.
    if not Path(program).is_absolute():
        raise PrismError("Use an absolute directory for the tool on PATH.")
    variables = {
        k: v
        for k, v in os.environ.items()
        if k
        in (
            "PATH",
            "HOME",
            "USERPROFILE",
            "SYSTEMROOT",
            "SystemRoot",
            "WINDIR",
            "APPDATA",
            "LOCALAPPDATA",
            "TMP",
            "TEMP",
            "TMPDIR",
            "LANG",
            "LC_ALL",
            "HTTPS_PROXY",
            "HTTP_PROXY",
            "NO_PROXY",
            "SSL_CERT_FILE",
            "SSL_CERT_DIR",
            "XDG_CACHE_HOME",
            "PIXI_CACHE_DIR",
            "RATTLER_CACHE_DIR",
        )
    }
    variables.update(env or {})
    process = await asyncio.create_subprocess_exec(
        program,
        *args[1:],
        cwd=cwd,
        env=variables,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        start_new_session=os.name == "posix",
    )
    assert process.stdout and process.stderr
    readers = (
        asyncio.create_task(_read(process.stdout, limit)),
        asyncio.create_task(_read(process.stderr, 1024**2)),
    )
    try:
        async with asyncio.timeout(timeout):
            stdout, stderr = await asyncio.gather(*readers)
            return Result(await process.wait(), stdout, stderr)
    except BaseException:
        if process.returncode is None:
            try:
                if os.name == "posix":
                    os.killpg(process.pid, signal.SIGKILL)
                else:
                    process.kill()
            except ProcessLookupError:
                pass
        for reader in readers:
            reader.cancel()
        await asyncio.gather(*readers, return_exceptions=True)
        await process.communicate()
        raise
