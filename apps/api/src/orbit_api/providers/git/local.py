"""Reading git repositories on the API's own machine: finding them under a folder, and asking
git about one.

Every command is a fixed argument list (no shell) of read-only git commands. Git runs with
prompts off and the file-system monitor disabled, so a repository's own configuration can't
make it start another program, and with a time limit.
"""

import os
import shutil
from collections import Counter
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from pathlib import Path

import anyio
import anyio.to_thread

from orbit_api.services.projects.models import (
    ACTIVITY_WEEKS,
    MAX_CLONE_SECONDS,
    CloneFailedError,
    GitStats,
    GitUnavailableError,
    LanguageShare,
    LastCommit,
    NotARepositoryError,
)

# Seconds one git command may take.
_TIMEOUT = 15
# Folders never looked inside when finding repositories: dependencies, build output, and the
# parts of a home folder that hold no code.
_SKIP = frozenset(
    {
        "node_modules",
        "venv",
        "__pycache__",
        "dist",
        "build",
        "target",
        "vendor",
        "Library",
        "Applications",
        "Pictures",
        "Music",
        "Movies",
        "Photos",
    }
)
# A scan stops after looking in this many folders, so a huge tree can't stall a request.
_MAX_FOLDERS = 20_000
_MAX_LANGUAGES = 8

_LANGUAGES: dict[str, str] = {
    ".py": "Python",
    ".ipynb": "Jupyter",
    ".ts": "TypeScript",
    ".tsx": "TypeScript",
    ".js": "JavaScript",
    ".jsx": "JavaScript",
    ".mjs": "JavaScript",
    ".cjs": "JavaScript",
    ".vue": "Vue",
    ".svelte": "Svelte",
    ".go": "Go",
    ".rs": "Rust",
    ".java": "Java",
    ".kt": "Kotlin",
    ".swift": "Swift",
    ".rb": "Ruby",
    ".php": "PHP",
    ".cs": "C#",
    ".c": "C",
    ".h": "C",
    ".cpp": "C++",
    ".cc": "C++",
    ".hpp": "C++",
    ".dart": "Dart",
    ".scala": "Scala",
    ".sh": "Shell",
    ".sql": "SQL",
    ".html": "HTML",
    ".css": "CSS",
    ".scss": "CSS",
    ".md": "Markdown",
    ".mdx": "Markdown",
}


class LocalGit:
    """Git repositories on this machine, through the `git` command."""

    def available(self) -> bool:
        return shutil.which("git") is not None

    async def find(self, folder: Path, max_depth: int, limit: int) -> list[Path]:
        """Repositories under `folder` (itself included), at most `max_depth` levels down,
        sorted by path. Hidden folders and dependency or build folders are skipped, and a
        repository's own subfolders aren't searched."""
        return await anyio.to_thread.run_sync(_find, folder, max_depth, limit)

    async def is_repository(self, path: Path) -> bool:
        try:
            output = await _git(path, "rev-parse", "--is-inside-work-tree")
        except NotARepositoryError:
            return False
        return output.strip() == "true"

    async def origin(self, path: Path) -> str | None:
        """`origin`'s address as configured, credentials and all; `None` without one."""
        try:
            url = (await _git(path, "config", "--get", "remote.origin.url")).strip()
        except NotARepositoryError:
            return None
        return url or None

    async def clone(self, url: str, target: Path) -> None:
        await clone(url, target)

    async def stats(self, path: Path, now: datetime) -> GitStats:
        """Raises `NotARepositoryError` if `path` isn't a repository."""
        if not await self.is_repository(path):
            raise NotARepositoryError
        branch = (await _optional(path, "symbolic-ref", "--quiet", "--short", "HEAD")).strip()
        head = (await _optional(path, "log", "-1", "--format=%H%x1f%ct%x1f%s")).strip()
        last_commit = _last_commit(head)
        count = (await _optional(path, "rev-list", "--count", "HEAD")).strip()
        status = await _optional(path, "status", "--porcelain=v1", "--untracked-files=normal")
        counts = (
            await _optional(path, "rev-list", "--left-right", "--count", "@{upstream}...HEAD")
        ).split()
        since = now - timedelta(weeks=ACTIVITY_WEEKS)
        times = (
            await _optional(path, "log", f"--since={since.isoformat()}", "--format=%ct", "HEAD")
            if last_commit
            else ""
        )
        files = [name for name in (await _optional(path, "ls-files", "-z")).split("\0") if name]
        return GitStats(
            branch=branch or None,
            last_commit=last_commit,
            commit_count=int(count) if count.isdigit() else 0,
            uncommitted=len([line for line in status.splitlines() if line.strip()]),
            behind=int(counts[0]) if len(counts) == 2 and counts[0].isdigit() else None,
            ahead=int(counts[1]) if len(counts) == 2 and counts[1].isdigit() else None,
            weekly_commits=_weekly(times.split(), now),
            languages=_languages(files),
            file_count=len(files),
        )


def _find(folder: Path, max_depth: int, limit: int) -> list[Path]:
    found: list[Path] = []
    visited = 0
    pending: list[tuple[Path, int]] = [(folder, 0)]
    while pending and len(found) < limit and visited < _MAX_FOLDERS:
        current, depth = pending.pop()
        visited += 1
        if (current / ".git").exists():
            found.append(current)
            continue
        if depth >= max_depth:
            continue
        try:
            entries = list(os.scandir(current))
        except OSError:
            continue
        for entry in entries:
            if entry.name.startswith(".") or entry.name in _SKIP:
                continue
            try:
                # Symlinks aren't followed, so a link can't lead outside the folder.
                if entry.is_dir(follow_symlinks=False):
                    pending.append((Path(entry.path), depth + 1))
            except OSError:
                continue
    return sorted(found)


async def clone(url: str, target: Path) -> None:
    """Clone `url` into `target` (which must not exist) with the person's own git setup: their
    SSH keys or credential helper, never a prompt. Only HTTPS and SSH are allowed, so a
    repository address can't run a command or read local files; submodules aren't fetched.
    Raises `CloneFailedError`, or `GitUnavailableError` if git can't run in time."""
    command: Sequence[str] = [
        "git",
        "-c",
        "protocol.allow=never",
        "-c",
        "protocol.https.allow=always",
        "-c",
        "protocol.ssh.allow=always",
        "-c",
        "core.fsmonitor=false",
        "clone",
        "--no-recurse-submodules",
        "--",
        url,
        str(target),
    ]
    environment = {**os.environ, "GIT_TERMINAL_PROMPT": "0", "LC_ALL": "C"}
    # No password prompts from SSH either: fail instead of waiting for input.
    environment.setdefault("GIT_SSH_COMMAND", "ssh -o BatchMode=yes")
    try:
        with anyio.fail_after(MAX_CLONE_SECONDS):
            result = await anyio.run_process(command, check=False, env=environment)
    except TimeoutError as error:
        raise CloneFailedError from error
    except OSError as error:
        raise GitUnavailableError from error
    if result.returncode != 0:
        raise CloneFailedError


async def _git(path: Path, *args: str) -> str:
    """Run a read-only git command in `path` and return what it printed. Raises
    `NotARepositoryError` if git fails, and `GitUnavailableError` if it can't run in time."""
    command: Sequence[str] = [
        "git",
        "-c",
        "core.fsmonitor=false",
        "--no-optional-locks",
        "-C",
        str(path),
        *args,
    ]
    environment = {
        **os.environ,
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_OPTIONAL_LOCKS": "0",
        "LC_ALL": "C",
    }
    try:
        with anyio.fail_after(_TIMEOUT):
            result = await anyio.run_process(command, check=False, env=environment)
    except (OSError, TimeoutError) as error:
        raise GitUnavailableError from error
    if result.returncode != 0:
        raise NotARepositoryError
    return result.stdout.decode("utf-8", errors="replace")


async def _optional(path: Path, *args: str) -> str:
    """A command whose failure means "nothing to show", such as `HEAD` before the first
    commit or a branch without an upstream."""
    try:
        return await _git(path, *args)
    except NotARepositoryError:
        return ""


def _last_commit(line: str) -> LastCommit | None:
    parts = line.split("\x1f", 2)
    if len(parts) != 3 or not parts[1].isdigit():
        return None
    return LastCommit(
        sha=parts[0],
        committed_at=datetime.fromtimestamp(int(parts[1]), UTC),
        subject=parts[2][:200],
    )


def _weekly(timestamps: Sequence[str], now: datetime) -> tuple[int, ...]:
    weeks = [0] * ACTIVITY_WEEKS
    for value in timestamps:
        if not value.isdigit():
            continue
        age = now - datetime.fromtimestamp(int(value), UTC)
        index = ACTIVITY_WEEKS - 1 - int(age.total_seconds() // timedelta(weeks=1).total_seconds())
        if 0 <= index < ACTIVITY_WEEKS:
            weeks[index] += 1
    return tuple(weeks)


def _languages(files: Sequence[str]) -> tuple[LanguageShare, ...]:
    counts = Counter(
        language
        for name in files
        if (language := _LANGUAGES.get(Path(name).suffix.lower())) is not None
    )
    return tuple(
        LanguageShare(language=language, files=total)
        for language, total in counts.most_common(_MAX_LANGUAGES)
    )
