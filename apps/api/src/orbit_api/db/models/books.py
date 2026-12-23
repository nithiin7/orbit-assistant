"""Books: a workspace's reading list, reading progress, and highlights."""

import uuid
from datetime import datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now


class BookModel(Base):
    """A book on a workspace's reading list. Progress is a page when the page count is known,
    otherwise a percentage; never both. The cover, when there is one, lives in the attachment
    store under `cover_blob_id`."""

    __tablename__ = "books"
    __table_args__ = (
        CheckConstraint("format IN ('print', 'ebook', 'audiobook')", name="format"),
        CheckConstraint("status IN ('want', 'reading', 'read', 'dropped')", name="status"),
        CheckConstraint("length(title) BETWEEN 1 AND 300", name="title_length"),
        CheckConstraint("length(description) <= 4000", name="description_length"),
        CheckConstraint("length(notes) <= 2000", name="notes_length"),
        CheckConstraint("length(recommended_by) <= 100", name="recommended_by_length"),
        CheckConstraint("published_year BETWEEN 1 AND 2200", name="published_year_range"),
        CheckConstraint("page_count BETWEEN 1 AND 100000", name="page_count_range"),
        CheckConstraint("rating BETWEEN 1 AND 10", name="rating_range"),
        CheckConstraint(
            "current_page IS NULL OR (page_count IS NOT NULL AND current_page BETWEEN 1 AND"
            " page_count)",
            name="current_page_valid",
        ),
        CheckConstraint(
            "progress_percent IS NULL OR (page_count IS NULL AND progress_percent BETWEEN 1 AND"
            " 100)",
            name="progress_percent_valid",
        ),
        CheckConstraint(
            "(status = 'read') = (finished_at IS NOT NULL)", name="finished_at_matches_status"
        ),
        # A looked-up book is added once per workspace. NULLs never clash, so books entered by
        # hand are unaffected.
        UniqueConstraint("workspace_id", "source_id"),
        UniqueConstraint("cover_blob_id"),
        UniqueConstraint("id", "workspace_id", name="uq_books_id_workspace"),
        Index("ix_books_workspace_position", "workspace_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    title: Mapped[str] = mapped_column(String(300))
    # A list of author names.
    authors: Mapped[list[Any]] = mapped_column(JSON)
    published_year: Mapped[int | None]
    page_count: Mapped[int | None]
    format: Mapped[str] = mapped_column(String(16))
    description: Mapped[str] = mapped_column(Text)
    # A list of subject names.
    subjects: Mapped[list[Any]] = mapped_column(JSON)
    status: Mapped[str] = mapped_column(String(16))
    current_page: Mapped[int | None]
    progress_percent: Mapped[int | None]
    rating: Mapped[int | None]
    notes: Mapped[str] = mapped_column(Text)
    recommended_by: Mapped[str | None] = mapped_column(String(100))
    # The work's Open Library key, such as `OL45804W`.
    source_id: Mapped[str | None] = mapped_column(String(20))
    cover_blob_id: Mapped[uuid.UUID | None]
    position: Mapped[int]
    started_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    finished_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, onupdate=utc_now)


class BookHighlightModel(Base):
    """A passage someone marked in a book, with an optional page and note. Goes when the book
    does."""

    __tablename__ = "book_highlights"
    __table_args__ = (
        CheckConstraint("length(text) BETWEEN 1 AND 2000", name="text_length"),
        CheckConstraint("length(note) <= 1000", name="note_length"),
        CheckConstraint("page BETWEEN 1 AND 100000", name="page_range"),
        ForeignKeyConstraint(
            ["book_id", "workspace_id"], ["books.id", "books.workspace_id"], ondelete="CASCADE"
        ),
        Index("ix_book_highlights_book", "book_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    book_id: Mapped[uuid.UUID]
    text: Mapped[str] = mapped_column(Text)
    page: Mapped[int | None]
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, onupdate=utc_now)


class BookSettingsModel(Base):
    """A workspace's Books settings. No row means Open Library lookup is off."""

    __tablename__ = "book_settings"

    workspace_id: Mapped[uuid.UUID] = mapped_column(
        ForeignKey("workspaces.id", ondelete="CASCADE"), primary_key=True
    )
    lookup_enabled: Mapped[bool]
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, onupdate=utc_now)
