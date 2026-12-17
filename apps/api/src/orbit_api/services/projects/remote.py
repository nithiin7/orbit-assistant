"""Projects from code hosts: connecting a GitHub, Bitbucket, or Hugging Face account with a
read-only personal token, listing its repositories, importing them as projects, and keeping
each imported project's numbers (stars, forks, open issues, likes, downloads…) fresh.

Orbit only reads from the hosts, and only after someone connects an account. Tokens are stored
encrypted (with the integrations key) and never returned. A refresh changes only the remote's
numbers, never what the person wrote about the project.

Every method takes a `workspace_id` that the caller has already authorized.
"""

import json
import uuid
from collections.abc import Callable, Sequence
from dataclasses import replace
from datetime import datetime
from typing import Protocol, cast

from orbit_api.services.integrations.models import TokenStorageUnavailableError
from orbit_api.services.projects.models import (
    MAX_DESCRIPTION_LENGTH,
    MAX_IMPORT,
    MAX_NAME_LENGTH,
    MAX_TAG_LENGTH,
    MAX_TAGS,
    MAX_URL_LENGTH,
    REPOSITORY_NAME,
    AlreadyHasRemoteError,
    CodeHost,
    HostAccount,
    HostAuthError,
    HostCredentials,
    HostNotConnectedError,
    HostNotFoundError,
    HostUnavailableError,
    ListedRepository,
    NameTakenError,
    NewRepository,
    NoRemoteError,
    OwnerRequiredError,
    Project,
    ProjectChanges,
    ProjectDraft,
    ProjectRemote,
    Readme,
    RemoteKind,
    RemoteRef,
    RemoteRepository,
    SyncError,
    UsernameRequiredError,
    readme_text,
)
from orbit_api.services.projects.service import ProjectService
from orbit_api.services.transactions import Transaction
from orbit_api.utils.clock import utc_now


class CodeHostClient(Protocol):
    async def account_name(self, credentials: HostCredentials) -> str:
        """The account's name on the host; checks that the token works."""
        ...

    async def repositories(self, credentials: HostCredentials) -> list[RemoteRepository]:
        """The repositories the token can read, most recently changed first."""
        ...

    async def repository(self, credentials: HostCredentials, ref: RemoteRef) -> RemoteRepository:
        """One repository as it is now, with its numbers."""
        ...

    async def create_repository(
        self, credentials: HostCredentials, new: NewRepository
    ) -> RemoteRepository:
        """Create an empty repository and return it. Needs a token allowed to create them."""
        ...

    async def readme(
        self, credentials: HostCredentials, ref: RemoteRef, branch: str | None
    ) -> bytes | None:
        """The start of the README on `branch` (or the default one), at most
        `MAX_README_BYTES + 1` bytes; `None` without one."""
        ...


class CodeHosts(Protocol):
    def client(self, host: CodeHost) -> CodeHostClient: ...


class SecretBox(Protocol):
    def encrypt(self, plaintext: str) -> str: ...

    def decrypt(self, ciphertext: str) -> str: ...


class AccountRepository(Protocol):
    async def all(self, workspace_id: uuid.UUID) -> list[HostAccount]: ...

    async def get(self, workspace_id: uuid.UUID, host: CodeHost) -> tuple[HostAccount, str] | None:
        """The account and its encrypted credentials."""
        ...

    async def put(self, account: HostAccount, credentials: str) -> None:
        """Insert the account, or replace the stored one for its host."""
        ...

    async def delete(self, workspace_id: uuid.UUID, host: CodeHost) -> bool: ...


class RemoteStore(Protocol):
    async def put_remote(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, remote: ProjectRemote
    ) -> None: ...

    async def imported(
        self, workspace_id: uuid.UUID, host: CodeHost
    ) -> dict[tuple[RemoteKind, str], uuid.UUID]: ...

    async def add_remote(
        self, workspace_id: uuid.UUID, project_id: uuid.UUID, remote: ProjectRemote
    ) -> None:
        """Link an existing project without a remote to one; doesn't commit."""
        ...


class RemoteProjectService:
    def __init__(
        self,
        projects: ProjectService,
        remotes: RemoteStore,
        accounts: AccountRepository,
        secrets: SecretBox,
        hosts: CodeHosts,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._projects = projects
        self._remotes = remotes
        self._accounts = accounts
        self._secrets = secrets
        self._hosts = hosts
        self._transaction = transaction
        self._clock = clock

    # Accounts

    async def accounts(self, workspace_id: uuid.UUID) -> list[HostAccount]:
        return await self._accounts.all(workspace_id)

    async def connect(
        self, workspace_id: uuid.UUID, host: CodeHost, credentials: HostCredentials
    ) -> HostAccount:
        """Check the token with the host, then store it (replacing any earlier one)."""
        if host == "bitbucket" and not credentials.username:
            raise UsernameRequiredError
        if host != "bitbucket":
            credentials = HostCredentials(credentials.token)
        name = await self._hosts.client(host).account_name(credentials)
        sealed = self._secrets.encrypt(
            json.dumps({"token": credentials.token, "username": credentials.username})
        )
        now = self._clock()
        existing = await self._accounts.get(workspace_id, host)
        account = HostAccount(
            id=existing[0].id if existing else uuid.uuid4(),
            workspace_id=workspace_id,
            host=host,
            account_name=name[:200],
            created_at=existing[0].created_at if existing else now,
            updated_at=now,
        )
        await self._accounts.put(account, sealed)
        await self._transaction.commit()
        return account

    async def disconnect(self, workspace_id: uuid.UUID, host: CodeHost) -> None:
        """Forget the token. Imported projects stay, with their last numbers."""
        if not await self._accounts.delete(workspace_id, host):
            raise HostNotConnectedError
        await self._transaction.commit()

    # Importing

    async def repositories(self, workspace_id: uuid.UUID, host: CodeHost) -> list[ListedRepository]:
        credentials = await self._credentials(workspace_id, host)
        found = await self._hosts.client(host).repositories(credentials)
        imported = await self._remotes.imported(workspace_id, host)
        return [
            ListedRepository(repository, imported.get((repository.kind, repository.full_name)))
            for repository in found
        ]

    async def import_repositories(
        self, workspace_id: uuid.UUID, host: CodeHost, refs: Sequence[RemoteRef]
    ) -> list[Project]:
        """Add a project for each repository not already imported; return the new ones. Every
        repository is checked with the host first, so a bad one adds nothing."""
        credentials = await self._credentials(workspace_id, host)
        imported = await self._remotes.imported(workspace_id, host)
        wanted = list(dict.fromkeys(refs))[:MAX_IMPORT]
        available = {
            (repository.kind, repository.full_name): repository
            for repository in await self._hosts.client(host).repositories(credentials)
        }
        chosen: list[RemoteRepository] = []
        for ref in wanted:
            repository = available.get((ref.kind, ref.full_name))
            if repository is None:
                raise HostNotFoundError
            if (ref.kind, ref.full_name) not in imported:
                chosen.append(repository)
        now = self._clock()
        return [
            await self._projects.add(workspace_id, _draft(repository, now)) for repository in chosen
        ]

    # Creating

    async def create_repository(
        self,
        workspace_id: uuid.UUID,
        host: CodeHost,
        new: NewRepository,
        project_id: uuid.UUID | None = None,
    ) -> Project:
        """Create an empty repository on `host`, then link it: to the project `project_id`
        (which must not have a remote yet; its repository address is set) or to a new project
        named after it. Only ever run on a person's request, never by the agent."""
        if host == "bitbucket" and not new.owner:
            raise OwnerRequiredError
        # Both go into the host's API path.
        if not REPOSITORY_NAME.match(new.name) or (
            new.owner is not None and not REPOSITORY_NAME.match(new.owner)
        ):
            raise NameTakenError
        existing = None
        if project_id is not None:
            existing = await self._projects.get(workspace_id, project_id)
            if existing.remote is not None:
                raise AlreadyHasRemoteError
        credentials = await self._credentials(workspace_id, host)
        created = await self._hosts.client(host).create_repository(credentials, new)
        now = self._clock()
        if existing is None:
            return await self._projects.add(workspace_id, _draft(created, now))
        await self._remotes.add_remote(workspace_id, existing.id, _remote(created, now))
        return await self._projects.update(
            workspace_id, existing.id, ProjectChanges(repo_url=created.html_url)
        )

    # Refreshing

    async def sync(self, workspace_id: uuid.UUID, project_id: uuid.UUID) -> Project:
        """Read the project's repository from its host again. A failure is recorded on the
        remote (`sync_error`) rather than raised, so the old numbers stay visible."""
        project = await self._projects.get(workspace_id, project_id)
        remote = project.remote
        if remote is None:
            raise NoRemoteError
        now = self._clock()
        error: SyncError | None = None
        try:
            credentials = await self._credentials(workspace_id, remote.host)
            fresh = await self._hosts.client(remote.host).repository(
                credentials, RemoteRef(remote.kind, remote.full_name)
            )
        except (HostAuthError, TokenStorageUnavailableError):
            error = "access_denied"
        except HostNotFoundError:
            error = "not_found"
        except HostUnavailableError:
            error = "unavailable"
        else:
            remote = _remote(fresh, now)
        if error is not None:
            remote = replace(remote, synced_at=now, sync_error=error)
        await self._remotes.put_remote(workspace_id, project_id, remote)
        await self._transaction.commit()
        return await self._projects.get(workspace_id, project_id)

    async def readme(self, project: Project) -> Readme | None:
        """The README of the repository the project was imported from, if it has one."""
        remote = project.remote
        if remote is None:
            return None
        credentials = await self._credentials(project.workspace_id, remote.host)
        data = await self._hosts.client(remote.host).readme(
            credentials, RemoteRef(remote.kind, remote.full_name), remote.default_branch
        )
        if data is None:
            return None
        content, truncated = readme_text(data)
        return Readme(
            source="host",
            name="README.md",
            content=content,
            truncated=truncated,
            html_url=remote.html_url,
        )

    async def _credentials(self, workspace_id: uuid.UUID, host: CodeHost) -> HostCredentials:
        found = await self._accounts.get(workspace_id, host)
        if found is None:
            raise HostNotConnectedError
        data = json.loads(self._secrets.decrypt(found[1]))
        if not isinstance(data, dict):
            raise TokenStorageUnavailableError
        values = cast(dict[str, object], data)
        token, username = values.get("token"), values.get("username")
        if not isinstance(token, str):
            raise TokenStorageUnavailableError
        return HostCredentials(token, username if isinstance(username, str) else None)


def _remote(repository: RemoteRepository, now: datetime) -> ProjectRemote:
    return ProjectRemote(
        host=repository.host,
        kind=repository.kind,
        full_name=repository.full_name,
        private=repository.private,
        html_url=repository.html_url,
        default_branch=repository.default_branch,
        language=repository.language,
        pushed_at=repository.pushed_at,
        metrics=repository.metrics,
        synced_at=now,
    )


def _draft(repository: RemoteRepository, now: datetime) -> ProjectDraft:
    homepage = repository.homepage_url
    return ProjectDraft(
        name=repository.name[:MAX_NAME_LENGTH],
        description=repository.description[:MAX_DESCRIPTION_LENGTH],
        tags=tuple(topic for topic in repository.topics if len(topic) <= MAX_TAG_LENGTH)[:MAX_TAGS],
        repo_url=repository.html_url if len(repository.html_url) <= MAX_URL_LENGTH else None,
        homepage_url=homepage if homepage and len(homepage) <= MAX_URL_LENGTH else None,
        remote=_remote(repository, now),
    )
