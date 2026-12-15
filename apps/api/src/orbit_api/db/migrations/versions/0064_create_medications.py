"""Medications in Health: a person's medicines, their dose times, the doses they log, and each
medication's managed reminder.

- `medications`, `medication_times`, and `medication_doses` (new, RLS on PostgreSQL), personal
  like health records: each row carries `user_id` as well as `workspace_id`.
- `reminders` gains an optional, unique link to a medication, whose managed reminder announces
  its next dose. On SQLite this rebuilds `reminders` in batch mode (copy, drop, rename);
  migrations run with foreign keys off, so no occurrence or notification rows are lost.

Revision ID: 0064
Revises: 0063
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.schema import SchemaItem

revision: str = "0064"
down_revision: str | None = "0063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("medications", "medication_times", "medication_doses")
_MAX_AMOUNT_MILLI = 100_000_000
_UNITS = "'tablet', 'capsule', 'ml', 'drop', 'puff', 'application', 'injection', 'patch', 'unit'"

MEDICATION_MANAGER = (
    "medication_id IS NULL OR (finance_loan_id IS NULL AND finance_recurring_payment_id IS NULL"
    " AND finance_deposit_id IS NULL AND calendar_event_alert_id IS NULL"
    " AND habit_reminder_id IS NULL AND document_id IS NULL AND person_id IS NULL"
    " AND vehicle_id IS NULL AND trip_id IS NULL)"
)


def _owned(table: str) -> list[SchemaItem]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f(f"fk_{table}_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f(f"fk_{table}_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
    ]


def _child(table: str) -> list[SchemaItem]:
    return [
        *_owned(table),
        sa.Column("medication_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["medication_id", "workspace_id", "user_id"],
            ["medications.id", "medications.workspace_id", "medications.user_id"],
            name=op.f(f"fk_{table}_medication_id_medications"),
            ondelete="CASCADE",
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "medications",
        *_owned("medications"),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("strength", sa.String(length=60), nullable=False),
        sa.Column("unit", sa.String(length=16), nullable=False),
        sa.Column("dose_milli", sa.BigInteger(), nullable=False),
        sa.Column("instructions", sa.Text(), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("weekdays", sa.SmallInteger(), nullable=False),
        sa.Column("max_per_day", sa.SmallInteger(), nullable=True),
        sa.Column("start_on", sa.Date(), nullable=False),
        sa.Column("end_on", sa.Date(), nullable=True),
        sa.Column("stock_milli", sa.BigInteger(), nullable=True),
        sa.Column("refill_days", sa.SmallInteger(), nullable=False),
        sa.Column("reminders", sa.Boolean(), nullable=False),
        sa.Column("show_name", sa.Boolean(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(name) BETWEEN 1 AND 120", name=op.f("ck_medications_name_length")
        ),
        sa.CheckConstraint("length(strength) <= 60", name=op.f("ck_medications_strength_length")),
        sa.CheckConstraint(f"unit IN ({_UNITS})", name=op.f("ck_medications_unit")),
        sa.CheckConstraint(
            f"dose_milli BETWEEN 1 AND {_MAX_AMOUNT_MILLI}", name=op.f("ck_medications_dose_range")
        ),
        sa.CheckConstraint(
            "length(instructions) <= 500", name=op.f("ck_medications_instructions_length")
        ),
        sa.CheckConstraint("length(notes) <= 2000", name=op.f("ck_medications_notes_length")),
        sa.CheckConstraint("kind IN ('scheduled', 'as_needed')", name=op.f("ck_medications_kind")),
        sa.CheckConstraint(
            "(kind = 'scheduled' AND weekdays BETWEEN 1 AND 127)"
            " OR (kind = 'as_needed' AND weekdays = 0)",
            name=op.f("ck_medications_weekdays"),
        ),
        sa.CheckConstraint(
            "max_per_day IS NULL OR (kind = 'as_needed' AND max_per_day BETWEEN 1 AND 24)",
            name=op.f("ck_medications_max_per_day"),
        ),
        sa.CheckConstraint(
            "end_on IS NULL OR end_on >= start_on", name=op.f("ck_medications_dates")
        ),
        sa.CheckConstraint(
            f"stock_milli IS NULL OR stock_milli BETWEEN 0 AND {_MAX_AMOUNT_MILLI}",
            name=op.f("ck_medications_stock_range"),
        ),
        sa.CheckConstraint(
            "refill_days BETWEEN 0 AND 90", name=op.f("ck_medications_refill_days_range")
        ),
        sa.CheckConstraint(
            "length(timezone) BETWEEN 1 AND 64", name=op.f("ck_medications_timezone_length")
        ),
        sa.UniqueConstraint("id", "workspace_id", name="uq_medications_id_workspace"),
        sa.UniqueConstraint("id", "workspace_id", "user_id", name="uq_medications_id_owner"),
    )
    op.create_index("ix_medications_owner", "medications", ["workspace_id", "user_id"])

    op.create_table(
        "medication_times",
        *_child("medication_times"),
        sa.Column("time_of_day", sa.Time(), nullable=False),
        sa.UniqueConstraint("medication_id", "time_of_day", name="uq_medication_times_time"),
    )

    op.create_table(
        "medication_doses",
        *_child("medication_doses"),
        sa.Column("status", sa.String(length=8), nullable=False),
        sa.Column("scheduled_on", sa.Date(), nullable=True),
        sa.Column("scheduled_time", sa.Time(), nullable=True),
        sa.Column("taken_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("amount_milli", sa.BigInteger(), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('taken', 'skipped')", name=op.f("ck_medication_doses_status")
        ),
        sa.CheckConstraint(
            "(scheduled_on IS NULL) = (scheduled_time IS NULL)",
            name=op.f("ck_medication_doses_slot_complete"),
        ),
        sa.CheckConstraint(
            "(status = 'skipped' AND amount_milli = 0 AND scheduled_on IS NOT NULL)"
            f" OR (status = 'taken' AND amount_milli BETWEEN 1 AND {_MAX_AMOUNT_MILLI})",
            name=op.f("ck_medication_doses_amount"),
        ),
        sa.CheckConstraint("length(note) <= 500", name=op.f("ck_medication_doses_note_length")),
        sa.UniqueConstraint(
            "medication_id", "scheduled_on", "scheduled_time", name="uq_medication_doses_slot"
        ),
    )
    op.create_index(
        "ix_medication_doses_medication_taken", "medication_doses", ["medication_id", "taken_at"]
    )

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.add_column(sa.Column("medication_id", sa.Uuid(), nullable=True))
        batch_op.create_unique_constraint("uq_reminders_medication_id", ["medication_id"])
        batch_op.create_foreign_key(
            "fk_reminders_medication",
            "medications",
            ["medication_id", "workspace_id"],
            ["id", "workspace_id"],
            ondelete="CASCADE",
        )
        batch_op.create_check_constraint(
            op.f("ck_reminders_one_medication_manager"), MEDICATION_MANAGER
        )


def downgrade() -> None:
    # Medication reminders can't survive without their column; notifications stay.
    op.execute("DELETE FROM reminders WHERE medication_id IS NOT NULL")
    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_reminders_one_medication_manager"), type_="check")
        batch_op.drop_constraint("fk_reminders_medication", type_="foreignkey")
        batch_op.drop_constraint("uq_reminders_medication_id", type_="unique")
        batch_op.drop_column("medication_id")
    op.drop_index("ix_medication_doses_medication_taken", table_name="medication_doses")
    op.drop_table("medication_doses")
    op.drop_table("medication_times")
    op.drop_index("ix_medications_owner", table_name="medications")
    op.drop_table("medications")
