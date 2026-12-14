"""Garage: vehicles, papers, services, and fuel entries through the API; the managed renewal
reminder; recording costs in Finance; and isolation between people and workspaces.

The API uses the real clock, so dates here are relative to today in UTC (every test user's
zone). The worker test uses a fixed clock.
"""

import uuid
from collections.abc import AsyncIterator, Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.db.database import Database, open_database
from orbit_api.main import create_app
from orbit_api.repositories.garage import SqlGarageStore
from orbit_api.scheduler.worker import ReminderWorker
from orbit_api.services.garage.models import Owner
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


def add_vehicle(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    response = client.post(
        f"{ws}/garage/vehicles",
        json={"make": "Maruti", "model": "Swift", **fields},
        headers=headers,
    )
    assert response.status_code == 201, response.text
    detail: Json = response.json()
    return detail


def post(client: TestClient, url: str, headers: Headers, body: Json, status: int = 201) -> Json:
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def managed(client: TestClient, ws: str, headers: Headers) -> list[Json]:
    reminders: list[Json] = client.get(f"{ws}/reminders", headers=headers).json()["reminders"]
    return [r for r in reminders if r["commitment"] and r["commitment"]["kind"] == "vehicle"]


def in_days(days: int) -> date:
    return datetime.now(UTC).date() + timedelta(days=days)


# Vehicles


def test_add_a_vehicle_with_defaults(client: TestClient, ws: str, ada: Headers) -> None:
    detail = add_vehicle(client, ws, ada, registration_number=" ka 01-ab 1234 ")
    vehicle = detail["summary"]["vehicle"]
    assert vehicle["registration_number"] == "KA01AB1234"
    assert (vehicle["body_style"], vehicle["fuel_type"]) == ("hatchback", "petrol")
    assert vehicle["colour"] == "#9ca3af"
    assert vehicle["reminder_time"] == "09:00:00"
    assert vehicle["timezone"] == "UTC"
    assert detail["summary"]["papers"] == []
    assert detail["summary"]["next_service"] is None
    assert detail["papers"] == detail["services"] == detail["fuel"] == []

    garage = client.get(f"{ws}/garage", headers=ada).json()["vehicles"]
    assert [item["vehicle"]["id"] for item in garage] == [vehicle["id"]]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    assert client.get(url, headers=ada).json() == detail


@pytest.mark.parametrize(
    "fields",
    [
        {"make": ""},
        {"body_style": "tank"},
        {"fuel_type": "steam"},
        {"registration_number": "KA-01-AB-12#4"},
        {"colour": "red"},
        {"year": 1800},
        {"odometer_km": -1},
        {"purchase_price": 0},
        {"wheels": 4},
    ],
)
def test_rejects_invalid_vehicles(client: TestClient, ws: str, ada: Headers, fields: Json) -> None:
    body = {"make": "Maruti", "model": "Swift", **fields}
    assert client.post(f"{ws}/garage/vehicles", json=body, headers=ada).status_code == 422


def test_update_archive_and_delete(client: TestClient, ws: str, ada: Headers) -> None:
    vehicle = add_vehicle(client, ws, ada, year=2020, colour="#C81E1E")["summary"]["vehicle"]
    assert vehicle["colour"] == "#c81e1e"
    url = f"{ws}/garage/vehicles/{vehicle['id']}"

    changed = client.patch(url, json={"nickname": "Red", "year": None}, headers=ada).json()
    assert changed["summary"]["vehicle"]["nickname"] == "Red"
    assert changed["summary"]["vehicle"]["year"] is None
    assert client.patch(url, json={"make": None}, headers=ada).status_code == 422
    assert client.patch(url, json={}, headers=ada).status_code == 422

    archived = client.patch(url, json={"archived": True}, headers=ada).json()
    assert archived["summary"]["vehicle"]["archived_at"] is not None
    assert client.get(f"{ws}/garage", headers=ada).json()["vehicles"] == []
    sold = client.get(f"{ws}/garage", params={"archived": True}, headers=ada).json()["vehicles"]
    assert [item["vehicle"]["id"] for item in sold] == [vehicle["id"]]

    assert client.delete(url, headers=ada).status_code == 204
    assert client.get(url, headers=ada).status_code == 404
    assert client.delete(url, headers=ada).status_code == 404


# Papers


def test_papers_renewals_and_status(client: TestClient, ws: str, ada: Headers) -> None:
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    old = post(
        client,
        f"{url}/papers",
        ada,
        {
            "kind": "insurance",
            "provider": "Acko",
            "expires_on": in_days(10).isoformat(),
            "insurance_type": "comprehensive",
            "insured_value": 50_000_000,
            "no_claim_bonus": 20,
        },
    )
    assert old["remind_days_before"] == 30
    post(client, f"{url}/papers", ada, {"kind": "puc", "expires_on": in_days(-2).isoformat()})
    renewed = post(
        client, f"{url}/papers", ada, {"kind": "insurance", "expires_on": in_days(375).isoformat()}
    )

    detail = client.get(url, headers=ada).json()
    current = [(p["paper"]["kind"], p["status"]) for p in detail["summary"]["papers"]]
    assert current == [("insurance", "valid"), ("puc", "expired")]
    assert detail["summary"]["papers"][0]["paper"]["id"] == renewed["id"]
    assert detail["summary"]["papers"][1]["days_left"] == -2
    assert detail["papers"][0]["id"] == renewed["id"]
    assert len(detail["papers"]) == 3

    paper_url = f"{url}/papers/{old['id']}"
    patched = client.patch(paper_url, json={"provider": "HDFC Ergo"}, headers=ada).json()
    assert patched["provider"] == "HDFC Ergo"
    assert client.delete(paper_url, headers=ada).status_code == 204
    assert client.delete(paper_url, headers=ada).status_code == 404


@pytest.mark.parametrize(
    "body",
    [
        {"kind": "visa"},
        {"kind": "other"},
        {"kind": "puc", "label": "Mine"},
        {"kind": "puc", "insurance_type": "comprehensive"},
        {"kind": "insurance", "no_claim_bonus": 101},
        {"kind": "puc", "starts_on": "2030-02-01", "expires_on": "2030-01-01"},
        {"kind": "puc", "remind_days_before": 91},
        {"kind": "puc", "document_id": str(uuid.uuid4())},
    ],
)
def test_rejects_invalid_papers(client: TestClient, ws: str, ada: Headers, body: Json) -> None:
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}/papers"
    assert client.post(url, json=body, headers=ada).status_code == 422


def test_paper_links_a_vault_document(client: TestClient, ws: str, ada: Headers) -> None:
    document = post(client, f"{ws}/documents", ada, {"title": "Swift insurance policy"})["document"]
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    paper = post(
        client,
        f"{ws}/garage/vehicles/{vehicle['id']}/papers",
        ada,
        {"kind": "insurance", "document_id": document["id"]},
    )
    assert paper["document_id"] == document["id"]


# Reminders


def test_papers_and_service_share_one_managed_reminder(
    client: TestClient, ws: str, ada: Headers
) -> None:
    vehicle = add_vehicle(client, ws, ada, nickname="Red Swift")["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    assert managed(client, ws, ada) == []

    paper = post(
        client,
        f"{url}/papers",
        ada,
        {"kind": "insurance", "expires_on": in_days(40).isoformat(), "remind_days_before": 30},
    )
    [reminder] = managed(client, ws, ada)
    assert reminder["commitment"]["id"] == vehicle["id"]
    assert reminder["title"] == "Red Swift: Insurance expires in 30 days"
    assert reminder["next_occurrence_at"] == f"{in_days(10).isoformat()}T09:00:00Z"

    # A service due sooner takes over the same reminder.
    post(
        client,
        f"{url}/services",
        ada,
        {
            "serviced_on": in_days(-170).isoformat(),
            "work_done": "General service",
            "next_due_on": in_days(8).isoformat(),
        },
    )
    [moved] = managed(client, ws, ada)
    assert moved["id"] == reminder["id"]
    assert moved["title"] == "Red Swift: service due in 7 days"

    # It can't be edited or deleted through the reminders API.
    reminder_url = f"{ws}/reminders/{reminder['id']}"
    assert client.patch(reminder_url, json={"title": "x"}, headers=ada).status_code == 409
    assert client.delete(reminder_url, headers=ada).status_code == 409

    # Turning reminders off and archiving remove it; deleting the vehicle does too.
    client.patch(
        f"{url}/papers/{paper['id']}", json={"remind_days_before": None}, headers=ada
    ).raise_for_status()
    assert len(managed(client, ws, ada)) == 1
    client.patch(url, json={"archived": True}, headers=ada).raise_for_status()
    assert managed(client, ws, ada) == []
    client.patch(url, json={"archived": False}, headers=ada).raise_for_status()
    assert len(managed(client, ws, ada)) == 1
    client.delete(url, headers=ada).raise_for_status()
    assert managed(client, ws, ada) == []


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
async def test_worker_delivers_and_moves_to_the_next_alert(
    client: TestClient, ws: str, ada: Headers, database: Database
) -> None:
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    expiry = in_days(20)
    post(
        client,
        f"{ws}/garage/vehicles/{vehicle['id']}/papers",
        ada,
        {"kind": "puc", "expires_on": expiry.isoformat(), "remind_days_before": 7},
    )
    first = expiry - timedelta(days=7)
    clock = Clock(
        datetime.combine(first, datetime.min.time(), UTC) + timedelta(hours=9, seconds=30)
    )
    worker = ReminderWorker(database, clock=clock)
    assert (await worker.run_once()).claimed == 1

    inbox = client.get("/api/v1/me/notifications", headers=ada).json()["notifications"]
    assert [n["title"] for n in inbox] == ["Maruti Swift: Pollution certificate expires in 7 days"]
    assert inbox[0]["link"] == f"/garage/{vehicle['id']}"
    [reminder] = managed(client, ws, ada)
    tomorrow_alert = expiry - timedelta(days=1)
    assert reminder["next_occurrence_at"] == f"{tomorrow_alert.isoformat()}T09:00:00Z"
    assert (await worker.run_once()).claimed == 0


# Services and fuel


def test_services_fuel_mileage_and_odometer(client: TestClient, ws: str, ada: Headers) -> None:
    vehicle = add_vehicle(client, ws, ada, odometer_km=9_000)["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    service = post(
        client,
        f"{url}/services",
        ada,
        {
            "serviced_on": in_days(-30).isoformat(),
            "odometer_km": 10_000,
            "work_done": "Oil and filter",
            "cost": 450_000,
            "next_due_km": 20_000,
        },
    )
    for day, litres, km in ((-20, 30_000, 10_100), (-10, 20_000, 10_500), (-1, 25_000, 11_000)):
        post(
            client,
            f"{url}/fuel",
            ada,
            {"filled_on": in_days(day).isoformat(), "quantity_milli": litres, "odometer_km": km},
        )

    summary = client.get(url, headers=ada).json()["summary"]
    assert summary["odometer_km"] == 11_000
    assert summary["next_service"]["km_left"] == 9_000
    assert summary["next_service"]["status"] == "ok"
    assert summary["mileage"]["latest_milli"] == 20_000
    assert summary["mileage"]["average_milli"] == 20_000

    entry_url = f"{url}/services/{service['id']}"
    patched = client.patch(entry_url, json={"next_due_km": 11_500}, headers=ada).json()
    assert patched["next_due_km"] == 11_500
    assert client.get(url, headers=ada).json()["summary"]["next_service"]["status"] == "due_soon"
    assert client.patch(entry_url, json={"work_done": None}, headers=ada).status_code == 422
    assert client.delete(entry_url, headers=ada).status_code == 204

    assert (
        client.post(
            f"{url}/fuel", json={"filled_on": "2030-01-01", "quantity_milli": 0}, headers=ada
        ).status_code
        == 422
    )


def test_costs_go_to_finance_only_when_asked(client: TestClient, ws: str, ada: Headers) -> None:
    fin = f"{ws}/finance"
    account = post(client, f"{fin}/accounts", ada, {"name": "HDFC", "type": "bank"})["id"]
    categories = client.get(f"{fin}/categories", headers=ada).json()["categories"]
    fuel = next(entry["id"] for entry in categories if entry["name"] == "Fuel")
    vehicle = add_vehicle(client, ws, ada, nickname="Red")["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    body = {"filled_on": "2030-01-05", "quantity_milli": 30_000, "cost": 320_000}

    quiet = post(client, f"{url}/fuel", ada, body)
    assert quiet["transaction_id"] is None
    assert client.get(f"{fin}/transactions", headers=ada).json()["transactions"] == []

    record = {"account_id": account, "category_id": fuel}
    recorded = post(client, f"{url}/fuel", ada, {**body, "record_in_finance": record})
    [transaction] = client.get(f"{fin}/transactions", headers=ada).json()["transactions"]
    assert recorded["transaction_id"] == transaction["id"]
    assert (transaction["type"], transaction["amount"]) == ("expense", 320_000)
    assert transaction["description"] == "Fuel · Red"
    assert transaction["category_id"] == fuel

    renewal = post(
        client,
        f"{url}/papers",
        ada,
        {
            "kind": "insurance",
            "starts_on": "2030-01-10",
            "cost": 1_200_000,
            "record_in_finance": {"account_id": account},
        },
    )
    assert renewal["transaction_id"] is not None

    # Deleting the entry keeps the expense.
    client.delete(f"{url}/fuel/{recorded['id']}", headers=ada).raise_for_status()
    assert len(client.get(f"{fin}/transactions", headers=ada).json()["transactions"]) == 2

    no_cost = {"filled_on": "2030-01-05", "quantity_milli": 1000, "record_in_finance": record}
    assert client.post(f"{url}/fuel", json=no_cost, headers=ada).status_code == 422
    usd = {**body, "currency": "USD", "record_in_finance": record}
    assert client.post(f"{url}/fuel", json=usd, headers=ada).status_code == 422
    unknown = {**body, "record_in_finance": {"account_id": str(uuid.uuid4())}}
    assert client.post(f"{url}/fuel", json=unknown, headers=ada).status_code == 422


# Isolation


def test_vehicles_are_private_to_their_workspace(
    client: TestClient, ws: str, ada: Headers, grace: Headers
) -> None:
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    url = f"{ws}/garage/vehicles/{vehicle['id']}"
    assert client.get(f"{ws}/garage", headers=grace).status_code == 404
    assert client.get(url, headers=grace).status_code == 404
    assert client.patch(url, json={"make": "x"}, headers=grace).status_code == 404
    assert client.delete(url, headers=grace).status_code == 404
    paper = {"kind": "puc"}
    assert client.post(f"{url}/papers", json=paper, headers=grace).status_code == 404

    graces = workspace_url(client, grace)
    other = f"{graces}/garage/vehicles/{vehicle['id']}"
    assert client.get(other, headers=grace).status_code == 404
    assert client.post(f"{other}/papers", json=paper, headers=grace).status_code == 404
    assert client.get(f"{graces}/garage", headers=grace).json()["vehicles"] == []
    assert client.get(f"{ws}/garage/vehicles/{uuid.uuid4()}", headers=ada).status_code == 404


def test_entries_belong_to_their_vehicle(client: TestClient, ws: str, ada: Headers) -> None:
    first = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    second = add_vehicle(client, ws, ada, model="Dzire")["summary"]["vehicle"]
    paper = post(client, f"{ws}/garage/vehicles/{first['id']}/papers", ada, {"kind": "puc"})
    wrong = f"{ws}/garage/vehicles/{second['id']}/papers/{paper['id']}"
    assert client.patch(wrong, json={"provider": "x"}, headers=ada).status_code == 404
    assert client.delete(wrong, headers=ada).status_code == 404


@pytest.mark.anyio
async def test_another_person_in_the_workspace_sees_nothing(
    client: TestClient, ws: str, ada: Headers, grace: Headers, database: Database
) -> None:
    """Vehicles are personal, like health records: the store filters by owner as well as
    workspace, so a second member of the same workspace would see none of them."""
    vehicle = add_vehicle(client, ws, ada)["summary"]["vehicle"]
    post(client, f"{ws}/garage/vehicles/{vehicle['id']}/papers", ada, {"kind": "puc"})
    workspace_id = uuid.UUID(ws.rsplit("/", 1)[1])
    grace_id = uuid.UUID(client.get("/api/v1/me", headers=grace).json()["id"])
    stranger = Owner(workspace_id=workspace_id, user_id=grace_id)
    async with database.session() as session:
        store = SqlGarageStore(session)
        assert await store.vehicles(stranger, archived=False) == []
        assert await store.vehicle(stranger, uuid.UUID(vehicle["id"])) is None
        assert await store.papers(stranger, [uuid.UUID(vehicle["id"])]) == []
        assert not await store.delete_vehicle(stranger, uuid.UUID(vehicle["id"]))
