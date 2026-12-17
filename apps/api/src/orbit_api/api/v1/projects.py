"""Projects in a workspace, with their quick links and milestones. Every route authorizes the
workspace through `WorkspaceDep` first."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Response, status

from orbit_api.api.auth import WorkspaceDep
from orbit_api.api.dependencies import (
    LocalProjectServiceDep,
    ProjectServiceDep,
    ReadmeServiceDep,
    RemoteProjectServiceDep,
)
from orbit_api.schemas.projects import (
    CloneProjectRequest,
    CodeHostAccountResponse,
    CodeHostAccountsResponse,
    CodeHostRepositoriesResponse,
    CodeHostRepositoryResponse,
    ConnectCodeHostRequest,
    CreateCodeHostRepositoryRequest,
    CreateProjectLinkRequest,
    CreateProjectMilestoneRequest,
    CreateProjectRequest,
    ImportCodeHostRepositoriesRequest,
    ImportLocalProjectsRequest,
    LocalProjectsStatusResponse,
    LocalRepositoriesResponse,
    LocalRepositoryResponse,
    ProjectGitStatsResponse,
    ProjectReadmeResponse,
    ProjectResponse,
    ProjectsResponse,
    ScanLocalProjectsRequest,
    UpdateProjectLinkRequest,
    UpdateProjectMilestoneRequest,
    UpdateProjectRequest,
)
from orbit_api.services.integrations.models import TokenStorageUnavailableError
from orbit_api.services.projects.models import (
    AlreadyHasFolderError,
    AlreadyHasRemoteError,
    CloneFailedError,
    CodeHost,
    GitUnavailableError,
    HostAuthError,
    HostCredentials,
    HostNotConnectedError,
    HostNotFoundError,
    HostUnavailableError,
    LocalAccessOffError,
    MilestoneNotFoundError,
    NameTakenError,
    NoLocalFolderError,
    NoReadmeError,
    NoRemoteError,
    NoRepositoryError,
    NotARepositoryError,
    OutsideRootsError,
    OwnerRequiredError,
    ProjectLimitError,
    ProjectLinkNotFoundError,
    ProjectNotFoundError,
    RemoteRef,
    TargetExistsError,
    UsernameRequiredError,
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
Host = Annotated[CodeHost, Path(description="`github`, `bitbucket`, or `huggingface`.")]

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
    except HostNotConnectedError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Connect the account first.") from None
    except TokenStorageUnavailableError:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This server can't store tokens. Set ORBIT_INTEGRATIONS_SECRET_KEY, or reconnect "
            "the account if the key changed.",
        ) from None
    except NameTakenError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The host refused that name: it may be taken, or not allowed there.",
        ) from None
    except OwnerRequiredError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Name the Bitbucket workspace to create it in."
        ) from None
    except AlreadyHasRemoteError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This project already has a code host repository."
        ) from None
    except AlreadyHasFolderError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This project already has a folder on this computer."
        ) from None
    except NoRepositoryError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Add an HTTPS or SSH repository address to clone first."
        ) from None
    except TargetExistsError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Something with that name is already in the folder."
        ) from None
    except CloneFailedError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Git couldn't clone it. Check that your SSH key or saved credentials can reach "
            "the repository.",
        ) from None
    except NoReadmeError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "No README found.") from None
    except NoRemoteError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This project wasn't imported from a code host."
        ) from None
    except UsernameRequiredError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Bitbucket needs the email of the Atlassian account the token belongs to.",
        ) from None
    except HostAuthError:
        # Not 401: that would sign the person out of Orbit.
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The host refused the token. Check it and its permissions, then connect again.",
        ) from None
    except HostNotFoundError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "A repository wasn't found, or the token can't read it.",
        ) from None
    except HostUnavailableError:
        raise HTTPException(
            status.HTTP_502_BAD_GATEWAY,
            "The host didn't answer or is limiting requests. Try again in a while.",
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


# Code hosts (declared before `/{project_id}`)

_HOSTS: dict[int | str, dict[str, Any]] = {
    409: {"description": "No account is connected, tokens can't be stored, or a limit."},
    422: {"description": "The host refused the token, or a repository wasn't found."},
    502: {"description": "The host didn't answer."},
}


@router.get("/hosts", summary="List connected code host accounts")
async def list_hosts(
    workspace: WorkspaceDep, remote: RemoteProjectServiceDep
) -> CodeHostAccountsResponse:
    accounts = await remote.accounts(workspace.id)
    return CodeHostAccountsResponse(
        accounts=[CodeHostAccountResponse.of(account) for account in accounts]
    )


@router.put("/hosts/{host}", summary="Connect a code host account", responses=_HOSTS)
async def connect_host(
    host: Host,
    body: ConnectCodeHostRequest,
    workspace: WorkspaceDep,
    remote: RemoteProjectServiceDep,
) -> CodeHostAccountResponse:
    """Checks the token with the host, then stores it encrypted, replacing any earlier one. Use
    a read-only token; it is never returned."""
    with _errors():
        account = await remote.connect(
            workspace.id, host, HostCredentials(body.token, body.username)
        )
    return CodeHostAccountResponse.of(account)


@router.delete(
    "/hosts/{host}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Disconnect a code host account",
    responses=_HOSTS,
)
async def disconnect_host(
    host: Host, workspace: WorkspaceDep, remote: RemoteProjectServiceDep
) -> Response:
    """Forgets the token. Projects imported from the host stay, with their last numbers."""
    with _errors():
        await remote.disconnect(workspace.id, host)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.get(
    "/hosts/{host}/repositories",
    summary="List the repositories a code host account can read",
    responses=_HOSTS,
)
async def list_host_repositories(
    host: Host, workspace: WorkspaceDep, remote: RemoteProjectServiceDep
) -> CodeHostRepositoriesResponse:
    with _errors():
        found = await remote.repositories(workspace.id, host)
    return CodeHostRepositoriesResponse(
        repositories=[CodeHostRepositoryResponse.of(listed) for listed in found]
    )


@router.post(
    "/hosts/{host}/import",
    status_code=status.HTTP_201_CREATED,
    summary="Add projects from code host repositories",
    responses=_HOSTS,
)
async def import_host_repositories(
    host: Host,
    body: ImportCodeHostRepositoriesRequest,
    workspace: WorkspaceDep,
    remote: RemoteProjectServiceDep,
) -> ProjectsResponse:
    """One project per repository, with its name, description, address, website, and topics
    as tags. Repositories already imported are skipped; the response lists only the projects
    added."""
    refs = [RemoteRef(entry.kind, entry.full_name) for entry in body.repositories]
    with _errors():
        added = await remote.import_repositories(workspace.id, host, refs)
    return ProjectsResponse(projects=[ProjectResponse.of(project) for project in added])


@router.post(
    "/hosts/{host}/create",
    status_code=status.HTTP_201_CREATED,
    summary="Create a repository on a code host",
    responses=_HOSTS,
)
async def create_host_repository(
    host: Host,
    body: CreateCodeHostRepositoryRequest,
    workspace: WorkspaceDep,
    remote: RemoteProjectServiceDep,
) -> ProjectResponse:
    """Creates an empty repository with the connected account's token (which must be allowed to
    create repositories), then adds a project for it, or links it to `project_id`."""
    with _errors():
        project = await remote.create_repository(workspace.id, host, body.to_new(), body.project_id)
    return ProjectResponse.of(project)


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


@router.post(
    "/{project_id}/remote/sync",
    summary="Refresh a project's numbers from its code host",
    responses=_HOSTS,
)
async def sync_remote(
    project_id: ProjectId, workspace: WorkspaceDep, remote: RemoteProjectServiceDep
) -> ProjectResponse:
    """A failed refresh is recorded on the remote (`sync_error`) and keeps the old numbers. 409
    if the project wasn't imported from a code host."""
    with _errors():
        return ProjectResponse.of(await remote.sync(workspace.id, project_id))


@router.get(
    "/{project_id}/readme",
    summary="Get a project's README",
    responses={**_HOSTS, 404: {"description": "The project or its README isn't there."}},
)
async def get_readme(
    project_id: ProjectId, workspace: WorkspaceDep, readmes: ReadmeServiceDep
) -> ProjectReadmeResponse:
    """From the project's folder on this computer when it has an allowed one with a README,
    otherwise from the code host it was imported from. At most 256 KB; nothing is stored."""
    with _errors():
        return ProjectReadmeResponse.of(await readmes.readme(workspace.id, project_id))


@router.post(
    "/{project_id}/clone",
    summary="Clone a project's repository to this computer",
    responses={**_LOCAL, **_HOSTS},
)
async def clone_project(
    project_id: ProjectId,
    body: CloneProjectRequest,
    workspace: WorkspaceDep,
    local: LocalProjectServiceDep,
) -> ProjectResponse:
    """Runs `git clone` (HTTPS or SSH, no submodules, up to five minutes) with your own git
    credentials into a new folder inside `folder`, then makes it the project's folder."""
    with _errors():
        return ProjectResponse.of(
            await local.clone(workspace.id, project_id, body.folder, body.name)
        )
