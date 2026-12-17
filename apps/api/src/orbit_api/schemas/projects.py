"""Project models."""

import re
import uuid
from collections.abc import Sequence
from datetime import date, datetime
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.bookmarks import web_url
from orbit_api.schemas.common import multi_line, single_line
from orbit_api.services.projects.models import (
    FULL_NAME,
    MAX_DESCRIPTION_LENGTH,
    MAX_IMPORT,
    MAX_LINK_LABEL_LENGTH,
    MAX_MILESTONE_TITLE_LENGTH,
    MAX_NAME_LENGTH,
    MAX_PATH_LENGTH,
    MAX_TAG_LENGTH,
    MAX_TAGS,
    MAX_TOKEN_LENGTH,
    MAX_URL_LENGTH,
    MAX_USERNAME_LENGTH,
    REPOSITORY_NAME,
    CodeHost,
    GitStats,
    HostAccount,
    LinkChanges,
    LinkDraft,
    ListedRepository,
    LocalRepository,
    Milestone,
    MilestoneChanges,
    MilestoneDraft,
    NewRepository,
    Project,
    ProjectChanges,
    ProjectColor,
    ProjectDraft,
    ProjectLink,
    ProjectRemote,
    ProjectStatus,
    Readme,
    ReadmeSource,
    RemoteKind,
    RemoteMetric,
    SpaceSdk,
    SyncError,
)
from orbit_api.utils.changes import UNSET

# An SSH remote as git writes it: `git@github.com:owner/repo.git`.
_SSH_REMOTE = re.compile(r"^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+$")
# An absolute folder: `/Users/me/code/app`, or `C:\code\app` on Windows.
_ABSOLUTE_PATH = re.compile(r"^(/|[A-Za-z]:[\\/])")


def repo_url(value: str) -> str:
    """A web address (`https://github.com/owner/repo`) or an SSH remote."""
    if _SSH_REMOTE.match(value):
        return value
    return web_url(value)


def absolute_path(value: str) -> str:
    if not _ABSOLUTE_PATH.match(value):
        raise ValueError("must be a full folder path, such as /Users/you/code/app")
    return value


Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_LENGTH),
    AfterValidator(single_line),
]
Description = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_DESCRIPTION_LENGTH),
    AfterValidator(multi_line),
]
Tag = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TAG_LENGTH),
    AfterValidator(single_line),
]
Tags = Annotated[list[Tag], Field(max_length=MAX_TAGS)]
WebUrl = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_URL_LENGTH),
    AfterValidator(single_line),
    AfterValidator(web_url),
]
RepoUrl = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_URL_LENGTH),
    AfterValidator(single_line),
    AfterValidator(repo_url),
]
LocalPath = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_PATH_LENGTH),
    AfterValidator(single_line),
    AfterValidator(absolute_path),
]
LinkLabel = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_LINK_LABEL_LENGTH),
    AfterValidator(single_line),
]
MilestoneTitle = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_MILESTONE_TITLE_LENGTH),
    AfterValidator(single_line),
]


def _require_values(model: BaseModel, nullable: set[str]) -> None:
    """A partial update names at least one field, and only `nullable` ones may be null."""
    if not model.model_fields_set:
        raise ValueError("include at least one field to change")
    for name in model.model_fields_set - nullable:
        if getattr(model, name) is None:
            raise ValueError(f"{name} cannot be null")


class ProjectLinkResponse(BaseModel):
    id: uuid.UUID
    label: str
    url: str

    @classmethod
    def of(cls, link: ProjectLink) -> "ProjectLinkResponse":
        return cls(id=link.id, label=link.label, url=link.url)


class ProjectMilestoneResponse(BaseModel):
    id: uuid.UUID
    title: str
    due_on: date | None
    done_at: datetime | None = Field(description="When it was marked done; null while to do.")

    @classmethod
    def of(cls, milestone: Milestone) -> "ProjectMilestoneResponse":
        return cls(
            id=milestone.id,
            title=milestone.title,
            due_on=milestone.due_on,
            done_at=milestone.done_at,
        )


class ProjectResponse(BaseModel):
    id: uuid.UUID
    name: str
    description: str = Field(description="Empty when not given.")
    status: ProjectStatus = Field(
        description="`active`: being worked on; `paused`: on hold; `archived`: done or dropped."
    )
    favorite: bool
    color: ProjectColor
    tags: list[str]
    repo_url: str | None = Field(description="A web address or an SSH remote.")
    local_path: str | None = Field(description="The folder on this computer.")
    homepage_url: str | None = Field(description="The live site.")
    links: list[ProjectLinkResponse] = Field(description="Quick links, in order.")
    milestones: list[ProjectMilestoneResponse] = Field(description="In order.")
    task_total: int = Field(description="Tasks related to the project.")
    task_done: int = Field(description="Related tasks that are completed.")
    remote: "ProjectRemoteResponse | None" = Field(
        description="The code host repository it was imported from, if any."
    )
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, project: Project) -> "ProjectResponse":
        return cls(
            id=project.id,
            name=project.name,
            description=project.description,
            status=project.status,
            favorite=project.favorite,
            color=project.color,
            tags=list(project.tags),
            repo_url=project.repo_url,
            local_path=project.local_path,
            homepage_url=project.homepage_url,
            links=[ProjectLinkResponse.of(link) for link in project.links],
            milestones=[ProjectMilestoneResponse.of(entry) for entry in project.milestones],
            task_total=project.task_total,
            task_done=project.task_done,
            remote=ProjectRemoteResponse.of(project.remote) if project.remote else None,
            created_at=project.created_at,
            updated_at=project.updated_at,
        )


class ProjectsResponse(BaseModel):
    projects: list[ProjectResponse] = Field(description="Favourites first, then by name.")


class CreateProjectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    description: Description = ""
    status: ProjectStatus = "active"
    favorite: bool = False
    color: ProjectColor = "blue"
    tags: Tags = Field(default_factory=list[Tag])
    repo_url: RepoUrl | None = None
    local_path: LocalPath | None = None
    homepage_url: WebUrl | None = None

    def to_draft(self) -> ProjectDraft:
        return ProjectDraft(
            name=self.name,
            description=self.description,
            status=self.status,
            favorite=self.favorite,
            color=self.color,
            tags=tuple(self.tags),
            repo_url=self.repo_url,
            local_path=self.local_path,
            homepage_url=self.homepage_url,
        )


_NULLABLE_PROJECT_FIELDS = {"repo_url", "local_path", "homepage_url"}


class UpdateProjectRequest(BaseModel):
    """Change some of a project's fields. Omitted fields keep their values; null clears the
    repository, folder, or homepage."""

    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    description: Description | None = None
    status: ProjectStatus | None = None
    favorite: bool | None = None
    color: ProjectColor | None = None
    tags: Tags | None = None
    repo_url: RepoUrl | None = None
    local_path: LocalPath | None = None
    homepage_url: WebUrl | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, _NULLABLE_PROJECT_FIELDS)
        return self

    def to_changes(self) -> ProjectChanges:
        fields = self.model_fields_set
        return ProjectChanges(
            name=self.name if self.name is not None else UNSET,
            description=self.description if self.description is not None else UNSET,
            status=self.status if self.status is not None else UNSET,
            favorite=self.favorite if self.favorite is not None else UNSET,
            color=self.color if self.color is not None else UNSET,
            tags=tuple(self.tags) if self.tags is not None else UNSET,
            repo_url=self.repo_url if "repo_url" in fields else UNSET,
            local_path=self.local_path if "local_path" in fields else UNSET,
            homepage_url=self.homepage_url if "homepage_url" in fields else UNSET,
        )


class CreateProjectLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: LinkLabel
    url: WebUrl

    def to_draft(self) -> LinkDraft:
        return LinkDraft(label=self.label, url=self.url)


class UpdateProjectLinkRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: LinkLabel | None = None
    url: WebUrl | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, set())
        return self

    def to_changes(self) -> LinkChanges:
        return LinkChanges(
            label=self.label if self.label is not None else UNSET,
            url=self.url if self.url is not None else UNSET,
        )


class CreateProjectMilestoneRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: MilestoneTitle
    due_on: date | None = None

    def to_draft(self) -> MilestoneDraft:
        return MilestoneDraft(title=self.title, due_on=self.due_on)


class UpdateProjectMilestoneRequest(BaseModel):
    """Rename, reschedule, or tick off a milestone. `due_on: null` clears the date."""

    model_config = ConfigDict(extra="forbid")

    title: MilestoneTitle | None = None
    due_on: date | None = None
    done: bool | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, {"due_on"})
        return self

    def to_changes(self) -> MilestoneChanges:
        return MilestoneChanges(
            title=self.title if self.title is not None else UNSET,
            due_on=self.due_on if "due_on" in self.model_fields_set else UNSET,
            done=self.done if self.done is not None else UNSET,
        )


# Local repositories

LocalFolder = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_PATH_LENGTH),
    AfterValidator(single_line),
    AfterValidator(absolute_path),
]


class LocalProjectsStatusResponse(BaseModel):
    enabled: bool = Field(description="Whether the server lets Projects read any folders.")
    roots: list[str] = Field(description="The folders repositories may be found and read in.")
    git_available: bool = Field(description="Whether git is installed on the server.")


class ScanLocalProjectsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folder: LocalFolder = Field(description="A folder inside one of the allowed folders.")


class LocalRepositoryResponse(BaseModel):
    path: str
    name: str = Field(description="The folder's name, used as the project's name.")
    repo_url: str | None = Field(description="`origin` without credentials, if usable.")
    project_id: uuid.UUID | None = Field(description="The project already using this folder.")

    @classmethod
    def of(cls, repository: LocalRepository) -> "LocalRepositoryResponse":
        return cls(
            path=repository.path,
            name=repository.name,
            repo_url=repository.repo_url,
            project_id=repository.project_id,
        )


class LocalRepositoriesResponse(BaseModel):
    repositories: list[LocalRepositoryResponse] = Field(description="Sorted by path.")


class ImportLocalProjectsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folders: Annotated[list[LocalFolder], Field(min_length=1, max_length=MAX_IMPORT)]


class LastCommitResponse(BaseModel):
    sha: str
    subject: str
    committed_at: datetime


class LanguageShareResponse(BaseModel):
    language: str
    files: int


class ProjectGitStatsResponse(BaseModel):
    branch: str | None = Field(description="Null when HEAD is detached.")
    last_commit: LastCommitResponse | None = Field(description="Null before the first commit.")
    commit_count: int
    uncommitted: int = Field(description="Changed, added, and untracked files.")
    ahead: int | None = Field(description="Commits ahead of the upstream; null without one.")
    behind: int | None = Field(description="Commits behind the upstream; null without one.")
    weekly_commits: list[int] = Field(description="Commits per week, oldest first.")
    languages: list[LanguageShareResponse] = Field(description="Tracked files, most first.")
    file_count: int

    @classmethod
    def of(cls, stats: GitStats) -> "ProjectGitStatsResponse":
        last = stats.last_commit
        return cls(
            branch=stats.branch,
            last_commit=LastCommitResponse(
                sha=last.sha, subject=last.subject, committed_at=last.committed_at
            )
            if last
            else None,
            commit_count=stats.commit_count,
            uncommitted=stats.uncommitted,
            ahead=stats.ahead,
            behind=stats.behind,
            weekly_commits=list(stats.weekly_commits),
            languages=[
                LanguageShareResponse(language=entry.language, files=entry.files)
                for entry in stats.languages
            ],
            file_count=stats.file_count,
        )


# Code hosts


class RemoteMetricResponse(BaseModel):
    key: str = Field(
        description="`stars`, `forks`, `open_issues`, `open_pull_requests`, `likes`, or "
        "`downloads`; others may be added."
    )
    value: int


def _metrics(metrics: Sequence[RemoteMetric]) -> list[RemoteMetricResponse]:
    return [RemoteMetricResponse(key=metric.key, value=metric.value) for metric in metrics]


class ProjectRemoteResponse(BaseModel):
    host: CodeHost
    kind: RemoteKind = Field(description="`repository` on GitHub and Bitbucket.")
    full_name: str = Field(description="`owner/name`.")
    private: bool
    html_url: str = Field(description="Its page on the host.")
    default_branch: str | None
    language: str | None
    pushed_at: datetime | None = Field(description="The last push or change.")
    metrics: list[RemoteMetricResponse]
    synced_at: datetime = Field(description="When the host was last asked.")
    sync_error: SyncError | None = Field(
        description="Why the last refresh failed; the numbers are from the last success."
    )

    @classmethod
    def of(cls, remote: ProjectRemote) -> "ProjectRemoteResponse":
        return cls(
            host=remote.host,
            kind=remote.kind,
            full_name=remote.full_name,
            private=remote.private,
            html_url=remote.html_url,
            default_branch=remote.default_branch,
            language=remote.language,
            pushed_at=remote.pushed_at,
            metrics=_metrics(remote.metrics),
            synced_at=remote.synced_at,
            sync_error=remote.sync_error,
        )


class CodeHostAccountResponse(BaseModel):
    host: CodeHost
    account_name: str = Field(description="The account's name on the host.")
    connected_at: datetime

    @classmethod
    def of(cls, account: HostAccount) -> "CodeHostAccountResponse":
        return cls(
            host=account.host, account_name=account.account_name, connected_at=account.updated_at
        )


class CodeHostAccountsResponse(BaseModel):
    accounts: list[CodeHostAccountResponse] = Field(description="Connected hosts only.")


class ConnectCodeHostRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TOKEN_LENGTH),
        AfterValidator(single_line),
    ] = Field(description="A read-only personal access token. Never returned.")
    username: (
        Annotated[
            str,
            StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_USERNAME_LENGTH),
            AfterValidator(single_line),
        ]
        | None
    ) = Field(default=None, description="Bitbucket only: the Atlassian account email.")


class CodeHostRepositoryResponse(BaseModel):
    kind: RemoteKind
    full_name: str
    name: str
    description: str
    private: bool
    html_url: str
    language: str | None
    pushed_at: datetime | None
    metrics: list[RemoteMetricResponse]
    project_id: uuid.UUID | None = Field(description="The project already imported from it.")

    @classmethod
    def of(cls, listed: ListedRepository) -> "CodeHostRepositoryResponse":
        repository = listed.repository
        return cls(
            kind=repository.kind,
            full_name=repository.full_name,
            name=repository.name,
            description=repository.description,
            private=repository.private,
            html_url=repository.html_url,
            language=repository.language,
            pushed_at=repository.pushed_at,
            metrics=_metrics(repository.metrics),
            project_id=listed.project_id,
        )


class CodeHostRepositoriesResponse(BaseModel):
    repositories: list[CodeHostRepositoryResponse] = Field(
        description="Most recently changed first."
    )


def _full_name(value: str) -> str:
    if not FULL_NAME.match(value):
        raise ValueError("Use the repository's owner/name.")
    return value


class CodeHostRepositoryRef(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: RemoteKind
    full_name: Annotated[str, AfterValidator(_full_name)] = Field(description="`owner/name`.")


class ImportCodeHostRepositoriesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    repositories: Annotated[list[CodeHostRepositoryRef], Field(min_length=1, max_length=MAX_IMPORT)]


class ProjectReadmeResponse(BaseModel):
    source: ReadmeSource = Field(description="`folder` (this computer) or `host`.")
    name: str = Field(description="The file's name.")
    content: str = Field(description="Markdown, as written.")
    truncated: bool = Field(description="Whether only the start of a long README is included.")
    html_url: str | None = Field(description="Its page on the host, when read from one.")

    @classmethod
    def of(cls, readme: Readme) -> "ProjectReadmeResponse":
        return cls(
            source=readme.source,
            name=readme.name,
            content=readme.content,
            truncated=readme.truncated,
            html_url=readme.html_url,
        )


def _repository_name(value: str) -> str:
    if not REPOSITORY_NAME.match(value):
        raise ValueError("Use letters, digits, '.', '-', or '_' (at most 100).")
    return value


RepositoryName = Annotated[
    str, StringConstraints(strip_whitespace=True), AfterValidator(_repository_name)
]


class CreateCodeHostRepositoryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: RemoteKind = Field(
        description="`repository` on GitHub and Bitbucket; `model`, `dataset`, or `space` on "
        "Hugging Face."
    )
    name: RepositoryName
    description: Annotated[
        str,
        StringConstraints(strip_whitespace=True, max_length=MAX_DESCRIPTION_LENGTH),
        AfterValidator(single_line),
    ] = Field(default="")
    private: bool = Field(default=True)
    owner: RepositoryName | None = Field(
        default=None,
        description="An organization (GitHub, Hugging Face) or workspace (Bitbucket, required).",
    )
    sdk: SpaceSdk | None = Field(default=None, description="Hugging Face Spaces only.")
    project_id: uuid.UUID | None = Field(
        default=None,
        description="Link the new repository to this project (which has none yet) instead of "
        "adding a project.",
    )

    def to_new(self) -> NewRepository:
        return NewRepository(
            kind=self.kind,
            name=self.name,
            description=self.description,
            private=self.private,
            owner=self.owner,
            sdk=self.sdk,
        )


class CloneProjectRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    folder: LocalFolder = Field(description="The folder to clone into, inside an allowed one.")
    name: RepositoryName | None = Field(
        default=None, description="The new folder's name; the repository's name by default."
    )


# `ProjectResponse` names `ProjectRemoteResponse` before it is defined.
ProjectResponse.model_rebuild()
