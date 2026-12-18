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


def _trip_with_details(client: TestClient, headers: Headers) -> tuple[str, Json]:
    ws = workspace_url(client, headers)
    place = post(client, f"{ws}/places/items", headers,
                 {"name": "Kyoto", "country_code": "JP", "status": "want_to_visit"})  # fmt: skip
    trip = post(client, f"{ws}/trips", headers, {"name": "Japan", "start_on": "2027-01-10",
                "end_on": "2027-01-13", "note": "Private note"})  # fmt: skip
    url = f"{ws}/trips/{trip['id']}"
    post(client, f"{url}/destinations", headers, {"place_id": place["id"]})
    post(client, f"{url}/bookings", headers, {"kind": "stay", "title": "Hotel Granvia",
         "starts_on": "2027-01-10", "ends_on": "2027-01-12", "reference": "SECRET1",
         "provider": "Granvia Group", "note": "Booking note"})  # fmt: skip
    post(client, f"{url}/itinerary", headers,
         {"day": "2027-01-11", "title": "Fushimi Inari", "start_time": "08:00"})  # fmt: skip
    return ws, trip


def test_drafts_an_itinerary_on_the_trips_days_without_private_details(
    client: TestClient, ada: Headers, grace: Headers, ai: FakeProviderFactory
) -> None:
    ws, trip = _trip_with_details(client, ada)
    url = f"{ws}/ai/trips/{trip['id']}/itinerary"
    enable_ai(client, ada)
    assert client.post(url, json={}, headers=ada).status_code == 403
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=ada)

    ai.state.script = lambda request: json.dumps(
        {"items": [
            {"day": "2027-01-12", "start_time": "18:00", "end_time": "17:00",
             "title": " Gion  walk ", "location": "Gion"},
            {"day": "2027-01-11", "start_time": "13:00", "title": "Nishiki Market"},
            {"day": "2027-02-01", "title": "Outside the trip"},
            {"day": "2027-01-11", "title": "nishiki market"},
            {"day": "nope", "title": "Bad day"},
        ]}
    )  # fmt: skip
    result = post(client, url, ada, {"pace": "relaxed", "focus": "Food and temples"}, 200)
    assert [(i["day"], i["start_time"], i["end_time"], i["title"]) for i in result["items"]] == [
        ("2027-01-11", "13:00:00", None, "Nishiki Market"),
        ("2027-01-12", "18:00:00", None, "Gion walk"),
    ]
    prompt = ai.state.last_prompt()
    assert "Japan" in prompt and "Kyoto" in prompt and "Hotel Granvia" in prompt
    assert "Fushimi Inari" in prompt and "Food and temples" in prompt and "plenty of free" in prompt
    for secret in ("SECRET1", "Granvia Group", "Booking note", "Private note"):
        assert secret not in prompt
    # Nothing was added.
    items = client.get(f"{ws}/trips/{trip['id']}/itinerary", headers=ada).json()["items"]
    assert len(items) == 1

    undated = post(client, f"{ws}/trips", ada, {"name": "Someday"})
    assert (
        client.post(f"{ws}/ai/trips/{undated['id']}/itinerary", json={}, headers=ada).status_code
        == 422
    )
    enable_ai(client, grace)
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=grace)
    theirs = workspace_url(client, grace)
    assert (
        client.post(f"{theirs}/ai/trips/{trip['id']}/itinerary", json={}, headers=grace).status_code
        == 404
    )


def test_brief_counts_nights_without_a_stay_and_needs_finance_for_money(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws, trip = _trip_with_details(client, ada)
    client.patch(f"{ws}/trips/{trip['id']}", json={"budget": 150000, "budget_currency": "INR"},
                 headers=ada)  # fmt: skip
    enable_ai(client, ada)
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=ada)
    ai.state.script = lambda request: json.dumps(
        {"summary": "Almost ready.", "points": [{"tone": "attention", "text": "No hotel Tue."}]}
    )
    brief = post(client, f"{ws}/ai/trips/{trip['id']}/brief", ada, {}, 200)
    assert brief["summary"] == "Almost ready."
    assert brief["points"] == [{"tone": "attention", "text": "No hotel Tue."}]
    prompt = ai.state.last_prompt()
    assert "Nights with no stay booked (counted by Orbit): Tue 12 Jan" in prompt
    assert "Packing list: 0 of 0 packed." in prompt
    assert "Budget" not in prompt

    client.patch(AI_SETTINGS, json={"modules": ["trips", "finance"]}, headers=ada)
    post(client, f"{ws}/ai/trips/{trip['id']}/brief", ada, {}, 200)
    assert "Budget: 1,500.00 INR" in ai.state.last_prompt()


def test_recap_and_booking_draft(client: TestClient, ada: Headers, ai: FakeProviderFactory) -> None:
    ws, trip = _trip_with_details(client, ada)
    enable_ai(client, ada)
    client.patch(AI_SETTINGS, json={"modules": ["trips"]}, headers=ada)

    ai.state.script = lambda request: json.dumps(
        {"title": "", "markdown": "## Where we went\nKyoto"}
    )
    recap = post(client, f"{ws}/ai/trips/{trip['id']}/recap", ada, {}, 200)
    assert recap["title"] == "Japan: recap" and recap["markdown"].startswith("## Where we went")

    ai.state.script = lambda request: json.dumps(
        {"kind": "flight", "title": "Flight to Osaka", "provider": "ANA", "reference": "XY12AB",
         "starts_on": "2027-01-10", "start_time": "09:30", "ends_on": "2027-01-09",
         "end_time": "15:00", "location": "Terminal 3"}
    )  # fmt: skip
    booking = post(client, f"{ws}/ai/trips/{trip['id']}/booking-draft", ada,
                   {"text": "Your ANA flight XY12AB departs 10 Jan 09:30"}, 200)  # fmt: skip
    assert (booking["kind"], booking["reference"], booking["start_time"]) == (
        "flight",
        "XY12AB",
        "09:30:00",
    )
    # An end before the start is dropped with its time.
    assert booking["ends_on"] is None and booking["end_time"] is None
    assert "Your ANA flight XY12AB" in ai.state.last_prompt()
    assert "Fushimi Inari" not in ai.state.last_prompt()
    ai.state.script = lambda request: json.dumps({"kind": "flight", "title": "No date"})
    assert client.post(f"{ws}/ai/trips/{trip['id']}/booking-draft", json={"text": "x"},
                       headers=ada).status_code == 502  # fmt: skip
