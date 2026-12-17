"""Projects: adding, updating, and deleting projects, their quick links and milestones; task
progress through links between modules; search; and isolation between workspaces."""

from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

WORKSPACES = "/api/v1/workspaces"

Headers = dict[str, str]
Json = dict[str, Any]


@pytest.fixture
def client(migrated_settings: Settings) -> Iterator[TestClient]:
    """Two local accounts are needed to test isolation, so registration is explicitly open."""
    app = create_app(migrated_settings.model_copy(update={"local_open_registration": True}))
    app.state.password_hasher = FAST_PASSWORD_HASHER
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def ada(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="ada@example.com", display_name="Ada"))


@pytest.fixture
def grace(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="grace@example.com", display_name="Grace"))


def workspace_url(client: TestClient, headers: Headers) -> str:
    workspace: Json = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}"


@pytest.fixture
def ws(client: TestClient, ada: Headers) -> str:
    return workspace_url(client, ada)


def send(
    client: TestClient, method: str, url: str, headers: Headers, body: Json | None, status: int
) -> Json:
    response = client.request(method, url, json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def add_project(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    return send(client, "POST", f"{ws}/projects", headers, {"name": "Orbit", **fields}, 201)


def test_creates_a_project_with_defaults(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada)

    assert project["name"] == "Orbit"
    assert project["description"] == ""
    assert project["status"] == "active"
    assert project["favorite"] is False
    assert project["color"] == "blue"
    assert project["tags"] == []
    assert project["repo_url"] is None
    assert project["local_path"] is None
    assert project["links"] == []
    assert project["milestones"] == []
    assert (project["task_total"], project["task_done"]) == (0, 0)


def test_creates_a_project_with_every_field(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(
        client,
        ws,
        ada,
        description="Personal assistant",
        status="paused",
        favorite=True,
        color="violet",
        tags=["web", "Web", "python"],
        repo_url="git@github.com:me/orbit.git",
        local_path="/Users/me/code/orbit",
        homepage_url="https://orbit.example.com",
    )

    assert project["tags"] == ["web", "python"]
    assert project["repo_url"] == "git@github.com:me/orbit.git"
    assert project["local_path"] == "/Users/me/code/orbit"
    assert project["homepage_url"] == "https://orbit.example.com"
    assert project["favorite"] is True


@pytest.mark.parametrize(
    "fields",
    [
        {"name": ""},
        {"repo_url": "javascript:alert(1)"},
        {"repo_url": "ftp://example.com/repo"},
        {"local_path": "code/orbit"},
        {"local_path": "~/code/orbit"},
        {"homepage_url": "javascript:alert(1)"},
        {"status": "done"},
        {"color": "black"},
        {"tags": ["x"] * 11},
        {"unknown": True},
    ],
)
def test_rejects_invalid_projects(client: TestClient, ws: str, ada: Headers, fields: Json) -> None:
    body = {"name": "Orbit", **fields}
    send(client, "POST", f"{ws}/projects", ada, body, 422)


def test_accepts_windows_paths_and_web_repos(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(
        client, ws, ada, local_path="C:\\code\\orbit", repo_url="https://github.com/me/orbit"
    )

    assert project["local_path"] == "C:\\code\\orbit"


def test_lists_favourites_first_then_by_name(client: TestClient, ws: str, ada: Headers) -> None:
    add_project(client, ws, ada, name="Zeta")
    add_project(client, ws, ada, name="Alpha")
    add_project(client, ws, ada, name="Mid", favorite=True)

    listed = send(client, "GET", f"{ws}/projects", ada, None, 200)["projects"]

    assert [project["name"] for project in listed] == ["Mid", "Alpha", "Zeta"]


def test_updates_and_clears_fields(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada, repo_url="https://github.com/me/orbit")
    url = f"{ws}/projects/{project['id']}"

    updated = send(
        client, "PATCH", url, ada, {"favorite": True, "repo_url": None, "status": "archived"}, 200
    )

    assert updated["favorite"] is True
    assert updated["repo_url"] is None
    assert updated["status"] == "archived"
    send(client, "PATCH", url, ada, {}, 422)
    send(client, "PATCH", url, ada, {"name": None}, 422)


def test_links_are_added_changed_and_removed(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada)
    url = f"{ws}/projects/{project['id']}/links"

    first = send(client, "POST", url, ada, {"label": "Vercel", "url": "https://vercel.com/x"}, 201)
    both = send(
        client, "POST", url, ada, {"label": "CMS", "url": "https://app.contentful.com/s"}, 201
    )
    assert [link["label"] for link in both["links"]] == ["Vercel", "CMS"]

    link_id = first["links"][0]["id"]
    renamed = send(client, "PATCH", f"{url}/{link_id}", ada, {"label": "Deployments"}, 200)
    assert renamed["links"][0]["label"] == "Deployments"

    removed = send(client, "DELETE", f"{url}/{link_id}", ada, None, 200)
    assert [link["label"] for link in removed["links"]] == ["CMS"]
    send(client, "DELETE", f"{url}/{link_id}", ada, None, 404)
    send(client, "POST", url, ada, {"label": "Bad", "url": "javascript:alert(1)"}, 422)


def test_milestones_are_ticked_off(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada)
    url = f"{ws}/projects/{project['id']}/milestones"

    added = send(client, "POST", url, ada, {"title": "Beta", "due_on": "2027-01-31"}, 201)
    milestone = added["milestones"][0]
    assert milestone["done_at"] is None

    done = send(client, "PATCH", f"{url}/{milestone['id']}", ada, {"done": True}, 200)
    assert done["milestones"][0]["done_at"] is not None

    undone = send(
        client, "PATCH", f"{url}/{milestone['id']}", ada, {"done": False, "due_on": None}, 200
    )
    assert undone["milestones"][0]["done_at"] is None
    assert undone["milestones"][0]["due_on"] is None

    deleted = send(client, "DELETE", f"{url}/{milestone['id']}", ada, None, 200)
    assert deleted["milestones"] == []


def test_counts_related_tasks_for_progress(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada)
    tasks = [
        send(client, "POST", f"{ws}/tasks", ada, {"title": title}, 201)["id"]
        for title in ("Design", "Build")
    ]
    for task_id in tasks:
        response = client.put(f"{ws}/links/project/{project['id']}/task/{task_id}", headers=ada)
        assert response.status_code == 204, response.text
    client.post(f"{ws}/tasks/{tasks[0]}/complete", headers=ada)

    found = send(client, "GET", f"{ws}/projects/{project['id']}", ada, None, 200)

    assert (found["task_total"], found["task_done"]) == (2, 1)
    related = send(client, "GET", f"{ws}/links/task/{tasks[1]}", ada, None, 200)["records"]
    assert [(record["kind"], record["title"]) for record in related] == [("project", "Orbit")]


def test_deleting_a_project_keeps_its_tasks(client: TestClient, ws: str, ada: Headers) -> None:
    project = add_project(client, ws, ada)
    send(client, "POST", f"{ws}/projects/{project['id']}/links", ada,
         {"label": "Site", "url": "https://example.com"}, 201)  # fmt: skip
    task_id = send(client, "POST", f"{ws}/tasks", ada, {"title": "Ship"}, 201)["id"]
    client.put(f"{ws}/links/project/{project['id']}/task/{task_id}", headers=ada)

    assert client.delete(f"{ws}/projects/{project['id']}", headers=ada).status_code == 204

    send(client, "GET", f"{ws}/projects/{project['id']}", ada, None, 404)
    send(client, "GET", f"{ws}/tasks/{task_id}", ada, None, 200)
    assert send(client, "GET", f"{ws}/links/task/{task_id}", ada, None, 200)["records"] == []


def test_projects_are_found_by_search(client: TestClient, ws: str, ada: Headers) -> None:
    add_project(client, ws, ada, name="Lighthouse", description="Static site generator")

    hits = send(client, "GET", f"{ws}/search/results?q=lighthouse", ada, None, 200)["hits"]

    assert [(hit["entity_type"], hit["title"]) for hit in hits] == [("project", "Lighthouse")]


def test_projects_stay_in_their_workspace(
    client: TestClient, ws: str, ada: Headers, grace: Headers
) -> None:
    project = add_project(client, ws, ada)
    theirs = workspace_url(client, grace)

    assert send(client, "GET", f"{theirs}/projects", grace, None, 200)["projects"] == []
    send(client, "GET", f"{theirs}/projects/{project['id']}", grace, None, 404)
    send(client, "PATCH", f"{theirs}/projects/{project['id']}", grace, {"name": "Mine"}, 404)
    send(
        client,
        "POST",
        f"{theirs}/projects/{project['id']}/links",
        grace,
        {"label": "x", "url": "https://example.com"},
        404,
    )
    assert client.delete(f"{theirs}/projects/{project['id']}", headers=grace).status_code == 404
    assert send(client, "GET", f"{ws}/projects/{project['id']}", ada, None, 200)["name"] == "Orbit"
