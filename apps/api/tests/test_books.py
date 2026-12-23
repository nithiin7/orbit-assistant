import json
import re
from collections.abc import Callable, Iterator
from typing import Any

import httpx2
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.providers.books.open_library import OpenLibraryCatalog
from orbit_api.services.books.models import (
    BookDetails,
    BookMatch,
    CatalogError,
    CatalogNotFoundError,
    Cover,
    Progress,
)
from orbit_api.services.books.progress import fits, fraction, is_finished, normalize, the_end
from orbit_api.services.books.service import CoverSize
from tests.ai_fakes import FakeProviderFactory, FakeState
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

WORKSPACES = "/api/v1/workspaces"
JPEG = b"\xff\xd8\xff\xe0" + b"cover" * 10

Headers = dict[str, str]


class FakeCatalog:
    def __init__(self) -> None:
        self.searches: list[str] = []
        self.covers: list[tuple[int, CoverSize]] = []
        self.fail = False
        self.library: dict[str, BookDetails] = {}
        self.shelves: dict[str, list[BookMatch]] = {}
        self.shelf_calls: list[str] = []

    async def search(self, query: str) -> list[BookMatch]:
        self.searches.append(query)
        if self.fail:
            raise CatalogError
        return [
            BookMatch("OL893415W", "Dune", ("Frank Herbert",), 1965, 412, 11481354),
            BookMatch("OL1W", "Untitled", (), None, None, None),
        ]

    async def details(self, source_id: str) -> BookDetails:
        if self.fail:
            raise CatalogError
        if source_id == "OL404W":
            raise CatalogNotFoundError
        if source_id in self.library:
            return self.library[source_id]
        return BookDetails(
            source_id=source_id,
            title="Dune",
            authors=("Frank Herbert",),
            published_year=1965,
            description="Spice.",
            subjects=("Science fiction",),
            cover_id=11481354,
        )

    async def by_author(self, author: str) -> list[BookMatch]:
        return self._shelf(f"author:{author}")

    async def by_subject(self, subject: str) -> list[BookMatch]:
        return self._shelf(f"subject:{subject}")

    def _shelf(self, key: str) -> list[BookMatch]:
        self.shelf_calls.append(key)
        if self.fail or key not in self.shelves:
            raise CatalogError
        return self.shelves[key]

    async def cover(self, cover_id: int, size: CoverSize) -> Cover:
        self.covers.append((cover_id, size))
        if self.fail:
            raise CatalogError
        return Cover(content_type="image/jpeg", data=JPEG)

    async def aclose(self) -> None:
        pass


@pytest.fixture
def catalog() -> FakeCatalog:
    return FakeCatalog()


@pytest.fixture
def ai() -> FakeProviderFactory:
    return FakeProviderFactory(FakeState())


@pytest.fixture
def app(migrated_settings: Settings, catalog: FakeCatalog, ai: FakeProviderFactory) -> FastAPI:
    """Two local accounts are needed to test isolation, so registration is explicitly open."""
    app = create_app(migrated_settings.model_copy(update={"local_open_registration": True}))
    app.state.password_hasher = FAST_PASSWORD_HASHER
    app.state.open_library = catalog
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


def books_url(client: TestClient, headers: Headers) -> str:
    workspace: dict[str, Any] = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}/books"


@pytest.fixture
def bk(client: TestClient, ada: Headers) -> str:
    return books_url(client, ada)


def add(client: TestClient, bk: str, headers: Headers, **body: Any) -> dict[str, Any]:
    response = client.post(f"{bk}/items", json=body, headers=headers)
    assert response.status_code == 201, response.text
    result: dict[str, Any] = response.json()
    return result


def enable_lookup(client: TestClient, bk: str, headers: Headers) -> None:
    response = client.put(f"{bk}/lookup", json={"enabled": True}, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json() == {"enabled": True}


# Books entered by hand


def test_adds_and_lists_books_in_queue_order(client: TestClient, bk: str, ada: Headers) -> None:
    first = add(client, bk, ada, title="  Piranesi ", authors=["Susanna Clarke", "Susanna Clarke"])
    second = add(client, bk, ada, title="Project Hail Mary", format="audiobook", page_count=496)

    assert first["title"] == "Piranesi"
    assert first["authors"] == ["Susanna Clarke"]
    assert first["status"] == "want"
    assert first["format"] == "print"
    assert first["progress"] is None
    assert first["progress_fraction"] == 0
    assert first["looked_up"] is False
    assert first["has_cover"] is False
    assert second["position"] > first["position"]

    books = client.get(f"{bk}/items", headers=ada).json()["books"]
    assert [book["title"] for book in books] == ["Piranesi", "Project Hail Mary"]

    moved = client.post(f"{bk}/items/{second['id']}/move-to-top", headers=ada).json()
    assert moved["position"] < first["position"]
    books = client.get(f"{bk}/items", headers=ada).json()["books"]
    assert [book["title"] for book in books] == ["Project Hail Mary", "Piranesi"]


@pytest.mark.parametrize(
    "body",
    [
        {},
        {"title": "A", "source_id": "OL1W"},
        {"title": " "},
        {"title": "A", "format": "scroll"},
        {"title": "A", "page_count": 0},
        {"title": "A", "status": "later"},
        {"title": "A", "authors": ["x"] * 11},
        {"source_id": "OL1M"},
        {"title": "A", "extra": 1},
    ],
)
def test_rejects_invalid_books(
    client: TestClient, bk: str, ada: Headers, body: dict[str, Any]
) -> None:
    assert client.post(f"{bk}/items", json=body, headers=ada).status_code == 422


def test_status_changes_keep_dates_and_progress_consistent(
    client: TestClient, bk: str, ada: Headers
) -> None:
    book = add(client, bk, ada, title="Piranesi", page_count=272)
    url = f"{bk}/items/{book['id']}"

    reading = client.patch(url, json={"status": "reading"}, headers=ada).json()
    assert reading["started_at"] is not None
    assert reading["finished_at"] is None

    read = client.patch(url, json={"status": "read", "rating": 9}, headers=ada).json()
    assert read["finished_at"] is not None
    assert read["started_at"] == reading["started_at"]
    assert read["progress"] == {"page": 272, "percent": None}
    assert read["progress_fraction"] == 1

    # Reading it again starts from the beginning.
    again = client.patch(url, json={"status": "reading"}, headers=ada).json()
    assert again["progress"] is None
    assert again["finished_at"] is None

    back = client.patch(url, json={"status": "want"}, headers=ada).json()
    assert back["started_at"] is None
    assert back["rating"] == 9

    assert client.patch(url, json={"rating": 11}, headers=ada).status_code == 422
    assert client.patch(url, json={"status": None}, headers=ada).status_code == 422
    assert client.patch(url, json={}, headers=ada).status_code == 422


def test_progress_is_a_page_or_a_percentage(client: TestClient, bk: str, ada: Headers) -> None:
    book = add(client, bk, ada, title="Piranesi", page_count=200)
    url = f"{bk}/items/{book['id']}"

    # Logging a page starts the book.
    started = client.patch(url, json={"progress": {"page": 50}}, headers=ada).json()
    assert started["status"] == "reading"
    assert started["progress_fraction"] == 0.25

    # A percentage needs a book without a page count, and a page must be in the book.
    assert client.patch(url, json={"progress": {"percent": 30}}, headers=ada).status_code == 422
    assert client.patch(url, json={"progress": {"page": 201}}, headers=ada).status_code == 422
    both = {"progress": {"page": 1, "percent": 1}}
    assert client.patch(url, json=both, headers=ada).status_code == 422

    # Clearing the page count keeps how far along, as a percentage, and back again.
    cleared = client.patch(url, json={"page_count": None}, headers=ada).json()
    assert cleared["progress"] == {"page": None, "percent": 25}
    counted = client.patch(url, json={"page_count": 400}, headers=ada).json()
    assert counted["progress"] == {"page": 100, "percent": None}

    # Reaching the end finishes it.
    done = client.patch(url, json={"progress": {"page": 400}}, headers=ada).json()
    assert done["status"] == "read"
    assert done["finished_at"] is not None


def test_audiobooks_track_a_percentage(client: TestClient, bk: str, ada: Headers) -> None:
    book = add(client, bk, ada, title="Dune", format="audiobook", status="reading")
    url = f"{bk}/items/{book['id']}"

    halfway = client.patch(url, json={"progress": {"percent": 50}}, headers=ada).json()
    assert halfway["progress_fraction"] == 0.5
    assert client.patch(url, json={"progress": {"page": 3}}, headers=ada).status_code == 422
    done = client.patch(url, json={"progress": {"percent": 100}}, headers=ada).json()
    assert done["status"] == "read"


def test_deletes_books_with_their_highlights(client: TestClient, bk: str, ada: Headers) -> None:
    book = add(client, bk, ada, title="Piranesi")
    client.post(f"{bk}/items/{book['id']}/highlights", json={"text": "Beauty."}, headers=ada)

    assert client.delete(f"{bk}/items/{book['id']}", headers=ada).status_code == 204
    assert client.get(f"{bk}/items/{book['id']}", headers=ada).status_code == 404
    assert client.get(f"{bk}/highlights", headers=ada).json()["highlights"] == []
    assert client.delete(f"{bk}/items/{book['id']}", headers=ada).status_code == 404


# Highlights


def test_highlights_belong_to_a_book(client: TestClient, bk: str, ada: Headers) -> None:
    piranesi = add(client, bk, ada, title="Piranesi", page_count=272)
    dune = add(client, bk, ada, title="Dune")

    first = client.post(
        f"{bk}/items/{piranesi['id']}/highlights",
        json={"text": "  The Beauty of the House is immeasurable. ", "page": 5},
        headers=ada,
    )
    assert first.status_code == 201
    highlight = first.json()
    assert highlight["text"] == "The Beauty of the House is immeasurable."
    assert highlight["note"] == ""
    client.post(f"{bk}/items/{dune['id']}/highlights", json={"text": "Fear."}, headers=ada)

    every = client.get(f"{bk}/highlights", headers=ada).json()["highlights"]
    assert [item["text"] for item in every] == ["Fear.", highlight["text"]]
    only = client.get(f"{bk}/highlights", params={"book_id": piranesi["id"]}, headers=ada)
    assert [item["id"] for item in only.json()["highlights"]] == [highlight["id"]]

    url = f"{bk}/highlights/{highlight['id']}"
    edited = client.patch(url, json={"note": "Opening line", "page": None}, headers=ada).json()
    assert edited["note"] == "Opening line"
    assert edited["page"] is None

    past_end = {"text": "x", "page": 300}
    response = client.post(f"{bk}/items/{piranesi['id']}/highlights", json=past_end, headers=ada)
    assert response.status_code == 422
    assert client.patch(url, json={"page": 273}, headers=ada).status_code == 422
    assert client.patch(url, json={"text": " "}, headers=ada).status_code == 422
    assert client.patch(url, json={}, headers=ada).status_code == 422

    assert client.delete(url, headers=ada).status_code == 204
    assert client.delete(url, headers=ada).status_code == 404


# Privacy


def test_books_are_private_to_their_workspace(
    client: TestClient, bk: str, ada: Headers, grace: Headers
) -> None:
    book = add(client, bk, ada, title="Piranesi")
    highlight = client.post(
        f"{bk}/items/{book['id']}/highlights", json={"text": "Beauty."}, headers=ada
    ).json()
    theirs = books_url(client, grace)

    assert client.get(f"{bk}/items", headers=grace).status_code == 404
    assert client.get(f"{theirs}/items", headers=grace).json()["books"] == []
    assert client.get(f"{theirs}/items/{book['id']}", headers=grace).status_code == 404
    patch = client.patch(f"{theirs}/items/{book['id']}", json={"title": "x"}, headers=grace)
    assert patch.status_code == 404
    adding = client.post(
        f"{theirs}/items/{book['id']}/highlights", json={"text": "x"}, headers=grace
    )
    assert adding.status_code == 404
    assert client.get(f"{theirs}/highlights", headers=grace).json()["highlights"] == []
    other = client.get(f"{theirs}/highlights", params={"book_id": book["id"]}, headers=grace)
    assert other.status_code == 404
    url = f"{theirs}/highlights/{highlight['id']}"
    assert client.patch(url, json={"note": "x"}, headers=grace).status_code == 404
    assert client.delete(url, headers=grace).status_code == 404
    assert client.delete(f"{theirs}/items/{book['id']}", headers=grace).status_code == 404
    assert client.get(f"{bk}/items/{book['id']}", headers=ada).status_code == 200


# Open Library lookup


def test_lookup_is_off_until_turned_on(
    client: TestClient, bk: str, ada: Headers, grace: Headers, catalog: FakeCatalog
) -> None:
    assert client.get(f"{bk}/lookup", headers=ada).json() == {"enabled": False}
    search = client.get(f"{bk}/search", params={"q": "dune"}, headers=ada)
    assert search.status_code == 409
    assert "Settings → Books" in search.json()["detail"]
    assert client.post(f"{bk}/items", json={"source_id": "OL1W"}, headers=ada).status_code == 409
    assert catalog.searches == []

    enable_lookup(client, bk, ada)
    # Each workspace decides for itself.
    assert client.get(f"{books_url(client, grace)}/lookup", headers=grace).json() == {
        "enabled": False
    }


def test_searches_and_adds_looked_up_books(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    enable_lookup(client, bk, ada)
    results = client.get(f"{bk}/search", params={"q": "dune"}, headers=ada).json()["results"]
    assert catalog.searches == ["dune"]
    assert results[0]["source_id"] == "OL893415W"
    assert results[0]["page_count"] == 412
    assert results[0]["existing_id"] is None

    book = add(client, bk, ada, source_id="OL893415W", page_count=604, status="reading")
    assert book["title"] == "Dune"
    assert book["authors"] == ["Frank Herbert"]
    assert book["published_year"] == 1965
    assert book["description"] == "Spice."
    assert book["subjects"] == ["Science fiction"]
    assert book["page_count"] == 604
    assert book["status"] == "reading"
    assert book["looked_up"] is True
    assert book["has_cover"] is True
    assert catalog.covers == [(11481354, "full")]

    cover = client.get(f"{bk}/items/{book['id']}/cover", headers=ada)
    assert cover.status_code == 200
    assert cover.content == JPEG
    assert cover.headers["content-type"] == "image/jpeg"

    again = client.get(f"{bk}/search", params={"q": "dune"}, headers=ada).json()["results"]
    assert again[0]["existing_id"] == book["id"]
    duplicate = client.post(f"{bk}/items", json={"source_id": "OL893415W"}, headers=ada)
    assert duplicate.status_code == 409


def test_a_failed_cover_download_still_adds_the_book(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    enable_lookup(client, bk, ada)

    async def no_cover(cover_id: int, size: CoverSize) -> Cover:
        raise CatalogError

    catalog.cover = no_cover  # type: ignore[method-assign]
    book = add(client, bk, ada, source_id="OL893415W")
    assert book["has_cover"] is False
    assert client.get(f"{bk}/items/{book['id']}/cover", headers=ada).status_code == 204


def test_lookup_failures_are_safe(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    enable_lookup(client, bk, ada)
    missing = client.post(f"{bk}/items", json={"source_id": "OL404W"}, headers=ada)
    assert missing.status_code == 422

    catalog.fail = True
    assert client.get(f"{bk}/search", params={"q": "dune"}, headers=ada).status_code == 503
    assert client.post(f"{bk}/items", json={"source_id": "OL1W"}, headers=ada).status_code == 503
    assert client.get(f"{bk}/items", headers=ada).json()["books"] == []


def test_proxies_search_covers(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    enable_lookup(client, bk, ada)
    cover = client.get(f"{bk}/search/cover", params={"id": 11481354}, headers=ada)
    assert cover.status_code == 200
    assert cover.content == JPEG
    assert catalog.covers == [(11481354, "thumbnail")]

    for value in ("0", "-1", "x", "https://evil.example/a.jpg"):
        response = client.get(f"{bk}/search/cover", params={"id": value}, headers=ada)
        assert response.status_code == 422, value


# Progress rules


def test_progress_rules() -> None:
    assert normalize(None, 100) is None
    assert normalize(Progress(page=50), None) is None
    assert normalize(Progress(page=50), None, was=200) == Progress(percent=25)
    assert normalize(Progress(percent=50), 300) == Progress(page=150)
    assert normalize(Progress(percent=1), 10) == Progress(page=1)
    assert normalize(Progress(page=500), 300) == Progress(page=300)

    assert fits(Progress(page=10), 10)
    assert not fits(Progress(page=11), 10)
    assert not fits(Progress(percent=10), 10)
    assert fits(Progress(percent=100), None)
    assert not fits(Progress(page=1), None)
    assert not fits(Progress(), None)

    assert is_finished(Progress(page=10), 10)
    assert is_finished(Progress(percent=100), None)
    assert not is_finished(Progress(page=9), 10)
    assert the_end(10) == Progress(page=10)
    assert the_end(None) == Progress(percent=100)
    assert fraction(Progress(page=5), 20) == 0.25
    assert fraction(None, 20) == 0


# Open Library adapter


def _json(data: object, status_code: int = 200) -> httpx2.Response:
    return httpx2.Response(status_code, content=json.dumps(data).encode())


def _open_library(
    handler: Callable[[httpx2.Request], httpx2.Response],
) -> OpenLibraryCatalog:
    return OpenLibraryCatalog(transport=httpx2.MockTransport(handler))


@pytest.mark.anyio
async def test_open_library_search_keeps_works() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return _json(
            {
                "docs": [
                    {
                        "key": "/works/OL893415W",
                        "title": "Dune\n",
                        "author_name": ["Frank Herbert", "Frank Herbert"],
                        "first_publish_year": 1965,
                        "number_of_pages_median": 412,
                        "cover_i": 11481354,
                    },
                    {"key": "/books/OL1M", "title": "An edition"},
                    {"key": "/works/OL2W", "title": ""},
                    {
                        "key": "/works/OL3W",
                        "title": "Odd",
                        "cover_i": -1,
                        "first_publish_year": "x",
                    },
                ]
            }
        )

    catalog = _open_library(handler)
    found = await catalog.search("dune")
    await catalog.aclose()

    assert found == [
        BookMatch("OL893415W", "Dune", ("Frank Herbert",), 1965, 412, 11481354),
        BookMatch("OL3W", "Odd", (), None, None, None),
    ]
    assert seen[0].url.path == "/search.json"
    assert seen[0].url.params["q"] == "dune"
    assert "Orbit" in seen[0].headers["user-agent"]


@pytest.mark.anyio
async def test_open_library_details_read_authors_and_descriptions() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        match request.url.path:
            case "/works/OL893415W.json":
                return _json(
                    {
                        "title": "Dune",
                        "description": {"type": "/type/text", "value": "Spice\n must flow."},
                        "subjects": ["Science fiction", "Deserts", "Science fiction"],
                        "first_publish_date": "August 1965",
                        "covers": [-1, 11481354],
                        "authors": [
                            {"author": {"key": "/authors/OL79034A"}},
                            {"author": {"key": "/authors/OL404A"}},
                            {"author": {"key": "https://evil.example"}},
                        ],
                    }
                )
            case "/authors/OL79034A.json":
                return _json({"name": "Frank Herbert"})
            case _:
                return _json({}, 404)

    catalog = _open_library(handler)
    details = await catalog.details("OL893415W")
    with pytest.raises(CatalogNotFoundError):
        await catalog.details("../secret")
    await catalog.aclose()

    assert details == BookDetails(
        source_id="OL893415W",
        title="Dune",
        authors=("Frank Herbert",),
        published_year=1965,
        description="Spice must flow.",
        subjects=("Science fiction", "Deserts"),
        cover_id=11481354,
    )


@pytest.mark.anyio
async def test_open_library_covers_follow_only_trusted_redirects() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.host == "covers.openlibrary.org":
            assert request.url.params["default"] == "false"
            if request.url.path == "/b/id/1-L.jpg":
                return httpx2.Response(
                    302, headers={"location": "https://ia800.us.archive.org/view/1-L.jpg"}
                )
            if request.url.path == "/b/id/2-L.jpg":
                return httpx2.Response(302, headers={"location": "https://evil.example/2.jpg"})
            if request.url.path == "/b/id/3-M.jpg":
                return httpx2.Response(200, content=b"<svg/>")
            return httpx2.Response(404)
        if request.url.host == "ia800.us.archive.org":
            return httpx2.Response(200, content=JPEG)
        raise AssertionError(f"unexpected request to {request.url}")

    catalog = _open_library(handler)
    assert (await catalog.cover(1, "full")).data == JPEG
    with pytest.raises(CatalogError):
        await catalog.cover(2, "full")
    with pytest.raises(CatalogError):
        await catalog.cover(3, "thumbnail")
    with pytest.raises(CatalogNotFoundError):
        await catalog.cover(4, "full")
    await catalog.aclose()


@pytest.mark.anyio
async def test_open_library_errors_are_catalog_errors() -> None:
    catalog = _open_library(lambda request: _json({}, 500))
    with pytest.raises(CatalogError):
        await catalog.search("x")
    await catalog.aclose()
    catalog = _open_library(lambda request: httpx2.Response(200, content=b"not json"))
    with pytest.raises(CatalogError):
        await catalog.search("x")
    await catalog.aclose()


@pytest.mark.anyio
async def test_open_library_shelves_search_one_quoted_field() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        return _json({"docs": [{"key": "/works/OL2W", "title": "Emma"}]})

    catalog = _open_library(handler)
    by_author = await catalog.by_author('Jane "J" Austen\\')
    await catalog.by_subject("Courtship")
    assert await catalog.by_subject('"') == []
    await catalog.aclose()

    assert by_author == [BookMatch("OL2W", "Emma", (), None, None, None)]
    assert [request.url.params["q"] for request in seen] == [
        'author:"Jane J Austen"',
        'subject:"Courtship"',
    ]
    assert {request.url.path for request in seen} == {"/search.json"}
    assert seen[0].url.params["sort"] == "readinglog"


# Suggestions


def shelf(source_id: str, title: str, author: str) -> BookMatch:
    return BookMatch(source_id, title, (author,), 2000, 300, None)


def seed_books(client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog) -> None:
    """Dune rated highly, Ubik in progress, Flop rated low, Gone dropped, one typed in."""
    enable_lookup(client, bk, ada)

    def details(source_id: str, title: str, author: str, *subjects: str) -> None:
        catalog.library[source_id] = BookDetails(
            source_id, title, (author,), 1965, "", subjects, None
        )

    details("OL1W", "Dune", "Frank Herbert", "Fiction", "nyt:best=1965", "Space colonies")
    details("OL2W", "Ubik", "Philip K. Dick", "Space Colonies", "Telepathy")
    details("OL3W", "Flop", "Bad Author", "Boredom")
    details("OL4W", "Gone", "Dropped Author", "Vanishing")
    for source_id, status, rating in [
        ("OL1W", "read", 9),
        ("OL2W", "reading", None),
        ("OL3W", "read", 3),
        ("OL4W", "dropped", None),
    ]:
        book = add(client, bk, ada, source_id=source_id, status=status)
        if rating is not None:
            response = client.patch(
                f"{bk}/items/{book['id']}", json={"rating": rating}, headers=ada
            )
            assert response.status_code == 200, response.text
    add(client, bk, ada, title="Home Book", authors=["A Friend"], notes="Private note")
    catalog.shelves = {
        "author:Frank Herbert": [
            shelf("OL1W", "Dune", "Frank Herbert"),
            shelf("OL10W", "Destination: Void", "Frank Herbert"),
            shelf("OL99W", "DUNE!", "Frank Herbert"),  # Another record of the same book.
        ],
        "author:Philip K. Dick": [shelf("OL11W", "Valis", "Philip K. Dick")],
        "subject:Space colonies": [
            shelf("OL10W", "Destination: Void", "Frank Herbert"),
            shelf("OL4W", "Gone", "Dropped Author"),
            shelf("OL12W", "Red Mars", "Kim Stanley Robinson"),
            shelf("OL13W", "Home Book", "A Friend"),
        ],
        "subject:Telepathy": [],
    }


def test_suggests_books_by_liked_authors_and_subjects(
    client: TestClient, bk: str, ada: Headers, grace: Headers, catalog: FakeCatalog
) -> None:
    url = f"{bk}/suggestions"
    assert client.get(url, headers=ada).status_code == 409  # Lookup is off.
    seed_books(client, bk, ada, catalog)

    suggestions = client.get(url, headers=ada).json()["suggestions"]
    assert [(s["title"], s["author"], s["because"]) for s in suggestions] == [
        ("Destination: Void", "Frank Herbert", ["Dune", "Ubik"]),
        ("Red Mars", None, ["Dune", "Ubik"]),
        ("Valis", "Philip K. Dick", ["Ubik"]),
    ]
    # Only liked and current looked-up books seed, and broad or cataloging subjects never do.
    assert sorted(catalog.shelf_calls) == [
        "author:Frank Herbert",
        "author:Philip K. Dick",
        "subject:Space colonies",
        "subject:Telepathy",
    ]

    # One failed search still leaves the others; another person can't ask for this list.
    del catalog.shelves["author:Frank Herbert"]
    assert "Valis" in [s["title"] for s in client.get(url, headers=ada).json()["suggestions"]]
    assert client.get(url, headers=grace).status_code == 404
    catalog.fail = True
    assert client.get(url, headers=ada).status_code == 503


def test_suggestions_keep_one_author_from_taking_over(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    seed_books(client, bk, ada, catalog)
    catalog.shelves["author:Frank Herbert"] = [
        shelf(f"OL{n}W", f"Novel {n}", "Frank Herbert") for n in range(20, 30)
    ]
    suggestions = client.get(f"{bk}/suggestions", headers=ada).json()["suggestions"]
    assert sum(s["authors"] == ["Frank Herbert"] for s in suggestions) == 3


def test_suggestions_are_empty_without_looked_up_books(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog
) -> None:
    enable_lookup(client, bk, ada)
    add(client, bk, ada, title="Typed in", authors=["Someone Private"])
    assert client.get(f"{bk}/suggestions", headers=ada).json() == {"suggestions": []}
    assert catalog.shelf_calls == []


AI_SETTINGS = "/api/v1/me/ai/settings"


def enable_ai(client: TestClient, headers: Headers) -> None:
    provider = client.post(
        "/api/v1/me/ai/providers", json={"name": "Local", "kind": "ollama"}, headers=headers
    ).json()
    settings = {"enabled": True, "chat_provider_id": provider["id"], "chat_model": "chat-model"}
    assert client.patch(AI_SETTINGS, json=settings, headers=headers).status_code == 200


def test_ai_picks_among_book_suggestions_with_reasons(
    client: TestClient, bk: str, ada: Headers, catalog: FakeCatalog, ai: FakeProviderFactory
) -> None:
    url = bk.replace("/books", "/ai/books/suggestions")
    seed_books(client, bk, ada, catalog)
    assert client.post(url, headers=ada).status_code == 409  # AI is off.
    enable_ai(client, ada)
    # New AI settings may read books by default; without it, nothing is sent anywhere.
    assert "books" in client.get(AI_SETTINGS, headers=ada).json()["modules"]
    client.patch(AI_SETTINGS, json={"modules": ["watchlist"]}, headers=ada)
    assert client.post(url, headers=ada).status_code == 403
    assert catalog.shelf_calls == []
    client.patch(AI_SETTINGS, json={"modules": ["books"]}, headers=ada)

    def choose(request: Any) -> str:
        prompt = request.messages[-1].content
        refs = {title: ref for ref, title in re.findall(r"^(C\d+): (\w+)", prompt, re.M)}
        return json.dumps(
            {
                "picks": [
                    {"ref": refs["Red"], "reason": "  Like   Dune. "},
                    {"ref": "C99", "reason": "Made up"},
                    {"ref": refs["Red"], "reason": "Again"},
                    {"ref": refs["Valis"].lower()},
                ]
            }
        )

    ai.state.script = choose
    result = client.post(url, headers=ada).json()
    assert [(p["suggestion"]["title"], p["reason"]) for p in result["picks"]] == [
        ("Red Mars", "Like Dune."),
        ("Valis", ""),
    ]
    assert result["processing"] == "local"
    prompt = ai.state.last_prompt()
    assert "- Dune (Frank Herbert; 1965; " in prompt
    assert "read, rated 4.5 of 5" in prompt
    assert "Private note" not in prompt

    ai.state.script = lambda request: json.dumps({"picks": [{"ref": "C99"}]})
    assert client.post(url, headers=ada).status_code == 502
