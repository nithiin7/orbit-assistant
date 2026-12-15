"""Trip bookings, a trip's managed reminder, and trips in links between modules.

- `trip_bookings` (new, RLS on PostgreSQL): flights, trains, stays, cars, and activities, each
  with a confirmation and an optional ticket in Documents.
- `trips` gains `reminders`, `reminder_time`, and `timezone`, added with defaults (no rebuild).
- `reminders` gains an optional, unique link to a trip, whose managed reminder announces the
  trip's start and its bookings. On SQLite this rebuilds `reminders` in batch mode (copy, drop,
  rename); migrations run with foreign keys off, so no occurrence or notification rows are lost.
- `record_links` gains `trip_id`, so tasks, notes, and documents can be related to a trip. On
  SQLite this rebuilds `record_links` the same way; nothing references it.

Revision ID: 0062
Revises: 0061
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0062"
down_revision: str | None = "0061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

KINDS = "'flight', 'train', 'bus', 'ferry', 'stay', 'car', 'activity', 'other'"

TRIP_MANAGER = (
    "trip_id IS NULL OR (finance_loan_id IS NULL AND finance_recurring_payment_id IS NULL"
    " AND finance_deposit_id IS NULL AND calendar_event_alert_id IS NULL"
    " AND habit_reminder_id IS NULL AND document_id IS NULL AND person_id IS NULL"
    " AND vehicle_id IS NULL)"
)


def _exactly_one(columns: Sequence[str]) -> str:
    return " + ".join(f"(CASE WHEN {column} IS NULL THEN 0 ELSE 1 END)" for column in columns) + (
        " = 1"
    )


SUBJECTS_BEFORE = ("person_id", "place_id", "savings_goal_id")
SUBJECTS_AFTER = (*SUBJECTS_BEFORE, "trip_id")
ITEMS = (("task_id", "task"), ("note_id", "note"), ("document_id", "document"))


def upgrade() -> None:
    op.create_table(
        "trip_bookings",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("provider", sa.String(length=120), nullable=False),
        sa.Column("reference", sa.String(length=64), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("ends_on", sa.Date(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column("location", sa.String(length=200), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("document_id", sa.Uuid(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(f"kind IN ({KINDS})", name=op.f("ck_trip_bookings_kind")),
        sa.CheckConstraint(
            "length(title) BETWEEN 1 AND 200", name=op.f("ck_trip_bookings_title_length")
        ),
        sa.CheckConstraint(
            "length(provider) <= 120", name=op.f("ck_trip_bookings_provider_length")
        ),
        sa.CheckConstraint(
            "length(reference) <= 64", name=op.f("ck_trip_bookings_reference_length")
        ),
        sa.CheckConstraint(
            "length(location) <= 200", name=op.f("ck_trip_bookings_location_length")
        ),
        sa.CheckConstraint("length(note) <= 2000", name=op.f("ck_trip_bookings_note_length")),
        sa.CheckConstraint(
            "(ends_on IS NULL AND end_time IS NULL)"
            " OR (ends_on IS NOT NULL AND ends_on >= starts_on)",
            name=op.f("ck_trip_bookings_ends"),
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_trip_bookings_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id", "workspace_id"],
            ["trips.id", "trips.workspace_id"],
            name=op.f("fk_trip_bookings_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["documents.id"],
            name=op.f("fk_trip_bookings_document_id_documents"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trip_bookings")),
    )
    op.create_index("ix_trip_bookings_trip_start", "trip_bookings", ["trip_id", "starts_on"])
    op.create_index("ix_trip_bookings_document", "trip_bookings", ["document_id"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_bookings ENABLE ROW LEVEL SECURITY")

    # Plain ADD COLUMN with defaults: no rebuild of `trips` or its children.
    op.add_column(
        "trips",
        sa.Column("reminders", sa.Boolean(), server_default=sa.text("true"), nullable=False),
    )
    op.add_column(
        "trips",
        sa.Column("reminder_time", sa.Time(), server_default=sa.text("'09:00:00'"), nullable=False),
    )
    op.add_column(
        "trips",
        sa.Column(
            "timezone", sa.String(length=64), server_default=sa.text("'UTC'"), nullable=False
        ),
    )

    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.add_column(sa.Column("trip_id", sa.Uuid(), nullable=True))
        batch_op.create_unique_constraint("uq_reminders_trip_id", ["trip_id"])
        batch_op.create_foreign_key(
            "fk_reminders_trip",
            "trips",
            ["trip_id", "workspace_id"],
            ["id", "workspace_id"],
            ondelete="CASCADE",
        )
        batch_op.create_check_constraint(op.f("ck_reminders_one_trip_manager"), TRIP_MANAGER)

    with op.batch_alter_table("record_links", schema=None) as batch_op:
        batch_op.add_column(sa.Column("trip_id", sa.Uuid(), nullable=True))
        batch_op.drop_constraint(op.f("ck_record_links_one_subject"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_record_links_one_subject"), _exactly_one(SUBJECTS_AFTER)
        )
        batch_op.create_foreign_key(
            "fk_record_links_trip",
            "trips",
            ["trip_id", "workspace_id"],
            ["id", "workspace_id"],
            ondelete="CASCADE",
        )
        for item, suffix in ITEMS:
            batch_op.create_unique_constraint(f"uq_record_links_trip_{suffix}", ["trip_id", item])


def downgrade() -> None:
    # Links to trips and trip reminders can't survive without their column; notifications stay.
    op.execute("DELETE FROM record_links WHERE trip_id IS NOT NULL")
    with op.batch_alter_table("record_links", schema=None) as batch_op:
        for _, suffix in ITEMS:
            batch_op.drop_constraint(f"uq_record_links_trip_{suffix}", type_="unique")
        batch_op.drop_constraint("fk_record_links_trip", type_="foreignkey")
        batch_op.drop_constraint(op.f("ck_record_links_one_subject"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_record_links_one_subject"), _exactly_one(SUBJECTS_BEFORE)
        )
        batch_op.drop_column("trip_id")

    op.execute("DELETE FROM reminders WHERE trip_id IS NOT NULL")
    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_reminders_one_trip_manager"), type_="check")
        batch_op.drop_constraint("fk_reminders_trip", type_="foreignkey")
        batch_op.drop_constraint("uq_reminders_trip_id", type_="unique")
        batch_op.drop_column("trip_id")

    with op.batch_alter_table("trips", schema=None) as batch_op:
        batch_op.drop_column("timezone")
        batch_op.drop_column("reminder_time")
        batch_op.drop_column("reminders")

    op.drop_index("ix_trip_bookings_document", table_name="trip_bookings")
    op.drop_index("ix_trip_bookings_trip_start", table_name="trip_bookings")
    op.drop_table("trip_bookings")
