"""Medications in Health: medications, doses, and stock through the API; a day's plan and the
adherence history; the managed dose reminder; and isolation between people and workspaces.

The API uses the real clock, so dates here are relative to today in UTC (every test user's
zone). Doses at 00:00 have always passed today; the worker test uses a fixed clock.
"""

import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.db.database import Database, open_database
from orbit_api.main import create_app
from orbit_api.repositories.medications import SqlMedicationStore
from orbit_api.scheduler.worker import ReminderWorker
from orbit_api.services.medications.models import Dose, Medication, Owner, Slot
from orbit_api.services.medications.schedule import (
    days_left,
    format_amount,
    is_low,
    next_slot,
    reminder_target,
    slot_status,
)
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


def today() -> date:
    return datetime.now(UTC).date()


def add_medication(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    response = client.post(
        f"{ws}/medications",
        json={"name": "Metformin", "times": ["00:00"], **fields},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    summary: Json = response.json()
    return summary


def log(
    client: TestClient, ws: str, headers: Headers, medication_id: str, body: Json, status: int = 201
) -> Json:
    response = client.post(f"{ws}/medications/{medication_id}/doses", json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def get_medication(client: TestClient, ws: str, headers: Headers, medication_id: str) -> Json:
    summary: Json = client.get(f"{ws}/medications/{medication_id}", headers=headers).json()
    return summary


def managed(client: TestClient, ws: str, headers: Headers) -> list[Json]:
    reminders: list[Json] = client.get(f"{ws}/reminders", headers=headers).json()["reminders"]
    return [r for r in reminders if r["commitment"] and r["commitment"]["kind"] == "medication"]


# Medications


def test_add_a_scheduled_medication_with_defaults(
    client: TestClient, ws: str, ada: Headers
) -> None:
    summary = add_medication(client, ws, ada, times=["20:00", "08:00:45"])
    medication = summary["medication"]
    assert medication["kind"] == "scheduled"
    assert medication["times"] == ["08:00:00", "20:00:00"]
    assert medication["weekdays"] == ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    assert medication["start_on"] == today().isoformat()
    assert medication["unit"] == "tablet"
    assert medication["dose_milli"] == 1000
    assert medication["timezone"] == "UTC"
    assert summary["active"] is True
    assert summary["days_left"] is None
    assert summary["low_stock"] is False

    [reminder] = managed(client, ws, ada)
    # Without show_name, reminders don't say which medication.
    assert reminder["title"] == "Time for your medication"
    assert "Metformin" not in reminder["description"]
    assert reminder["next_occurrence_at"] == summary["next_dose_at"]


def test_add_an_as_needed_medication(client: TestClient, ws: str, ada: Headers) -> None:
    summary = add_medication(
        client, ws, ada, name="Paracetamol", kind="as_needed", times=[], max_per_day=4
    )
    medication = summary["medication"]
    assert medication["weekdays"] == []
    assert medication["max_per_day"] == 4
    assert summary["next_dose_at"] is None
    assert managed(client, ws, ada) == []

    log(client, ws, ada, medication["id"], {})
    assert get_medication(client, ws, ada, medication["id"])["taken_today"] == 1
    day = client.get(f"{ws}/medications/day", headers=ada).json()
    [entry] = day["as_needed"]
    assert entry["summary"]["medication"]["id"] == medication["id"]
    assert len(entry["doses"]) == 1


@pytest.mark.parametrize(
    "fields",
    [
        {"times": []},
        {"weekdays": []},
        {"kind": "as_needed"},
        {"kind": "as_needed", "times": [], "weekdays": ["mon"]},
        {"max_per_day": 2},
        {"start_on": "2026-01-10", "end_on": "2026-01-09"},
        {"unit": "spoon"},
        {"name": " "},
        {"dose_milli": 0},
        {"times": ["08:00+05:30"]},
        {"times": [f"{hour:02}:00" for hour in range(9)]},
        {"extra": True},
    ],
)
def test_rejects_invalid_medications(
    client: TestClient, ws: str, ada: Headers, fields: Json
) -> None:
    response = client.post(
        f"{ws}/medications", json={"name": "Metformin", "times": ["08:00"], **fields}, headers=ada
    )
    assert response.status_code == 422, response.text


def test_update_switch_kind_stop_and_delete(client: TestClient, ws: str, ada: Headers) -> None:
    medication = add_medication(client, ws, ada)["medication"]
    url = f"{ws}/medications/{medication['id']}"

    changed = client.patch(url, json={"show_name": True, "strength": "500 mg"}, headers=ada)
    assert changed.status_code == 200, changed.text
    [reminder] = managed(client, ws, ada)
    assert reminder["title"] == "Take Metformin 500 mg"
    assert reminder["description"].startswith("1 tablet. Due at 00:00.")

    as_needed = client.patch(url, json={"kind": "as_needed"}, headers=ada).json()
    assert as_needed["medication"]["times"] == []
    assert as_needed["medication"]["weekdays"] == []
    assert managed(client, ws, ada) == []

    back = client.patch(url, json={"kind": "scheduled", "times": ["07:30"]}, headers=ada)
    assert back.status_code == 422  # no weekdays yet
    back = client.patch(
        url, json={"kind": "scheduled", "times": ["07:30"], "weekdays": ["mon"]}, headers=ada
    )
    assert back.status_code == 200, back.text
    assert len(managed(client, ws, ada)) == 1

    stopped = client.patch(url, json={"archived": True}, headers=ada).json()
    assert stopped["active"] is False
    assert managed(client, ws, ada) == []
    listed = client.get(f"{ws}/medications", headers=ada).json()["medications"]
    assert listed == []
    archived = client.get(f"{ws}/medications?archived=true", headers=ada).json()["medications"]
    assert [item["medication"]["id"] for item in archived] == [medication["id"]]

    assert client.patch(url, json={"name": None}, headers=ada).status_code == 422
    assert client.patch(url, json={}, headers=ada).status_code == 422
    assert client.delete(url, headers=ada).status_code == 204
    assert client.get(url, headers=ada).status_code == 404


# Doses and stock


def test_doses_move_stock_and_the_reminder(client: TestClient, ws: str, ada: Headers) -> None:
    summary = add_medication(client, ws, ada, stock_milli=10_000, start_on="2026-01-01")
    medication_id = summary["medication"]["id"]
    tomorrow = (today() + timedelta(days=1)).isoformat()
    # Today's 00:00 dose has passed, so the reminder is already at tomorrow's.
    assert summary["next_dose_at"] == f"{tomorrow}T00:00:00Z"
    assert summary["days_left"] == 10

    slot = {"scheduled_on": today().isoformat(), "scheduled_time": "00:00"}
    taken = log(client, ws, ada, medication_id, slot)
    assert taken["status"] == "taken"
    assert taken["amount_milli"] == 1000
    assert get_medication(client, ws, ada, medication_id)["medication"]["stock_milli"] == 9000

    # Logging the same slot again replaces it, and a skip returns the stock.
    skipped = log(client, ws, ada, medication_id, {**slot, "status": "skipped"})
    assert skipped["id"] == taken["id"]
    assert skipped["amount_milli"] == 0
    assert get_medication(client, ws, ada, medication_id)["medication"]["stock_milli"] == 10_000

    extra = log(client, ws, ada, medication_id, {"amount_milli": 2000, "note": "Extra"})
    assert extra["scheduled_on"] is None
    assert get_medication(client, ws, ada, medication_id)["medication"]["stock_milli"] == 8000
    url = f"{ws}/medications/{medication_id}/doses/{extra['id']}"
    assert client.delete(url, headers=ada).status_code == 204
    assert client.delete(url, headers=ada).status_code == 404
    assert get_medication(client, ws, ada, medication_id)["medication"]["stock_milli"] == 10_000

    # Logging tomorrow's dose early moves the reminder on to the day after.
    log(client, ws, ada, medication_id, {"scheduled_on": tomorrow, "scheduled_time": "00:00"})
    [reminder] = managed(client, ws, ada)
    after = (today() + timedelta(days=2)).isoformat()
    assert reminder["next_occurrence_at"] == f"{after}T00:00:00Z"


@pytest.mark.parametrize(
    "body",
    [
        {"scheduled_on": "2026-01-05", "scheduled_time": "09:00"},  # not a dose time
        {"scheduled_on": "2025-12-31", "scheduled_time": "00:00"},  # before the start
        {"scheduled_on": "2026-01-05"},
        {"status": "skipped"},
        {"taken_at": "2999-01-01T00:00:00Z"},
        {"taken_at": "2026-01-05T08:00:00"},
        {"amount_milli": -1},
    ],
)
def test_rejects_invalid_doses(client: TestClient, ws: str, ada: Headers, body: Json) -> None:
    medication_id = add_medication(client, ws, ada, start_on="2026-01-01")["medication"]["id"]
    log(client, ws, ada, medication_id, body, status=422)


def test_low_stock_and_refill(client: TestClient, ws: str, ada: Headers) -> None:
    summary = add_medication(
        client, ws, ada, times=["00:00", "12:00"], stock_milli=8000, refill_days=5, show_name=True
    )
    medication_id = summary["medication"]["id"]
    assert summary["days_left"] == 4
    assert summary["low_stock"] is True
    [reminder] = managed(client, ws, ada)
    assert reminder["description"].endswith("Running low: refill soon.")

    refilled = client.post(
        f"{ws}/medications/{medication_id}/refill", json={"amount_milli": 30_000}, headers=ada
    ).json()
    assert refilled["medication"]["stock_milli"] == 38_000
    assert refilled["days_left"] == 19
    assert refilled["low_stock"] is False
    [reminder] = managed(client, ws, ada)
    assert "Running low" not in reminder["description"]


# A day and the history


def test_day_plan_and_history(client: TestClient, ws: str, ada: Headers) -> None:
    start = today() - timedelta(days=2)
    medication_id = add_medication(client, ws, ada, start_on=start.isoformat())["medication"]["id"]
    log(
        client,
        ws,
        ada,
        medication_id,
        {"scheduled_on": start.isoformat(), "scheduled_time": "00:00"},
    )

    day = client.get(f"{ws}/medications/day", headers=ada).json()
    assert day["date"] == today().isoformat()
    [slot] = day["slots"]
    assert slot["status"] == "due"
    assert slot["dose"] is None
    earlier = client.get(f"{ws}/medications/day?date={start.isoformat()}", headers=ada).json()
    assert earlier["slots"][0]["status"] == "taken"
    assert day["extra_doses"] == []
    before = (start - timedelta(days=1)).isoformat()
    assert client.get(f"{ws}/medications/day?date={before}", headers=ada).json()["slots"] == []

    # A dose off the schedule shows as an extra on its day and leaves the slot due.
    extra = log(client, ws, ada, medication_id, {})
    day = client.get(f"{ws}/medications/day", headers=ada).json()
    assert [dose["id"] for dose in day["extra_doses"]] == [extra["id"]]
    assert day["slots"][0]["status"] == "due"
    client.delete(f"{ws}/medications/{medication_id}/doses/{extra['id']}", headers=ada)

    history = client.get(
        f"{ws}/medications/history?start={start.isoformat()}&end={today().isoformat()}",
        headers=ada,
    ).json()
    assert [(d["scheduled"], d["taken"], d["skipped"], d["missed"]) for d in history["days"]] == [
        (1, 1, 0, 0),
        (1, 0, 0, 1),
        (1, 0, 0, 0),
    ]
    assert len(history["doses"]) == 1

    too_long = client.get(f"{ws}/medications/history?start=2024-01-01&end=2026-01-01", headers=ada)
    assert too_long.status_code == 422
    backwards = client.get(f"{ws}/medications/history?start=2026-01-02&end=2026-01-01", headers=ada)
    assert backwards.status_code == 422


# The worker


@pytest.fixture
async def database(migrated_settings: Settings) -> AsyncIterator[Database]:
    database = await open_database(migrated_settings)
    yield database
    await database.dispose()


class Clock:
    def __init__(self, now: datetime) -> None:
        self.now = now

    def __call__(self) -> datetime:
        return self.now


@pytest.mark.anyio
async def test_worker_delivers_and_moves_to_the_next_dose(
    client: TestClient, ws: str, ada: Headers, database: Database
) -> None:
    tomorrow = today() + timedelta(days=1)
    add_medication(client, ws, ada, times=["08:00", "20:00"], start_on=tomorrow.isoformat())
    clock = Clock(datetime.combine(tomorrow, time(8, 0, 30), UTC))
    worker = ReminderWorker(database, clock=clock)
    assert (await worker.run_once()).claimed == 1

    inbox = client.get("/api/v1/me/notifications", headers=ada).json()["notifications"]
    assert [n["title"] for n in inbox] == ["Time for your medication"]
    assert inbox[0]["link"] == "/health?view=medications"
    [reminder] = managed(client, ws, ada)
    assert reminder["next_occurrence_at"] == f"{tomorrow.isoformat()}T20:00:00Z"
    assert (await worker.run_once()).claimed == 0


# Isolation


def test_medications_are_private_to_their_workspace(
    client: TestClient, ws: str, ada: Headers, grace: Headers
) -> None:
    medication_id = add_medication(client, ws, ada)["medication"]["id"]
    other = workspace_url(client, grace)
    assert client.get(f"{other}/medications/{medication_id}", headers=grace).status_code == 404
    assert client.get(f"{ws}/medications/{medication_id}", headers=grace).status_code == 404
    response = client.post(f"{other}/medications/{medication_id}/doses", json={}, headers=grace)
    assert response.status_code == 404
    assert client.get(f"{other}/medications", headers=grace).json()["medications"] == []


@pytest.mark.anyio
async def test_another_person_in_the_workspace_sees_nothing(
    client: TestClient, ws: str, ada: Headers, grace: Headers, database: Database
) -> None:
    """Medications are personal, like health records: the store filters by owner as well as
    workspace, so a second member of the same workspace would see none of them."""
    medication_id = add_medication(client, ws, ada)["medication"]["id"]
    log(client, ws, ada, medication_id, {})
    workspace_id = uuid.UUID(ws.rsplit("/", 1)[1])
    grace_id = uuid.UUID(client.get("/api/v1/me", headers=grace).json()["id"])
    stranger = Owner(workspace_id=workspace_id, user_id=grace_id)
    async with database.session() as session:
        store = SqlMedicationStore(session)
        assert await store.medications(stranger, archived=False) == []
        assert await store.medication(stranger, uuid.UUID(medication_id)) is None
        assert await store.doses(stranger, [uuid.UUID(medication_id)]) == []
        assert not await store.delete_medication(stranger, uuid.UUID(medication_id))


# Pure rules


OWNER = Owner(workspace_id=uuid.uuid4(), user_id=uuid.uuid4())
NOW = datetime(2026, 3, 4, 9, 0, tzinfo=UTC)  # a Wednesday


def medication(**fields: Any) -> Medication:
    values: dict[str, Any] = {
        "id": uuid.uuid4(),
        "owner": OWNER,
        "name": "Metformin",
        "strength": "",
        "unit": "tablet",
        "dose_milli": 1000,
        "instructions": "",
        "notes": "",
        "kind": "scheduled",
        "times": (time(8, 0), time(20, 0)),
        "weekdays": frozenset(range(7)),
        "max_per_day": None,
        "start_on": date(2026, 1, 1),
        "end_on": None,
        "stock_milli": None,
        "refill_days": 7,
        "reminders": True,
        "show_name": False,
        "timezone": "UTC",
        "archived_at": None,
        "created_at": NOW,
        "updated_at": NOW,
    }
    return Medication(**(values | fields))


def dose(item: Medication, slot: Slot) -> Dose:
    return Dose(
        id=uuid.uuid4(),
        owner=OWNER,
        medication_id=item.id,
        status="taken",
        slot=slot,
        taken_at=NOW,
        amount_milli=item.dose_milli,
        note="",
        created_at=NOW,
    )


def test_next_slot_skips_logged_doses_other_weekdays_and_the_end() -> None:
    item = medication()
    assert next_slot(item, [], NOW) == Slot(date(2026, 3, 4), time(20, 0))
    tonight = dose(item, Slot(date(2026, 3, 4), time(20, 0)))
    assert next_slot(item, [tonight], NOW) == Slot(date(2026, 3, 5), time(8, 0))
    mondays = medication(weekdays=frozenset({0}))
    assert next_slot(mondays, [], NOW) == Slot(date(2026, 3, 9), time(8, 0))
    ended = medication(end_on=date(2026, 3, 4))
    assert next_slot(ended, [tonight], NOW) is None
    assert next_slot(medication(kind="as_needed", times=(), weekdays=frozenset()), [], NOW) is None


def test_slots_follow_the_medications_zone() -> None:
    """08:00 in Kolkata is 02:30 UTC, so at 09:00 UTC it has passed and 20:00 is next."""
    item = medication(timezone="Asia/Kolkata")
    assert next_slot(item, [], NOW) == Slot(date(2026, 3, 4), time(20, 0))
    morning = Slot(date(2026, 3, 4), time(8, 0))
    assert slot_status(item, morning, None, NOW) == "due"
    assert slot_status(item, Slot(date(2026, 3, 3), time(8, 0)), None, NOW) == "missed"
    assert slot_status(item, Slot(date(2026, 3, 4), time(20, 0)), None, NOW) == "upcoming"


def test_days_left_and_low_stock() -> None:
    weekdays = medication(weekdays=frozenset({0, 2, 4}), times=(time(8, 0),), stock_milli=6000)
    assert days_left(weekdays) == 14  # 3 tablets a week
    assert not is_low(weekdays, 14)
    twice = medication(stock_milli=3000)
    assert days_left(twice) == 1
    assert is_low(twice, 1)
    out = medication(kind="as_needed", times=(), weekdays=frozenset(), stock_milli=500)
    assert days_left(out) is None
    assert is_low(out, None)
    assert days_left(medication()) is None


def test_reminder_target() -> None:
    assert reminder_target(medication(reminders=False), [], NOW) is None
    assert reminder_target(medication(archived_at=NOW), [], NOW) is None
    target = reminder_target(
        medication(show_name=True, strength="500 mg", dose_milli=1500, instructions="after food"),
        [],
        NOW,
    )
    assert target is not None
    assert target.title == "Take Metformin 500 mg"
    assert target.description == "1.5 tablets, after food. Due at 20:00."
    assert target.schedule.start_date == date(2026, 3, 4)
    assert target.schedule.time_of_day == time(20, 0)


@pytest.mark.parametrize(
    ("amount", "unit", "text"),
    [(1000, "tablet", "1 tablet"), (500, "tablet", "0.5 tablets"), (5000, "ml", "5 ml")],
)
def test_format_amount(amount: int, unit: Any, text: str) -> None:
    assert format_amount(amount, unit) == text
