"""Project types: something being built, with its repository, quick links, and milestones."""

import re
import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Literal

from orbit_api.utils.changes import UNSET, Change

# `active`: being worked on; `paused`: on hold; `archived`: done or abandoned, kept for reference.
ProjectStatus = Literal["active", "paused", "archived"]
ProjectColor = Literal["blue", "green", "amber", "rose", "violet", "teal", "orange", "slate"]

MAX_NAME_LENGTH = 120
MAX_DESCRIPTION_LENGTH = 2000
MAX_URL_LENGTH = 2048
MAX_PATH_LENGTH = 1024
MAX_TAGS = 10
MAX_TAG_LENGTH = 30
MAX_LINK_LABEL_LENGTH = 60
MAX_MILESTONE_TITLE_LENGTH = 200
# Enough for anyone's projects, and lists a page can show without paging.
MAX_PROJECTS = 500
MAX_LINKS = 30
MAX_MILESTONES = 100


@dataclass(frozen=True, slots=True)
class ProjectLink:
    """A page about the project, such as its deployment, analytics, or CMS."""

    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID
    label: str
    url: str
    # Shown in this order, from 0.
    position: int
    created_at: datetime


@dataclass(frozen=True, slots=True)
class Milestone:
    id: uuid.UUID
    workspace_id: uuid.UUID
    project_id: uuid.UUID
    title: str
    due_on: date | None
    # When it was marked done; `None` while still to do.
    done_at: datetime | None
    # Shown in this order, from 0.
    position: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class Project:
    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    description: str
    status: ProjectStatus
    favorite: bool
    color: ProjectColor
    tags: tuple[str, ...]
    # Where the code lives: a web address or an SSH remote (`git@host:owner/repo.git`).
    repo_url: str | None
    # The folder on this computer, for opening the project in an editor.
    local_path: str | None
    # The live site.
    homepage_url: str | None
    created_at: datetime
    updated_at: datetime
    links: tuple[ProjectLink, ...] = ()
    milestones: tuple[Milestone, ...] = ()
    # Tasks related to the project (through links between modules), and how many are done.
    task_total: int = 0
    task_done: int = 0
    # The repository on GitHub, Bitbucket, or Hugging Face it was imported from, if any.
    remote: "ProjectRemote | None" = None


@dataclass(frozen=True, slots=True)
class ProjectDraft:
    name: str
    description: str = ""
    status: ProjectStatus = "active"
    favorite: bool = False
    color: ProjectColor = "blue"
    tags: tuple[str, ...] = ()
    repo_url: str | None = None
    local_path: str | None = None
    homepage_url: str | None = None
    remote: "ProjectRemote | None" = None


@dataclass(frozen=True, slots=True)
class ProjectChanges:
    """A partial update. `UNSET` leaves a field as it is; `None` clears an optional one."""

    name: Change[str] = UNSET
    description: Change[str] = UNSET
    status: Change[ProjectStatus] = UNSET
    favorite: Change[bool] = UNSET
    color: Change[ProjectColor] = UNSET
    tags: Change[tuple[str, ...]] = UNSET
    repo_url: Change[str | None] = UNSET
    local_path: Change[str | None] = UNSET
    homepage_url: Change[str | None] = UNSET


@dataclass(frozen=True, slots=True)
class LinkDraft:
    label: str
    url: str


@dataclass(frozen=True, slots=True)
class LinkChanges:
    label: Change[str] = UNSET
    url: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class MilestoneDraft:
    title: str
    due_on: date | None = None


@dataclass(frozen=True, slots=True)
class MilestoneChanges:
    title: Change[str] = UNSET
    due_on: Change[date | None] = UNSET
    done: Change[bool] = UNSET


class ProjectNotFoundError(Exception):
    """The project does not exist in this workspace."""


class ProjectLinkNotFoundError(Exception):
    """The link does not exist on this project."""


class MilestoneNotFoundError(Exception):
    """The milestone does not exist on this project."""


class ProjectLimitError(Exception):
    """The workspace or project already has as many of these as it can hold."""

    def __init__(self, what: str, limit: int) -> None:
        super().__init__(what)
        self.what = what
        self.limit = limit


# Local repositories

# How deep below a chosen folder repositories are looked for, and the most a scan returns.
MAX_SCAN_DEPTH = 4
MAX_SCAN_RESULTS = 300
# The most folders one import adds.
MAX_IMPORT = 100
# Weeks of commit activity in git stats, oldest first.
ACTIVITY_WEEKS = 12


@dataclass(frozen=True, slots=True)
class LocalRepository:
    """A git repository found on the API's machine."""

    path: str
    name: str
    # `origin`'s address without any credentials, if it's one Orbit accepts.
    repo_url: str | None
    # The project already using this folder, if any.
    project_id: uuid.UUID | None = None


@dataclass(frozen=True, slots=True)
class LastCommit:
    sha: str
    subject: str
    committed_at: datetime


@dataclass(frozen=True, slots=True)
class LanguageShare:
    language: str
    files: int


@dataclass(frozen=True, slots=True)
class GitStats:
    """A repository as git sees it now. Read on request; nothing is stored."""

    # `None` when HEAD is detached.
    branch: str | None
    # `None` before the first commit.
    last_commit: LastCommit | None
    commit_count: int
    # Changed, added, and untracked files not yet committed.
    uncommitted: int
    # Commits ahead of and behind the upstream branch; `None` without one.
    ahead: int | None
    behind: int | None
    # Commits in each of the last `ACTIVITY_WEEKS` weeks, oldest first.
    weekly_commits: tuple[int, ...]
    # Tracked files by language, most first.
    languages: tuple[LanguageShare, ...]
    file_count: int


class LocalAccessOffError(Exception):
    """The server allows no folders for Projects (`ORBIT_PROJECTS_ROOTS`)."""


class OutsideRootsError(Exception):
    """The folder isn't inside a folder Projects may read, or doesn't exist."""


class NotARepositoryError(Exception):
    """The folder isn't a git repository."""


class GitUnavailableError(Exception):
    """Git isn't installed on the API's machine, or didn't answer in time."""


class NoLocalFolderError(Exception):
    """The project has no folder on this computer."""


# Code hosts

CodeHost = Literal["github", "bitbucket", "huggingface"]
CODE_HOSTS: tuple[CodeHost, ...] = ("github", "bitbucket", "huggingface")
# A GitHub or Bitbucket repository, or a Hugging Face model, dataset, or Space.
RemoteKind = Literal["repository", "model", "dataset", "space"]
# Why the last refresh of a remote failed: the token no longer reaches it, it's gone, or the
# host didn't answer.
SyncError = Literal["access_denied", "not_found", "unavailable"]

# `owner/name`, as GitHub, Bitbucket, and Hugging Face spell repositories. Neither part may be
# `.` or `..`, which would change the API path the name is put in.
FULL_NAME = re.compile(r"^(?!\.{1,2}/)[A-Za-z0-9_.-]{1,100}/(?!\.{1,2}$)[A-Za-z0-9_.-]{1,200}$")
MAX_TOKEN_LENGTH = 1000
MAX_USERNAME_LENGTH = 200
# The most repositories a listing returns, newest first.
MAX_REMOTE_REPOSITORIES = 1000
# How old a remote's numbers get before the worker refreshes them.
REMOTE_REFRESH_AFTER = timedelta(hours=6)


@dataclass(frozen=True, slots=True)
class HostCredentials:
    """A personal access token, and for Bitbucket the Atlassian account email it belongs to."""

    token: str
    username: str | None = None


@dataclass(frozen=True, slots=True)
class HostAccount:
    """A code host account connected with a read-only personal token. The token itself is
    stored encrypted and never returned."""

    id: uuid.UUID
    workspace_id: uuid.UUID
    host: CodeHost
    # The account's name on the host, as the host reports it.
    account_name: str
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class RemoteMetric:
    """A count the host keeps, such as `stars`, `forks`, `open_issues`, `likes`, or
    `downloads`."""

    key: str
    value: int


@dataclass(frozen=True, slots=True)
class RemoteRepository:
    """A repository as its host describes it."""

    host: CodeHost
    kind: RemoteKind
    # `owner/name`, unique on the host for its kind.
    full_name: str
    name: str
    description: str
    private: bool
    # Its page on the host; also the address it clones from.
    html_url: str
    homepage_url: str | None
    default_branch: str | None
    language: str | None
    # The last push (GitHub), update (Bitbucket), or change (Hugging Face).
    pushed_at: datetime | None
    topics: tuple[str, ...] = ()
    metrics: tuple[RemoteMetric, ...] = ()


@dataclass(frozen=True, slots=True)
class ListedRepository:
    repository: RemoteRepository
    # The project already imported from it, if any.
    project_id: uuid.UUID | None = None


@dataclass(frozen=True, slots=True)
class RemoteRef:
    kind: RemoteKind
    full_name: str


@dataclass(frozen=True, slots=True)
class ProjectRemote:
    """Where a project was imported from, with the host's numbers as of `synced_at`."""

    host: CodeHost
    kind: RemoteKind
    full_name: str
    private: bool
    html_url: str
    default_branch: str | None
    language: str | None
    pushed_at: datetime | None
    metrics: tuple[RemoteMetric, ...]
    synced_at: datetime
    sync_error: SyncError | None = None


class HostNotConnectedError(Exception):
    """No account is connected for this code host."""


class HostAuthError(Exception):
    """The host refused the token, or it can't read this."""


class HostNotFoundError(Exception):
    """The host has no such repository, or the token can't see it."""


class HostUnavailableError(Exception):
    """The host didn't answer, answered with an error, or is limiting requests."""


class NoRemoteError(Exception):
    """The project wasn't imported from a code host."""


class UsernameRequiredError(Exception):
    """Bitbucket tokens need the Atlassian account email they belong to."""


# READMEs

ReadmeSource = Literal["folder", "host"]
# The most of a README read; longer ones are cut at a line break.
MAX_README_BYTES = 256 * 1024
# Looked for in this order in a project's folder.
README_NAMES = ("README.md", "readme.md", "Readme.md", "README.markdown", "README.MD", "README")


@dataclass(frozen=True, slots=True)
class Readme:
    """A project's README, read on request; nothing is stored."""

    source: ReadmeSource
    # The file's name in the folder, or `README.md` from a host.
    name: str
    # Markdown, as written.
    content: str
    truncated: bool
    # Its page on the host, when read from one.
    html_url: str | None = None


class NoReadmeError(Exception):
    """Neither the project's folder nor its code host has a README."""


def readme_text(data: bytes) -> tuple[str, bool]:
    """README bytes as text, cut at the last line break within `MAX_README_BYTES`."""
    truncated = len(data) > MAX_README_BYTES
    if truncated:
        data = data[:MAX_README_BYTES]
        cut = data.rfind(b"\n")
        if cut > 0:
            data = data[:cut]
    return data.decode("utf-8", errors="replace"), truncated


# Creating and cloning

# A new repository's name, and an owner (organization, Bitbucket workspace) to create it under.
REPOSITORY_NAME = re.compile(r"^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$")
MAX_CLONE_SECONDS = 300
SpaceSdk = Literal["gradio", "streamlit", "docker", "static"]


@dataclass(frozen=True, slots=True)
class NewRepository:
    kind: RemoteKind
    name: str
    description: str = ""
    private: bool = True
    # An organization (GitHub, Hugging Face) or workspace (Bitbucket, required); `None` for the
    # account itself.
    owner: str | None = None
    # Hugging Face Spaces only.
    sdk: SpaceSdk | None = None


class NameTakenError(Exception):
    """The host refused the new repository: the name is taken or not allowed there."""


class OwnerRequiredError(Exception):
    """Bitbucket creates repositories in a workspace, which must be named."""


class AlreadyHasRemoteError(Exception):
    """The project is already linked to a code host repository."""


class NoRepositoryError(Exception):
    """The project has no repository address to clone."""


class AlreadyHasFolderError(Exception):
    """The project already has a folder on this computer."""


class TargetExistsError(Exception):
    """Something already exists where the clone would go."""


class CloneFailedError(Exception):
    """Git couldn't clone: no access, no such repository, or no network."""
