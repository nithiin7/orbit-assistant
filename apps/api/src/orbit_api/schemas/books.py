"""Books models."""

import uuid
from datetime import datetime
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    BeforeValidator,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.common import blank_to_none, multi_line, single_line
from orbit_api.services.books.models import (
    MAX_AUTHORS,
    MAX_PAGES,
    MAX_RATING,
    MIN_RATING,
    Book,
    BookChanges,
    BookDraft,
    BookFormat,
    BookMatch,
    BookStatus,
    BookSuggestion,
    Highlight,
    HighlightChanges,
    HighlightDraft,
    Progress,
)
from orbit_api.services.books.progress import fraction
from orbit_api.utils.changes import UNSET

BookTitle = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=300),
    AfterValidator(single_line),
]
AuthorName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=120),
    AfterValidator(single_line),
]


def _unique(names: list[str]) -> list[str]:
    return list(dict.fromkeys(names))


Authors = Annotated[list[AuthorName], Field(max_length=MAX_AUTHORS), AfterValidator(_unique)]
BookNotes = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=2000), AfterValidator(multi_line)
]
BookRecommendedBy = Annotated[
    Annotated[
        str,
        StringConstraints(strip_whitespace=True, max_length=100),
        AfterValidator(single_line),
    ]
    | None,
    BeforeValidator(blank_to_none),
]
PublishedYear = Annotated[int, Field(ge=1, le=2200)]
PageCount = Annotated[int, Field(ge=1, le=MAX_PAGES)]
BookRating = Annotated[
    int, Field(ge=MIN_RATING, le=MAX_RATING, description="Half stars out of five: 1 to 10.")
]
WorkKey = Annotated[
    str,
    Field(pattern=r"^OL[1-9][0-9]{0,11}W$", description="The work's Open Library key."),
]
HighlightText = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=2000),
    AfterValidator(multi_line),
]
HighlightNote = Annotated[
    str, StringConstraints(strip_whitespace=True, max_length=1000), AfterValidator(multi_line)
]


class BookProgressModel(BaseModel):
    """How far into the book: `page` when its page count is known, otherwise `percent`."""

    model_config = ConfigDict(extra="forbid")

    page: int | None = Field(default=None, ge=1, le=MAX_PAGES)
    percent: int | None = Field(default=None, ge=1, le=100)

    @model_validator(mode="after")
    def _check_one(self) -> Self:
        if (self.page is None) == (self.percent is None):
            raise ValueError("give either a page or a percent")
        return self

    def to_progress(self) -> Progress:
        return Progress(page=self.page, percent=self.percent)


class BookResponse(BaseModel):
    id: uuid.UUID
    workspace_id: uuid.UUID
    title: str
    authors: list[str]
    published_year: int | None = Field(description="First published, when known.")
    page_count: int | None
    format: BookFormat
    description: str = Field(description="Empty when unknown.")
    subjects: list[str]
    status: BookStatus
    progress: BookProgressModel | None = Field(description="`null` before the first page.")
    progress_fraction: float = Field(description="How far along, from 0 to 1.")
    rating: int | None = Field(description="Half stars out of five: 1 to 10.")
    notes: str
    recommended_by: str | None
    looked_up: bool = Field(description="Added from an Open Library search.")
    has_cover: bool
    position: int = Field(description="Order on the reading list; lower comes first.")
    started_at: datetime | None
    finished_at: datetime | None = Field(description="Set while the book is read.")
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, book: Book) -> "BookResponse":
        return cls(
            id=book.id,
            workspace_id=book.workspace_id,
            title=book.title,
            authors=list(book.authors),
            published_year=book.published_year,
            page_count=book.page_count,
            format=book.format,
            description=book.description,
            subjects=list(book.subjects),
            status=book.status,
            progress=BookProgressModel(page=book.progress.page, percent=book.progress.percent)
            if book.progress
            else None,
            progress_fraction=round(fraction(book.progress, book.page_count), 4),
            rating=book.rating,
            notes=book.notes,
            recommended_by=book.recommended_by,
            looked_up=book.source_id is not None,
            has_cover=book.cover_blob_id is not None,
            position=book.position,
            started_at=book.started_at,
            finished_at=book.finished_at,
            created_at=book.created_at,
            updated_at=book.updated_at,
        )


class BooksResponse(BaseModel):
    books: list[BookResponse] = Field(description="Every book, in position order.")


class CreateBookRequest(BaseModel):
    """Add a book found in a search (`source_id`), or one entered by hand (`title`). A
    looked-up book's title, authors, description, and subjects come from Open Library; the page
    count stays yours, since editions differ."""

    model_config = ConfigDict(extra="forbid")

    source_id: WorkKey | None = None
    title: BookTitle | None = None
    authors: Authors = Field(default_factory=list)
    published_year: PublishedYear | None = None
    page_count: PageCount | None = None
    format: BookFormat = "print"
    status: BookStatus = "want"
    recommended_by: BookRecommendedBy = None
    notes: BookNotes = ""

    @model_validator(mode="after")
    def _check_source(self) -> Self:
        if (self.source_id is None) == (self.title is None):
            raise ValueError("give either a source_id from a search or a title")
        return self

    def to_draft(self) -> BookDraft:
        return BookDraft(
            title=self.title or "",
            authors=tuple(self.authors),
            published_year=self.published_year,
            page_count=self.page_count,
            format=self.format,
            status=self.status,
            recommended_by=self.recommended_by,
            notes=self.notes,
        )


class UpdateBookRequest(BaseModel):
    """Change some of a book's fields. Omitted fields keep their values; `null` clears an
    optional one. Logging progress starts a book, and reaching the end marks it read; moving
    to `read` sets progress to the end, and back to `want` clears it. Changing the page count
    keeps progress, as a page or a percentage to match."""

    model_config = ConfigDict(extra="forbid")

    title: BookTitle | None = None
    authors: Authors | None = None
    published_year: PublishedYear | None = None
    page_count: PageCount | None = None
    format: BookFormat | None = None
    status: BookStatus | None = None
    progress: BookProgressModel | None = None
    rating: BookRating | None = None
    notes: BookNotes | None = None
    recommended_by: BookRecommendedBy = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        for name in ("title", "authors", "format", "status", "notes"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self

    def to_changes(self) -> BookChanges:
        provided = self.model_fields_set
        return BookChanges(
            title=self.title if self.title is not None else UNSET,
            authors=tuple(self.authors) if self.authors is not None else UNSET,
            published_year=self.published_year if "published_year" in provided else UNSET,
            page_count=self.page_count if "page_count" in provided else UNSET,
            format=self.format if self.format is not None else UNSET,
            status=self.status if self.status is not None else UNSET,
            progress=(self.progress.to_progress() if self.progress else None)
            if "progress" in provided
            else UNSET,
            rating=self.rating if "rating" in provided else UNSET,
            notes=self.notes if self.notes is not None else UNSET,
            recommended_by=self.recommended_by if "recommended_by" in provided else UNSET,
        )


class BookLookupResponse(BaseModel):
    enabled: bool = Field(description="Whether this workspace looks books up at Open Library.")


class BookLookupRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    enabled: bool


class BookSearchParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: str = Field(min_length=1, max_length=100)


class BookCoverParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: int = Field(ge=1, le=2_147_483_647, description="A search result's `cover_id`.")


class BookMatchResponse(BaseModel):
    source_id: str
    title: str
    authors: list[str]
    published_year: int | None
    page_count: int | None = Field(description="The median across editions, when known.")
    cover_id: int | None = Field(description="Fetch the thumbnail from `/books/search/cover?id=`.")
    existing_id: uuid.UUID | None = Field(
        description="The reading list's copy of this book, if it's already added."
    )

    @classmethod
    def of(cls, match: BookMatch, existing_id: uuid.UUID | None) -> "BookMatchResponse":
        return cls(
            source_id=match.source_id,
            title=match.title,
            authors=list(match.authors),
            published_year=match.published_year,
            page_count=match.page_count,
            cover_id=match.cover_id,
            existing_id=existing_id,
        )


class BookMatchesResponse(BaseModel):
    results: list[BookMatchResponse]


class BookSuggestionResponse(BaseModel):
    """A book suggested from the reading list, not on it yet. Add it with its `source_id`."""

    source_id: str
    title: str
    authors: list[str]
    published_year: int | None
    page_count: int | None = Field(description="The median across editions, when known.")
    cover_id: int | None = Field(description="Fetch the thumbnail from `/books/search/cover?id=`.")
    author: str | None = Field(
        description="The author it was found by; null when it only shares a subject."
    )
    because: list[str] = Field(
        description="Books on the list that led to it, strongest first (at most 3)."
    )

    @classmethod
    def of(cls, suggestion: BookSuggestion) -> "BookSuggestionResponse":
        match = suggestion.match
        return cls(
            source_id=match.source_id,
            title=match.title,
            authors=list(match.authors),
            published_year=match.published_year,
            page_count=match.page_count,
            cover_id=match.cover_id,
            author=suggestion.author,
            because=list(suggestion.because),
        )


class BookSuggestionsResponse(BaseModel):
    suggestions: list[BookSuggestionResponse] = Field(
        description="Strongest first. Empty when no looked-up book can seed suggestions."
    )


class HighlightResponse(BaseModel):
    id: uuid.UUID
    book_id: uuid.UUID
    text: str
    page: int | None
    note: str
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, highlight: Highlight) -> "HighlightResponse":
        return cls(
            id=highlight.id,
            book_id=highlight.book_id,
            text=highlight.text,
            page=highlight.page,
            note=highlight.note,
            created_at=highlight.created_at,
            updated_at=highlight.updated_at,
        )


class HighlightsResponse(BaseModel):
    highlights: list[HighlightResponse] = Field(description="Newest first.")


class HighlightListParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    book_id: uuid.UUID | None = Field(default=None, description="Only this book's highlights.")


class CreateHighlightRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: HighlightText
    page: PageCount | None = None
    note: HighlightNote = ""

    def to_draft(self) -> HighlightDraft:
        return HighlightDraft(text=self.text, page=self.page, note=self.note)


class UpdateHighlightRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: HighlightText | None = None
    page: PageCount | None = None
    note: HighlightNote | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        for name in ("text", "note"):
            if name in self.model_fields_set and getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self

    def to_changes(self) -> HighlightChanges:
        return HighlightChanges(
            text=self.text if self.text is not None else UNSET,
            page=self.page if "page" in self.model_fields_set else UNSET,
            note=self.note if self.note is not None else UNSET,
        )
