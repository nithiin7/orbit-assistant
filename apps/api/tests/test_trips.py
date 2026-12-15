"""Trips: adding, updating, and deleting trips, their destinations, itineraries, packing lists,
and bookings; the managed trip reminder; links to tasks; and isolation between workspaces.

The API uses the real clock, so reminder dates are relative to today in UTC (every test user's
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
from orbit_api.scheduler.worker import ReminderWorker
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


def post(client: TestClient, url: str, headers: Headers, body: Json, status: int = 201) -> Json:
    response = client.post(url, json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def add_trip(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    return post(
        client,
        f"{ws}/trips",
        headers,
        {"name": "Japan", "start_on": "2027-04-01", "end_on": "2027-04-10", **fields},
    )


def add_place(client: TestClient, ws: str, headers: Headers, name: str, country: str) -> Json:
    return post(
        client,
        f"{ws}/places/items",
        headers,
        {"name": name, "country_code": country, "status": "want_to_visit"},
    )


class TestTrips:
    def test_adds_lists_updates_and_deletes_a_trip(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada, note="Cherry blossoms")
        assert trip["name"] == "Japan"
        assert trip["start_on"] == "2027-04-01"
        assert trip["destinations"] == []

        updated = client.patch(
            f"{ws}/trips/{trip['id']}", json={"name": "Japan in spring"}, headers=ada
        )
        assert updated.status_code == 200
        assert updated.json()["name"] == "Japan in spring"
        assert updated.json()["end_on"] == "2027-04-10"

        assert client.delete(f"{ws}/trips/{trip['id']}", headers=ada).status_code == 204
        assert client.get(f"{ws}/trips/{trip['id']}", headers=ada).status_code == 404

    def test_lists_dated_trips_by_start_then_ideas(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        add_trip(client, ws, ada, name="Later", start_on="2027-09-01", end_on="2027-09-05")
        add_trip(client, ws, ada, name="Someday", start_on=None, end_on=None)
        add_trip(client, ws, ada, name="Sooner", start_on="2027-01-01", end_on="2027-01-02")

        names = [trip["name"] for trip in client.get(f"{ws}/trips", headers=ada).json()["trips"]]
        assert names == ["Sooner", "Later", "Someday"]

    @pytest.mark.parametrize(
        "dates",
        [
            {"start_on": "2027-04-10", "end_on": "2027-04-01"},
            {"start_on": "2027-04-01"},
            {"start_on": "2027-01-01", "end_on": "2028-01-02"},
        ],
    )
    def test_rejects_bad_dates(
        self, client: TestClient, ws: str, ada: Headers, dates: Json
    ) -> None:
        response = client.post(f"{ws}/trips", json={"name": "Trip", **dates}, headers=ada)
        assert response.status_code == 422

    def test_dates_change_together_and_clear_together(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}"

        assert client.patch(url, json={"end_on": "2027-04-12"}, headers=ada).status_code == 422
        cleared = client.patch(url, json={"start_on": None, "end_on": None}, headers=ada)
        assert cleared.status_code == 200
        assert cleared.json()["start_on"] is None
        assert client.patch(url, json={}, headers=ada).status_code == 422
        assert client.patch(url, json={"name": None}, headers=ada).status_code == 422


class TestDestinations:
    def test_adds_reorders_and_removes_destinations(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        tokyo = add_place(client, ws, ada, "Tokyo", "JP")
        kyoto = add_place(client, ws, ada, "Kyoto", "JP")
        url = f"{ws}/trips/{trip['id']}/destinations"

        post(client, url, ada, {"place_id": tokyo["id"]})
        body = post(client, url, ada, {"place_id": kyoto["id"]})
        assert [d["name"] for d in body["destinations"]] == ["Tokyo", "Kyoto"]
        assert body["destinations"][0]["country_code"] == "JP"
        assert body["destinations"][0]["status"] == "want_to_visit"

        ids = [d["id"] for d in body["destinations"]]
        reordered = client.put(
            f"{url}/order", json={"destination_ids": list(reversed(ids))}, headers=ada
        )
        assert reordered.status_code == 200
        assert [d["name"] for d in reordered.json()["destinations"]] == ["Kyoto", "Tokyo"]

        removed = client.delete(f"{url}/{ids[0]}", headers=ada)
        assert removed.status_code == 200
        assert [d["name"] for d in removed.json()["destinations"]] == ["Kyoto"]
        # The place itself stays.
        assert client.get(f"{ws}/places/items/{tokyo['id']}", headers=ada).status_code == 200

    def test_rejects_duplicates_unknown_places_and_bad_orders(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        tokyo = add_place(client, ws, ada, "Tokyo", "JP")
        url = f"{ws}/trips/{trip['id']}/destinations"
        body = post(client, url, ada, {"place_id": tokyo["id"]})

        post(client, url, ada, {"place_id": tokyo["id"]}, status=409)
        post(client, url, ada, {"place_id": str(uuid.uuid4())}, status=404)
        bad_order = client.put(
            f"{url}/order", json={"destination_ids": [str(uuid.uuid4())]}, headers=ada
        )
        assert bad_order.status_code == 422
        doubled = [body["destinations"][0]["id"]] * 2
        assert (
            client.put(f"{url}/order", json={"destination_ids": doubled}, headers=ada).status_code
            == 422
        )

    def test_deleting_a_place_removes_it_from_trips(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        tokyo = add_place(client, ws, ada, "Tokyo", "JP")
        post(client, f"{ws}/trips/{trip['id']}/destinations", ada, {"place_id": tokyo["id"]})

        assert client.delete(f"{ws}/places/items/{tokyo['id']}", headers=ada).status_code == 204
        assert client.get(f"{ws}/trips/{trip['id']}", headers=ada).json()["destinations"] == []


class TestItinerary:
    def test_adds_lists_updates_and_deletes_items(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/itinerary"
        post(
            client, url, ada, {"day": "2027-04-02", "title": "Fushimi Inari", "start_time": "09:00"}
        )
        post(client, url, ada, {"day": "2027-04-02", "title": "Check in"})
        dinner = post(
            client,
            url,
            ada,
            {
                "day": "2027-04-01",
                "title": "Dinner",
                "start_time": "19:00",
                "end_time": "21:00",
                "location": "Pontocho",
            },
        )

        items = client.get(url, headers=ada).json()["items"]
        assert [item["title"] for item in items] == ["Dinner", "Check in", "Fushimi Inari"]

        updated = client.patch(f"{url}/{dinner['id']}", json={"start_time": None}, headers=ada)
        assert updated.status_code == 200
        assert updated.json()["start_time"] is None
        assert updated.json()["end_time"] is None

        assert client.delete(f"{url}/{dinner['id']}", headers=ada).status_code == 204
        assert (
            client.patch(f"{url}/{dinner['id']}", json={"title": "x"}, headers=ada).status_code
            == 404
        )

    def test_days_must_fall_within_the_trip(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/itinerary"
        post(client, url, ada, {"day": "2027-04-11", "title": "Too late"}, status=422)

        idea = add_trip(client, ws, ada, name="Someday", start_on=None, end_on=None)
        post(
            client,
            f"{ws}/trips/{idea['id']}/itinerary",
            ada,
            {"day": "2027-04-01", "title": "No dates yet"},
            status=422,
        )

    def test_items_outside_new_dates_are_kept(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/itinerary"
        item = post(client, url, ada, {"day": "2027-04-09", "title": "Last day"})
        client.patch(
            f"{ws}/trips/{trip['id']}",
            json={"start_on": "2027-04-01", "end_on": "2027-04-05"},
            headers=ada,
        )

        assert [i["id"] for i in client.get(url, headers=ada).json()["items"]] == [item["id"]]
        # Other fields can still change; a new day must be within the dates.
        kept = client.patch(f"{url}/{item['id']}", json={"title": "Moved?"}, headers=ada)
        assert kept.status_code == 200
        moved = client.patch(f"{url}/{item['id']}", json={"day": "2027-04-08"}, headers=ada)
        assert moved.status_code == 422

    def test_rejects_end_times_without_or_before_a_start(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/itinerary"
        post(client, url, ada, {"day": "2027-04-02", "title": "x", "end_time": "10:00"}, 422)
        post(
            client,
            url,
            ada,
            {"day": "2027-04-02", "title": "x", "start_time": "10:00", "end_time": "09:00"},
            422,
        )

    def test_deleting_a_trip_deletes_its_itinerary(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/itinerary"
        post(client, url, ada, {"day": "2027-04-02", "title": "Temple"})

        client.delete(f"{ws}/trips/{trip['id']}", headers=ada)
        assert client.get(url, headers=ada).status_code == 404


class TestIsolation:
    def test_other_workspaces_cannot_see_or_change_trips(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        item = post(
            client, f"{ws}/trips/{trip['id']}/itinerary", ada, {"day": "2027-04-02", "title": "x"}
        )
        grace_ws = workspace_url(client, grace)

        assert client.get(f"{grace_ws}/trips", headers=grace).json()["trips"] == []
        for url in (
            f"{grace_ws}/trips/{trip['id']}",
            f"{grace_ws}/trips/{trip['id']}/itinerary",
        ):
            assert client.get(url, headers=grace).status_code == 404
        assert (
            client.patch(
                f"{grace_ws}/trips/{trip['id']}/itinerary/{item['id']}",
                json={"title": "mine"},
                headers=grace,
            ).status_code
            == 404
        )

    def test_cannot_add_another_workspaces_place(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        grace_ws = workspace_url(client, grace)
        graces_place = add_place(client, grace_ws, grace, "Paris", "FR")

        post(
            client,
            f"{ws}/trips/{trip['id']}/destinations",
            ada,
            {"place_id": graces_place["id"]},
            status=404,
        )


class TestPacking:
    def test_adds_ticks_off_updates_and_removes_items(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/packing"
        socks = post(client, url, ada, {"label": "Socks", "category": "clothes", "quantity": 5})
        post(client, url, ada, {"label": "Passport", "category": "documents"})
        assert socks["packed"] is False

        ticked = client.patch(f"{url}/{socks['id']}", json={"packed": True}, headers=ada)
        assert ticked.status_code == 200
        assert ticked.json()["packed"] is True

        items = client.get(url, headers=ada).json()["items"]
        assert [(i["label"], i["quantity"]) for i in items] == [("Socks", 5), ("Passport", 1)]

        summary = client.get(f"{ws}/trips/{trip['id']}", headers=ada).json()
        assert (summary["packing_total"], summary["packing_packed"]) == (2, 1)

        assert client.delete(f"{url}/{socks['id']}", headers=ada).status_code == 204
        assert (
            client.patch(f"{url}/{socks['id']}", json={"packed": False}, headers=ada).status_code
            == 404
        )

    def test_rejects_duplicates_and_bad_values(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/packing"
        charger = post(client, url, ada, {"label": "Phone charger"})
        post(client, url, ada, {"label": "Sunscreen"})

        post(client, url, ada, {"label": "  phone   CHARGER "}, status=409)
        rename = client.patch(f"{url}/{charger['id']}", json={"label": "sunscreen"}, headers=ada)
        assert rename.status_code == 409
        post(client, url, ada, {"label": "Hat", "quantity": 0}, status=422)
        post(client, url, ada, {"label": "Hat", "category": "snacks"}, status=422)
        assert client.patch(f"{url}/{charger['id']}", json={}, headers=ada).status_code == 422

    def test_bulk_add_skips_what_is_already_there(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/packing"
        post(client, url, ada, {"label": "Passport", "category": "documents"})
        starter = {
            "items": [
                {"label": "passport", "category": "documents"},
                {"label": "Toothbrush", "category": "toiletries"},
                {"label": "Toothbrush", "category": "toiletries"},
                {"label": "Charger", "category": "electronics"},
            ]
        }

        first = client.post(f"{url}/bulk", json=starter, headers=ada)
        assert first.status_code == 200
        assert [i["label"] for i in first.json()["items"]] == ["Passport", "Toothbrush", "Charger"]
        again = client.post(f"{url}/bulk", json=starter, headers=ada)
        assert len(again.json()["items"]) == 3

    def test_ticks_off_or_clears_everything(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}/packing"
        for label in ("Socks", "Hat"):
            post(client, url, ada, {"label": label})

        packed = client.put(f"{url}/packed", json={"packed": True}, headers=ada)
        assert [i["packed"] for i in packed.json()["items"]] == [True, True]
        cleared = client.put(f"{url}/packed", json={"packed": False}, headers=ada)
        assert [i["packed"] for i in cleared.json()["items"]] == [False, False]

    def test_counts_appear_in_the_list_and_go_with_the_trip(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        post(client, f"{ws}/trips/{trip['id']}/packing", ada, {"label": "Socks"})
        post(
            client,
            f"{ws}/trips/{trip['id']}/itinerary",
            ada,
            {"day": "2027-04-02", "title": "Temple"},
        )
        listed = client.get(f"{ws}/trips", headers=ada).json()["trips"][0]
        assert (listed["itinerary_count"], listed["packing_total"]) == (1, 1)

        client.delete(f"{ws}/trips/{trip['id']}", headers=ada)
        assert client.get(f"{ws}/trips/{trip['id']}/packing", headers=ada).status_code == 404

    def test_other_workspaces_cannot_reach_the_list(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        item = post(client, f"{ws}/trips/{trip['id']}/packing", ada, {"label": "Socks"})
        grace_ws = workspace_url(client, grace)
        base = f"{grace_ws}/trips/{trip['id']}/packing"

        assert client.get(base, headers=grace).status_code == 404
        assert (
            client.patch(f"{base}/{item['id']}", json={"packed": True}, headers=grace).status_code
            == 404
        )
        assert client.put(f"{base}/packed", json={"packed": True}, headers=grace).status_code == 404


# Bookings


def in_days(days: int) -> date:
    return datetime.now(UTC).date() + timedelta(days=days)


def add_booking(client: TestClient, url: str, headers: Headers, **fields: Any) -> Json:
    return post(
        client,
        f"{url}/bookings",
        headers,
        {"kind": "flight", "title": "AI 302 to Tokyo", "starts_on": "2027-04-01", **fields},
    )


class TestBookings:
    def test_adds_lists_updates_and_deletes_bookings(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}"
        stay = add_booking(
            client,
            url,
            ada,
            kind="stay",
            title="Hotel Gracery",
            starts_on="2027-04-02",
            start_time="15:00",
            ends_on="2027-04-05",
            end_time="11:00",
            provider="Booking.com",
            reference=" ABC123 ",
        )
        assert stay["reference"] == "ABC123"
        # The night before the trip is fine.
        flight = add_booking(client, url, ada, starts_on="2027-03-31", start_time="23:30")
        untimed = add_booking(client, url, ada, kind="activity", title="Ghibli Museum")

        listed = client.get(f"{url}/bookings", headers=ada).json()["bookings"]
        assert [b["id"] for b in listed] == [flight["id"], untimed["id"], stay["id"]]
        assert client.get(url, headers=ada).json()["booking_count"] == 3

        changed = client.patch(
            f"{url}/bookings/{stay['id']}", json={"ends_on": None}, headers=ada
        ).json()
        assert changed["ends_on"] is None and changed["end_time"] is None
        assert client.delete(f"{url}/bookings/{untimed['id']}", headers=ada).status_code == 204
        assert client.delete(f"{url}/bookings/{untimed['id']}", headers=ada).status_code == 404

    @pytest.mark.parametrize(
        "fields",
        [
            {"ends_on": "2027-03-31"},
            {"end_time": "10:00"},
            {
                "starts_on": "2027-04-01",
                "start_time": "10:00",
                "ends_on": "2027-04-01",
                "end_time": "09:00",
            },
            {"kind": "spaceship"},
            {"title": " "},
            {"reference": "x" * 65},
        ],
    )
    def test_rejects_bad_bookings(
        self, client: TestClient, ws: str, ada: Headers, fields: Json
    ) -> None:
        trip = add_trip(client, ws, ada)
        response = client.post(
            f"{ws}/trips/{trip['id']}/bookings",
            json={"kind": "flight", "title": "AI 302", "starts_on": "2027-04-01", **fields},
            headers=ada,
        )
        assert response.status_code == 422, response.text

    def test_links_a_ticket_in_documents(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        url = f"{ws}/trips/{trip['id']}"
        ticket = post(client, f"{ws}/documents", ada, {"title": "AI 302 e-ticket"})["document"]
        booking = add_booking(client, url, ada, document_id=ticket["id"])
        assert booking["document_id"] == ticket["id"]

        other_ws = workspace_url(client, grace)
        theirs = post(client, f"{other_ws}/documents", grace, {"title": "Not yours"})["document"]
        response = client.patch(
            f"{url}/bookings/{booking['id']}", json={"document_id": theirs["id"]}, headers=ada
        )
        assert response.status_code == 404

    def test_lists_every_trips_bookings_for_the_calendar(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        japan = add_trip(client, ws, ada)
        peru = add_trip(client, ws, ada, name="Peru", start_on="2027-09-01", end_on="2027-09-10")
        add_booking(
            client, f"{ws}/trips/{peru['id']}", ada, title="LA 2047", starts_on="2027-09-01"
        )
        add_booking(client, f"{ws}/trips/{japan['id']}", ada)

        entries = client.get(f"{ws}/trips/bookings", headers=ada).json()["bookings"]
        assert [(e["trip_name"], e["booking"]["title"]) for e in entries] == [
            ("Japan", "AI 302 to Tokyo"),
            ("Peru", "LA 2047"),
        ]

    def test_other_workspaces_cannot_reach_bookings(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        trip = add_trip(client, ws, ada)
        booking = add_booking(client, f"{ws}/trips/{trip['id']}", ada)
        other_ws = workspace_url(client, grace)
        url = f"{other_ws}/trips/{trip['id']}/bookings"
        assert client.get(url, headers=grace).status_code == 404
        assert client.delete(f"{url}/{booking['id']}", headers=grace).status_code == 404
        assert client.get(f"{other_ws}/trips/bookings", headers=grace).json()["bookings"] == []


# The trip's reminder


def trip_reminders(client: TestClient, ws: str, headers: Headers) -> list[Json]:
    reminders: list[Json] = client.get(f"{ws}/reminders", headers=headers).json()["reminders"]
    return [r for r in reminders if r["commitment"] and r["commitment"]["kind"] == "trip"]


class TestTripReminder:
    def test_announces_the_start_then_bookings(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        trip = add_trip(
            client, ws, ada, start_on=in_days(20).isoformat(), end_on=in_days(25).isoformat()
        )
        assert trip["reminders"] is True and trip["timezone"] == "UTC"
        [reminder] = trip_reminders(client, ws, ada)
        assert reminder["commitment"]["id"] == trip["id"]
        assert reminder["title"] == "Japan starts in 7 days"
        assert reminder["next_occurrence_at"] == f"{in_days(13).isoformat()}T09:00:00Z"

        # A booking sooner takes over the same reminder, the day before it.
        url = f"{ws}/trips/{trip['id']}"
        add_booking(client, url, ada, kind="stay", title="Ryokan", starts_on=in_days(5).isoformat())
        [moved] = trip_reminders(client, ws, ada)
        assert moved["id"] == reminder["id"]
        assert moved["title"] == "Check-in tomorrow: Ryokan"
        assert moved["next_occurrence_at"] == f"{in_days(4).isoformat()}T09:00:00Z"

        # Turning reminders off removes it; deleting the trip would too.
        client.patch(url, json={"reminders": False}, headers=ada)
        assert trip_reminders(client, ws, ada) == []
        client.patch(url, json={"reminders": True, "reminder_time": "07:30"}, headers=ada)
        [back] = trip_reminders(client, ws, ada)
        assert back["next_occurrence_at"] == f"{in_days(4).isoformat()}T07:30:00Z"
        assert client.delete(url, headers=ada).status_code == 204
        assert trip_reminders(client, ws, ada) == []

    def test_ideas_and_past_trips_have_none(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        add_trip(client, ws, ada, start_on=None, end_on=None)
        add_trip(client, ws, ada, start_on=in_days(-10).isoformat(), end_on=in_days(-5).isoformat())
        assert trip_reminders(client, ws, ada) == []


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
    start = in_days(20)
    trip = add_trip(client, ws, ada, start_on=start.isoformat(), end_on=in_days(22).isoformat())
    first = start - timedelta(days=7)
    clock = Clock(
        datetime.combine(first, datetime.min.time(), UTC) + timedelta(hours=9, seconds=30)
    )
    worker = ReminderWorker(database, clock=clock)
    assert (await worker.run_once()).claimed == 1

    inbox = client.get("/api/v1/me/notifications", headers=ada).json()["notifications"]
    assert [n["title"] for n in inbox] == ["Japan starts in 7 days"]
    assert inbox[0]["link"] == f"/trips/{trip['id']}"
    [reminder] = trip_reminders(client, ws, ada)
    day_before = start - timedelta(days=1)
    assert reminder["next_occurrence_at"] == f"{day_before.isoformat()}T09:00:00Z"


# Links


def test_tasks_can_be_related_to_a_trip(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada)
    task = post(client, f"{ws}/tasks", ada, {"title": "Renew passport"})
    url = f"{ws}/links/trip/{trip['id']}/task/{task['id']}"
    assert client.put(url, headers=ada).status_code == 204
    records = client.get(f"{ws}/links/trip/{trip['id']}", headers=ada).json()["records"]
    assert [(r["kind"], r["title"]) for r in records] == [("task", "Renew passport")]
    back = client.get(f"{ws}/links/task/{task['id']}", headers=ada).json()["records"]
    assert [(r["kind"], r["title"]) for r in back] == [("trip", "Japan")]

    # Deleting the trip removes the link, not the task.
    client.delete(f"{ws}/trips/{trip['id']}", headers=ada)
    assert client.get(f"{ws}/links/task/{task['id']}", headers=ada).json()["records"] == []


# Budget and spending


def open_account(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    body = {"name": "HDFC Savings", "type": "bank", **fields}
    return post(client, f"{ws}/finance/accounts", headers, body)


def record(client: TestClient, ws: str, headers: Headers, **fields: Any) -> Json:
    body = {"type": "expense", "occurred_on": "2027-04-02", "description": "Spent", **fields}
    return post(client, f"{ws}/finance/transactions", headers, body)


def category(client: TestClient, ws: str, headers: Headers, name: str) -> str:
    response = client.get(f"{ws}/finance/categories", headers=headers)
    assert response.status_code == 200, response.text
    return next(entry["id"] for entry in response.json()["categories"] if entry["name"] == name)


def spending(client: TestClient, url: str, headers: Headers) -> Json:
    response = client.get(f"{url}/spending", headers=headers)
    assert response.status_code == 200, response.text
    result: Json = response.json()
    return result


def test_a_trip_has_an_optional_budget(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada)
    assert (trip["budget"], trip["budget_currency"], trip["spent"]) == (None, None, 0)
    assert trip["expense_count"] == 0

    trip = add_trip(client, ws, ada, name="Lisbon", budget=150_000_00, budget_currency="INR")
    assert (trip["budget"], trip["budget_currency"]) == (150_000_00, "INR")

    url = f"{ws}/trips/{trip['id']}"
    changed = client.patch(url, json={"budget": 2_000_00, "budget_currency": "EUR"}, headers=ada)
    assert changed.status_code == 200, changed.text
    assert (changed.json()["budget"], changed.json()["budget_currency"]) == (2_000_00, "EUR")

    renamed = client.patch(url, json={"name": "Porto"}, headers=ada)
    assert renamed.json()["budget"] == 2_000_00

    cleared = client.patch(url, json={"budget": None, "budget_currency": None}, headers=ada)
    assert (cleared.json()["budget"], cleared.json()["budget_currency"]) == (None, None)


@pytest.mark.parametrize(
    "body",
    [
        {"budget": 100},
        {"budget_currency": "INR"},
        {"budget": 100, "budget_currency": None},
        {"budget": -5, "budget_currency": "INR"},
        {"budget": 100, "budget_currency": "XYZ"},
    ],
)
def test_budget_validation(client: TestClient, ws: str, ada: Headers, body: Json) -> None:
    created = client.post(f"{ws}/trips", json={"name": "Japan", **body}, headers=ada)
    assert created.status_code == 422, created.text
    trip = add_trip(client, ws, ada)
    changed = client.patch(f"{ws}/trips/{trip['id']}", json=body, headers=ada)
    assert changed.status_code == 422, changed.text


def test_record_an_expense_for_a_trip(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada, budget=50_000_00, budget_currency="INR")
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    food = category(client, ws, ada, "Food and dining")

    result = post(
        client, f"{url}/spending", ada,
        {"account_id": bank["id"], "amount": 4_500_00, "occurred_on": "2027-04-03",
         "description": " Ramen ", "category_id": food, "notes": "Shinjuku"},
    )  # fmt: skip

    assert result["budget"] == 50_000_00
    assert result["totals"] == [{"currency": "INR", "spent": 4_500_00}]
    assert result["categories"] == [
        {"category_id": food, "name": "Food and dining", "spent": 4_500_00}
    ]
    [expense] = result["expenses"]
    assert expense["type"] == "expense"
    assert expense["description"] == "Ramen"
    assert expense["account_name"] == "HDFC Savings"

    # It's an ordinary Finance transaction.
    stored = client.get(f"{ws}/finance/transactions/{expense['transaction_id']}", headers=ada)
    assert stored.status_code == 200, stored.text
    assert (stored.json()["amount"], stored.json()["notes"]) == (4_500_00, "Shinjuku")

    reread = client.get(url, headers=ada).json()
    assert (reread["spent"], reread["expense_count"]) == (4_500_00, 1)
    assert spending(client, url, ada) == result


def test_recording_an_expense_needs_a_usable_account_and_category(
    client: TestClient, ws: str, ada: Headers
) -> None:
    trip = add_trip(client, ws, ada)
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    salary = category(client, ws, ada, "Salary")
    body = {"account_id": bank["id"], "amount": 100, "occurred_on": "2027-04-03"}

    missing = client.post(
        f"{url}/spending", json={**body, "description": "x", "account_id": str(uuid.uuid4())},
        headers=ada,
    )  # fmt: skip
    assert missing.status_code == 422, missing.text
    income = client.post(
        f"{url}/spending", json={**body, "description": "x", "category_id": salary}, headers=ada
    )
    assert income.status_code == 422, income.text
    assert income.json()["detail"] == "Choose an expense category for expenses and refunds."
    assert spending(client, url, ada)["expenses"] == []
    transactions = client.get(f"{ws}/finance/transactions", headers=ada).json()
    assert transactions["transactions"] == []


def test_add_expenses_from_finance(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada, budget=10_000_00, budget_currency="INR")
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    food = category(client, ws, ada, "Food and dining")
    before = record(client, ws, ada, account_id=bank["id"], amount=1_000_00,
                    occurred_on="2027-03-31", description="Airport taxi")  # fmt: skip
    during = record(client, ws, ada, account_id=bank["id"], amount=3_000_00, category_id=food,
                    occurred_on="2027-04-05", description="Sushi")  # fmt: skip
    refund = record(client, ws, ada, account_id=bank["id"], amount=500_00, category_id=food,
                    type="refund", occurred_on="2027-04-06", description="Overcharge")  # fmt: skip
    record(client, ws, ada, account_id=bank["id"], amount=10, occurred_on="2027-03-30",
           description="Too early")  # fmt: skip
    record(client, ws, ada, account_id=bank["id"], amount=10, occurred_on="2027-04-12",
           description="Too late")  # fmt: skip
    income = record(client, ws, ada, account_id=bank["id"], amount=10, type="income",
                    occurred_on="2027-04-05", description="Salary")  # fmt: skip

    suggested = client.get(f"{url}/spending/suggestions", headers=ada).json()["expenses"]
    assert [entry["description"] for entry in suggested] == ["Overcharge", "Sushi", "Airport taxi"]

    ids = [before["id"], during["id"], refund["id"], during["id"]]
    result = post(client, f"{url}/spending/expenses", ada, {"transaction_ids": ids}, status=200)
    assert result["totals"] == [{"currency": "INR", "spent": 3_500_00}]
    assert result["categories"] == [
        {"category_id": food, "name": "Food and dining", "spent": 2_500_00},
        {"category_id": None, "name": None, "spent": 1_000_00},
    ]
    assert [entry["type"] for entry in result["expenses"]] == ["refund", "expense", "expense"]
    assert client.get(url, headers=ada).json()["spent"] == 3_500_00

    # Adding again changes nothing, and linked ones are no longer suggested.
    again = post(client, f"{url}/spending/expenses", ada, {"transaction_ids": [during["id"]]},
                 status=200)  # fmt: skip
    assert again == result
    assert client.get(f"{url}/spending/suggestions", headers=ada).json()["expenses"] == []

    # Income isn't spending.
    not_spending = client.post(
        f"{url}/spending/expenses", json={"transaction_ids": [income["id"]]}, headers=ada
    )
    assert not_spending.status_code == 404, not_spending.text

    # One trip per expense.
    other = add_trip(client, ws, ada, name="Seoul")
    taken = client.post(
        f"{ws}/trips/{other['id']}/spending/expenses",
        json={"transaction_ids": [during["id"]]}, headers=ada,
    )  # fmt: skip
    assert taken.status_code == 409, taken.text
    assert spending(client, f"{ws}/trips/{other['id']}", ada)["expenses"] == []


def test_suggestions_need_trip_dates(client: TestClient, ws: str, ada: Headers) -> None:
    trip = post(client, f"{ws}/trips", ada, {"name": "Someday"})
    bank = open_account(client, ws, ada)
    record(client, ws, ada, account_id=bank["id"], amount=100)
    response = client.get(f"{ws}/trips/{trip['id']}/spending/suggestions", headers=ada)
    assert response.status_code == 200, response.text
    assert response.json()["expenses"] == []


def test_removing_an_expense_keeps_the_transaction(
    client: TestClient, ws: str, ada: Headers
) -> None:
    trip = add_trip(client, ws, ada)
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    spent = record(client, ws, ada, account_id=bank["id"], amount=2_000_00)
    post(client, f"{url}/spending/expenses", ada, {"transaction_ids": [spent["id"]]}, status=200)

    removed = client.delete(f"{url}/spending/{spent['id']}", headers=ada)
    assert removed.status_code == 200, removed.text
    assert removed.json()["expenses"] == []
    kept = client.get(f"{ws}/finance/transactions/{spent['id']}", headers=ada)
    assert kept.status_code == 200, kept.text

    again = client.delete(f"{url}/spending/{spent['id']}", headers=ada)
    assert again.status_code == 404, again.text


def test_deleting_the_transaction_takes_it_off_the_trip(
    client: TestClient, ws: str, ada: Headers
) -> None:
    trip = add_trip(client, ws, ada)
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    spent = record(client, ws, ada, account_id=bank["id"], amount=2_000_00)
    post(client, f"{url}/spending/expenses", ada, {"transaction_ids": [spent["id"]]}, status=200)

    deleted = client.delete(f"{ws}/finance/transactions/{spent['id']}", headers=ada)
    assert deleted.status_code == 204, deleted.text
    assert spending(client, url, ada)["expenses"] == []
    assert client.get(url, headers=ada).json()["expense_count"] == 0


def test_deleting_a_trip_keeps_its_transactions(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada)
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    spent = record(client, ws, ada, account_id=bank["id"], amount=2_000_00)
    post(client, f"{url}/spending/expenses", ada, {"transaction_ids": [spent["id"]]}, status=200)

    assert client.delete(url, headers=ada).status_code == 204
    kept = client.get(f"{ws}/finance/transactions/{spent['id']}", headers=ada)
    assert kept.status_code == 200, kept.text


def test_spending_is_kept_per_currency(client: TestClient, ws: str, ada: Headers) -> None:
    trip = add_trip(client, ws, ada, budget=1_000_00, budget_currency="EUR")
    url = f"{ws}/trips/{trip['id']}"
    rupees = open_account(client, ws, ada)
    euros = open_account(client, ws, ada, name="Revolut", currency="EUR")
    ids = [
        record(client, ws, ada, account_id=rupees["id"], amount=9_000_00)["id"],
        record(client, ws, ada, account_id=euros["id"], amount=120_00)["id"],
    ]
    result = post(client, f"{url}/spending/expenses", ada, {"transaction_ids": ids}, status=200)

    # The budget's currency comes first even though more was spent in rupees.
    assert result["totals"] == [
        {"currency": "EUR", "spent": 120_00},
        {"currency": "INR", "spent": 9_000_00},
    ]
    assert result["categories"] == [{"category_id": None, "name": None, "spent": 120_00}]
    assert client.get(url, headers=ada).json()["spent"] == 120_00


def test_spending_is_private_to_the_workspace(
    client: TestClient, ws: str, ada: Headers, grace: Headers
) -> None:
    trip = add_trip(client, ws, ada)
    url = f"{ws}/trips/{trip['id']}"
    bank = open_account(client, ws, ada)
    spent = record(client, ws, ada, account_id=bank["id"], amount=100)

    theirs = workspace_url(client, grace)
    their_trip = add_trip(client, theirs, grace)
    their_url = f"{theirs}/trips/{their_trip['id']}"
    their_bank = open_account(client, theirs, grace)
    body = {"account_id": bank["id"], "amount": 100, "occurred_on": "2027-04-03",
            "description": "x"}  # fmt: skip

    # Grace can't reach Ada's trip, link Ada's transaction, or spend from Ada's account.
    assert client.get(f"{url}/spending", headers=grace).status_code == 404
    assert client.get(f"{theirs}/trips/{trip['id']}/spending", headers=grace).status_code == 404
    linked = client.post(
        f"{their_url}/spending/expenses", json={"transaction_ids": [spent["id"]]}, headers=grace
    )
    assert linked.status_code == 404, linked.text
    recorded = client.post(f"{their_url}/spending", json=body, headers=grace)
    assert recorded.status_code == 422, recorded.text
    unlinked = client.delete(f"{their_url}/spending/{spent['id']}", headers=grace)
    assert unlinked.status_code == 404, unlinked.text

    # And Ada's transactions never show up as Grace's suggestions.
    record(client, theirs, grace, account_id=their_bank["id"], amount=100, description="Hers")
    suggested = client.get(f"{their_url}/spending/suggestions", headers=grace).json()["expenses"]
    assert [entry["description"] for entry in suggested] == ["Hers"]
