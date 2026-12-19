"""Books.

Adds three tables (RLS on PostgreSQL); no existing table is changed:

- `books`: a workspace's reading list, each book wanted, being read, read, or dropped, with
  progress as a page (when the page count is known) or a percentage. A cover lives in the
  attachment store under `cover_blob_id`.
- `book_highlights`: passages marked in a book, with an optional page and note.
- `book_settings`: whether the workspace looks books up at Open Library. No row means off.

Revision ID: 0069
Revises: 0068
Create Date: 2026-12-19
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0069"
down_revision: str | None = "0068"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "books",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("title", sa.String(length=300), nullable=False),
        sa.Column("authors", sa.JSON(), nullable=False),
        sa.Column("published_year", sa.Integer(), nullable=True),
        sa.Column("page_count", sa.Integer(), nullable=True),
        sa.Column("format", sa.String(length=16), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("subjects", sa.JSON(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("current_page", sa.Integer(), nullable=True),
        sa.Column("progress_percent", sa.Integer(), nullable=True),
        sa.Column("rating", sa.Integer(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("recommended_by", sa.String(length=100), nullable=True),
        sa.Column("source_id", sa.String(length=20), nullable=True),
        sa.Column("cover_blob_id", sa.Uuid(), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("started_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "format IN ('print', 'ebook', 'audiobook')", name=op.f("ck_books_format")
        ),
        sa.CheckConstraint(
            "status IN ('want', 'reading', 'read', 'dropped')", name=op.f("ck_books_status")
        ),
        sa.CheckConstraint("length(title) BETWEEN 1 AND 300", name=op.f("ck_books_title_length")),
        sa.CheckConstraint("length(description) <= 4000", name=op.f("ck_books_description_length")),
        sa.CheckConstraint("length(notes) <= 2000", name=op.f("ck_books_notes_length")),
        sa.CheckConstraint(
            "length(recommended_by) <= 100", name=op.f("ck_books_recommended_by_length")
        ),
        sa.CheckConstraint(
            "published_year BETWEEN 1 AND 2200", name=op.f("ck_books_published_year_range")
        ),
        sa.CheckConstraint(
            "page_count BETWEEN 1 AND 100000", name=op.f("ck_books_page_count_range")
        ),
        sa.CheckConstraint("rating BETWEEN 1 AND 10", name=op.f("ck_books_rating_range")),
        sa.CheckConstraint(
            "current_page IS NULL OR (page_count IS NOT NULL AND current_page BETWEEN 1 AND"
            " page_count)",
            name=op.f("ck_books_current_page_valid"),
        ),
        sa.CheckConstraint(
            "progress_percent IS NULL OR (page_count IS NULL AND progress_percent BETWEEN 1 AND"
            " 100)",
            name=op.f("ck_books_progress_percent_valid"),
        ),
        sa.CheckConstraint(
            "(status = 'read') = (finished_at IS NOT NULL)",
            name=op.f("ck_books_finished_at_matches_status"),
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_books_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_books")),
        sa.UniqueConstraint("workspace_id", "source_id", name=op.f("uq_books_workspace_id")),
        sa.UniqueConstraint("cover_blob_id", name=op.f("uq_books_cover_blob_id")),
        sa.UniqueConstraint("id", "workspace_id", name="uq_books_id_workspace"),
    )
    op.create_index("ix_books_workspace_position", "books", ["workspace_id", "position"])

    op.create_table(
        "book_highlights",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("book_id", sa.Uuid(), nullable=False),
        sa.Column("text", sa.Text(), nullable=False),
        sa.Column("page", sa.Integer(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(text) BETWEEN 1 AND 2000", name=op.f("ck_book_highlights_text_length")
        ),
        sa.CheckConstraint("length(note) <= 1000", name=op.f("ck_book_highlights_note_length")),
        sa.CheckConstraint("page BETWEEN 1 AND 100000", name=op.f("ck_book_highlights_page_range")),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_book_highlights_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["book_id", "workspace_id"],
            ["books.id", "books.workspace_id"],
            name=op.f("fk_book_highlights_book_id_books"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_book_highlights")),
    )
    op.create_index("ix_book_highlights_book", "book_highlights", ["book_id", "created_at"])

    op.create_table(
        "book_settings",
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("lookup_enabled", sa.Boolean(), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_book_settings_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("workspace_id", name=op.f("pk_book_settings")),
    )

    if op.get_bind().dialect.name == "postgresql":
        for table in ("books", "book_highlights", "book_settings"):
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_table("book_settings")
    op.drop_index("ix_book_highlights_book", table_name="book_highlights")
    op.drop_table("book_highlights")
    op.drop_index("ix_books_workspace_position", table_name="books")
    op.drop_table("books")
