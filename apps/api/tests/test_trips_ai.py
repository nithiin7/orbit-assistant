"""AI packing ideas for a trip: permission, what the model sees, and how its reply is cleaned."""

import json
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.ai.trips_assist import MAX_IDEAS, parse_ideas
from tests.ai_fakes import FakeProviderFactory, FakeState
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

AI_SETTINGS = "/api/v1/me/ai/settings"
Headers = dict[str, str]
Json = dict[str, Any]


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


def enable_ai(client: TestClient, headers: Headers) -> None:
    provider = post(client, "/api/v1/me/ai/providers", headers, {"name": "Local", "kind": "ollama"})
    settings = {"enabled": True, "chat_provider_id": provider["id"], "chat_model": "chat-model"}
    assert client.patch(AI_SETTINGS, json=settings, headers=headers).status_code == 200


def test_suggests_things_to_pack_from_the_trip_without_its_private_details(
    client: TestClient, ada: Headers, grace: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    place = post(client, f"{ws}/places/items", ada,
                 {"name": "Kyoto", "country_code": "JP", "status": "want_to_visit"})  # fmt: skip
    trip = post(client, f"{ws}/trips", ada, {"name": "Secret honeymoon", "start_on": "2027-01-10",
                "end_on": "2027-01-16", "note": "Private note"})  # fmt: skip
    url = f"{ws}/trips/{trip['id']}"
    post(client, f"{url}/destinations", ada, {"place_id": place["id"]})
    post(client, f"{url}/bookings", ada, {"kind": "flight", "title": "Flight to Osaka",
         "starts_on": "2027-01-10", "reference": "SECRET1"})  # fmt: skip
    post(client, f"{url}/packing", ada, {"label": "Passport", "category": "documents"})
    ideas_url = f"{ws}/ai/trips/{trip['id']}/packing"

    assert client.post(ideas_url, headers=ada).status_code == 409  # AI is off.
    enable_ai(client, ada)
    # New AI settings don't read Trips: nothing is sent anywhere.
    assert "trips" not in client.get(AI_SETTINGS, headers=ada).json()["modules"]
    assert client.post(ideas_url, headers=ada).status_code == 403
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=ada)

    ai.state.script = lambda request: json.dumps(
        {
            "items": [
                {"label": "  Warm   coat ", "category": "Clothes", "quantity": 1,
                 "reason": "January in Kyoto is cold."},
                {"label": "passport", "category": "documents"},
                {"label": "Travel adapter", "category": "gadgets", "quantity": 400},
                {"label": "warm coat"},
                {"label": ""},
            ]
        }
    )  # fmt: skip
    result = client.post(ideas_url, headers=ada)
    assert result.status_code == 200, result.text
    assert [(i["label"], i["category"], i["quantity"]) for i in result.json()["items"]] == [
        ("Warm coat", "clothes", 1),
        ("Travel adapter", "other", 99),
    ]
    assert result.json()["items"][0]["reason"] == "January in Kyoto is cold."

    prompt = ai.state.last_prompt()
    assert "January 2027" in prompt and "7 days" in prompt
    assert "Kyoto" in prompt and "flight" in prompt and "- Passport" in prompt
    for secret in ("Secret honeymoon", "Private note", "SECRET1", "Flight to Osaka"):
        assert secret not in prompt

    # Nothing was added to the list.
    assert len(client.get(f"{url}/packing", headers=ada).json()["items"]) == 1

    # Another person can't ask about this trip; a reply with nothing usable is a 502.
    enable_ai(client, grace)
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=grace)
    theirs = workspace_url(client, grace)
    assert client.post(f"{theirs}/ai/trips/{trip['id']}/packing", headers=grace).status_code == 404
    ai.state.script = lambda request: json.dumps({"items": [{"label": "Passport"}]})
    assert client.post(ideas_url, headers=ada).status_code == 502


def test_ideas_are_capped() -> None:
    data: dict[str, object] = {"items": [{"label": f"Thing {n}"} for n in range(60)]}
    assert len(parse_ideas(data, set())) == MAX_IDEAS
    assert parse_ideas({"items": "nope"}, set()) == []
