"""Links between records in different modules: a task, note, or document related to a person,
a place, a savings goal, a trip, or a project."""

import uuid
from datetime import datetime

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now

# (column, table, suffix) for the record a link is about: who, where, or what for.
SUBJECT_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("person_id", "people", "person"),
    ("place_id", "places", "place"),
    ("savings_goal_id", "finance_savings_goals", "savings_goal"),
    ("trip_id", "trips", "trip"),
    ("project_id", "projects", "project"),
)
# (column, table, suffix) for the record linked to it.
ITEM_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("task_id", "tasks", "task"),
    ("note_id", "notes", "note"),
    ("document_id", "documents", "document"),
)


def exactly_one(columns: tuple[tuple[str, str, str], ...]) -> str:
    """A CHECK expression: exactly one of `columns` is set."""
    return (
        " + ".join(f"(CASE WHEN {column} IS NULL THEN 0 ELSE 1 END)" for column, _, _ in columns)
        + " = 1"
    )


class RecordLinkModel(Base):
    """A task, note, or document related to a person, place, savings goal, trip, or project.

    One nullable column per kind on each side, each a composite foreign key that cascades, so a
    link never crosses workspaces and disappears with either record. Exactly one subject and
    exactly one item are set, and a pair is linked at most once.
    """

    __tablename__ = "record_links"
    __table_args__ = (
        CheckConstraint(exactly_one(SUBJECT_COLUMNS), name="one_subject"),
        CheckConstraint(exactly_one(ITEM_COLUMNS), name="one_item"),
        *(
            ForeignKeyConstraint(
                [column, "workspace_id"],
                [f"{table}.id", f"{table}.workspace_id"],
                name=f"fk_record_links_{suffix}",
                ondelete="CASCADE",
            )
            for column, table, suffix in (*SUBJECT_COLUMNS, *ITEM_COLUMNS)
        ),
        # One link per pair; the leading subject column serves lookups by subject.
        *(
            UniqueConstraint(subject, item, name=f"uq_record_links_{s_suffix}_{i_suffix}")
            for subject, _, s_suffix in SUBJECT_COLUMNS
            for item, _, i_suffix in ITEM_COLUMNS
        ),
        # Lookups by item.
        *(Index(f"ix_record_links_{suffix}", column) for column, _, suffix in ITEM_COLUMNS),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    person_id: Mapped[uuid.UUID | None] = mapped_column()
    place_id: Mapped[uuid.UUID | None] = mapped_column()
    savings_goal_id: Mapped[uuid.UUID | None] = mapped_column()
    trip_id: Mapped[uuid.UUID | None] = mapped_column()
    project_id: Mapped[uuid.UUID | None] = mapped_column()
    task_id: Mapped[uuid.UUID | None] = mapped_column()
    note_id: Mapped[uuid.UUID | None] = mapped_column()
    document_id: Mapped[uuid.UUID | None] = mapped_column()
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
