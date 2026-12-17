"""Projects with their links and milestones. Every query is filtered by workspace, so callers
cannot reach other workspaces' rows."""

import uuid
from collections.abc import Sequence
from typing import Any, cast

from sqlalchemy import case, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import (
    ProjectLinkModel,
    ProjectMilestoneModel,
    ProjectModel,
    RecordLinkModel,
    TaskModel,
)
from orbit_api.repositories.transaction import flush
from orbit_api.services.projects.models import (
    Milestone,
    Project,
    ProjectColor,
    ProjectLink,
    ProjectStatus,
)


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
        for table in (ProjectLinkModel, ProjectMilestoneModel):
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
        """The projects with their links, milestones, and related task counts, in three
        queries for any number of projects."""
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
            )
            for model in models
        ]
