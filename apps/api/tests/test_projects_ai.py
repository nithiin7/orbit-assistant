"""AI helpers for projects: permission, what the model sees, and how its replies are cleaned."""

import json
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.ai.health_assist import Provenance
from orbit_api.services.ai.projects_assist import (
    MAX_TASK_IDEAS,
    parse_review,
    parse_status,
    parse_task_ideas,
    review_lines,
)
from orbit_api.services.projects.models import Milestone, Project
from tests.ai_fakes import FakeProviderFactory, FakeState
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

AI_SETTINGS = "/api/v1/me/ai/settings"
Headers = dict[str, str]
Json = dict[str, Any]
PROVENANCE = Provenance(provider_name="Local", model="m", processing="local")


@pytest.fixture
def ai() -> FakeProviderFactory:
    return FakeProviderFactory(FakeState())


@pytest.fixture
def app(migrated_settings: Settings, ai: FakeProviderFactory) -> FastAPI:
    """Two local accounts are needed to test isolation, so registration is explicitly open."""
    app = create_app(migrated_settings.model_copy(update={"local_open_registration": True}))
    app.state.password_hasher = FAST_PASSWORD_HASHER
    app.state.ai_providers = ai
    return app


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def ada(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="ada@example.com", display_name="Ada"))


@pytest.fixture
def grace(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="grace@example.com", display_name="Grace"))


def workspace_url(client: TestClient, headers: Headers) -> str:
    workspace: Json = client.get("/api/v1/workspaces", headers=headers).json()["workspaces"][0]
    return f"/api/v1/workspaces/{workspace['id']}"


def post(client: TestClient, url: str, headers: Headers, body: Json, status: int = 201) -> Json:
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def enable_ai(client: TestClient, headers: Headers, modules: list[str]) -> None:
    provider = post(client, "/api/v1/me/ai/providers", headers, {"name": "Local", "kind": "ollama"})
    settings = {"enabled": True, "chat_provider_id": provider["id"], "chat_model": "chat-model"}
    assert client.patch(AI_SETTINGS, json=settings, headers=headers).status_code == 200
    client.patch(AI_SETTINGS, json={"modules": modules}, headers=headers)


def project_with_details(client: TestClient, ws: str, headers: Headers) -> tuple[Json, str]:
    project = post(client, f"{ws}/projects", headers, {"name": "Orbit", "description":
                   "A personal assistant", "repo_url": "https://github.com/secret/orbit-private",
                   "local_path": "/Users/ada/code/orbit"})  # fmt: skip
    url = f"{ws}/projects/{project['id']}"
    updated = post(client, f"{url}/milestones", headers, {"title": "Public beta",
                   "due_on": "2099-01-31"}, 201)  # fmt: skip
    post(client, f"{url}/links", headers, {"label": "Admin", "url": "https://admin.example.com"})
    task = post(client, f"{ws}/tasks", headers, {"title": "Write the onboarding screen"})
    linked = client.put(f"{ws}/links/project/{project['id']}/task/{task['id']}", headers=headers)
    assert linked.status_code in (200, 201, 204), linked.text
    milestone: str = updated["milestones"][0]["id"]
    return project, milestone


def test_project_helpers_need_ai_and_the_projects_module(
    client: TestClient, ada: Headers, grace: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    project, _ = project_with_details(client, ws, ada)
    url = f"{ws}/ai/projects/{project['id']}/status"

    assert client.post(url, headers=ada).status_code == 409
    enable_ai(client, ada, [])
    assert "projects" not in client.get(AI_SETTINGS, headers=ada).json()["modules"]
    assert client.post(url, headers=ada).status_code == 403

    # Another person can't reach Ada's project, even with AI allowed to read projects.
    enable_ai(client, grace, ["projects"])
    assert client.post(url, headers=grace).status_code in (403, 404)
    assert ai.state.requests == []


def test_checks_a_project_without_its_addresses_or_links(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    project, _ = project_with_details(client, ws, ada)
    enable_ai(client, ada, ["projects"])
    ai.state.script = lambda request: json.dumps(
        {
            "summary": "One milestone ahead, no tasks done yet.",
            "points": [
                {"tone": "attention", "text": "No tasks done."},
                {"tone": "good", "text": "x"},
            ],
            "next_steps": ["Finish onboarding"],
        }
    )

    result = post(client, f"{ws}/ai/projects/{project['id']}/status", ada, {}, 200)

    assert result["summary"] == "One milestone ahead, no tasks done yet."
    assert result["points"][0] == {"tone": "attention", "text": "No tasks done."}
    assert result["next_steps"] == ["Finish onboarding"]
    prompt = ai.state.last_prompt()
    assert "Public beta" in prompt
    assert "Write the onboarding screen" in prompt
    assert "A personal assistant" in prompt
    for secret in ("secret/orbit-private", "/Users/ada", "admin.example.com"):
        assert secret not in prompt


def test_suggests_tasks_for_a_milestone_skipping_linked_ones(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    project, milestone = project_with_details(client, ws, ada)
    enable_ai(client, ada, ["projects"])
    ai.state.script = lambda request: json.dumps(
        {
            "items": [
                {"title": "Write the onboarding screen", "note": "Already linked"},
                {"title": "Set up the beta signup", "note": "A waitlist form"},
            ]
        }
    )
    url = f"{ws}/ai/projects/{project['id']}/milestones"

    result = post(client, f"{url}/{milestone}/tasks", ada, {}, 200)

    assert result["items"] == [{"title": "Set up the beta signup", "note": "A waitlist form"}]
    assert "Public beta" in ai.state.last_prompt()
    assert client.post(f"{url}/{uuid.uuid4()}/tasks", headers=ada).status_code == 404


def test_drafts_a_doc_from_an_outline(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    project, _ = project_with_details(client, ws, ada)
    enable_ai(client, ada, ["projects"])
    ai.state.script = lambda request: json.dumps({"title": "", "markdown": "## Overview\n\nTODO"})
    body = {"title": "Orbit architecture", "outline": "## Overview\n\n## Components", "focus": ""}

    result = post(client, f"{ws}/ai/projects/{project['id']}/doc-draft", ada, body, 200)

    assert result["title"] == "Orbit architecture"
    assert result["markdown"] == "## Overview\n\nTODO"
    assert "## Components" in ai.state.last_prompt()
    empty = client.post(
        f"{ws}/ai/projects/{project['id']}/doc-draft", json={**body, "outline": ""}, headers=ada
    )
    assert empty.status_code == 422


def test_reviews_the_week_across_active_projects(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    enable_ai(client, ada, ["projects"])
    assert client.post(f"{ws}/ai/projects/review", headers=ada).status_code == 422
    project, _ = project_with_details(client, ws, ada)
    post(client, f"{ws}/projects", ada, {"name": "Old thing", "status": "archived"})
    ai.state.script = lambda request: json.dumps(
        {
            "summary": "A quiet week.",
            "projects": [{"number": 1, "text": "Beta is on track."}, {"number": 9, "text": "x"}],
            "focus": ["Ship the beta"],
        }
    )

    result = post(client, f"{ws}/ai/projects/review", ada, {}, 200)

    assert result["projects"] == [
        {"project_id": project["id"], "name": "Orbit", "text": "Beta is on track."}
    ]
    assert result["focus"] == ["Ship the beta"]
    assert "Old thing" not in ai.state.last_prompt()


def _project(milestones: tuple[Milestone, ...] = ()) -> Project:
    now = datetime(2027, 1, 10, 9, tzinfo=UTC)
    return Project(id=uuid.uuid4(), workspace_id=uuid.uuid4(), name="Orbit", description="",
                   status="active", favorite=False, color="blue", tags=(), repo_url=None,
                   local_path=None, homepage_url=None, created_at=now, updated_at=now,
                   milestones=milestones)  # fmt: skip


def _milestone(title: str, due_on: date | None, done_at: datetime | None) -> Milestone:
    now = datetime(2027, 1, 1, tzinfo=UTC)
    return Milestone(id=uuid.uuid4(), workspace_id=uuid.uuid4(), project_id=uuid.uuid4(),
                     title=title, due_on=due_on, done_at=done_at, position=0, created_at=now,
                     updated_at=now)  # fmt: skip


def test_review_lines_sort_milestones_into_done_overdue_and_coming_up() -> None:
    today = date(2027, 1, 10)
    project = _project(
        (
            _milestone("Alpha", date(2027, 1, 5), datetime(2027, 1, 8, tzinfo=UTC)),
            _milestone("Docs", date(2027, 1, 2), None),
            _milestone("Beta", date(2027, 2, 1), None),
            _milestone("Old", None, datetime(2026, 12, 1, tzinfo=UTC)),
        )
    )

    lines = review_lines([project], today)

    assert "Milestones done this week: Alpha" in lines
    assert "Overdue milestones: Docs" in lines
    assert "Coming up: Beta (due 01 Feb 2027)" in lines
    assert "Old" not in lines


def test_cleans_the_models_replies() -> None:
    ideas = parse_task_ideas(
        {"items": [{"title": f"Task {n % 20}"} for n in range(40)] + ["junk"]}, {"task 0"}
    )
    assert len(ideas) == MAX_TASK_IDEAS
    assert ideas[0].title == "Task 1"

    assert parse_status({"summary": ""}, PROVENANCE) is None
    check = parse_status(
        {"summary": "Fine", "points": [{"tone": "odd", "text": "Hm"}], "next_steps": "no"},
        PROVENANCE,
    )
    assert check is not None
    assert check.points[0].tone == "attention"
    assert check.next_steps == []

    review = parse_review(
        {
            "summary": "Ok",
            "projects": [
                {"number": True, "text": "x"},
                {"number": 1, "text": "y"},
                {"number": 1, "text": "again"},
            ],
        },
        [_project()],
        PROVENANCE,
    )
    assert review is not None
    assert [line.text for line in review.projects] == ["y"]
