"""Books types: books to read, being read, read, or dropped, with progress and highlights."""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Literal

from orbit_api.utils.changes import UNSET, Change

BookFormat = Literal["print", "ebook", "audiobook"]
BookStatus = Literal["want", "reading", "read", "dropped"]

# Ratings are half stars out of five, stored as whole numbers from 1 (half a star) to 10.
MIN_RATING = 1
MAX_RATING = 10
MAX_PAGES = 100_000
MAX_AUTHORS = 10
MAX_SUBJECTS = 10


@dataclass(frozen=True, slots=True)
class Progress:
    """How far into a book: a page when its page count is known, otherwise a percentage.
    Exactly one is set."""

    page: int | None = None
    percent: int | None = None


@dataclass(frozen=True, slots=True)
class Book:
    id: uuid.UUID
    workspace_id: uuid.UUID
    title: str
    authors: tuple[str, ...]
    published_year: int | None
    page_count: int | None
    format: BookFormat
    description: str
    subjects: tuple[str, ...]
    status: BookStatus
    # `None` before the first page.
    progress: Progress | None
    rating: int | None
    notes: str
    recommended_by: str | None
    # The work's Open Library key, for books added from a search.
    source_id: str | None
    # The cover's file in the attachment store.
    cover_blob_id: uuid.UUID | None
    # Order on the reading list; lower comes first.
    position: int
    started_at: datetime | None
    finished_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class BookDraft:
    """A book entered by hand, or the details a lookup filled in."""

    title: str
    authors: tuple[str, ...] = ()
    published_year: int | None = None
    page_count: int | None = None
    format: BookFormat = "print"
    description: str = ""
    subjects: tuple[str, ...] = ()
    status: BookStatus = "want"
    recommended_by: str | None = None
    notes: str = ""


@dataclass(frozen=True, slots=True)
class BookChanges:
    """A partial update. `UNSET` leaves a field as it is; `None` clears an optional one."""

    title: Change[str] = UNSET
    authors: Change[tuple[str, ...]] = UNSET
    published_year: Change[int | None] = UNSET
    page_count: Change[int | None] = UNSET
    format: Change[BookFormat] = UNSET
    status: Change[BookStatus] = UNSET
    progress: Change[Progress | None] = UNSET
    rating: Change[int | None] = UNSET
    notes: Change[str] = UNSET
    recommended_by: Change[str | None] = UNSET


@dataclass(frozen=True, slots=True)
class Highlight:
    id: uuid.UUID
    workspace_id: uuid.UUID
    book_id: uuid.UUID
    text: str
    page: int | None
    note: str
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class HighlightDraft:
    text: str
    page: int | None = None
    note: str = ""


@dataclass(frozen=True, slots=True)
class HighlightChanges:
    text: Change[str] = UNSET
    page: Change[int | None] = UNSET
    note: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class BookMatch:
    """A search result from the lookup service."""

    source_id: str
    title: str
    authors: tuple[str, ...]
    published_year: int | None
    # The median page count across editions, when known.
    page_count: int | None
    # The lookup service's cover ID.
    cover_id: int | None


@dataclass(frozen=True, slots=True)
class BookSuggestion:
    """A book to read next, found from the reading list's authors and subjects."""

    match: BookMatch
    # The author it was found by, or `None` when it only shares a subject.
    author: str | None
    # Titles on the reading list that led to it, strongest first.
    because: tuple[str, ...]


@dataclass(frozen=True, slots=True)
class BookDetails:
    source_id: str
    title: str
    authors: tuple[str, ...]
    published_year: int | None
    description: str
    subjects: tuple[str, ...]
    cover_id: int | None


@dataclass(frozen=True, slots=True)
class Cover:
    content_type: Literal["image/jpeg", "image/png"]
    data: bytes


class BookNotFoundError(Exception):
    """The book does not exist in this workspace."""


class HighlightNotFoundError(Exception):
    """The highlight does not exist in this workspace."""


class DuplicateBookError(Exception):
    """The looked-up book is already on this workspace's reading list."""

    def __init__(self, existing_id: uuid.UUID) -> None:
        super().__init__()
        self.existing_id = existing_id


class InvalidBookError(Exception):
    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class CatalogError(Exception):
    """The lookup service couldn't be reached or answered with something unusable."""


class CatalogNotFoundError(CatalogError):
    """The lookup service has no such book or cover."""
