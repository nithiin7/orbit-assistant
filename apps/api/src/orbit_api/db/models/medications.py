"""Medications in Health: a person's medicines, their dose times, and the doses they log.

Personal, like health records: every row carries the owning `user_id` as well as its
`workspace_id`, and the child tables' composite foreign keys keep them with their medication's
owner and workspace. Amounts are thousandths of the medication's unit (`_milli`).
"""

import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now

# The most one amount records: 100,000 units, in thousandths.
MAX_AMOUNT_MILLI = 100_000_000
UNITS = ("tablet", "capsule", "ml", "drop", "puff", "application", "injection", "patch", "unit")


def _medication_fk() -> ForeignKeyConstraint:
    """A child row stays with its medication's workspace and owner, and goes when it does."""
    return ForeignKeyConstraint(
        ["medication_id", "workspace_id", "user_id"],
        ["medications.id", "medications.workspace_id", "medications.user_id"],
        ondelete="CASCADE",
    )


class MedicationModel(Base):
    """A medication one person takes. Deleting it deletes its times, doses, and managed
    reminder."""

    __tablename__ = "medications"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 120", name="name_length"),
        CheckConstraint("length(strength) <= 60", name="strength_length"),
        CheckConstraint(f"unit IN {UNITS!r}", name="unit"),
        CheckConstraint(f"dose_milli BETWEEN 1 AND {MAX_AMOUNT_MILLI}", name="dose_range"),
        CheckConstraint("length(instructions) <= 500", name="instructions_length"),
        CheckConstraint("length(notes) <= 2000", name="notes_length"),
        CheckConstraint("kind IN ('scheduled', 'as_needed')", name="kind"),
        # Monday is bit 0; scheduled medications take at least one day, as-needed ones none.
        CheckConstraint(
            "(kind = 'scheduled' AND weekdays BETWEEN 1 AND 127)"
            " OR (kind = 'as_needed' AND weekdays = 0)",
            name="weekdays",
        ),
        CheckConstraint(
            "max_per_day IS NULL OR (kind = 'as_needed' AND max_per_day BETWEEN 1 AND 24)",
            name="max_per_day",
        ),
        CheckConstraint("end_on IS NULL OR end_on >= start_on", name="dates"),
        CheckConstraint(
            f"stock_milli IS NULL OR stock_milli BETWEEN 0 AND {MAX_AMOUNT_MILLI}",
            name="stock_range",
        ),
        CheckConstraint("refill_days BETWEEN 0 AND 90", name="refill_days_range"),
        CheckConstraint("length(timezone) BETWEEN 1 AND 64", name="timezone_length"),
        # Targets of the child tables' and the reminder's composite foreign keys.
        UniqueConstraint("id", "workspace_id", name="uq_medications_id_workspace"),
        UniqueConstraint("id", "workspace_id", "user_id", name="uq_medications_id_owner"),
        Index("ix_medications_owner", "workspace_id", "user_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(120))
    strength: Mapped[str] = mapped_column(String(60))
    unit: Mapped[str] = mapped_column(String(16))
    dose_milli: Mapped[int] = mapped_column(BigInteger)
    instructions: Mapped[str] = mapped_column(Text)
    notes: Mapped[str] = mapped_column(Text)
    kind: Mapped[str] = mapped_column(String(16))
    weekdays: Mapped[int] = mapped_column(SmallInteger)
    max_per_day: Mapped[int | None] = mapped_column(SmallInteger)
    start_on: Mapped[date] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    stock_milli: Mapped[int | None] = mapped_column(BigInteger)
    refill_days: Mapped[int] = mapped_column(SmallInteger)
    reminders: Mapped[bool] = mapped_column(Boolean)
    show_name: Mapped[bool] = mapped_column(Boolean)
    timezone: Mapped[str] = mapped_column(String(64))
    # Stopped: hidden, with no reminders; its doses stay in the history.
    archived_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class MedicationTimeModel(Base):
    """A local time a scheduled medication is taken at, on each of its weekdays."""

    __tablename__ = "medication_times"
    __table_args__ = (
        _medication_fk(),
        UniqueConstraint("medication_id", "time_of_day", name="uq_medication_times_time"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    medication_id: Mapped[uuid.UUID]
    time_of_day: Mapped[time] = mapped_column(Time)


class MedicationDoseModel(Base):
    """A dose taken or skipped. A scheduled dose records its slot (day and time), at most one
    log per slot; an as-needed or extra dose has none. Missed doses are never stored."""

    __tablename__ = "medication_doses"
    __table_args__ = (
        _medication_fk(),
        CheckConstraint("status IN ('taken', 'skipped')", name="status"),
        CheckConstraint("(scheduled_on IS NULL) = (scheduled_time IS NULL)", name="slot_complete"),
        CheckConstraint(
            "(status = 'skipped' AND amount_milli = 0 AND scheduled_on IS NOT NULL)"
            f" OR (status = 'taken' AND amount_milli BETWEEN 1 AND {MAX_AMOUNT_MILLI})",
            name="amount",
        ),
        CheckConstraint("length(note) <= 500", name="note_length"),
        UniqueConstraint(
            "medication_id", "scheduled_on", "scheduled_time", name="uq_medication_doses_slot"
        ),
        Index("ix_medication_doses_medication_taken", "medication_id", "taken_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    medication_id: Mapped[uuid.UUID]
    status: Mapped[str] = mapped_column(String(8))
    scheduled_on: Mapped[date | None] = mapped_column(Date)
    scheduled_time: Mapped[time | None] = mapped_column(Time)
    taken_at: Mapped[datetime] = mapped_column(UTCDateTime)
    amount_milli: Mapped[int] = mapped_column(BigInteger)
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
