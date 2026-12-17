"""Projects: things being built, each with its repository, the folder it lives in on this
computer, quick links (deployment, analytics, CMS…), and milestones. Tasks, notes, and documents
relate to a project through links between modules; a project counts its related tasks for
progress.

Every method takes a `workspace_id` that the caller has already authorized (the `WorkspaceDep`
API dependency does this), and repositories filter every query by it.
"""

import uuid
from collections.abc import Callable, Iterable
from dataclasses import replace
from datetime import datetime
from typing import Protocol

from orbit_api.services.projects.models import (
    MAX_LINKS,
    MAX_MILESTONES,
    MAX_PROJECTS,
    LinkChanges,
    LinkDraft,
    Milestone,
    MilestoneChanges,
    MilestoneDraft,
    MilestoneNotFoundError,
    Project,
    ProjectChanges,
    ProjectDraft,
    ProjectLimitError,
    ProjectLink,
    ProjectLinkNotFoundError,
    ProjectNotFoundError,
)
from orbit_api.services.transactions import Transaction
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now


class ProjectRepository(Protocol):
    async def all(self, workspace_id: uuid.UUID) -> list[Project]:
        """Every project in the workspace with its links, milestones, and task counts,
        favourites first, then by name."""
        ...

    async def get(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Project | None:
        """The project with its links, milestones, and task counts, only if it belongs to
        `workspace_id`."""
        ...

    async def count(self, workspace_id: uuid.UUID) -> int: ...

    async def add(self, project: Project) -> None:
        """Insert the project, and its remote if it has one."""
        ...

    async def save(self, project: Project) -> None:
        """Store an existing project's own fields (not its links or milestones)."""
        ...

    async def delete(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> bool:
        """Delete the project with its links, milestones, remote, and links between
        modules."""
        ...

    async def put_link(self, link: ProjectLink) -> None:
        """Insert the link, or store its fields if it exists."""
        ...

    async def delete_link(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, link_id: uuid.UUID
    ) -> bool: ...

    async def put_milestone(self, milestone: Milestone) -> None:
        """Insert the milestone, or store its fields if it exists."""
        ...

    async def delete_milestone(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, milestone_id: uuid.UUID
    ) -> bool: ...


class ProjectService:
    def __init__(
        self,
        projects: ProjectRepository,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._projects = projects
        self._transaction = transaction
        self._clock = clock

    # Projects

    async def projects(self, workspace_id: uuid.UUID) -> list[Project]:
        return await self._projects.all(workspace_id)

    async def get(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Project:
        project = await self._projects.get(workspace_id, project_id)
        if project is None:
            raise ProjectNotFoundError
        return project

    async def add(self, workspace_id: uuid.UUID, draft: ProjectDraft) -> Project:
        if await self._projects.count(workspace_id) >= MAX_PROJECTS:
            raise ProjectLimitError("projects", MAX_PROJECTS)
        now = self._clock()
        project = Project(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            name=draft.name,
            description=draft.description,
            status=draft.status,
            favorite=draft.favorite,
            color=draft.color,
            tags=_tags(draft.tags),
            repo_url=draft.repo_url,
            local_path=draft.local_path,
            homepage_url=draft.homepage_url,
            created_at=now,
            updated_at=now,
            remote=draft.remote,
        )
        await self._projects.add(project)
        await self._transaction.commit()
        return project

    async def update(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, changes: ProjectChanges
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        updated = replace(
            project,
            name=project.name if changes.name is UNSET else changes.name,
            description=project.description
            if changes.description is UNSET
            else changes.description,
            status=project.status if changes.status is UNSET else changes.status,
            favorite=project.favorite if changes.favorite is UNSET else changes.favorite,
            color=project.color if changes.color is UNSET else changes.color,
            tags=project.tags if changes.tags is UNSET else _tags(changes.tags),
            repo_url=project.repo_url if changes.repo_url is UNSET else changes.repo_url,
            local_path=project.local_path if changes.local_path is UNSET else changes.local_path,
            homepage_url=project.homepage_url
            if changes.homepage_url is UNSET
            else changes.homepage_url,
        )
        if updated == project:
            return project
        updated = replace(updated, updated_at=self._clock())
        await self._projects.save(updated)
        await self._transaction.commit()
        return updated

    async def delete(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> None:
        """Delete the project, its links, and its milestones. Related tasks, notes, and
        documents stay; only their links to the project go."""
        if not await self._projects.delete(workspace_id, project_id):
            raise ProjectNotFoundError
        await self._transaction.commit()

    # Links

    async def add_link(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, draft: LinkDraft
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        if len(project.links) >= MAX_LINKS:
            raise ProjectLimitError("links", MAX_LINKS)
        link = ProjectLink(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            project_id=project_id,
            label=draft.label,
            url=draft.url,
            position=_next_position(project.links),
            created_at=self._clock(),
        )
        await self._projects.put_link(link)
        return await self._touch(project)

    async def update_link(
        self,
        workspace_id: uuid.UUID,
        project_id: uuid.UUID,
        link_id: uuid.UUID,
        changes: LinkChanges,
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        link = next((entry for entry in project.links if entry.id == link_id), None)
        if link is None:
            raise ProjectLinkNotFoundError
        updated = replace(
            link,
            label=link.label if changes.label is UNSET else changes.label,
            url=link.url if changes.url is UNSET else changes.url,
        )
        if updated == link:
            return project
        await self._projects.put_link(updated)
        return await self._touch(project)

    async def delete_link(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, link_id: uuid.UUID
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        if not await self._projects.delete_link(workspace_id, project_id, link_id):
            raise ProjectLinkNotFoundError
        return await self._touch(project)

    # Milestones

    async def add_milestone(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, draft: MilestoneDraft
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        if len(project.milestones) >= MAX_MILESTONES:
            raise ProjectLimitError("milestones", MAX_MILESTONES)
        now = self._clock()
        milestone = Milestone(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            project_id=project_id,
            title=draft.title,
            due_on=draft.due_on,
            done_at=None,
            position=_next_position(project.milestones),
            created_at=now,
            updated_at=now,
        )
        await self._projects.put_milestone(milestone)
        return await self._touch(project)

    async def update_milestone(
        self,
        workspace_id: uuid.UUID,
        project_id: uuid.UUID,
        milestone_id: uuid.UUID,
        changes: MilestoneChanges,
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        milestone = next((entry for entry in project.milestones if entry.id == milestone_id), None)
        if milestone is None:
            raise MilestoneNotFoundError
        now = self._clock()
        done_at = milestone.done_at
        if changes.done is not UNSET and changes.done != (done_at is not None):
            done_at = now if changes.done else None
        updated = replace(
            milestone,
            title=milestone.title if changes.title is UNSET else changes.title,
            due_on=milestone.due_on if changes.due_on is UNSET else changes.due_on,
            done_at=done_at,
        )
        if updated == milestone:
            return project
        await self._projects.put_milestone(replace(updated, updated_at=now))
        return await self._touch(project)

    async def delete_milestone(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, milestone_id: uuid.UUID
    ) -> Project:
        project = await self.get(workspace_id, project_id)
        if not await self._projects.delete_milestone(workspace_id, project_id, milestone_id):
            raise MilestoneNotFoundError
        return await self._touch(project)

    async def _touch(self, project: Project) -> Project:
        """Mark the project changed, commit, and return it as stored."""
        await self._projects.save(replace(project, updated_at=self._clock()))
        await self._transaction.commit()
        return await self.get(project.workspace_id, project.id)


def _next_position(entries: Iterable[ProjectLink | Milestone]) -> int:
    return max((entry.position for entry in entries), default=-1) + 1


def _tags(tags: Iterable[str]) -> tuple[str, ...]:
    """Tags with duplicates (ignoring case) removed, keeping the first spelling and order."""
    seen: set[str] = set()
    kept: list[str] = []
    for tag in tags:
        folded = tag.casefold()
        if folded not in seen:
            seen.add(folded)
            kept.append(tag)
    return tuple(kept)
