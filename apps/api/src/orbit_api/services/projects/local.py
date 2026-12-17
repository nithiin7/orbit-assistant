"""Projects from git repositories on the API's machine: finding them under a folder, importing
them as projects, and showing a project's git stats.

Orbit only reads inside the folders the server allows (`ORBIT_PROJECTS_ROOTS`; the home folder
by default in local mode, nothing in cloud mode). Paths are resolved, symlinks included,
before they're checked, so a link can't reach outside. Git is only ever asked to read.

Every method takes a `workspace_id` that the caller has already authorized.
"""

import re
import uuid
from collections.abc import Callable, Sequence
from datetime import datetime
from pathlib import Path
from typing import Protocol
from urllib.parse import urlsplit, urlunsplit

import anyio
import anyio.to_thread

from orbit_api.services.projects.models import (
    MAX_IMPORT,
    MAX_NAME_LENGTH,
    MAX_PATH_LENGTH,
    MAX_README_BYTES,
    MAX_SCAN_DEPTH,
    MAX_SCAN_RESULTS,
    MAX_URL_LENGTH,
    README_NAMES,
    REPOSITORY_NAME,
    AlreadyHasFolderError,
    GitStats,
    GitUnavailableError,
    LocalAccessOffError,
    LocalRepository,
    NoLocalFolderError,
    NoRepositoryError,
    NotARepositoryError,
    OutsideRootsError,
    Project,
    ProjectChanges,
    ProjectDraft,
    Readme,
    TargetExistsError,
    readme_text,
)
from orbit_api.services.projects.service import ProjectService
from orbit_api.utils.clock import utc_now

# An SSH remote as git writes it: `git@github.com:owner/repo.git`.
_SSH_REMOTE = re.compile(r"^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+$")


class GitInspector(Protocol):
    def available(self) -> bool:
        """Whether git is installed."""
        ...

    async def find(self, folder: Path, max_depth: int, limit: int) -> list[Path]: ...

    async def is_repository(self, path: Path) -> bool: ...

    async def origin(self, path: Path) -> str | None: ...

    async def stats(self, path: Path, now: datetime) -> GitStats: ...

    async def clone(self, url: str, target: Path) -> None: ...


class LocalProjectService:
    def __init__(
        self,
        projects: ProjectService,
        git: GitInspector,
        roots: Sequence[Path],
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._projects = projects
        self._git = git
        self._roots = tuple(roots)
        self._clock = clock

    @property
    def roots(self) -> tuple[Path, ...]:
        return self._roots

    def git_available(self) -> bool:
        return self._git.available()

    async def scan(self, workspace_id: uuid.UUID, folder: str) -> list[LocalRepository]:
        """Repositories under `folder`, each with the project already using it, if any."""
        root = self._allowed(folder)
        self._require_git()
        used = await self._used_folders(workspace_id)
        found: list[LocalRepository] = []
        for path in await self._git.find(root, MAX_SCAN_DEPTH, MAX_SCAN_RESULTS):
            # A repository reached through the walk is inside `root`, but check anyway.
            if not self._inside_roots(path):
                continue
            found.append(
                LocalRepository(
                    path=str(path),
                    name=_name(path),
                    repo_url=clean_remote(await self._git.origin(path)),
                    project_id=used.get(str(path)),
                )
            )
        return found

    async def import_folders(
        self, workspace_id: uuid.UUID, folders: Sequence[str]
    ) -> list[Project]:
        """Add a project for each repository, named after its folder, with its `origin` as the
        repository. Folders a project already uses are skipped. Raises `OutsideRootsError` or
        `NotARepositoryError` (adding nothing) if any folder isn't an allowed repository."""
        self._require_git()
        paths: list[Path] = []
        for folder in folders[:MAX_IMPORT]:
            path = self._allowed(folder)
            if not await self._git.is_repository(path):
                raise NotARepositoryError
            if path not in paths:
                paths.append(path)
        used = await self._used_folders(workspace_id)
        added: list[Project] = []
        for path in paths:
            if str(path) in used:
                continue
            draft = ProjectDraft(
                name=_name(path),
                local_path=str(path),
                repo_url=clean_remote(await self._git.origin(path)),
            )
            added.append(await self._projects.add(workspace_id, draft))
        return added

    async def stats(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> GitStats:
        project = await self._projects.get(workspace_id, project_id)
        if project.local_path is None:
            raise NoLocalFolderError
        path = self._allowed(project.local_path)
        self._require_git()
        return await self._git.stats(path, self._clock())

    async def clone(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, folder: str, name: str | None
    ) -> Project:
        """Clone the project's repository into a new folder `name` (its repository's name by
        default) inside `folder`, with the person's own git credentials, and make that the
        project's folder."""
        project = await self._projects.get(workspace_id, project_id)
        if project.local_path is not None:
            raise AlreadyHasFolderError
        url = project.repo_url
        if url is None or not (url.startswith("https://") or _SSH_REMOTE.match(url)):
            raise NoRepositoryError
        parent = self._allowed(folder)
        self._require_git()
        target_name = name or _repository_name(url)
        if not REPOSITORY_NAME.match(target_name):
            raise OutsideRootsError
        target = parent / target_name
        if len(str(target)) > MAX_PATH_LENGTH:
            raise OutsideRootsError
        if target.exists() or target.is_symlink():
            raise TargetExistsError
        await self._git.clone(url, target)
        return await self._projects.update(
            workspace_id, project_id, ProjectChanges(local_path=str(target))
        )

    async def readme(self, project: Project) -> Readme | None:
        """The README in the project's folder, if it has an allowed folder with one."""
        if project.local_path is None:
            return None
        try:
            folder = self._allowed(project.local_path)
        except (LocalAccessOffError, OutsideRootsError):
            return None
        for name in README_NAMES:
            try:
                # Resolved, so a link can't point outside the allowed folders.
                path = (folder / name).resolve(strict=True)
            except (OSError, RuntimeError):
                continue
            if not path.is_file() or not self._inside_roots(path):
                continue
            data = await anyio.to_thread.run_sync(_read_start, path)
            if data is None:
                continue
            content, truncated = readme_text(data)
            return Readme(source="folder", name=name, content=content, truncated=truncated)
        return None

    def _allowed(self, folder: str) -> Path:
        """The folder, resolved, if it's an existing folder inside an allowed one."""
        if not self._roots:
            raise LocalAccessOffError
        raw = Path(folder).expanduser()
        if not raw.is_absolute():
            raise OutsideRootsError
        try:
            path = raw.resolve(strict=True)
        except (OSError, RuntimeError):
            raise OutsideRootsError from None
        # A path too long to store as a project's folder is treated as out of reach.
        if len(str(path)) > MAX_PATH_LENGTH or not path.is_dir() or not self._inside_roots(path):
            raise OutsideRootsError
        return path

    def _inside_roots(self, path: Path) -> bool:
        return any(path == root or path.is_relative_to(root) for root in self._roots)

    def _require_git(self) -> None:
        if not self._git.available():
            raise GitUnavailableError

    async def _used_folders(self, workspace_id: uuid.UUID) -> dict[str, uuid.UUID]:
        return {
            project.local_path: project.id
            for project in await self._projects.projects(workspace_id)
            if project.local_path is not None
        }


def clean_remote(url: str | None) -> str | None:
    """A remote address Orbit can store: an SSH remote as is, or a web address without the
    user name and password some remotes carry. `None` for anything else (such as a local
    path)."""
    if url is None:
        return None
    url = url.strip()
    if not url or len(url) > MAX_URL_LENGTH or any(c.isspace() for c in url):
        return None
    if _SSH_REMOTE.match(url):
        return url
    try:
        parts = urlsplit(url)
        host = parts.hostname
        port = parts.port
    except ValueError:
        return None
    if parts.scheme.lower() not in ("http", "https") or not host:
        return None
    netloc = host if port is None else f"{host}:{port}"
    return urlunsplit((parts.scheme, netloc, parts.path, "", ""))


def _repository_name(url: str) -> str:
    """The last part of a repository address, without `.git`: `app` for
    `git@github.com:ada/app.git`."""
    tail = url.rstrip("/").replace(":", "/").rsplit("/", 1)[-1]
    return tail.removesuffix(".git") or "project"


def _read_start(path: Path) -> bytes | None:
    """The file's first bytes, one more than a README may hold, or `None` if unreadable."""
    try:
        with path.open("rb") as file:
            return file.read(MAX_README_BYTES + 1)
    except OSError:
        return None


def _name(path: Path) -> str:
    name = " ".join(path.name.split())[:MAX_NAME_LENGTH].strip()
    return name or "Project"
