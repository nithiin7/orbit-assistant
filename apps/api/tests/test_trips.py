"""Trips: adding, updating, and deleting trips, their destinations and itineraries, and isolation
between workspaces."""

import uuid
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
