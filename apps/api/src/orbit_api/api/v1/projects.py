"""Projects in a workspace, with their quick links and milestones. Every route authorizes the
workspace through `WorkspaceDep` first."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Response, status

from orbit_api.api.auth import WorkspaceDep
from orbit_api.api.dependencies import LocalProjectServiceDep, ProjectServiceDep
from orbit_api.schemas.projects import (
    CreateProjectLinkRequest,
    CreateProjectMilestoneRequest,
    CreateProjectRequest,
    ImportLocalProjectsRequest,
    LocalProjectsStatusResponse,
    LocalRepositoriesResponse,
    LocalRepositoryResponse,
    ProjectGitStatsResponse,
    ProjectResponse,
    ProjectsResponse,
    ScanLocalProjectsRequest,
    UpdateProjectLinkRequest,
    UpdateProjectMilestoneRequest,
    UpdateProjectRequest,
)
from orbit_api.services.projects.models import (
    GitUnavailableError,
    LocalAccessOffError,
    MilestoneNotFoundError,
    NoLocalFolderError,
    NotARepositoryError,
    OutsideRootsError,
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
    except LocalAccessOffError:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This server doesn't let Projects read folders. "
            "Set ORBIT_PROJECTS_ROOTS to allow some.",
        ) from None
    except OutsideRootsError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "That folder doesn't exist or isn't inside a folder Projects may read.",
        ) from None
    except NotARepositoryError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "That folder isn't a git repository."
        ) from None
    except NoLocalFolderError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Add the project's folder on this computer first."
        ) from None
    except GitUnavailableError:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Git isn't installed or didn't answer in time."
        ) from None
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


# Repositories on this computer (declared before `/{project_id}`)

_LOCAL: dict[int | str, dict[str, Any]] = {
    409: {"description": "The server lets Projects read no folders, or a limit was reached."},
    422: {"description": "The folder is outside the allowed folders or isn't a repository."},
    503: {"description": "Git isn't available."},
}


@router.get("/local/status", summary="Whether projects can be found on this computer")
async def local_status(
    workspace: WorkspaceDep, local: LocalProjectServiceDep
) -> LocalProjectsStatusResponse:
    del workspace  # Authorizes the request; the answer is the server's.
    return LocalProjectsStatusResponse(
        enabled=bool(local.roots),
        roots=[str(root) for root in local.roots],
        git_available=local.git_available(),
    )


@router.post("/local/scan", summary="Find git repositories in a folder", responses=_LOCAL)
async def scan_local(
    body: ScanLocalProjectsRequest, workspace: WorkspaceDep, local: LocalProjectServiceDep
) -> LocalRepositoriesResponse:
    """Looks a few levels down, skipping hidden, dependency, and build folders. Reads each
    repository's `origin` address (credentials removed); nothing is saved."""
    with _errors():
        found = await local.scan(workspace.id, body.folder)
    return LocalRepositoriesResponse(
        repositories=[LocalRepositoryResponse.of(repository) for repository in found]
    )


@router.post(
    "/local/import",
    status_code=status.HTTP_201_CREATED,
    summary="Add projects from git repositories on this computer",
    responses=_LOCAL,
)
async def import_local(
    body: ImportLocalProjectsRequest, workspace: WorkspaceDep, local: LocalProjectServiceDep
) -> ProjectsResponse:
    """One project per folder, named after it, with its `origin` as the repository. Folders a
    project already uses are skipped; the response lists only the projects added."""
    with _errors():
        added = await local.import_folders(workspace.id, body.folders)
    return ProjectsResponse(projects=[ProjectResponse.of(project) for project in added])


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


@router.get("/{project_id}/git", summary="Get a project's git stats", responses=_LOCAL)
async def get_git_stats(
    project_id: ProjectId, workspace: WorkspaceDep, local: LocalProjectServiceDep
) -> ProjectGitStatsResponse:
    """Read from the project's folder on request: branch, last commit, uncommitted changes,
    commits ahead and behind, weekly activity, and languages. Nothing is stored. 409 if the
    project has no folder."""
    with _errors():
        return ProjectGitStatsResponse.of(await local.stats(workspace.id, project_id))
