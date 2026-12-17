"""Projects from code hosts: connecting accounts with tokens, listing and importing repositories,
refreshing their numbers (by request and by the worker), and keeping tokens private. The hosts
are fakes; the HTTP adapters are tested in `test_code_hosts.py`."""

import asyncio
import sqlite3
from collections.abc import Iterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.db.database import open_database
from orbit_api.main import create_app
from orbit_api.scheduler.worker import ReminderWorker, RemoteRefresh
from orbit_api.services.projects.models import (
    CODE_HOSTS,
    CodeHost,
    HostAuthError,
    HostCredentials,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
    NewRepository,
    RemoteMetric,
    RemoteRef,
    RemoteRepository,
)
from orbit_api.services.projects.remote import CodeHostClient
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

WORKSPACES = "/api/v1/workspaces"
TOKEN = "ghp_secret-token-value"

Headers = dict[str, str]
Json = dict[str, Any]


def repo(
    full_name: str,
    *,
    host: CodeHost = "github",
    stars: int = 1,
    private: bool = False,
    topics: tuple[str, ...] = (),
) -> RemoteRepository:
    return RemoteRepository(
        host=host,
        kind="repository",
        full_name=full_name,
        name=full_name.split("/")[1],
        description=f"About {full_name}",
        private=private,
        html_url=f"https://example.com/{full_name}",
        homepage_url="https://site.example.com",
        default_branch="main",
        language="Python",
        pushed_at=datetime(2026, 12, 1, tzinfo=UTC),
        topics=topics,
        metrics=(RemoteMetric("stars", stars),),
    )


class FakeHost:
    def __init__(self, host: CodeHost) -> None:
        self.host: CodeHost = host
        self.tokens = {TOKEN}
        self.repos: dict[str, RemoteRepository] = {}
        self.failure: Exception | None = None
        self.seen: list[HostCredentials] = []
        self.readmes: dict[str, bytes] = {}
        self.created: list[NewRepository] = []
        self.readme_branches: list[str | None] = []

    def _check(self, credentials: HostCredentials) -> None:
        self.seen.append(credentials)
        if self.failure is not None:
            raise self.failure
        if credentials.token not in self.tokens:
            raise HostAuthError

    async def account_name(self, credentials: HostCredentials) -> str:
        self._check(credentials)
        return "ada-codes"

    async def repositories(self, credentials: HostCredentials) -> list[RemoteRepository]:
        self._check(credentials)
        return list(self.repos.values())

    async def repository(self, credentials: HostCredentials, ref: RemoteRef) -> RemoteRepository:
        self._check(credentials)
        if ref.full_name not in self.repos:
            raise HostNotFoundError
        return self.repos[ref.full_name]

    async def readme(
        self, credentials: HostCredentials, ref: RemoteRef, branch: str | None
    ) -> bytes | None:
        self._check(credentials)
        self.readme_branches.append(branch)
        return self.readmes.get(ref.full_name)

    async def create_repository(
        self, credentials: HostCredentials, new: NewRepository
    ) -> RemoteRepository:
        self._check(credentials)
        self.created.append(new)
        full_name = f"{new.owner or 'ada'}/{new.name}"
        if full_name in self.repos:
            raise NameTakenError
        created = replace(repo(full_name, host=self.host, private=new.private), metrics=())
        self.repos[full_name] = created
        return created


class FakeHosts:
    def __init__(self) -> None:
        self.hosts: dict[CodeHost, FakeHost] = {host: FakeHost(host) for host in CODE_HOSTS}

    def client(self, host: CodeHost) -> CodeHostClient:
        return self.hosts[host]

    async def aclose(self) -> None:
        pass


@pytest.fixture
def hosts() -> FakeHosts:
    return FakeHosts()


@pytest.fixture
def github(hosts: FakeHosts) -> FakeHost:
    return hosts.hosts["github"]


@pytest.fixture
def settings(migrated_settings: Settings) -> Settings:
    return migrated_settings.model_copy(update={"local_open_registration": True})


@pytest.fixture
def client(settings: Settings, hosts: FakeHosts) -> Iterator[TestClient]:
    app = create_app(settings)
    app.state.password_hasher = FAST_PASSWORD_HASHER
    app.state.code_hosts = hosts
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def ada(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="ada@example.com", display_name="Ada"))


def projects_url(client: TestClient, headers: Headers) -> str:
    workspace: Json = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}/projects"


@pytest.fixture
def ws(client: TestClient, ada: Headers) -> str:
    return projects_url(client, ada)


def send(
    client: TestClient, method: str, url: str, headers: Headers, body: Json | None, status: int
) -> Json:
    response = client.request(method, url, json=body, headers=headers)
    assert response.status_code == status, response.text
    return response.json() if response.content else {}


def connect(client: TestClient, ws: str, ada: Headers, host: str = "github") -> Json:
    return send(client, "PUT", f"{ws}/hosts/{host}", ada, {"token": f" {TOKEN} "}, 200)


def import_repos(client: TestClient, ws: str, ada: Headers, *names: str) -> list[Json]:
    body = {"repositories": [{"kind": "repository", "full_name": name} for name in names]}
    found: list[Json] = send(client, "POST", f"{ws}/hosts/github/import", ada, body, 201)[
        "projects"
    ]
    return found


# Accounts


def test_connects_an_account_and_keeps_the_token_private(
    client: TestClient, ws: str, ada: Headers, github: FakeHost, settings: Settings
) -> None:
    account = connect(client, ws, ada)

    assert account["host"] == "github"
    assert account["account_name"] == "ada-codes"
    assert "token" not in account
    assert github.seen == [HostCredentials(TOKEN)]  # Trimmed, and checked with the host.
    listed = send(client, "GET", f"{ws}/hosts", ada, None, 200)
    assert [entry["host"] for entry in listed["accounts"]] == ["github"]
    assert TOKEN not in str(listed)
    with sqlite3.connect(settings.sqlite_path) as db:
        (stored,) = db.execute("SELECT credentials FROM project_accounts").fetchone()
    assert TOKEN not in stored


def test_a_refused_token_is_not_stored(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    send(client, "PUT", f"{ws}/hosts/github", ada, {"token": "wrong"}, 422)

    assert send(client, "GET", f"{ws}/hosts", ada, None, 200)["accounts"] == []


def test_bitbucket_needs_the_account_email(
    client: TestClient, ws: str, ada: Headers, hosts: FakeHosts
) -> None:
    send(client, "PUT", f"{ws}/hosts/bitbucket", ada, {"token": TOKEN}, 422)

    body = {"token": TOKEN, "username": "ada@example.com"}
    send(client, "PUT", f"{ws}/hosts/bitbucket", ada, body, 200)
    assert hosts.hosts["bitbucket"].seen == [HostCredentials(TOKEN, "ada@example.com")]


def test_rejects_unknown_hosts_and_bad_bodies(client: TestClient, ws: str, ada: Headers) -> None:
    send(client, "PUT", f"{ws}/hosts/gitlab", ada, {"token": TOKEN}, 422)
    send(client, "PUT", f"{ws}/hosts/github", ada, {"token": ""}, 422)
    send(client, "PUT", f"{ws}/hosts/github", ada, {"token": "a\nb"}, 422)
    send(client, "PUT", f"{ws}/hosts/github", ada, {"token": TOKEN, "extra": 1}, 422)


def test_host_failures_are_safe_errors(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.failure = HostUnavailableError()

    response = client.put(f"{ws}/hosts/github", json={"token": TOKEN}, headers=ada)

    assert response.status_code == 502
    assert TOKEN not in response.text


def test_disconnecting_keeps_imported_projects(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]

    send(client, "DELETE", f"{ws}/hosts/github", ada, None, 204)
    send(client, "DELETE", f"{ws}/hosts/github", ada, None, 409)

    assert send(client, "GET", f"{ws}/{project['id']}", ada, None, 200)["remote"] is not None
    send(client, "GET", f"{ws}/hosts/github/repositories", ada, None, 409)
    send(client, "POST", f"{ws}/{project['id']}/remote/sync", ada, None, 409)


# Importing


def test_lists_repositories_and_marks_imported_ones(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    send(client, "GET", f"{ws}/hosts/github/repositories", ada, None, 409)
    github.repos = {"ada/app": repo("ada/app"), "ada/site": repo("ada/site", private=True)}
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]

    listed = send(client, "GET", f"{ws}/hosts/github/repositories", ada, None, 200)

    assert [(entry["full_name"], entry["project_id"]) for entry in listed["repositories"]] == [
        ("ada/app", project["id"]),
        ("ada/site", None),
    ]
    assert listed["repositories"][1]["private"] is True
    assert listed["repositories"][0]["metrics"] == [{"key": "stars", "value": 1}]


def test_imports_repositories_as_projects_once(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app", stars=7, topics=("python", "fastapi"))
    connect(client, ws, ada)

    (project,) = import_repos(client, ws, ada, "ada/app", "ada/app")

    assert project["name"] == "app"
    assert project["description"] == "About ada/app"
    assert project["repo_url"] == "https://example.com/ada/app"
    assert project["homepage_url"] == "https://site.example.com"
    assert project["tags"] == ["python", "fastapi"]
    remote = project["remote"]
    assert remote["host"] == "github"
    assert remote["full_name"] == "ada/app"
    assert remote["default_branch"] == "main"
    assert remote["metrics"] == [{"key": "stars", "value": 7}]
    assert remote["sync_error"] is None
    assert import_repos(client, ws, ada, "ada/app") == []
    assert len(send(client, "GET", ws, ada, None, 200)["projects"]) == 1


def test_an_unknown_repository_imports_nothing(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    connect(client, ws, ada)
    body = {
        "repositories": [
            {"kind": "repository", "full_name": "ada/app"},
            {"kind": "repository", "full_name": "ada/gone"},
        ]
    }

    send(client, "POST", f"{ws}/hosts/github/import", ada, body, 422)

    assert send(client, "GET", ws, ada, None, 200)["projects"] == []


def test_import_rejects_bad_names(client: TestClient, ws: str, ada: Headers) -> None:
    connect(client, ws, ada)
    for name in ("../etc/passwd", "../app", "ada/..", "ada", "ada/app/extra", "ada/app?x=1"):
        body = {"repositories": [{"kind": "repository", "full_name": name}]}
        send(client, "POST", f"{ws}/hosts/github/import", ada, body, 422)
    send(client, "POST", f"{ws}/hosts/github/import", ada, {"repositories": []}, 422)


# Refreshing


def test_sync_refreshes_the_numbers_and_records_failures(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app", stars=1)
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]
    sync = f"{ws}/{project['id']}/remote/sync"

    github.repos["ada/app"] = repo("ada/app", stars=5, private=True)
    synced = send(client, "POST", sync, ada, None, 200)["remote"]
    assert synced["metrics"] == [{"key": "stars", "value": 5}]
    assert synced["private"] is True

    for failure, error in (
        (HostAuthError(), "access_denied"),
        (HostNotFoundError(), "not_found"),
        (HostUnavailableError(), "unavailable"),
    ):
        github.failure = failure
        failed = send(client, "POST", sync, ada, None, 200)["remote"]
        assert failed["sync_error"] == error
        assert failed["metrics"] == [{"key": "stars", "value": 5}]  # The last good numbers.

    github.failure = None
    assert send(client, "POST", sync, ada, None, 200)["remote"]["sync_error"] is None


def test_sync_needs_an_imported_project(client: TestClient, ws: str, ada: Headers) -> None:
    plain = send(client, "POST", ws, ada, {"name": "Plain"}, 201)

    send(client, "POST", f"{ws}/{plain['id']}/remote/sync", ada, None, 409)


def test_deleting_a_project_removes_its_remote(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]

    send(client, "DELETE", f"{ws}/{project['id']}", ada, None, 204)

    assert import_repos(client, ws, ada, "ada/app")[0]["remote"]["full_name"] == "ada/app"


def test_another_workspace_cant_use_the_account_or_project(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]
    grace = bearer(sign_up(client, email="grace@example.com", display_name="Grace"))
    theirs = projects_url(client, grace)

    assert send(client, "GET", f"{theirs}/hosts", grace, None, 200)["accounts"] == []
    send(client, "GET", f"{theirs}/hosts/github/repositories", grace, None, 409)
    send(client, "POST", f"{theirs}/{project['id']}/remote/sync", grace, None, 404)
    send(client, "GET", f"{ws}/hosts", grace, None, 404)


def test_the_worker_refreshes_stale_remotes(
    client: TestClient,
    ws: str,
    ada: Headers,
    github: FakeHost,
    hosts: FakeHosts,
    settings: Settings,
) -> None:
    github.repos["ada/app"] = repo("ada/app", stars=1)
    github.repos["ada/old"] = repo("ada/old", stars=1)
    connect(client, ws, ada)
    app, old = import_repos(client, ws, ada, "ada/app", "ada/old")
    github.repos["ada/app"] = repo("ada/app", stars=9)
    github.repos["ada/old"] = replace(repo("ada/old"), metrics=())

    async def run(now: datetime) -> int:
        database = await open_database(settings)
        try:
            worker = ReminderWorker(
                database, clock=lambda: now, remotes=RemoteRefresh(settings, hosts)
            )
            return await worker.refresh_remotes()
        finally:
            await database.dispose()

    now = datetime.now(UTC)
    assert asyncio.run(run(now)) == 0  # Just imported: still fresh.
    assert asyncio.run(run(now + timedelta(hours=7))) == 2

    refreshed = send(client, "GET", f"{ws}/{app['id']}", ada, None, 200)["remote"]
    assert refreshed["metrics"] == [{"key": "stars", "value": 9}]
    assert send(client, "GET", f"{ws}/{old['id']}", ada, None, 200)["remote"]["metrics"] == []

    send(client, "DELETE", f"{ws}/hosts/github", ada, None, 204)
    assert asyncio.run(run(now + timedelta(hours=20))) == 0  # No account: left alone.


# READMEs


def test_reads_the_readme_from_the_host(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    github.readmes["ada/app"] = "# App\n\nFrom GitHub \u2728\n".encode()
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]

    readme = send(client, "GET", f"{ws}/{project['id']}/readme", ada, None, 200)

    assert readme == {
        "source": "host",
        "name": "README.md",
        "content": "# App\n\nFrom GitHub \u2728\n",
        "truncated": False,
        "html_url": "https://example.com/ada/app",
    }
    assert github.readme_branches == ["main"]


def test_readme_errors_from_the_host(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]
    url = f"{ws}/{project['id']}/readme"

    send(client, "GET", url, ada, None, 404)  # The repository has none.
    github.failure = HostUnavailableError()
    send(client, "GET", url, ada, None, 502)
    github.failure = None
    send(client, "DELETE", f"{ws}/hosts/github", ada, None, 204)
    send(client, "GET", url, ada, None, 409)


def test_another_workspace_cant_read_the_readme(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    github.repos["ada/app"] = repo("ada/app")
    github.readmes["ada/app"] = b"# Private plans\n"
    connect(client, ws, ada)
    project = import_repos(client, ws, ada, "ada/app")[0]
    grace = bearer(sign_up(client, email="grace@example.com", display_name="Grace"))

    response = client.get(f"{projects_url(client, grace)}/{project['id']}/readme", headers=grace)

    assert response.status_code == 404
    assert "Private plans" not in response.text


# Creating repositories


def create(
    client: TestClient, ws: str, ada: Headers, body: Json, status: int, host: str = "github"
) -> Json:
    return send(client, "POST", f"{ws}/hosts/{host}/create", ada, body, status)


def test_creates_a_repository_as_a_new_project(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    connect(client, ws, ada)

    project = create(
        client, ws, ada, {"kind": "repository", "name": "fresh", "description": "New"}, 201
    )

    assert github.created == [NewRepository("repository", "fresh", "New", private=True)]
    assert project["name"] == "fresh"
    assert project["remote"]["full_name"] == "ada/fresh"
    assert project["repo_url"] == "https://example.com/ada/fresh"
    create(client, ws, ada, {"kind": "repository", "name": "fresh"}, 422)  # Taken.


def test_links_a_new_repository_to_an_existing_project(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    connect(client, ws, ada)
    project = send(client, "POST", ws, ada, {"name": "My idea"}, 201)
    body = {"kind": "repository", "name": "my-idea", "private": False, "project_id": project["id"]}

    linked = create(client, ws, ada, body, 201)

    assert linked["id"] == project["id"]
    assert linked["name"] == "My idea"
    assert linked["repo_url"] == "https://example.com/ada/my-idea"
    assert linked["remote"]["private"] is False
    assert len(send(client, "GET", ws, ada, None, 200)["projects"]) == 1
    create(client, ws, ada, {**body, "name": "again"}, 409)  # Already has one.
    assert [new.name for new in github.created] == ["my-idea"]


def test_create_checks_names_owners_and_connection(
    client: TestClient, ws: str, ada: Headers, hosts: FakeHosts
) -> None:
    create(client, ws, ada, {"kind": "repository", "name": "x"}, 409)  # Not connected.
    connect(client, ws, ada)
    for name in ("..", "a/b", "has space", "x" * 101):
        create(client, ws, ada, {"kind": "repository", "name": name}, 422)
    create(client, ws, ada, {"kind": "repository", "name": "ok", "owner": "../orgs"}, 422)

    body = {"token": TOKEN, "username": "ada@example.com"}
    send(client, "PUT", f"{ws}/hosts/bitbucket", ada, body, 200)
    create(client, ws, ada, {"kind": "repository", "name": "site"}, 422, "bitbucket")
    made = create(
        client, ws, ada, {"kind": "repository", "name": "site", "owner": "team"}, 201, "bitbucket"
    )
    assert made["remote"]["full_name"] == "team/site"
    assert hosts.hosts["github"].created == []


def test_another_workspace_cant_link_to_the_project(
    client: TestClient, ws: str, ada: Headers, github: FakeHost
) -> None:
    project = send(client, "POST", ws, ada, {"name": "Mine"}, 201)
    grace = bearer(sign_up(client, email="grace@example.com", display_name="Grace"))
    theirs = projects_url(client, grace)
    connect(client, theirs, grace)

    body = {"kind": "repository", "name": "steal", "project_id": project["id"]}
    send(client, "POST", f"{theirs}/hosts/github/create", grace, body, 404)
    assert github.created == []
