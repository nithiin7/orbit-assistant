"""Projects with their links and milestones. Every query is filtered by workspace, so callers
cannot reach other workspaces' rows."""

import uuid
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any, cast

from sqlalchemy import case, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.config import Settings
from orbit_api.db.models import (
    ProjectAccountModel,
    ProjectLinkModel,
    ProjectMilestoneModel,
    ProjectModel,
    ProjectRemoteModel,
    RecordLinkModel,
    TaskModel,
)
from orbit_api.repositories.transaction import SqlTransaction, flush
from orbit_api.services.projects.models import (
    CodeHost,
    HostAccount,
    Milestone,
    Project,
    ProjectColor,
    ProjectLink,
    ProjectRemote,
    ProjectStatus,
    RemoteKind,
    RemoteMetric,
    SyncError,
)
from orbit_api.services.projects.remote import CodeHosts, RemoteProjectService
from orbit_api.services.projects.service import ProjectService
from orbit_api.system.secrets import IntegrationSecretBox
from orbit_api.utils.clock import utc_now


def _fields(project: Project) -> dict[str, Any]:
    """The columns a project's own fields set, apart from its identity."""
    return {
        "name": project.name,
        "description": project.description,
        "status": project.status,
        "favorite": project.favorite,
        "color": project.color,
        "tags": list(project.tags),
        "repo_url": project.repo_url,
        "local_path": project.local_path,
        "homepage_url": project.homepage_url,
        "updated_at": project.updated_at,
    }


def _to_link(model: ProjectLinkModel) -> ProjectLink:
    return ProjectLink(
        id=model.id,
        workspace_id=model.workspace_id,
        project_id=model.project_id,
        label=model.label,
        url=model.url,
        position=model.position,
        created_at=model.created_at,
    )


def _to_milestone(model: ProjectMilestoneModel) -> Milestone:
    return Milestone(
        id=model.id,
        workspace_id=model.workspace_id,
        project_id=model.project_id,
        title=model.title,
        due_on=model.due_on,
        done_at=model.done_at,
        position=model.position,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _to_remote(model: ProjectRemoteModel) -> ProjectRemote:
    metrics = model.metrics
    return ProjectRemote(
        # The table's CHECK constraints limit these to the literal values.
        host=cast(CodeHost, model.host),
        kind=cast(RemoteKind, model.kind),
        full_name=model.full_name,
        private=model.private,
        html_url=model.html_url,
        default_branch=model.default_branch,
        language=model.language,
        pushed_at=model.pushed_at,
        metrics=tuple(
            RemoteMetric(str(key), value)
            for key, value in metrics.items()
            if isinstance(value, int) and not isinstance(value, bool)
        ),
        synced_at=model.synced_at,
        sync_error=cast(SyncError | None, model.sync_error),
    )


def _remote_fields(remote: ProjectRemote) -> dict[str, Any]:
    return {
        "host": remote.host,
        "kind": remote.kind,
        "full_name": remote.full_name,
        "private": remote.private,
        "html_url": remote.html_url,
        "default_branch": remote.default_branch,
        "language": remote.language,
        "pushed_at": remote.pushed_at,
        "metrics": {metric.key: metric.value for metric in remote.metrics},
        "synced_at": remote.synced_at,
        "sync_error": remote.sync_error,
    }


class SqlProjectRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def all(self, workspace_id: uuid.UUID) -> list[Project]:
        models = list(
            await self._session.scalars(
                select(ProjectModel)
                .where(ProjectModel.workspace_id == workspace_id)
                .order_by(ProjectModel.favorite.desc(), ProjectModel.name, ProjectModel.id)
            )
        )
        return await self._assemble(workspace_id, models)

    async def get(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Project | None:
        model = await self._get_model(workspace_id, project_id)
        if model is None:
            return None
        return (await self._assemble(workspace_id, [model]))[0]

    async def count(self, workspace_id: uuid.UUID) -> int:
        found = await self._session.scalar(
            select(func.count()).where(ProjectModel.workspace_id == workspace_id)
        )
        return found or 0

    async def add(self, project: Project) -> None:
        self._session.add(
            ProjectModel(
                id=project.id,
                workspace_id=project.workspace_id,
                created_at=project.created_at,
                **_fields(project),
            )
        )
        if project.remote is not None:
            # After the project, so its row exists for the foreign key.
            await flush(self._session)
            self._session.add(
                ProjectRemoteModel(
                    id=uuid.uuid4(),
                    workspace_id=project.workspace_id,
                    project_id=project.id,
                    **_remote_fields(project.remote),
                )
            )
        await flush(self._session)

    async def save(self, project: Project) -> None:
        model = await self._get_model(project.workspace_id, project.id)
        if model is None:
            return
        for name, value in _fields(project).items():
            setattr(model, name, value)
        await flush(self._session)

    async def delete(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> bool:
        if await self._get_model(workspace_id, project_id) is None:
            return False
        # Explicitly, rather than relying on ON DELETE CASCADE (SQLite only cascades with
        # foreign keys on).
        for table in (ProjectLinkModel, ProjectMilestoneModel, ProjectRemoteModel):
            await self._session.execute(
                delete(table).where(
                    table.project_id == project_id, table.workspace_id == workspace_id
                )
            )
        await self._session.execute(
            delete(RecordLinkModel).where(
                RecordLinkModel.project_id == project_id,
                RecordLinkModel.workspace_id == workspace_id,
            )
        )
        await self._session.execute(
            delete(ProjectModel).where(
                ProjectModel.id == project_id, ProjectModel.workspace_id == workspace_id
            )
        )
        return True

    async def put_link(self, link: ProjectLink) -> None:
        model = await self._session.scalar(
            select(ProjectLinkModel).where(
                ProjectLinkModel.id == link.id,
                ProjectLinkModel.project_id == link.project_id,
                ProjectLinkModel.workspace_id == link.workspace_id,
            )
        )
        if model is None:
            self._session.add(
                ProjectLinkModel(
                    id=link.id,
                    workspace_id=link.workspace_id,
                    project_id=link.project_id,
                    label=link.label,
                    url=link.url,
                    position=link.position,
                    created_at=link.created_at,
                )
            )
        else:
            model.label = link.label
            model.url = link.url
            model.position = link.position
        await flush(self._session)

    async def delete_link(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, link_id: uuid.UUID
    ) -> bool:
        result = await self._session.execute(
            delete(ProjectLinkModel)
            .where(
                ProjectLinkModel.id == link_id,
                ProjectLinkModel.project_id == project_id,
                ProjectLinkModel.workspace_id == workspace_id,
            )
            .returning(ProjectLinkModel.id)
        )
        return result.first() is not None

    async def put_milestone(self, milestone: Milestone) -> None:
        model = await self._session.scalar(
            select(ProjectMilestoneModel).where(
                ProjectMilestoneModel.id == milestone.id,
                ProjectMilestoneModel.project_id == milestone.project_id,
                ProjectMilestoneModel.workspace_id == milestone.workspace_id,
            )
        )
        if model is None:
            self._session.add(
                ProjectMilestoneModel(
                    id=milestone.id,
                    workspace_id=milestone.workspace_id,
                    project_id=milestone.project_id,
                    title=milestone.title,
                    due_on=milestone.due_on,
                    done_at=milestone.done_at,
                    position=milestone.position,
                    created_at=milestone.created_at,
                    updated_at=milestone.updated_at,
                )
            )
        else:
            model.title = milestone.title
            model.due_on = milestone.due_on
            model.done_at = milestone.done_at
            model.position = milestone.position
            model.updated_at = milestone.updated_at
        await flush(self._session)

    async def delete_milestone(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, milestone_id: uuid.UUID
    ) -> bool:
        result = await self._session.execute(
            delete(ProjectMilestoneModel)
            .where(
                ProjectMilestoneModel.id == milestone_id,
                ProjectMilestoneModel.project_id == project_id,
                ProjectMilestoneModel.workspace_id == workspace_id,
            )
            .returning(ProjectMilestoneModel.id)
        )
        return result.first() is not None

    async def put_remote(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, remote: ProjectRemote
    ) -> None:
        """Store the remote of an existing project that has one."""
        model = await self._session.scalar(
            select(ProjectRemoteModel).where(
                ProjectRemoteModel.project_id == project_id,
                ProjectRemoteModel.workspace_id == workspace_id,
            )
        )
        if model is None:
            return
        for name, value in _remote_fields(remote).items():
            setattr(model, name, value)
        await flush(self._session)

    async def add_remote(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, remote: ProjectRemote
    ) -> None:
        self._session.add(
            ProjectRemoteModel(
                id=uuid.uuid4(),
                workspace_id=workspace_id,
                project_id=project_id,
                **_remote_fields(remote),
            )
        )
        await flush(self._session)

    async def imported(
        self, workspace_id: uuid.UUID, host: CodeHost
    ) -> dict[tuple[RemoteKind, str], uuid.UUID]:
        """The projects imported from `host`, by kind and full name."""
        rows = await self._session.execute(
            select(
                ProjectRemoteModel.kind, ProjectRemoteModel.full_name, ProjectRemoteModel.project_id
            ).where(
                ProjectRemoteModel.workspace_id == workspace_id, ProjectRemoteModel.host == host
            )
        )
        return {
            (cast(RemoteKind, kind), full_name): project_id for kind, full_name, project_id in rows
        }

    async def _get_model(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID
    ) -> ProjectModel | None:
        return await self._session.scalar(
            select(ProjectModel).where(
                ProjectModel.id == project_id, ProjectModel.workspace_id == workspace_id
            )
        )

    async def _assemble(
        self, workspace_id: uuid.UUID, models: Sequence[ProjectModel]
    ) -> list[Project]:
        """The projects with their links, milestones, remotes, and related task counts, in
        four queries for any number of projects."""
        if not models:
            return []
        ids = [model.id for model in models]
        links: dict[uuid.UUID, list[ProjectLink]] = {}
        for row in await self._session.scalars(
            select(ProjectLinkModel)
            .where(
                ProjectLinkModel.workspace_id == workspace_id,
                ProjectLinkModel.project_id.in_(ids),
            )
            .order_by(ProjectLinkModel.position, ProjectLinkModel.created_at, ProjectLinkModel.id)
        ):
            links.setdefault(row.project_id, []).append(_to_link(row))
        milestones: dict[uuid.UUID, list[Milestone]] = {}
        for row in await self._session.scalars(
            select(ProjectMilestoneModel)
            .where(
                ProjectMilestoneModel.workspace_id == workspace_id,
                ProjectMilestoneModel.project_id.in_(ids),
            )
            .order_by(
                ProjectMilestoneModel.position,
                ProjectMilestoneModel.created_at,
                ProjectMilestoneModel.id,
            )
        ):
            milestones.setdefault(row.project_id, []).append(_to_milestone(row))
        remotes = {
            row.project_id: _to_remote(row)
            for row in await self._session.scalars(
                select(ProjectRemoteModel).where(
                    ProjectRemoteModel.workspace_id == workspace_id,
                    ProjectRemoteModel.project_id.in_(ids),
                )
            )
        }
        tasks: dict[uuid.UUID, tuple[int, int]] = {}
        rows = await self._session.execute(
            select(
                RecordLinkModel.project_id,
                func.count(),
                func.sum(case((TaskModel.status == "completed", 1), else_=0)),
            )
            .join(
                TaskModel,
                (TaskModel.id == RecordLinkModel.task_id)
                & (TaskModel.workspace_id == RecordLinkModel.workspace_id),
            )
            .where(
                RecordLinkModel.workspace_id == workspace_id,
                RecordLinkModel.project_id.in_(ids),
            )
            .group_by(RecordLinkModel.project_id)
        )
        for project_id, total, done in rows:
            if project_id is not None:
                tasks[project_id] = (int(total), int(done or 0))
        return [
            Project(
                id=model.id,
                workspace_id=model.workspace_id,
                name=model.name,
                description=model.description,
                # The table's CHECK constraints limit `status` and `color` to these values.
                status=cast(ProjectStatus, model.status),
                favorite=model.favorite,
                color=cast(ProjectColor, model.color),
                tags=tuple(str(tag) for tag in model.tags),
                repo_url=model.repo_url,
                local_path=model.local_path,
                homepage_url=model.homepage_url,
                created_at=model.created_at,
                updated_at=model.updated_at,
                links=tuple(links.get(model.id, ())),
                milestones=tuple(milestones.get(model.id, ())),
                task_total=tasks.get(model.id, (0, 0))[0],
                task_done=tasks.get(model.id, (0, 0))[1],
                remote=remotes.get(model.id),
            )
            for model in models
        ]


async def remotes_due(
    session: AsyncSession, before: datetime, limit: int
) -> list[tuple[uuid.UUID, uuid.UUID]]:
    """Workspace and project IDs of remotes last refreshed before `before` whose host still has
    a connected account, least recently refreshed first. Across workspaces: for the worker."""
    rows = await session.execute(
        select(ProjectRemoteModel.workspace_id, ProjectRemoteModel.project_id)
        .join(
            ProjectAccountModel,
            (ProjectAccountModel.workspace_id == ProjectRemoteModel.workspace_id)
            & (ProjectAccountModel.host == ProjectRemoteModel.host),
        )
        .where(ProjectRemoteModel.synced_at < before)
        .order_by(ProjectRemoteModel.synced_at, ProjectRemoteModel.id)
        .limit(limit)
    )
    return [(workspace_id, project_id) for workspace_id, project_id in rows]


def _to_account(model: ProjectAccountModel) -> HostAccount:
    return HostAccount(
        id=model.id,
        workspace_id=model.workspace_id,
        host=cast(CodeHost, model.host),
        account_name=model.account_name,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


class SqlProjectAccountRepository:
    """Connected code host accounts. Credentials are stored as given (already encrypted)."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def all(self, workspace_id: uuid.UUID) -> list[HostAccount]:
        models = await self._session.scalars(
            select(ProjectAccountModel)
            .where(ProjectAccountModel.workspace_id == workspace_id)
            .order_by(ProjectAccountModel.host)
        )
        return [_to_account(model) for model in models]

    async def get(self, workspace_id: uuid.UUID, host: CodeHost) -> tuple[HostAccount, str] | None:
        """The account and its encrypted credentials."""
        model = await self._model(workspace_id, host)
        return None if model is None else (_to_account(model), model.credentials)

    async def put(self, account: HostAccount, credentials: str) -> None:
        """Insert the account, or replace the stored one for its host."""
        model = await self._model(account.workspace_id, account.host)
        if model is None:
            self._session.add(
                ProjectAccountModel(
                    id=account.id,
                    workspace_id=account.workspace_id,
                    host=account.host,
                    account_name=account.account_name,
                    credentials=credentials,
                    created_at=account.created_at,
                    updated_at=account.updated_at,
                )
            )
        else:
            model.account_name = account.account_name
            model.credentials = credentials
            model.updated_at = account.updated_at
        await flush(self._session)

    async def delete(self, workspace_id: uuid.UUID, host: CodeHost) -> bool:
        result = await self._session.execute(
            delete(ProjectAccountModel)
            .where(
                ProjectAccountModel.workspace_id == workspace_id,
                ProjectAccountModel.host == host,
            )
            .returning(ProjectAccountModel.id)
        )
        return result.first() is not None

    async def _model(self, workspace_id: uuid.UUID, host: CodeHost) -> ProjectAccountModel | None:
        return await self._session.scalar(
            select(ProjectAccountModel).where(
                ProjectAccountModel.workspace_id == workspace_id,
                ProjectAccountModel.host == host,
            )
        )


def build_remote_project_service(
    session: AsyncSession,
    hosts: CodeHosts,
    settings: Settings,
    clock: Callable[[], datetime] = utc_now,
) -> RemoteProjectService:
    projects = SqlProjectRepository(session)
    transaction = SqlTransaction(session)
    return RemoteProjectService(
        ProjectService(projects, transaction, clock),
        projects,
        SqlProjectAccountRepository(session),
        IntegrationSecretBox.from_settings(settings),
        hosts,
        transaction,
        clock,
    )
