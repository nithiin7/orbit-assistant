"""The book catalog behind Books: Open Library (openlibrary.org), for workspaces that turn
lookup on in Settings → Books. No account or key is needed.

Only a search phrase, an author's name, a subject, a work's Open Library key, or a cover ID leaves
the server: no account, workspace, or user details. Nothing is logged, and errors never carry
response bodies. Covers come from covers.openlibrary.org by cover ID, which redirects to the
Internet Archive; only redirects to those hosts are followed.
"""

import re
from typing import Final, cast

import httpx2

from orbit_api.services.books.models import (
    MAX_AUTHORS,
    MAX_PAGES,
    MAX_SUBJECTS,
    BookDetails,
    BookMatch,
    CatalogError,
    CatalogNotFoundError,
    Cover,
)
from orbit_api.services.books.service import CoverSize

API_URL: Final = "https://openlibrary.org"
COVERS_URL: Final = "https://covers.openlibrary.org"
TIMEOUT: Final = httpx2.Timeout(15.0, connect=5.0)
USER_AGENT: Final = "Orbit/1.0 (self-hosted personal assistant)"
SEARCH_LIMIT: Final = 12
MAX_IMAGE_BYTES: Final = 2 * 1024 * 1024
MAX_REDIRECTS: Final = 3
_SIZES: Final[dict[CoverSize, str]] = {"thumbnail": "M", "full": "L"}
_SEARCH_FIELDS: Final = "key,title,author_name,first_publish_year,number_of_pages_median,cover_i"
WORK_KEY: Final = re.compile(r"OL[1-9][0-9]{0,11}W")
_AUTHOR_KEY: Final = re.compile(r"/authors/(OL[1-9][0-9]{0,11}A)")
_YEAR: Final = re.compile(r"\b(\d{4})\b")
# Cover redirects may only land on Open Library or the Internet Archive, over HTTPS.
_COVER_HOSTS: Final = re.compile(r"(?:[a-z0-9-]+\.)*(?:openlibrary\.org|archive\.org)")

type Json = dict[str, object]


class OpenLibraryCatalog:
    """One HTTP client for every workspace's book lookups. Close it on shutdown."""

    def __init__(
        self,
        transport: httpx2.AsyncBaseTransport | None = None,
        *,
        api_url: str = API_URL,
        covers_url: str = COVERS_URL,
    ) -> None:
        self._client = httpx2.AsyncClient(
            timeout=TIMEOUT,
            transport=transport,
            follow_redirects=False,
            headers={"Accept": "application/json", "User-Agent": USER_AGENT},
        )
        self._api = api_url.rstrip("/")
        self._covers = covers_url.rstrip("/")

    async def aclose(self) -> None:
        await self._client.aclose()

    async def search(self, query: str) -> list[BookMatch]:
        return await self._find({"q": query})

    async def by_author(self, author: str) -> list[BookMatch]:
        return await self._by_field("author", author)

    async def by_subject(self, subject: str) -> list[BookMatch]:
        return await self._by_field("subject", subject)

    async def _by_field(self, field: str, value: str) -> list[BookMatch]:
        """Books whose `field` is `value`, the ones most readers have listed first."""
        # Quoted as one phrase, so nothing in the value is read as search syntax.
        phrase = _text(re.sub(r'["\\]', " ", value))
        if not phrase:
            return []
        return await self._find({"q": f'{field}:"{phrase}"', "sort": "readinglog"})

    async def _find(self, params: dict[str, str]) -> list[BookMatch]:
        data = await self._get_json(
            "/search.json", {**params, "limit": str(SEARCH_LIMIT), "fields": _SEARCH_FIELDS}
        )
        if not isinstance(data, dict):
            raise CatalogError
        docs = cast(Json, data).get("docs")
        if not isinstance(docs, list):
            raise CatalogError
        matches: list[BookMatch] = []
        for doc in cast(list[object], docs):
            if not isinstance(doc, dict):
                continue
            row = cast(Json, doc)
            source_id = _work_key(row.get("key"))
            title = _text(row.get("title"))[:300]
            if source_id is None or not title:
                continue
            matches.append(
                BookMatch(
                    source_id=source_id,
                    title=title,
                    authors=_names(row.get("author_name")),
                    published_year=_year(row.get("first_publish_year")),
                    page_count=_pages(row.get("number_of_pages_median")),
                    cover_id=_cover_id(row.get("cover_i")),
                )
            )
        return matches[:SEARCH_LIMIT]

    async def details(self, source_id: str) -> BookDetails:
        if not WORK_KEY.fullmatch(source_id):
            raise CatalogNotFoundError
        data = await self._get_json(f"/works/{source_id}.json", {})
        if not isinstance(data, dict):
            raise CatalogError
        row = cast(Json, data)
        title = _text(row.get("title"))[:300]
        if not title:
            raise CatalogError
        description = row.get("description")
        if isinstance(description, dict):
            description = cast(Json, description).get("value")
        covers = row.get("covers")
        cover_id = None
        if isinstance(covers, list):
            cover_id = next(
                (found for value in cast(list[object], covers) if (found := _cover_id(value))),
                None,
            )
        return BookDetails(
            source_id=source_id,
            title=title,
            authors=await self._authors(row.get("authors")),
            published_year=_year_in(row.get("first_publish_date")),
            description=_text(description)[:4000],
            subjects=_names(row.get("subjects"), limit=MAX_SUBJECTS, length=60),
            cover_id=cover_id,
        )

    async def cover(self, cover_id: int, size: CoverSize) -> Cover:
        url = f"{self._covers}/b/id/{cover_id}-{_SIZES[size]}.jpg"
        params = {"default": "false"}
        for _ in range(MAX_REDIRECTS + 1):
            try:
                response = await self._client.get(url, params=params, headers={"Accept": "image/*"})
            except httpx2.HTTPError:
                raise CatalogError from None
            if response.status_code in (301, 302, 303, 307, 308):
                target = response.headers.get("location", "")
                next_url = httpx2.URL(url).join(target)
                if next_url.scheme != "https" or not _COVER_HOSTS.fullmatch(next_url.host):
                    raise CatalogError
                url, params = str(next_url), {}
                continue
            if response.status_code == 404:
                raise CatalogNotFoundError
            if response.status_code != 200 or len(response.content) > MAX_IMAGE_BYTES:
                raise CatalogError
            data = response.content
            if data.startswith(b"\xff\xd8\xff"):
                return Cover(content_type="image/jpeg", data=data)
            if data.startswith(b"\x89PNG\r\n\x1a\n"):
                return Cover(content_type="image/png", data=data)
            raise CatalogError
        raise CatalogError

    async def _authors(self, value: object) -> tuple[str, ...]:
        """Author names for a work's author references; ones that can't be fetched are left
        out."""
        if not isinstance(value, list):
            return ()
        names: list[str] = []
        for entry in cast(list[object], value)[:MAX_AUTHORS]:
            if not isinstance(entry, dict):
                continue
            author = cast(Json, entry).get("author")
            key = cast(Json, author).get("key") if isinstance(author, dict) else None
            match = _AUTHOR_KEY.fullmatch(key) if isinstance(key, str) else None
            if match is None:
                continue
            try:
                data = await self._get_json(f"/authors/{match.group(1)}.json", {})
            except CatalogError:
                continue
            name = _text(cast(Json, data).get("name"))[:120] if isinstance(data, dict) else ""
            if name and name not in names:
                names.append(name)
        return tuple(names)

    async def _get_json(self, path: str, params: dict[str, str]) -> object:
        try:
            response = await self._client.get(f"{self._api}{path}", params=params)
        except httpx2.HTTPError:
            raise CatalogError from None
        if response.status_code == 404:
            raise CatalogNotFoundError
        if response.status_code != 200:
            raise CatalogError
        try:
            return response.json()
        except ValueError:
            raise CatalogError from None


def _text(value: object) -> str:
    return " ".join(value.split()) if isinstance(value, str) else ""


def _names(value: object, *, limit: int = MAX_AUTHORS, length: int = 120) -> tuple[str, ...]:
    if not isinstance(value, list):
        return ()
    names: list[str] = []
    for entry in cast(list[object], value):
        name = _text(entry)[:length]
        if name and name not in names:
            names.append(name)
        if len(names) == limit:
            break
    return tuple(names)


def _work_key(value: object) -> str | None:
    if not isinstance(value, str):
        return None
    key = value.removeprefix("/works/")
    return key if WORK_KEY.fullmatch(key) else None


def _year(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 2200:
        return value
    return None


def _year_in(value: object) -> int | None:
    if not isinstance(value, str) or (match := _YEAR.search(value)) is None:
        return None
    return _year(int(match.group(1)))


def _pages(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= MAX_PAGES:
        return value
    return None


def _cover_id(value: object) -> int | None:
    if isinstance(value, int) and not isinstance(value, bool) and 0 < value < 2**31:
        return value
    return None
