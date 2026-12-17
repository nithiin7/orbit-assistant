"""Projects in a workspace, with their quick links and milestones. Every route authorizes the
workspace through `WorkspaceDep` first."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Response, status

from orbit_api.api.auth import WorkspaceDep
from orbit_api.api.dependencies import ProjectServiceDep
from orbit_api.schemas.projects import (
    CreateProjectLinkRequest,
    CreateProjectMilestoneRequest,
    CreateProjectRequest,
    ProjectResponse,
    ProjectsResponse,
    UpdateProjectLinkRequest,
    UpdateProjectMilestoneRequest,
    UpdateProjectRequest,
)
from orbit_api.services.projects.models import (
    MilestoneNotFoundError,
    ProjectLimitError,
    ProjectLinkNotFoundError,
    ProjectNotFoundError,
)

router = APIRouter(
    prefix="/workspaces/{workspace_id}/projects",
    tags=["projects"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace, project, link, or milestone is not accessible."},
    },
)

ProjectId = Annotated[uuid.UUID, Path(description="The project's ID.")]
LinkId = Annotated[uuid.UUID, Path(description="The link's ID.")]
MilestoneId = Annotated[uuid.UUID, Path(description="The milestone's ID.")]

_LIMIT: dict[int | str, dict[str, Any]] = {
    409: {"description": "The workspace or project holds as many as it can."}
}


@contextmanager
def _errors() -> Generator[None]:
    """Map service errors to safe HTTP responses."""
    try:
        yield
    except ProjectNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found.") from None
    except ProjectLinkNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Link not found.") from None
    except MilestoneNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Milestone not found.") from None
    except ProjectLimitError as error:
        raise HTTPException(
            status.HTTP_409_CONFLICT, f"You can have at most {error.limit} {error.what} here."
        ) from None


# Projects


@router.get("", summary="List projects")
async def list_projects(workspace: WorkspaceDep, projects: ProjectServiceDep) -> ProjectsResponse:
    found = await projects.projects(workspace.id)
    return ProjectsResponse(projects=[ProjectResponse.of(project) for project in found])


@router.post("", status_code=status.HTTP_201_CREATED, summary="Create a project", responses=_LIMIT)
async def create_project(
    body: CreateProjectRequest, workspace: WorkspaceDep, projects: ProjectServiceDep
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(await projects.add(workspace.id, body.to_draft()))


@router.get("/{project_id}", summary="Get a project")
async def get_project(
    project_id: ProjectId, workspace: WorkspaceDep, projects: ProjectServiceDep
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(await projects.get(workspace.id, project_id))


@router.patch("/{project_id}", summary="Update a project")
async def update_project(
    project_id: ProjectId,
    body: UpdateProjectRequest,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.update(workspace.id, project_id, body.to_changes())
        )


@router.delete("/{project_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a project")
async def delete_project(
    project_id: ProjectId, workspace: WorkspaceDep, projects: ProjectServiceDep
) -> Response:
    """Deletes its links and milestones. Related tasks, notes, and documents stay."""
    with _errors():
        await projects.delete(workspace.id, project_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Links


@router.post(
    "/{project_id}/links",
    status_code=status.HTTP_201_CREATED,
    summary="Add a quick link to a project",
    responses=_LIMIT,
)
async def create_link(
    project_id: ProjectId,
    body: CreateProjectLinkRequest,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.add_link(workspace.id, project_id, body.to_draft())
        )


@router.patch("/{project_id}/links/{link_id}", summary="Change a project's quick link")
async def update_link(
    project_id: ProjectId,
    link_id: LinkId,
    body: UpdateProjectLinkRequest,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.update_link(workspace.id, project_id, link_id, body.to_changes())
        )


@router.delete("/{project_id}/links/{link_id}", summary="Remove a project's quick link")
async def delete_link(
    project_id: ProjectId, link_id: LinkId, workspace: WorkspaceDep, projects: ProjectServiceDep
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(await projects.delete_link(workspace.id, project_id, link_id))


# Milestones


@router.post(
    "/{project_id}/milestones",
    status_code=status.HTTP_201_CREATED,
    summary="Add a milestone to a project",
    responses=_LIMIT,
)
async def create_milestone(
    project_id: ProjectId,
    body: CreateProjectMilestoneRequest,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.add_milestone(workspace.id, project_id, body.to_draft())
        )


@router.patch("/{project_id}/milestones/{milestone_id}", summary="Change a milestone")
async def update_milestone(
    project_id: ProjectId,
    milestone_id: MilestoneId,
    body: UpdateProjectMilestoneRequest,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.update_milestone(
                workspace.id, project_id, milestone_id, body.to_changes()
            )
        )


@router.delete("/{project_id}/milestones/{milestone_id}", summary="Delete a milestone")
async def delete_milestone(
    project_id: ProjectId,
    milestone_id: MilestoneId,
    workspace: WorkspaceDep,
    projects: ProjectServiceDep,
) -> ProjectResponse:
    with _errors():
        return ProjectResponse.of(
            await projects.delete_milestone(workspace.id, project_id, milestone_id)
        )
