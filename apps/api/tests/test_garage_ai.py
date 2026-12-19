"""AI helpers for the garage: permission, what the model sees, cost totals, the plan's cleaning,
and logging a fill-up from the assistant."""

import json
import re
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.ai.garage_assist import MAX_PLAN_ITEMS, parse_plan
from orbit_api.services.ai.models import ChatRequest
from orbit_api.services.ai.routing import route_question, wants_action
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


def enable_ai(client: TestClient, headers: Headers, modules: list[str]) -> None:
    provider = post(client, "/api/v1/me/ai/providers", headers, {"name": "Local", "kind": "ollama"})
    settings = {
        "enabled": True,
        "chat_provider_id": provider["id"],
        "chat_model": "chat-model",
        "modules": modules,
    }
    assert client.patch(AI_SETTINGS, json=settings, headers=headers).status_code == 200


def today() -> date:
    return datetime.now(UTC).date()


def in_days(days: int) -> str:
    return (today() + timedelta(days=days)).isoformat()


def vehicle_with_history(client: TestClient, ws: str, headers: Headers) -> tuple[Json, str]:
    vehicle = post(
        client,
        f"{ws}/garage/vehicles",
        headers,
        {
            "make": "Maruti",
            "model": "Swift",
            "registration_number": "KA01AB1234",
            "chassis_number": "MA3SECRETCHASSIS",
            "notes": "Private garage note",
            "currency": "INR",
            "timezone": "UTC",
        },
    )
    vehicle = vehicle["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    post(
        client,
        f"{url}/papers",
        headers,
        {
            "kind": "insurance",
            "number": "POLICY-998877",
            "starts_on": in_days(-40),
            "expires_on": in_days(325),
            "cost": 1_200_000,
        },
    )
    post(
        client,
        f"{url}/services",
        headers,
        {
            "serviced_on": in_days(-60),
            "odometer_km": 10_000,
            "work_done": "Oil change and filters",
            "cost": 450_000,
            "next_due_km": 20_000,
        },
    )
    for day, litres, km in ((-30, 30_000, 10_300), (-5, 25_000, 10_800)):
        post(
            client,
            f"{url}/fuel",
            headers,
            {
                "filled_on": in_days(day),
                "quantity_milli": litres,
                "odometer_km": km,
                "cost": 300_000,
            },
        )
    return vehicle, url


def test_garage_helpers_need_ai_and_the_garage_module(
    client: TestClient, ada: Headers, grace: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    vehicle, _ = vehicle_with_history(client, ws, ada)
    url = f"{ws}/ai/garage/vehicles/{vehicle['id']}/check"

    assert client.post(url, headers=ada).status_code == 409
    enable_ai(client, ada, ["tasks"])
    assert "garage" not in client.get(AI_SETTINGS, headers=ada).json()["modules"]
    assert client.post(url, headers=ada).status_code == 403

    # A vehicle is its owner's alone, even within a shared workspace.
    enable_ai(client, grace, ["garage"])
    assert client.post(url, headers=grace).status_code in (403, 404)
    assert ai.state.requests == []


def test_checks_a_vehicle_without_its_numbers_or_notes(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    vehicle, _ = vehicle_with_history(client, ws, ada)
    enable_ai(client, ada, ["garage"])
    ai.state.script = lambda request: json.dumps(
        {
            "summary": "Service is due at 20000 km.",
            "points": [{"tone": "good", "text": "Insurance is valid."}],
            "next_steps": ["Book a service"],
        }
    )

    result = post(client, f"{ws}/ai/garage/vehicles/{vehicle['id']}/check", ada, {}, 200)

    assert result["summary"] == "Service is due at 20000 km."
    assert result["next_steps"] == ["Book a service"]
    prompt = ai.state.last_prompt()
    assert "Maruti Swift" in prompt and "Oil change and filters" in prompt
    for secret in ("KA01AB1234", "MA3SECRETCHASSIS", "POLICY-998877", "Private garage note"):
        assert secret not in prompt


def test_plans_service_and_explains_running_costs(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    vehicle, _ = vehicle_with_history(client, ws, ada)
    enable_ai(client, ada, ["garage"])
    url = f"{ws}/ai/garage/vehicles/{vehicle['id']}"
    ai.state.script = lambda request: json.dumps(
        {
            "items": [
                {"title": "Replace brake pads", "due_on": in_days(120), "reason": "Wear"},
                {
                    "title": "Oil change",
                    "due_on": in_days(60),
                    "due_km": 20000,
                    "reason": "Interval",
                },
                {"title": "Yesterday's thing", "due_on": in_days(-1)},
            ]
        }
    )

    plan = post(client, f"{url}/service-plan", ada, {}, 200)

    assert [item["title"] for item in plan["items"]] == ["Oil change", "Replace brake pads"]
    assert plan["items"][0]["due_km"] == 20000

    ai.state.script = lambda request: json.dumps({"summary": "Fuel was most of it.", "points": []})
    costs = post(client, f"{url}/costs", ada, {}, 200)

    assert (costs["fuel"], costs["service"], costs["papers"]) == (600_000, 450_000, 1_200_000)
    assert costs["total"] == 2_250_000
    assert costs["distance_km"] == 800
    assert costs["per_km"] == 2_813
    assert costs["currency"] == "INR"
    assert "Total: 22,500.00 INR" in ai.state.last_prompt()


def propose(*actions: tuple[str, Json]) -> Any:
    def script(request: ChatRequest) -> str:
        return "On it.\n" + "\n".join(
            "```orbit-action\n" + json.dumps({"kind": k, "payload": p}) + "\n```"
            for k, p in actions
        )

    return script


def ask(client: TestClient, ws: str, headers: Headers, text: str) -> dict[str, list[Json]]:
    response = client.post(f"{ws}/ai/messages", json={"content": text}, headers=headers)
    assert response.status_code == 200, response.text
    events: dict[str, list[Json]] = {}
    for block in response.text.strip().split("\n\n"):
        name = re.search(r"^event: (\w+)", block, re.M)
        data = re.search(r"^data: (.*)$", block, re.M)
        assert name and data
        events.setdefault(name.group(1), []).append(json.loads(data.group(1)))
    return events


def test_the_assistant_answers_from_and_logs_fuel_to_your_garage(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    _, url = vehicle_with_history(client, ws, ada)
    enable_ai(client, ada, ["garage"])

    ai.state.script = propose(
        ("log_fuel", {"quantity": "32.5", "cost": "3400.50", "odometer_km": 11200}),
        ("log_fuel", {"vehicle": "Activa", "quantity": "5"}),
    )
    events = ask(client, ws, ada, "I filled 32.5 litres in my car for 3400.50")
    prompt = ai.state.last_prompt()
    assert "Garage (the person's own vehicles)" in prompt and "log_fuel" in prompt
    assert "KA01AB1234" not in prompt
    first, second = events["done"][0]["proposals"]
    assert first["summary"].startswith("Log 32.5 of fuel (3400.50) on")

    approved = client.post(f"{ws}/ai/proposals/{first['id']}/approve", headers=ada).json()
    assert approved["status"] == "executed", approved
    fuel = client.get(url, headers=ada).json()["fuel"]
    latest = next(entry for entry in fuel if entry["odometer_km"] == 11200)
    assert latest["quantity_milli"] == 32_500 and latest["cost"] == 340_050
    assert latest["unit"] == "litre"

    failed = client.post(f"{ws}/ai/proposals/{second['id']}/approve", headers=ada).json()
    assert failed["status"] == "failed" and "Activa" in failed["error"]

    # Without Garage readable, logging isn't offered and vehicles aren't read.
    client.patch(AI_SETTINGS, json={"modules": ["tasks"]}, headers=ada)
    ai.state.script = lambda request: "Sorry."
    ask(client, ws, ada, "When is my car service due?")
    prompt = ai.state.last_prompt()
    assert "log_fuel" not in prompt and "Swift" not in prompt


def test_garage_questions_route_and_fill_ups_ask_for_an_action() -> None:
    assert "garage" in route_question("When is my car service due?", today()).modules
    assert "garage" in route_question("What's my bike's mileage", today()).modules
    assert wants_action("I filled 30 litres of petrol")
    assert not wants_action("How much fuel did I fill last month?")


def test_the_plan_keeps_upcoming_unique_items_soonest_first() -> None:
    now = date(2027, 1, 10)
    items = parse_plan(
        {
            "items": [
                {"title": f"Item {n}", "due_on": (now + timedelta(days=40 - n)).isoformat()}
                for n in range(20)
            ]
            + [
                {"title": "Item 3", "due_on": "2027-02-01"},
                {"title": "Too far", "due_on": "2031-01-01"},
                {"title": "", "due_on": "2027-02-01"},
                {"title": "Bad km", "due_on": "2027-02-01", "due_km": True},
                "junk",
            ]
        },
        now,
    )
    assert len(items) == MAX_PLAN_ITEMS
    assert [item.due_on for item in items] == sorted(item.due_on for item in items)
    assert all(item.title != "Too far" for item in items)
    assert len({item.title for item in items}) == len(items)
