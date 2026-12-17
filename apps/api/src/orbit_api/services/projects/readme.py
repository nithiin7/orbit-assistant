"""A project's README: from its folder on this computer when it has one there, otherwise from
the code host it was imported from. Read on request; nothing is stored.

Every method takes a `workspace_id` that the caller has already authorized.
"""

import uuid

from orbit_api.services.projects.local import LocalProjectService
from orbit_api.services.projects.models import NoReadmeError, Readme
from orbit_api.services.projects.remote import RemoteProjectService
from orbit_api.services.projects.service import ProjectService


class ReadmeService:
    def __init__(
        self,
        projects: ProjectService,
        local: LocalProjectService,
        remote: RemoteProjectService,
    ) -> None:
        self._projects = projects
        self._local = local
        self._remote = remote

    async def readme(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Readme:
        project = await self._projects.get(workspace_id, project_id)
        found = await self._local.readme(project) or await self._remote.readme(project)
        if found is None:
            raise NoReadmeError
        return found
