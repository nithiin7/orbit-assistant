"""Snoozing reminders, tasks, and briefing items: one kind of time, honored by each module.

The API runs on the real clock, so snooze times are computed from now (they must be in the
future and within a year).
"""

import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from tests.support import FAST_PASSWORD_HASHER, bearer, query, sign_up

WORKSPACES = "/api/v1/workspaces"

Headers = dict[str, str]


@pytest.fixture
def client(migrated_settings: Settings) -> Iterator[TestClient]:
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
    workspace: dict[str, Any] = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}"


@pytest.fixture
def home(client: TestClient, ada: Headers) -> str:
    return workspace_url(client, ada)


def days_ahead(days: int, hour: int = 9) -> datetime:
    """`days` from today at `hour`:00 UTC."""
    today = datetime.now(UTC).date() + timedelta(days=days)
    return datetime(today.year, today.month, today.day, hour, tzinfo=UTC)


def iso(instant: datetime) -> str:
    return instant.isoformat().replace("+00:00", "Z")


def create_reminder(client: TestClient, home: str, headers: Headers, **fields: Any) -> str:
    body = {
        "title": "Call the bank",
        "start_date": "2030-01-15",
        "time_of_day": "09:00",
        "timezone": "UTC",
        **fields,
    }
    response = client.post(f"{home}/reminders", json=body, headers=headers)
    assert response.status_code == 201, response.text
    reminder_id: str = response.json()["id"]
    return reminder_id


def create_task(client: TestClient, home: str, headers: Headers, **fields: Any) -> str:
    response = client.post(
        f"{home}/tasks", json={"title": "Write report", **fields}, headers=headers
    )
    assert response.status_code == 201, response.text
    task_id: str = response.json()["id"]
    return task_id


def pending(settings: Settings, reminder_id: str) -> list[str]:
    rows = query(
        settings.sqlite_path,
        "SELECT scheduled_for FROM reminder_occurrences"
        " WHERE reminder_id = ? AND status = 'pending'",
        uuid.UUID(reminder_id).hex,
    )
    return [row[0] for row in rows]


def stored(instant: datetime) -> str:
    return instant.strftime("%Y-%m-%d %H:%M:%S.000000")


def task_reminders(client: TestClient, home: str, headers: Headers, task_id: str) -> list[Any]:
    response = client.get(f"{home}/reminders", params={"task_id": task_id}, headers=headers)
    assert response.status_code == 200, response.text
    reminders: list[Any] = response.json()["reminders"]
    return reminders


# Reminders


def test_snoozing_a_one_time_reminder_moves_it(
    client: TestClient, ada: Headers, home: str, migrated_settings: Settings
) -> None:
    reminder_id = create_reminder(client, home, ada, timezone="Europe/Paris")
    until = days_ahead(1, hour=15)

    response = client.post(
        f"{home}/reminders/{reminder_id}/snooze", json={"until": iso(until)}, headers=ada
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["next_occurrence_at"] == iso(until)
    assert body["status"] == "scheduled"
    # Its schedule says when it fires, on its own clock.
    local = until.astimezone(ZoneInfo("Europe/Paris"))
    assert body["start_date"] == local.date().isoformat()
    assert body["time_of_day"].startswith(local.strftime("%H:%M"))
    assert pending(migrated_settings, reminder_id) == [stored(until)]


def test_snoozing_a_repeating_reminder_moves_only_its_next_firing(
    client: TestClient, ada: Headers, home: str, migrated_settings: Settings
) -> None:
    start = datetime.now(UTC).date()
    reminder_id = create_reminder(
        client,
        home,
        ada,
        start_date=start.isoformat(),
        recurrence={"frequency": "daily"},
    )
    until = days_ahead(7, hour=10)

    response = client.post(
        f"{home}/reminders/{reminder_id}/snooze", json={"until": iso(until)}, headers=ada
    )

    assert response.status_code == 200, response.text
    body = response.json()
    assert body["next_occurrence_at"] == iso(until)
    assert body["start_date"] == start.isoformat()
    assert body["recurrence"] == {"frequency": "daily", "weekdays": []}
    assert pending(migrated_settings, reminder_id) == [stored(until)]


def test_snoozing_again_replaces_the_earlier_snooze(
    client: TestClient, ada: Headers, home: str, migrated_settings: Settings
) -> None:
    reminder_id = create_reminder(client, home, ada)
    url = f"{home}/reminders/{reminder_id}/snooze"
    client.post(url, json={"until": iso(days_ahead(1))}, headers=ada)
    later = days_ahead(2)

    client.post(url, json={"until": iso(later)}, headers=ada)

    assert pending(migrated_settings, reminder_id) == [stored(later)]


@pytest.mark.parametrize(
    ("until", "detail"),
    [
        (lambda: datetime.now(UTC) - timedelta(minutes=1), "already passed"),
        (lambda: datetime.now(UTC) + timedelta(days=400), "at most a year"),
    ],
)
def test_snooze_time_must_be_within_the_next_year(
    client: TestClient, ada: Headers, home: str, until: Any, detail: str
) -> None:
    reminder_id = create_reminder(client, home, ada)
    response = client.post(
        f"{home}/reminders/{reminder_id}/snooze", json={"until": iso(until())}, headers=ada
    )
    assert response.status_code == 422
    assert detail in response.json()["detail"]


def test_snooze_time_needs_an_offset(client: TestClient, ada: Headers, home: str) -> None:
    reminder_id = create_reminder(client, home, ada)
    response = client.post(
        f"{home}/reminders/{reminder_id}/snooze",
        json={"until": days_ahead(1).replace(tzinfo=None).isoformat()},
        headers=ada,
    )
    assert response.status_code == 422


def test_a_reminder_that_is_off_cannot_be_snoozed(
    client: TestClient, ada: Headers, home: str
) -> None:
    reminder_id = create_reminder(client, home, ada, enabled=False)
    response = client.post(
        f"{home}/reminders/{reminder_id}/snooze", json={"until": iso(days_ahead(1))}, headers=ada
    )
    assert response.status_code == 422
    assert "Turn the reminder on" in response.json()["detail"]


def test_another_workspaces_reminder_is_not_found(
    client: TestClient, ada: Headers, grace: Headers, home: str
) -> None:
    reminder_id = create_reminder(client, home, ada)
    response = client.post(
        f"{workspace_url(client, grace)}/reminders/{reminder_id}/snooze",
        json={"until": iso(days_ahead(1))},
        headers=grace,
    )
    assert response.status_code == 404


# Tasks


def test_snoozing_a_task_moves_its_due_date_and_adds_a_reminder(
    client: TestClient, ada: Headers, home: str, migrated_settings: Settings
) -> None:
    yesterday = datetime.now(UTC).date() - timedelta(days=1)
    task_id = create_task(client, home, ada, due_date=yesterday.isoformat())
    until = days_ahead(1, hour=8)

    response = client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(until), "timezone": "UTC"},
        headers=ada,
    )

    assert response.status_code == 200, response.text
    assert response.json()["due_date"] == until.date().isoformat()
    [reminder] = task_reminders(client, home, ada, task_id)
    assert reminder["title"] == "Write report"
    assert reminder["recurrence"] is None
    assert reminder["next_occurrence_at"] == iso(until)
    assert pending(migrated_settings, reminder["id"]) == [stored(until)]


def test_snoozing_a_task_uses_its_time_zone_for_the_due_date(
    client: TestClient, ada: Headers, home: str
) -> None:
    task_id = create_task(client, home, ada)
    # 23:30 UTC is already the next day in Tokyo.
    until = days_ahead(1, hour=23) + timedelta(minutes=30)

    response = client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(until), "timezone": "Asia/Tokyo"},
        headers=ada,
    )

    assert response.json()["due_date"] == (until.date() + timedelta(days=1)).isoformat()


def test_snoozing_a_task_moves_its_earlier_reminder_instead_of_adding_one(
    client: TestClient, ada: Headers, home: str
) -> None:
    task_id = create_task(client, home, ada)
    soon = days_ahead(1, hour=6)
    reminder_id = create_reminder(
        client,
        home,
        ada,
        task_id=task_id,
        start_date=soon.date().isoformat(),
        time_of_day="06:00",
    )
    until = days_ahead(1, hour=12)

    client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(until), "timezone": "UTC"},
        headers=ada,
    )

    [reminder] = task_reminders(client, home, ada, task_id)
    assert reminder["id"] == reminder_id
    assert reminder["next_occurrence_at"] == iso(until)


def test_snoozing_a_task_keeps_a_later_reminder_and_a_later_due_date(
    client: TestClient, ada: Headers, home: str
) -> None:
    later = days_ahead(10)
    task_id = create_task(client, home, ada, due_date=later.date().isoformat())
    create_reminder(
        client,
        home,
        ada,
        task_id=task_id,
        start_date=later.date().isoformat(),
        time_of_day="09:00",
    )

    response = client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(days_ahead(1)), "timezone": "UTC"},
        headers=ada,
    )

    assert response.json()["due_date"] == later.date().isoformat()
    times = sorted(r["next_occurrence_at"] for r in task_reminders(client, home, ada, task_id))
    # The later reminder stays, and a new one comes at the snooze time.
    assert times == [iso(days_ahead(1)), iso(later)]


def test_a_repeating_task_keeps_its_rhythm_when_snoozed(
    client: TestClient, ada: Headers, home: str
) -> None:
    today = datetime.now(UTC).date()
    task_id = create_task(
        client, home, ada, due_date=today.isoformat(), recurrence={"frequency": "weekly"}
    )
    before = client.get(f"{home}/tasks/{task_id}", headers=ada).json()["recurrence"]

    response = client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(days_ahead(2)), "timezone": "UTC"},
        headers=ada,
    )

    assert response.status_code == 200, response.text
    assert response.json()["recurrence"] == before


def test_a_completed_task_cannot_be_snoozed(client: TestClient, ada: Headers, home: str) -> None:
    task_id = create_task(client, home, ada)
    client.post(f"{home}/tasks/{task_id}/complete", headers=ada)
    response = client.post(
        f"{home}/tasks/{task_id}/snooze",
        json={"until": iso(days_ahead(1)), "timezone": "UTC"},
        headers=ada,
    )
    assert response.status_code == 422


def test_task_snooze_input_is_validated(client: TestClient, ada: Headers, home: str) -> None:
    task_id = create_task(client, home, ada)
    url = f"{home}/tasks/{task_id}/snooze"
    for body in (
        {"until": iso(days_ahead(1))},
        {"until": iso(days_ahead(1)), "timezone": "Mars/Olympus"},
        {"until": iso(datetime.now(UTC) - timedelta(hours=1)), "timezone": "UTC"},
    ):
        assert client.post(url, json=body, headers=ada).status_code == 422, body


def test_another_workspaces_task_is_not_found(
    client: TestClient, ada: Headers, grace: Headers, home: str
) -> None:
    task_id = create_task(client, home, ada)
    response = client.post(
        f"{workspace_url(client, grace)}/tasks/{task_id}/snooze",
        json={"until": iso(days_ahead(1)), "timezone": "UTC"},
        headers=grace,
    )
    assert response.status_code == 404


# Briefing items


def attention_keys(client: TestClient, home: str, headers: Headers) -> list[str]:
    response = client.get(f"{home}/briefings/today", params={"timezone": "UTC"}, headers=headers)
    assert response.status_code == 200, response.text
    return [item["key"] for item in response.json()["content"]["summary"]["attention"]]


def test_a_snoozed_briefing_item_is_hidden_until_then(
    client: TestClient, ada: Headers, grace: Headers, home: str
) -> None:
    yesterday = date.today() - timedelta(days=2)
    task_id = create_task(client, home, ada, due_date=yesterday.isoformat(), priority="high")
    key = f"task:{task_id}"
    assert key in attention_keys(client, home, ada)

    response = client.post(
        f"{home}/briefings/snoozes", json={"key": key, "until": iso(days_ahead(1))}, headers=ada
    )

    assert response.status_code == 204, response.text
    assert key not in attention_keys(client, home, ada)
    # Snoozing it again replaces the earlier snooze.
    again = client.post(
        f"{home}/briefings/snoozes", json={"key": key, "until": iso(days_ahead(2))}, headers=ada
    )
    assert again.status_code == 204
    # Grace can't snooze into Ada's workspace.
    other = client.post(
        f"{home}/briefings/snoozes", json={"key": key, "until": iso(days_ahead(1))}, headers=grace
    )
    assert other.status_code == 404


def test_briefing_snooze_input_is_validated(client: TestClient, ada: Headers, home: str) -> None:
    url = f"{home}/briefings/snoozes"
    item = f"task:{uuid.uuid4()}"
    for body in (
        {"key": "not a key", "until": iso(days_ahead(1))},
        {"key": item, "until": iso(datetime.now(UTC) - timedelta(hours=1))},
        {"key": item},
    ):
        assert client.post(url, json=body, headers=ada).status_code == 422, body
    occurrence = f"event:{uuid.uuid4()}:2026-11-29T09:00:00+00:00"
    response = client.post(url, json={"key": occurrence, "until": iso(days_ahead(1))}, headers=ada)
    assert response.status_code == 204, response.text
