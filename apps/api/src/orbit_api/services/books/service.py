"""Books: what a workspace wants to read, is reading, or has read, with highlights.

Books are entered by hand, or looked up at Open Library once the workspace turns lookup on in
Settings → Books (no account or key needed). Only a search phrase, a work's Open Library key, or
(for suggestions) author names and subjects from looked-up books leave the server; covers are
downloaded once, kept in the attachment store, and served by the API, so the browser never
contacts Open Library.

Every method takes a `workspace_id` that the caller has already authorized (the `WorkspaceDep`
API dependency does this), and repositories filter every query by it.
"""

import uuid
from collections.abc import Callable, Sequence
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from typing import Literal, Protocol

import anyio

from orbit_api.services.books.models import (
    Book,
    BookChanges,
    BookDetails,
    BookDraft,
    BookMatch,
    BookNotFoundError,
    BookStatus,
    BookSuggestion,
    CatalogError,
    Cover,
    DuplicateBookError,
    Highlight,
    HighlightChanges,
    HighlightDraft,
    HighlightNotFoundError,
    InvalidBookError,
)
from orbit_api.services.books.progress import fits, is_finished, normalize, the_end
from orbit_api.services.books.suggestions import Lead, leads, rank
from orbit_api.services.transactions import Transaction
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now

CoverSize = Literal["thumbnail", "full"]
MAX_COVER_BYTES = 2 * 1024 * 1024


class BookRepository(Protocol):
    async def add(self, book: Book) -> None: ...

    async def get(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book | None:
        """The book, only if it belongs to `workspace_id`."""
        ...

    async def all(self, workspace_id: uuid.UUID) -> list[Book]:
        """Every book in the workspace, in position order."""
        ...

    async def find_source(self, workspace_id: uuid.UUID, source_id: str) -> uuid.UUID | None:
        """The ID of the workspace's book looked up as `source_id`, if there is one."""
        ...

    async def source_ids(self, workspace_id: uuid.UUID) -> dict[str, uuid.UUID]:
        """Every looked-up book in the workspace, by lookup key."""
        ...

    async def position_bounds(self, workspace_id: uuid.UUID) -> tuple[int, int] | None:
        """The lowest and highest positions in use, or `None` for an empty list."""
        ...

    async def save(self, book: Book) -> None:
        """Store an existing book's fields. Matches on both its ID and workspace."""
        ...

    async def delete(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book | None:
        """Delete the book (and its highlights) if it belongs to `workspace_id`."""
        ...


class HighlightRepository(Protocol):
    async def add(self, highlight: Highlight) -> None: ...

    async def get(self, workspace_id: uuid.UUID, highlight_id: uuid.UUID) -> Highlight | None: ...

    async def all(
        self, workspace_id: uuid.UUID, book_id: uuid.UUID | None = None
    ) -> list[Highlight]:
        """The workspace's highlights, newest first; only one book's when `book_id` is given."""
        ...

    async def save(self, highlight: Highlight) -> None: ...

    async def delete(self, workspace_id: uuid.UUID, highlight_id: uuid.UUID) -> bool: ...


class LookupSettings(Protocol):
    async def enabled(self, workspace_id: uuid.UUID) -> bool: ...

    async def set_enabled(self, workspace_id: uuid.UUID, enabled: bool) -> None: ...


class BookCatalog(Protocol):
    """The book lookup service. Raises `CatalogError` when it can't answer."""

    async def search(self, query: str) -> list[BookMatch]: ...

    async def by_author(self, author: str) -> list[BookMatch]:
        """The author's books, most popular first."""
        ...

    async def by_subject(self, subject: str) -> list[BookMatch]:
        """Books on the subject, most popular first."""
        ...

    async def details(self, source_id: str) -> BookDetails: ...

    async def cover(self, cover_id: int, size: CoverSize) -> Cover: ...


class CoverFiles(Protocol):
    """Where cover bytes live: the attachment store, by workspace and blob ID."""

    async def write(self, workspace_id: uuid.UUID, blob_id: uuid.UUID, data: bytes, /) -> None: ...

    async def locate(self, workspace_id: uuid.UUID, blob_id: uuid.UUID, /) -> Path | None: ...

    async def delete(self, workspace_id: uuid.UUID, blob_ids: Sequence[uuid.UUID], /) -> None: ...


class LookupOffError(Exception):
    """Open Library lookup is turned off in this workspace."""


class BookService:
    def __init__(
        self,
        books: BookRepository,
        highlights: HighlightRepository,
        settings: LookupSettings,
        files: CoverFiles,
        transaction: Transaction,
        catalog: BookCatalog,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._books = books
        self._highlights = highlights
        self._settings = settings
        self._files = files
        self._transaction = transaction
        self._catalog = catalog
        self._clock = clock

    # Lookup

    async def lookup(self, workspace_id: uuid.UUID) -> bool:
        return await self._settings.enabled(workspace_id)

    async def set_lookup(self, workspace_id: uuid.UUID, enabled: bool) -> bool:
        await self._settings.set_enabled(workspace_id, enabled)
        await self._transaction.commit()
        return enabled

    async def search(
        self, workspace_id: uuid.UUID, query: str
    ) -> list[tuple[BookMatch, uuid.UUID | None]]:
        """Matching books, each with the ID of the workspace's copy if it's already added."""
        await self._require_lookup(workspace_id)
        matches = await self._catalog.search(query)
        added = await self._books.source_ids(workspace_id)
        return [(match, added.get(match.source_id)) for match in matches]

    async def search_cover(self, workspace_id: uuid.UUID, cover_id: int) -> Cover:
        """A search result's cover thumbnail, fetched through the server."""
        await self._require_lookup(workspace_id)
        return await self._catalog.cover(cover_id, "thumbnail")

    async def suggestions(self, workspace_id: uuid.UUID) -> tuple[list[Book], list[BookSuggestion]]:
        """Books to read next: popular ones by the authors, and on the subjects, of the looked-up
        books the workspace liked, is reading, or read lately. Only those author names and
        subjects leave the server. Books already on the list, dropped ones included, are left
        out.

        Returns the reading list too, so a caller can explain the picks without loading it again.
        """
        await self._require_lookup(workspace_id)
        books = await self._books.all(workspace_id)
        found: list[tuple[Lead, list[BookMatch]]] = []
        failure: CatalogError | None = None
        # One at a time: Open Library limits how fast a client may ask.
        for lead in leads(books):
            ask = self._catalog.by_author if lead.kind == "author" else self._catalog.by_subject
            try:
                found.append((lead, await ask(lead.value)))
            except CatalogError as error:
                failure = error  # The others can still suggest something.
        if failure is not None and not found:
            raise failure
        return books, rank(books, found)

    # Books

    async def books(self, workspace_id: uuid.UUID) -> list[Book]:
        return await self._books.all(workspace_id)

    async def get(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book:
        book = await self._books.get(workspace_id, book_id)
        if book is None:
            raise BookNotFoundError
        return book

    async def add(self, workspace_id: uuid.UUID, draft: BookDraft) -> Book:
        """Add a book entered by hand."""
        book = await self._new_book(workspace_id, draft, source_id=None, cover_blob_id=None)
        await self._books.add(book)
        await self._transaction.commit()
        return book

    async def add_from_lookup(
        self, workspace_id: uuid.UUID, source_id: str, personal: BookDraft
    ) -> Book:
        """Add a looked-up book with its details and cover. `personal` supplies the status,
        format, page count (editions differ, so the person's own copy counts), recommendation,
        and notes; its title, authors, description, and subjects are replaced, and its year
        only when Open Library knows one. A cover that can't be downloaded is left out rather
        than failing the add."""
        await self._require_lookup(workspace_id)
        existing = await self._books.find_source(workspace_id, source_id)
        if existing is not None:
            raise DuplicateBookError(existing)
        details = await self._catalog.details(source_id)
        cover_blob_id = await self._download_cover(workspace_id, details.cover_id)
        draft = replace(
            personal,
            title=details.title,
            authors=details.authors or personal.authors,
            published_year=details.published_year or personal.published_year,
            description=details.description,
            subjects=details.subjects,
        )
        book = await self._new_book(workspace_id, draft, source_id, cover_blob_id)
        try:
            await self._books.add(book)
            await self._transaction.commit()
        except BaseException:
            if cover_blob_id is not None:
                await self._files.delete(workspace_id, [cover_blob_id])
            raise
        return book

    async def update(
        self, workspace_id: uuid.UUID, book_id: uuid.UUID, changes: BookChanges
    ) -> Book:
        book = await self.get(workspace_id, book_id)
        now = self._clock()
        page_count = book.page_count if changes.page_count is UNSET else changes.page_count
        if changes.progress is UNSET:
            # A new page count keeps how far along the reader is, in the new form.
            progress = normalize(book.progress, page_count, was=book.page_count)
        else:
            progress = changes.progress
            if progress is not None and not fits(progress, page_count):
                raise InvalidBookError(
                    "Give a page within the book's page count."
                    if page_count is not None
                    else "Give a percentage from 1 to 100; this book has no page count."
                )
        updated = replace(
            book,
            title=book.title if changes.title is UNSET else changes.title,
            authors=book.authors if changes.authors is UNSET else changes.authors,
            published_year=book.published_year
            if changes.published_year is UNSET
            else changes.published_year,
            page_count=page_count,
            format=book.format if changes.format is UNSET else changes.format,
            progress=progress,
            rating=book.rating if changes.rating is UNSET else changes.rating,
            notes=book.notes if changes.notes is UNSET else changes.notes,
            recommended_by=book.recommended_by
            if changes.recommended_by is UNSET
            else changes.recommended_by,
        )
        status = book.status if changes.status is UNSET else changes.status
        if changes.status is UNSET and changes.progress is not UNSET and progress is not None:
            # Logging progress starts a book; reaching the end finishes it.
            if is_finished(progress, page_count):
                status = "read"
            elif status in ("want", "read"):
                status = "reading"
        updated = _with_status(updated, status, now)
        return await self._save_if_changed(book, updated)

    async def move_to_top(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book:
        """Put the book first, as the next one to read."""
        book = await self.get(workspace_id, book_id)
        bounds = await self._books.position_bounds(workspace_id)
        lowest = bounds[0] if bounds else 0
        if book.position == lowest:
            return book
        return await self._save_if_changed(book, replace(book, position=lowest - 1))

    async def delete(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> None:
        deleted = await self._books.delete(workspace_id, book_id)
        if deleted is None:
            raise BookNotFoundError
        await self._transaction.commit()
        if deleted.cover_blob_id is not None:
            await self._files.delete(workspace_id, [deleted.cover_blob_id])

    async def cover(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Cover | None:
        """The book's stored cover, or `None` if it has none (or its file is missing)."""
        book = await self.get(workspace_id, book_id)
        if book.cover_blob_id is None:
            return None
        path = await self._files.locate(workspace_id, book.cover_blob_id)
        if path is None:
            return None
        data = await anyio.Path(path).read_bytes()
        return Cover(content_type=_image_type(data) or "image/jpeg", data=data)

    # Highlights

    async def highlights(
        self, workspace_id: uuid.UUID, book_id: uuid.UUID | None = None
    ) -> list[Highlight]:
        if book_id is not None:
            await self.get(workspace_id, book_id)
        return await self._highlights.all(workspace_id, book_id)

    async def add_highlight(
        self, workspace_id: uuid.UUID, book_id: uuid.UUID, draft: HighlightDraft
    ) -> Highlight:
        book = await self.get(workspace_id, book_id)
        _check_page(draft.page, book.page_count)
        now = self._clock()
        highlight = Highlight(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            book_id=book.id,
            text=draft.text,
            page=draft.page,
            note=draft.note,
            created_at=now,
            updated_at=now,
        )
        await self._highlights.add(highlight)
        await self._transaction.commit()
        return highlight

    async def update_highlight(
        self, workspace_id: uuid.UUID, highlight_id: uuid.UUID, changes: HighlightChanges
    ) -> Highlight:
        highlight = await self._highlights.get(workspace_id, highlight_id)
        if highlight is None:
            raise HighlightNotFoundError
        updated = replace(
            highlight,
            text=highlight.text if changes.text is UNSET else changes.text,
            page=highlight.page if changes.page is UNSET else changes.page,
            note=highlight.note if changes.note is UNSET else changes.note,
        )
        if updated == highlight:
            return highlight
        if changes.page is not UNSET:
            book = await self.get(workspace_id, highlight.book_id)
            _check_page(updated.page, book.page_count)
        updated = replace(updated, updated_at=self._clock())
        await self._highlights.save(updated)
        await self._transaction.commit()
        return updated

    async def delete_highlight(self, workspace_id: uuid.UUID, highlight_id: uuid.UUID) -> None:
        if not await self._highlights.delete(workspace_id, highlight_id):
            raise HighlightNotFoundError
        await self._transaction.commit()

    # Helpers

    async def _require_lookup(self, workspace_id: uuid.UUID) -> None:
        if not await self._settings.enabled(workspace_id):
            raise LookupOffError

    async def _download_cover(
        self, workspace_id: uuid.UUID, cover_id: int | None
    ) -> uuid.UUID | None:
        if cover_id is None:
            return None
        try:
            cover = await self._catalog.cover(cover_id, "full")
        except CatalogError:
            return None
        if len(cover.data) > MAX_COVER_BYTES or _image_type(cover.data) is None:
            return None
        blob_id = uuid.uuid4()
        await self._files.write(workspace_id, blob_id, cover.data)
        return blob_id

    async def _new_book(
        self,
        workspace_id: uuid.UUID,
        draft: BookDraft,
        source_id: str | None,
        cover_blob_id: uuid.UUID | None,
    ) -> Book:
        now = self._clock()
        bounds = await self._books.position_bounds(workspace_id)
        book = Book(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            title=draft.title,
            authors=draft.authors,
            published_year=draft.published_year,
            page_count=draft.page_count,
            format=draft.format,
            description=draft.description,
            subjects=draft.subjects,
            status="want",
            progress=None,
            rating=None,
            notes=draft.notes,
            recommended_by=draft.recommended_by,
            source_id=source_id,
            cover_blob_id=cover_blob_id,
            position=bounds[1] + 1 if bounds else 0,
            started_at=None,
            finished_at=None,
            created_at=now,
            updated_at=now,
        )
        return _with_status(book, draft.status, now)

    async def _save_if_changed(self, book: Book, updated: Book) -> Book:
        # A request that changes nothing leaves `updated_at` alone.
        if updated == book:
            return book
        updated = replace(updated, updated_at=self._clock())
        await self._books.save(updated)
        await self._transaction.commit()
        return updated


def _check_page(page: int | None, page_count: int | None) -> None:
    if page is not None and page_count is not None and page > page_count:
        raise InvalidBookError("That page is past the end of the book.")


def _with_status(book: Book, status: BookStatus, now: datetime) -> Book:
    """The book moved to `status`, with its reading dates and progress kept consistent."""
    if status == book.status:
        return book
    match status:
        case "want":
            return replace(book, status=status, progress=None, started_at=None, finished_at=None)
        case "reading":
            progress = book.progress
            if is_finished(progress, book.page_count):
                progress = None  # Reading it again starts from the beginning.
            return replace(
                book,
                status=status,
                progress=progress,
                started_at=book.started_at or now,
                finished_at=None,
            )
        case "read":
            return replace(
                book,
                status=status,
                progress=the_end(book.page_count),
                started_at=book.started_at or now,
                finished_at=now,
            )
        case "dropped":
            return replace(book, status=status, finished_at=None)


def _image_type(data: bytes) -> Literal["image/jpeg", "image/png"] | None:
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    return None
