"""Links between modules: tasks, notes, and documents related to people, places, and savings
goals. Linking both ways round, idempotency, kinds that can't be linked, trashed and deleted
records, the per-record limit, and isolation between workspaces."""

import uuid
from collections.abc import Iterator
from datetime import date
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.links import models as link_models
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


def created(response: Any) -> str:
    assert response.status_code == 201, response.text
    body: Json = response.json()
    return str(body["document"]["id"] if "document" in body else body["id"])


def person(client: TestClient, ws: str, headers: Headers, name: str = "Priya") -> str:
    return created(client.post(f"{ws}/people", json={"name": name}, headers=headers))


def place(client: TestClient, ws: str, headers: Headers, name: str = "Kyoto") -> str:
    body = {"name": name, "country_code": "JP", "status": "want_to_visit"}
    return created(client.post(f"{ws}/places/items", json=body, headers=headers))


def goal(client: TestClient, ws: str, headers: Headers, name: str = "Japan trip") -> str:
    body = {
        "name": name,
        "category": "travel",
        "target_amount": 2_00_000_00,
        "start_date": date.today().replace(day=1).isoformat(),
    }
    return created(client.post(f"{ws}/finance/savings-goals", json=body, headers=headers))


def task(client: TestClient, ws: str, headers: Headers, title: str = "Book flights") -> str:
    return created(client.post(f"{ws}/tasks", json={"title": title}, headers=headers))


def note(client: TestClient, ws: str, headers: Headers, title: str = "Itinerary") -> str:
    return created(client.post(f"{ws}/notes", json={"title": title}, headers=headers))


def document(client: TestClient, ws: str, headers: Headers, title: str = "Visa") -> str:
    return created(client.post(f"{ws}/documents", json={"title": title}, headers=headers))


def link(
    client: TestClient, ws: str, headers: Headers, a: tuple[str, str], b: tuple[str, str]
) -> int:
    url = f"{ws}/links/{a[0]}/{a[1]}/{b[0]}/{b[1]}"
    return client.put(url, headers=headers).status_code


def related(client: TestClient, ws: str, headers: Headers, kind: str, record_id: str) -> list[Json]:
    response = client.get(f"{ws}/links/{kind}/{record_id}", headers=headers)
    assert response.status_code == 200, response.text
    records: list[Json] = response.json()["records"]
    return records


def test_a_link_shows_on_both_records(client: TestClient, ws: str, ada: Headers) -> None:
    priya = person(client, ws, ada)
    flights = task(client, ws, ada)

    assert link(client, ws, ada, ("person", priya), ("task", flights)) == 204

    [from_person] = related(client, ws, ada, "person", priya)
    assert from_person["kind"] == "task"
    assert from_person["id"] == flights
    assert from_person["title"] == "Book flights"
    assert from_person["status"] == "open"
    assert from_person["active"] is True
    [from_task] = related(client, ws, ada, "task", flights)
    assert (from_task["kind"], from_task["id"], from_task["title"]) == ("person", priya, "Priya")
    assert from_task["details"] == [{"key": "relationship", "value": "friend"}]


def test_links_work_either_way_round_and_are_idempotent(
    client: TestClient, ws: str, ada: Headers
) -> None:
    kyoto = place(client, ws, ada)
    itinerary = note(client, ws, ada)

    assert link(client, ws, ada, ("note", itinerary), ("place", kyoto)) == 204
    assert link(client, ws, ada, ("place", kyoto), ("note", itinerary)) == 204
    assert link(client, ws, ada, ("note", itinerary), ("place", kyoto)) == 204

    assert [r["id"] for r in related(client, ws, ada, "place", kyoto)] == [itinerary]
    assert [r["id"] for r in related(client, ws, ada, "note", itinerary)] == [kyoto]


def test_related_records_are_grouped_by_kind_then_title(
    client: TestClient, ws: str, ada: Headers
) -> None:
    trip = goal(client, ws, ada)
    visa = document(client, ws, ada, "Visa")
    hotels = note(client, ws, ada, "hotels")
    budget = note(client, ws, ada, "Budget")
    flights = task(client, ws, ada, "Book flights")
    for kind, record in (("document", visa), ("note", hotels), ("note", budget), ("task", flights)):
        assert link(client, ws, ada, ("savings_goal", trip), (kind, record)) == 204

    records = related(client, ws, ada, "savings_goal", trip)
    assert [(r["kind"], r["title"]) for r in records] == [
        ("task", "Book flights"),
        ("note", "Budget"),
        ("note", "hotels"),
        ("document", "Visa"),
    ]
    # A goal shows the same safe facts search does: never its amounts.
    [from_task] = related(client, ws, ada, "task", flights)
    assert from_task["title"] == "Japan trip"
    assert from_task["status"] == "active"
    assert "target_amount" not in from_task
    assert from_task["details"] == []


@pytest.mark.parametrize(
    ("first", "second"),
    [
        ("person", "place"),
        ("place", "savings_goal"),
        ("task", "note"),
        ("note", "document"),
        ("person", "person"),
        ("task", "task"),
    ],
)
def test_only_items_link_to_subjects(
    client: TestClient, ws: str, ada: Headers, first: str, second: str
) -> None:
    makers = {
        "person": person,
        "place": place,
        "savings_goal": goal,
        "task": task,
        "note": note,
        "document": document,
    }
    a = makers[first](client, ws, ada)
    b = makers[second](client, ws, ada)
    response = client.put(f"{ws}/links/{first}/{a}/{second}/{b}", headers=ada)
    assert response.status_code == 422
    assert client.delete(f"{ws}/links/{first}/{a}/{second}/{b}", headers=ada).status_code == 422


def test_unknown_kinds_are_rejected(client: TestClient, ws: str, ada: Headers) -> None:
    priya = person(client, ws, ada)
    record = uuid.uuid4()
    assert client.put(f"{ws}/links/person/{priya}/event/{record}", headers=ada).status_code == 422
    assert client.get(f"{ws}/links/vehicle/{record}", headers=ada).status_code == 422


def test_linking_a_missing_record_is_not_found(client: TestClient, ws: str, ada: Headers) -> None:
    priya = person(client, ws, ada)
    missing = str(uuid.uuid4())
    assert link(client, ws, ada, ("person", priya), ("task", missing)) == 404
    assert link(client, ws, ada, ("person", missing), ("task", task(client, ws, ada))) == 404
    assert related(client, ws, ada, "person", priya) == []


def test_unlinking_removes_the_link_and_is_idempotent(
    client: TestClient, ws: str, ada: Headers
) -> None:
    priya = person(client, ws, ada)
    flights = task(client, ws, ada)
    link(client, ws, ada, ("person", priya), ("task", flights))

    url = f"{ws}/links/task/{flights}/person/{priya}"
    assert client.delete(url, headers=ada).status_code == 204
    assert client.delete(url, headers=ada).status_code == 204
    assert related(client, ws, ada, "person", priya) == []
    assert related(client, ws, ada, "task", flights) == []


def test_deleting_either_record_removes_the_link(client: TestClient, ws: str, ada: Headers) -> None:
    priya = person(client, ws, ada)
    flights = task(client, ws, ada)
    kyoto = place(client, ws, ada)
    link(client, ws, ada, ("person", priya), ("task", flights))
    link(client, ws, ada, ("place", kyoto), ("task", flights))

    assert client.delete(f"{ws}/people/{priya}", headers=ada).status_code == 204
    assert [r["id"] for r in related(client, ws, ada, "task", flights)] == [kyoto]

    assert client.delete(f"{ws}/tasks/{flights}", headers=ada).status_code == 204
    assert related(client, ws, ada, "place", kyoto) == []


def test_trashed_notes_and_documents_are_hidden_and_cant_be_linked(
    client: TestClient, ws: str, ada: Headers
) -> None:
    priya = person(client, ws, ada)
    itinerary = note(client, ws, ada)
    visa = document(client, ws, ada)
    link(client, ws, ada, ("person", priya), ("note", itinerary))
    link(client, ws, ada, ("person", priya), ("document", visa))

    assert client.post(f"{ws}/notes/{itinerary}/trash", headers=ada).status_code == 200
    assert client.post(f"{ws}/documents/{visa}/trash", headers=ada).status_code == 200
    assert related(client, ws, ada, "person", priya) == []
    assert link(client, ws, ada, ("person", priya), ("note", note(client, ws, ada))) == 204
    other = note(client, ws, ada, "Trashed")
    client.post(f"{ws}/notes/{other}/trash", headers=ada)
    assert link(client, ws, ada, ("person", priya), ("note", other)) == 404

    # Restoring brings the link back.
    assert client.post(f"{ws}/notes/{itinerary}/restore", headers=ada).status_code == 200
    titles = [r["title"] for r in related(client, ws, ada, "person", priya)]
    assert sorted(titles) == ["Itinerary", "Itinerary"]


def test_a_record_has_at_most_the_limit_of_links(
    client: TestClient, ws: str, ada: Headers, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("orbit_api.services.links.service.MAX_LINKS_PER_RECORD", 2)
    priya = person(client, ws, ada)
    first, second, third = (task(client, ws, ada, f"Task {n}") for n in range(3))
    assert link(client, ws, ada, ("person", priya), ("task", first)) == 204
    assert link(client, ws, ada, ("person", priya), ("task", second)) == 204
    # Relinking a linked pair is still fine at the limit.
    assert link(client, ws, ada, ("person", priya), ("task", second)) == 204
    response = client.put(f"{ws}/links/person/{priya}/task/{third}", headers=ada)
    assert response.status_code == 409
    assert "at most" in response.json()["detail"]
    assert link_models.MAX_LINKS_PER_RECORD == 100


def test_records_in_another_workspace_cant_be_linked_or_seen(
    client: TestClient, ws: str, ada: Headers, grace: Headers
) -> None:
    priya = person(client, ws, ada)
    flights = task(client, ws, ada)
    link(client, ws, ada, ("person", priya), ("task", flights))
    grace_ws = workspace_url(client, grace)
    graces_task = task(client, grace_ws, grace)

    # Grace can't reach Ada's workspace at all.
    assert client.get(f"{ws}/links/person/{priya}", headers=grace).status_code == 404
    # Nor link Ada's records from her own workspace, or her task to Ada's person.
    assert link(client, grace_ws, grace, ("person", priya), ("task", graces_task)) == 404
    assert link(client, ws, ada, ("person", priya), ("task", graces_task)) == 404
    # And Ada's links don't show in Grace's workspace.
    assert related(client, grace_ws, grace, "person", priya) == []
    assert [r["id"] for r in related(client, ws, ada, "person", priya)] == [flights]
