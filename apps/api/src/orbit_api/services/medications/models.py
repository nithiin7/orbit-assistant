"""Medication types: a person's medications, their dose times, and the doses they log."""

import uuid
from dataclasses import dataclass, field
from datetime import date, datetime, time
from typing import Literal

from orbit_api.utils.changes import UNSET, Change

# What one dose is counted in; stock uses the same unit.
DoseUnit = Literal[
    "tablet", "capsule", "ml", "drop", "puff", "application", "injection", "patch", "unit"
]
# `scheduled`: taken at set times on chosen weekdays. `as_needed`: logged when taken.
MedicationKind = Literal["scheduled", "as_needed"]
DoseStatus = Literal["taken", "skipped"]
# A scheduled dose on a day: logged (`taken`, `skipped`), its time passed today without a log
# (`due`), its day ended without a log (`missed`), or still ahead (`upcoming`).
SlotStatus = Literal["taken", "skipped", "due", "missed", "upcoming"]

MAX_NAME_LENGTH = 120
MAX_STRENGTH_LENGTH = 60
MAX_INSTRUCTIONS_LENGTH = 500
MAX_NOTES_LENGTH = 2000
MAX_DOSE_NOTE_LENGTH = 500
MAX_TIMES = 8
MAX_PER_DAY = 24
# Thousandths of a unit: 1.5 tablets is 1500. Up to 100,000 units.
MAX_AMOUNT_MILLI = 100_000_000
MAX_REFILL_DAYS = 90
DEFAULT_REFILL_DAYS = 7
# The longest range the history covers at once.
MAX_HISTORY_DAYS = 366


@dataclass(frozen=True, slots=True)
class Owner:
    """Whose medications these are: one person in one workspace. Every query filters by both."""

    workspace_id: uuid.UUID
    user_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class Medication:
    id: uuid.UUID
    owner: Owner
    name: str
    # Free text such as `500 mg`; empty when not given.
    strength: str
    unit: DoseUnit
    # One dose, in thousandths of `unit`.
    dose_milli: int
    instructions: str
    notes: str
    kind: MedicationKind
    # Scheduled only: the local times, sorted, and the weekdays (`date.weekday()`, Monday 0).
    times: tuple[time, ...]
    weekdays: frozenset[int]
    # As-needed only: the most doses to take in a day, shown as a guide; never enforced.
    max_per_day: int | None
    start_on: date
    end_on: date | None
    # Units left, in thousandths; `None` when stock isn't tracked.
    stock_milli: int | None
    # Low stock is flagged this many days of supply before running out.
    refill_days: int
    reminders: bool
    # Whether reminders name the medication; otherwise they say only that a dose is due.
    show_name: bool
    timezone: str
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class MedicationDraft:
    name: str
    strength: str
    unit: DoseUnit
    dose_milli: int
    instructions: str
    notes: str
    kind: MedicationKind
    times: tuple[time, ...]
    weekdays: frozenset[int]
    max_per_day: int | None
    start_on: date
    end_on: date | None
    stock_milli: int | None
    refill_days: int
    reminders: bool
    show_name: bool
    timezone: str


@dataclass(frozen=True, slots=True)
class MedicationChanges:
    name: Change[str] = UNSET
    strength: Change[str] = UNSET
    unit: Change[DoseUnit] = UNSET
    dose_milli: Change[int] = UNSET
    instructions: Change[str] = UNSET
    notes: Change[str] = UNSET
    kind: Change[MedicationKind] = UNSET
    times: Change[tuple[time, ...]] = UNSET
    weekdays: Change[frozenset[int]] = UNSET
    max_per_day: Change[int | None] = UNSET
    start_on: Change[date] = UNSET
    end_on: Change[date | None] = UNSET
    stock_milli: Change[int | None] = UNSET
    refill_days: Change[int] = UNSET
    reminders: Change[bool] = UNSET
    show_name: Change[bool] = UNSET
    timezone: Change[str] = UNSET
    archived: Change[bool] = UNSET


@dataclass(frozen=True, slots=True)
class Slot:
    """One scheduled dose: a local day and time."""

    day: date
    time: time


@dataclass(frozen=True, slots=True)
class Dose:
    id: uuid.UUID
    owner: Owner
    medication_id: uuid.UUID
    status: DoseStatus
    # The scheduled dose this answers; `None` for an as-needed or extra dose.
    slot: Slot | None
    # When it was taken or skipped.
    taken_at: datetime
    # Thousandths of the medication's unit; 0 when skipped.
    amount_milli: int
    note: str
    created_at: datetime


@dataclass(frozen=True, slots=True)
class DoseDraft:
    status: DoseStatus
    slot: Slot | None
    # Now when `None`.
    taken_at: datetime | None
    # The medication's dose when `None`.
    amount_milli: int | None
    note: str


@dataclass(frozen=True, slots=True)
class MedicationSummary:
    medication: Medication
    # Not archived, started, and not past its end date, in its own zone.
    active: bool
    # Whole days the stock lasts on the schedule; `None` when unknown (no stock, as needed).
    days_left: int | None
    low_stock: bool
    # The next scheduled dose not logged yet, in UTC.
    next_dose_at: datetime | None
    # Doses taken today in the medication's zone.
    taken_today: int


@dataclass(frozen=True, slots=True)
class DaySlot:
    medication_id: uuid.UUID
    slot: Slot
    at: datetime
    status: SlotStatus
    dose: Dose | None


@dataclass(frozen=True, slots=True)
class DayPlan:
    """A day's scheduled doses, by time, and each as-needed medication's doses that day."""

    day: date
    slots: list[DaySlot]
    as_needed: list[tuple[MedicationSummary, list[Dose]]]
    # Doses of scheduled medications taken off their schedule that day, by time.
    extras: list[Dose] = field(default_factory=list[Dose])


@dataclass(frozen=True, slots=True)
class DayAdherence:
    day: date
    scheduled: int
    taken: int
    skipped: int
    missed: int


@dataclass(frozen=True, slots=True)
class History:
    days: list[DayAdherence]
    doses: list[Dose]


class MedicationNotFoundError(Exception):
    pass


class DoseNotFoundError(Exception):
    pass


class MedicationError(Exception):
    """A value or combination of values the service refuses (422)."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message
