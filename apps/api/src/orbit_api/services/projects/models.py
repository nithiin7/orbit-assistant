"""Project types: something being built, with its repository, quick links, and milestones."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime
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
