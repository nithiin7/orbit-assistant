"""AI helpers for medications: permission, what the model sees, how its replies are cleaned, the
facts Orbit counts, and logging a dose through the assistant."""

import json
import re
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.ai.health_assist import Provenance
from orbit_api.services.ai.medications_assist import (
    MAX_POINTS,
    fact_lines,
    medication_facts,
    parse_draft,
    parse_review,
)
from orbit_api.services.ai.providers import ChatRequest
from orbit_api.services.ai.routing import wants_action
from orbit_api.services.medications.models import (
    Dose,
    Medication,
    MedicationSummary,
    Owner,
    Slot,
)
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


def add_medication(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    body = {"name": "Metformin", "strength": "500 mg", "times": ["00:00"], "timezone": "UTC"}
    return post(client, f"{ws}/medications", headers, {**body, **fields})


def today() -> date:
    return datetime.now(UTC).date()


# Routes


def test_drafts_a_medication_from_plain_words_and_sends_only_them(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    add_medication(client, ws, ada, name="Private other medicine")
    url = f"{ws}/ai/medications/draft"
    body = {"text": "Metformin 500mg twice a day after food, 60 tablets, for 5 days"}

    assert client.post(url, json=body, headers=ada).status_code == 409  # AI is off.
    enable_ai(client, ada, ["tasks"])
    assert client.post(url, json=body, headers=ada).status_code == 403  # Health not readable.
    client.patch(AI_SETTINGS, json={"modules": ["health"]}, headers=ada)

    ai.state.script = lambda request: json.dumps(
        {"name": " Metformin ", "strength": "500 mg", "unit": "tablet", "dose": 1,
         "kind": "scheduled", "times": ["20:00", "08:00", "nope", "08:00"],
         "weekdays": ["Mon", "funday"], "stock": "60", "instructions": "after food",
         "end_on": (today() + timedelta(days=4)).isoformat(), "max_per_day": 99}
    )  # fmt: skip
    draft = post(client, url, ada, body, 200)
    assert (draft["name"], draft["unit"], draft["dose_milli"], draft["stock_milli"]) == (
        "Metformin",
        "tablet",
        1000,
        60000,
    )
    assert draft["times"] == ["08:00:00", "20:00:00"]
    assert draft["weekdays"] == ["mon"]
    assert draft["max_per_day"] is None
    assert draft["end_on"] == (today() + timedelta(days=4)).isoformat()
    prompt = ai.state.last_prompt()
    assert "twice a day after food" in prompt
    assert "Private other medicine" not in prompt
    # Nothing was saved.
    assert len(client.get(f"{ws}/medications", headers=ada).json()["medications"]) == 1

    ai.state.script = lambda request: json.dumps({"name": ""})
    assert client.post(url, json=body, headers=ada).status_code == 502


def test_review_and_visit_summary_use_counted_facts_of_your_own_medications(
    client: TestClient, ada: Headers, grace: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    enable_ai(client, ada, ["health"])
    review_url = f"{ws}/ai/medications/review"
    visit_url = f"{ws}/ai/medications/visit-summary"
    assert client.post(review_url, json={}, headers=ada).status_code == 422  # Nothing to review.

    yesterday = today() - timedelta(days=1)
    medication = add_medication(
        client, ws, ada, start_on=(today() - timedelta(days=3)).isoformat(), stock_milli=10000
    )["medication"]
    post(client, f"{ws}/medications/{medication['id']}/doses", ada,
         {"scheduled_on": yesterday.isoformat(), "scheduled_time": "00:00",
          "note": "felt dizzy"})  # fmt: skip
    # Another person's medication in their own workspace never reaches Ada's prompt.
    theirs = workspace_url(client, grace)
    add_medication(client, theirs, grace, name="Grace's secret")

    ai.state.script = lambda request: json.dumps(
        {"summary": "Mostly on track.", "points": [{"tone": "good", "text": "Took it yesterday."},
         {"tone": "odd", "text": "Two missed."}, {"text": ""}]}
    )  # fmt: skip
    review = post(client, review_url, ada, {"days": 7}, 200)
    assert review["summary"] == "Mostly on track."
    assert [(p["tone"], p["text"]) for p in review["points"]] == [
        ("good", "Took it yesterday."),
        ("attention", "Two missed."),
    ]
    assert review["end"] == today().isoformat()
    prompt = ai.state.last_prompt()
    assert "Metformin 500 mg" in prompt and "felt dizzy" in prompt
    assert "1 of 3 taken" in prompt and "2 missed" in prompt
    assert "Grace's secret" not in prompt
    assert "medical advice" in prompt

    ai.state.script = lambda request: json.dumps(
        {"title": "For Dr. Rao", "markdown": "## Current medications\n- Metformin 500 mg"}
    )
    summary = post(client, visit_url, ada, {"days": 30, "focus": "ask about dizziness"}, 200)
    assert summary["title"] == "For Dr. Rao"
    assert summary["markdown"].startswith("## Current medications")
    assert "ask about dizziness" in ai.state.last_prompt()

    assert client.post(review_url, json={"days": 3}, headers=ada).status_code == 422
    client.patch(AI_SETTINGS, json={"modules": ["tasks"]}, headers=ada)
    assert client.post(visit_url, json={}, headers=ada).status_code == 403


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


def test_the_assistant_answers_from_and_logs_to_your_medications(
    client: TestClient, ada: Headers, ai: FakeProviderFactory
) -> None:
    ws = workspace_url(client, ada)
    enable_ai(client, ada, ["health"])
    medication = add_medication(client, ws, ada, stock_milli=5000)["medication"]

    ai.state.script = propose(
        ("log_medication_dose", {"medication": "metformin"}),
        ("log_medication_dose", {"medication": "Aspirin"}),
    )
    events = ask(client, ws, ada, "I took my metformin pill")
    prompt = ai.state.last_prompt()
    assert "Medications (the person's own log" in prompt
    assert "00:00 Metformin 500 mg: due" in prompt and "log_medication_dose" in prompt
    first, second = events["done"][0]["proposals"]
    assert first["summary"].startswith("Log a dose of metformin on")
    assert first["status"] == "pending"

    approved = client.post(f"{ws}/ai/proposals/{first['id']}/approve", headers=ada).json()
    assert approved["status"] == "executed", approved
    day = client.get(f"{ws}/medications/day", headers=ada).json()
    assert day["slots"][0]["status"] == "taken"
    stock = client.get(f"{ws}/medications/{medication['id']}", headers=ada).json()
    assert stock["medication"]["stock_milli"] == 4000

    failed = client.post(f"{ws}/ai/proposals/{second['id']}/approve", headers=ada).json()
    assert failed["status"] == "failed" and "Aspirin" in failed["error"]

    # Without Health readable, logging isn't offered and medications aren't read.
    client.patch(AI_SETTINGS, json={"modules": ["tasks"]}, headers=ada)
    ai.state.script = lambda request: "Sorry."
    ask(client, ws, ada, "Did I take my pill?")
    prompt = ai.state.last_prompt()
    assert "log_medication_dose" not in prompt and "Metformin" not in prompt


# Counting and cleaning


def _medication(**fields: Any) -> Medication:
    now = datetime(2026, 3, 1, tzinfo=UTC)
    base: dict[str, Any] = {
        "id": uuid.uuid4(),
        "owner": Owner(workspace_id=uuid.uuid4(), user_id=uuid.uuid4()),
        "name": "Metformin",
        "strength": "500 mg",
        "unit": "tablet",
        "dose_milli": 1000,
        "instructions": "",
        "notes": "",
        "kind": "scheduled",
        "times": (time(8), time(20)),
        "weekdays": frozenset(range(7)),
        "max_per_day": None,
        "start_on": date(2026, 3, 1),
        "end_on": None,
        "stock_milli": None,
        "refill_days": 7,
        "reminders": True,
        "show_name": False,
        "timezone": "UTC",
        "archived_at": None,
        "created_at": now,
        "updated_at": now,
    }
    return Medication(**{**base, **fields})


def _summary(medication: Medication) -> MedicationSummary:
    return MedicationSummary(
        medication=medication,
        active=True,
        days_left=None,
        low_stock=False,
        next_dose_at=None,
        taken_today=0,
    )


def _dose(medication: Medication, taken_at: datetime, slot: Slot | None) -> Dose:
    return Dose(
        id=uuid.uuid4(),
        owner=medication.owner,
        medication_id=medication.id,
        status="taken",
        slot=slot,
        taken_at=taken_at,
        amount_milli=1000,
        note="",
        created_at=taken_at,
    )


def test_facts_count_taken_late_missed_by_time_and_weekday() -> None:
    medication = _medication()
    start, end = date(2026, 3, 2), date(2026, 3, 4)  # Mon to Wed
    doses = [
        _dose(medication, datetime(2026, 3, 2, 8, 5, tzinfo=UTC), Slot(start, time(8))),
        _dose(medication, datetime(2026, 3, 3, 10, 0, tzinfo=UTC), Slot(date(2026, 3, 3), time(8))),
        _dose(medication, datetime(2026, 3, 3, 13, 0, tzinfo=UTC), None),
    ]  # fmt: skip
    now = datetime(2026, 3, 4, 12, 0, tzinfo=UTC)
    [facts] = medication_facts([_summary(medication)], doses, start, end, now)
    # Mon 08:00 taken, 20:00 missed; Tue 08:00 taken late, 20:00 missed; Wed 08:00 missed
    # (its time passed today) and 20:00 still to come.
    assert (facts.taken, facts.missed, facts.late, facts.extra) == (2, 2, 1, 1)
    assert facts.missed_by_time == {time(20): 2}
    assert facts.missed_by_weekday == {0: 1, 1: 1}
    text = fact_lines(facts)
    assert (
        "2 of 4 taken" in text and "20:00 x2" in text and "Extra doses off the schedule: 1" in text
    )

    as_needed = _medication(kind="as_needed", times=(), max_per_day=1)
    taken = [
        _dose(as_needed, datetime(2026, 3, 2, 9, tzinfo=UTC), None),
        _dose(as_needed, datetime(2026, 3, 2, 15, tzinfo=UTC), None),
        _dose(as_needed, datetime(2026, 3, 4, 9, tzinfo=UTC), None),
    ]
    [prn] = medication_facts([_summary(as_needed)], taken, start, end, now)
    assert (prn.as_needed_doses, prn.as_needed_days, prn.most_in_a_day) == (3, 2, 2)
    assert prn.days_over_guide == 1


def test_saying_you_took_a_dose_asks_for_an_action() -> None:
    assert wants_action("I took my metformin")
    assert wants_action("I've just taken my evening pill")
    assert not wants_action("Did I take my pill today?")


def test_replies_are_cleaned() -> None:
    assert parse_draft({"name": "  "}, date(2026, 3, 1), PROVENANCE) is None
    past = parse_draft(
        {"name": "X", "end_on": "2020-01-01", "unit": "bottle", "dose": -2},
        date(2026, 3, 1),
        PROVENANCE,
    )
    assert past is not None
    assert (past.end_on, past.unit, past.dose_milli) == (None, None, None)
    review = parse_review(
        {"summary": "Fine.", "points": [{"text": f"Point {n}"} for n in range(9)]}, PROVENANCE
    )
    assert review is not None and len(review.points) == MAX_POINTS
    assert parse_review({"summary": ""}, PROVENANCE) is None
