"""Read immutable blobs from a Git commit without checkout or working tree filters."""

import re
from pathlib import Path

from ..manifest import Files
from ..safety import LOCK_LIMIT, MANIFEST_LIMIT, PrismError
from .process import run

_GIT_ENV = {
    "GIT_CONFIG_NOSYSTEM": "1",
    "GIT_TERMINAL_PROMPT": "0",
    "GIT_OPTIONAL_LOCKS": "0",
    "GIT_NO_LAZY_FETCH": "1",
    "GIT_LITERAL_PATHSPECS": "1",
    "GIT_NO_REPLACE_OBJECTS": "1",
}


async def revision_files(manifest: Path, revision: str) -> tuple[str, Files]:
    """Resolve once to avoid races if a branch moves between reads."""
    if not re.fullmatch(r"[a-zA-Z0-9_][a-zA-Z0-9_./~^+-]{0,254}", revision) or ".." in revision:
        raise PrismError("Invalid Git revision. Provide a branch, tag or commit such as HEAD~1.")

    async def git(*args: str, limit: int = MANIFEST_LIMIT) -> bytes:
        try:
            result = await run(
                ["git", "--no-pager", *args], manifest.parent, env=_GIT_ENV, limit=limit
            )
        except TimeoutError:
            raise PrismError("Reading the Git revision timed out.") from None
        except OSError:
            raise PrismError("Could not run Git. Install Git and check PATH.") from None
        if result.code:
            raise PrismError(
                "Cannot read Git revision. Check the repository, history and workspace path."
            )
        return result.stdout

    oid = (
        (await git("rev-parse", "--verify", "--end-of-options", revision + "^{commit}"))
        .decode("ascii")
        .strip()
    )
    if not re.fullmatch(r"[a-f0-9]{40,64}", oid):
        raise PrismError("Git returned an invalid commit identifier.")

    async def blob(name: str, limit: int) -> bytes:
        row = await git("ls-tree", "-z", oid, "--", name)
        match = re.fullmatch(
            rb"100(?:644|755) blob ([a-f0-9]{40,64})\t" + re.escape(name.encode()) + rb"\x00", row
        )
        if not match:
            raise PrismError(
                f"Missing or unsafe {name} at the selected revision. Check the workspace path."
            )
        return await git("cat-file", "blob", match[1].decode("ascii"), limit=limit)

    return oid, Files(
        manifest.name,
        await blob(manifest.name, MANIFEST_LIMIT),
        await blob("pixi.lock", LOCK_LIMIT),
    )
