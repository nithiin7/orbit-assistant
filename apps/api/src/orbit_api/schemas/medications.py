"""Medication models: medications, their dose times, the doses logged, a day's plan, and the
adherence history."""

import uuid
from datetime import date, datetime, time
from typing import Annotated, Any, ClassVar, Self

from pydantic import (
    AfterValidator,
    AwareDatetime,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.common import TimeZoneName, multi_line, single_line
from orbit_api.services.medications.models import (
    DEFAULT_REFILL_DAYS,
    MAX_AMOUNT_MILLI,
    MAX_DOSE_NOTE_LENGTH,
    MAX_INSTRUCTIONS_LENGTH,
    MAX_NAME_LENGTH,
    MAX_NOTES_LENGTH,
    MAX_PER_DAY,
    MAX_REFILL_DAYS,
    MAX_STRENGTH_LENGTH,
    MAX_TIMES,
    DayAdherence,
    DayPlan,
    DaySlot,
    Dose,
    DoseDraft,
    DoseStatus,
    DoseUnit,
    History,
    Medication,
    MedicationChanges,
    MedicationDraft,
    MedicationKind,
    MedicationSummary,
    Slot,
    SlotStatus,
)
from orbit_api.services.reminders.recurrence import WEEKDAYS, Weekday

# For fields named `date`, which would shadow the type inside their class.
Day = date


def _minute(value: time) -> time:
    """Dose times are kept to the minute, without a zone."""
    if value.tzinfo is not None:
        raise ValueError("use a local time without a UTC offset")
    return value.replace(second=0, microsecond=0)


Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_LENGTH),
    AfterValidator(single_line),
]
Strength = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_STRENGTH_LENGTH),
    AfterValidator(single_line),
]
Instructions = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_INSTRUCTIONS_LENGTH),
    AfterValidator(single_line),
]
Notes = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_NOTES_LENGTH),
    AfterValidator(multi_line),
]
DoseNote = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_DOSE_NOTE_LENGTH),
    AfterValidator(multi_line),
]
Amount = Annotated[
    int,
    Field(gt=0, le=MAX_AMOUNT_MILLI, description="Thousandths of the unit: 1.5 tablets is 1500."),
]
Stock = Annotated[
    int, Field(ge=0, le=MAX_AMOUNT_MILLI, description="Units left, in thousandths of the unit.")
]
DoseTime = Annotated[time, AfterValidator(_minute)]
Times = Annotated[list[DoseTime], Field(max_length=MAX_TIMES)]
MaxPerDay = Annotated[int, Field(ge=1, le=MAX_PER_DAY)]
RefillDays = Annotated[
    int,
    Field(
        ge=0,
        le=MAX_REFILL_DAYS,
        description="Flag low stock when this many days of supply are left.",
    ),
]


def _weekday_numbers(weekdays: list[Weekday]) -> frozenset[int]:
    return frozenset(WEEKDAYS.index(day) for day in weekdays)


def _weekday_names(weekdays: frozenset[int]) -> list[Weekday]:
    return [WEEKDAYS[day] for day in sorted(weekdays)]


class _Update(BaseModel):
    """A partial update: omitted fields keep their values, and only the fields named in
    `NULLABLE` may be null, which clears them."""

    model_config = ConfigDict(extra="forbid")

    NULLABLE: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        for name in self.model_fields_set - self.NULLABLE:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self

    def _provided(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in self.model_fields_set}


# Medications


class MedicationListParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    archived: bool = Field(default=False, description="List stopped medications instead.")


class CreateMedicationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    strength: Strength = Field(default="", description="Free text such as `500 mg`.")
    unit: DoseUnit = "tablet"
    dose_milli: Amount = Field(default=1000, description="One dose: 1 tablet is 1000.")
    instructions: Instructions = Field(default="", description="Such as `after food`.")
    notes: Notes = ""
    kind: MedicationKind = Field(
        default="scheduled",
        description="`scheduled` at set times on chosen days, or `as_needed`.",
    )
    times: Times = Field(default_factory=list[DoseTime], description="Scheduled only.")
    weekdays: list[Weekday] | None = Field(
        default=None,
        description="Scheduled only; every day if omitted. Must be omitted or empty when "
        "taken as needed.",
    )
    max_per_day: MaxPerDay | None = Field(
        default=None, description="As needed only: a guide shown when logging, never enforced."
    )
    start_on: date | None = Field(default=None, description="Today if omitted.")
    end_on: date | None = Field(default=None, description="The last day, for a course.")
    stock_milli: Stock | None = Field(default=None, description="Null to not track stock.")
    refill_days: RefillDays = DEFAULT_REFILL_DAYS
    reminders: bool = Field(default=True, description="Remind at each scheduled dose.")
    show_name: bool = Field(
        default=False,
        description="Name the medication in reminders; otherwise they say only that a dose is due.",
    )
    timezone: TimeZoneName | None = Field(
        default=None, description="The zone the times are in; the user's zone if omitted."
    )

    def to_draft(self, default_timezone: str | None, today: date) -> MedicationDraft:
        if self.weekdays is None:
            weekdays = frozenset(range(7)) if self.kind == "scheduled" else frozenset[int]()
        else:
            weekdays = _weekday_numbers(self.weekdays)
        return MedicationDraft(
            name=self.name,
            strength=self.strength,
            unit=self.unit,
            dose_milli=self.dose_milli,
            instructions=self.instructions,
            notes=self.notes,
            kind=self.kind,
            times=tuple(self.times),
            weekdays=weekdays,
            max_per_day=self.max_per_day,
            start_on=self.start_on or today,
            end_on=self.end_on,
            stock_milli=self.stock_milli,
            refill_days=self.refill_days,
            reminders=self.reminders,
            show_name=self.show_name,
            timezone=self.timezone or default_timezone or "UTC",
        )


class UpdateMedicationRequest(_Update):
    """Change some fields. `archived: true` stops the medication: it's hidden and its reminder
    stops, and its doses stay in the history."""

    NULLABLE = frozenset({"max_per_day", "end_on", "stock_milli"})

    name: Name | None = None
    strength: Strength | None = None
    unit: DoseUnit | None = None
    dose_milli: Amount | None = None
    instructions: Instructions | None = None
    notes: Notes | None = None
    kind: MedicationKind | None = None
    times: Times | None = None
    weekdays: list[Weekday] | None = None
    max_per_day: MaxPerDay | None = None
    start_on: date | None = None
    end_on: date | None = None
    stock_milli: Stock | None = None
    refill_days: RefillDays | None = None
    reminders: bool | None = None
    show_name: bool | None = None
    timezone: TimeZoneName | None = None
    archived: bool | None = None

    def to_changes(self) -> MedicationChanges:
        provided = self._provided()
        if "times" in provided:
            provided["times"] = tuple(provided["times"])
        if "weekdays" in provided:
            provided["weekdays"] = _weekday_numbers(provided["weekdays"])
        return MedicationChanges(**provided)


class RefillMedicationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    amount_milli: Amount = Field(description="Units added, in thousandths: 30 tablets is 30000.")


class MedicationResponse(BaseModel):
    id: uuid.UUID
    name: str
    strength: str = Field(description="Empty when not given.")
    unit: DoseUnit
    dose_milli: int
    instructions: str
    notes: str
    kind: MedicationKind
    times: list[time] = Field(description="Local times, sorted; empty when taken as needed.")
    weekdays: list[Weekday] = Field(description="Empty when taken as needed.")
    max_per_day: int | None
    start_on: date
    end_on: date | None
    stock_milli: int | None = Field(description="Null when stock isn't tracked.")
    refill_days: int
    reminders: bool
    show_name: bool
    timezone: str
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, medication: Medication) -> "MedicationResponse":
        return cls(
            id=medication.id,
            name=medication.name,
            strength=medication.strength,
            unit=medication.unit,
            dose_milli=medication.dose_milli,
            instructions=medication.instructions,
            notes=medication.notes,
            kind=medication.kind,
            times=list(medication.times),
            weekdays=_weekday_names(medication.weekdays),
            max_per_day=medication.max_per_day,
            start_on=medication.start_on,
            end_on=medication.end_on,
            stock_milli=medication.stock_milli,
            refill_days=medication.refill_days,
            reminders=medication.reminders,
            show_name=medication.show_name,
            timezone=medication.timezone,
            archived_at=medication.archived_at,
            created_at=medication.created_at,
            updated_at=medication.updated_at,
        )


class MedicationSummaryResponse(BaseModel):
    medication: MedicationResponse
    active: bool = Field(description="Started, not past its end date, and not stopped.")
    days_left: int | None = Field(
        description="Whole days the stock lasts on the schedule; null without stock or when "
        "taken as needed."
    )
    low_stock: bool = Field(
        description="Less than one dose left, or at most `refill_days` of supply."
    )
    next_dose_at: datetime | None = Field(description="The next scheduled dose not logged yet.")
    taken_today: int = Field(description="Doses taken today in the medication's zone.")

    @classmethod
    def of(cls, summary: MedicationSummary) -> "MedicationSummaryResponse":
        return cls(
            medication=MedicationResponse.of(summary.medication),
            active=summary.active,
            days_left=summary.days_left,
            low_stock=summary.low_stock,
            next_dose_at=summary.next_dose_at,
            taken_today=summary.taken_today,
        )


class MedicationsResponse(BaseModel):
    medications: list[MedicationSummaryResponse]


# Doses


class LogMedicationDoseRequest(BaseModel):
    """A scheduled dose names its slot (`scheduled_on` and `scheduled_time`); logging the same
    slot again replaces the earlier log. Without a slot it's an as-needed or extra dose."""

    model_config = ConfigDict(extra="forbid")

    status: DoseStatus = "taken"
    scheduled_on: date | None = None
    scheduled_time: DoseTime | None = None
    taken_at: AwareDatetime | None = Field(default=None, description="Now if omitted.")
    amount_milli: Amount | None = Field(
        default=None, description="One dose if omitted; ignored when skipped."
    )
    note: DoseNote = ""

    @model_validator(mode="after")
    def _check_slot(self) -> Self:
        if (self.scheduled_on is None) != (self.scheduled_time is None):
            raise ValueError("give both scheduled_on and scheduled_time, or neither")
        return self

    def to_draft(self) -> DoseDraft:
        slot = None
        if self.scheduled_on is not None and self.scheduled_time is not None:
            slot = Slot(day=self.scheduled_on, time=self.scheduled_time)
        return DoseDraft(
            status=self.status,
            slot=slot,
            taken_at=self.taken_at,
            amount_milli=self.amount_milli,
            note=self.note,
        )


class MedicationDoseResponse(BaseModel):
    id: uuid.UUID
    medication_id: uuid.UUID
    status: DoseStatus
    scheduled_on: date | None = Field(description="Null for an as-needed or extra dose.")
    scheduled_time: time | None
    taken_at: datetime
    amount_milli: int = Field(description="0 when skipped.")
    note: str
    created_at: datetime

    @classmethod
    def of(cls, dose: Dose) -> "MedicationDoseResponse":
        return cls(
            id=dose.id,
            medication_id=dose.medication_id,
            status=dose.status,
            scheduled_on=dose.slot.day if dose.slot else None,
            scheduled_time=dose.slot.time if dose.slot else None,
            taken_at=dose.taken_at,
            amount_milli=dose.amount_milli,
            note=dose.note,
            created_at=dose.created_at,
        )


# A day and the history


class MedicationDayParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    date: Day | None = Field(default=None, description="Today in the user's zone if omitted.")


class MedicationHistoryParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start: date
    end: date = Field(description="Inclusive; at most 366 days after `start`.")


class MedicationSlotResponse(BaseModel):
    medication_id: uuid.UUID
    scheduled_on: date
    scheduled_time: time
    at: datetime = Field(description="The dose's time in UTC.")
    status: SlotStatus = Field(
        description="`taken` or `skipped` when logged; otherwise `due` once its time passed "
        "today, `missed` once its day ended, or `upcoming`."
    )
    dose: MedicationDoseResponse | None

    @classmethod
    def of(cls, item: DaySlot) -> "MedicationSlotResponse":
        return cls(
            medication_id=item.medication_id,
            scheduled_on=item.slot.day,
            scheduled_time=item.slot.time,
            at=item.at,
            status=item.status,
            dose=MedicationDoseResponse.of(item.dose) if item.dose else None,
        )


class MedicationAsNeededResponse(BaseModel):
    summary: MedicationSummaryResponse
    doses: list[MedicationDoseResponse] = Field(description="Doses taken that day.")


class MedicationDayResponse(BaseModel):
    date: Day
    slots: list[MedicationSlotResponse] = Field(description="Scheduled doses, by time.")
    as_needed: list[MedicationAsNeededResponse]
    extra_doses: list[MedicationDoseResponse] = Field(
        description="Doses of scheduled medications taken off their schedule that day, by time."
    )

    @classmethod
    def of(cls, plan: DayPlan) -> "MedicationDayResponse":
        return cls(
            date=plan.day,
            slots=[MedicationSlotResponse.of(item) for item in plan.slots],
            as_needed=[
                MedicationAsNeededResponse(
                    summary=MedicationSummaryResponse.of(summary),
                    doses=[MedicationDoseResponse.of(dose) for dose in doses],
                )
                for summary, doses in plan.as_needed
            ],
            extra_doses=[MedicationDoseResponse.of(dose) for dose in plan.extras],
        )


class MedicationAdherenceDay(BaseModel):
    date: Day
    scheduled: int
    taken: int
    skipped: int
    missed: int

    @classmethod
    def of(cls, day: DayAdherence) -> "MedicationAdherenceDay":
        return cls(
            date=day.day,
            scheduled=day.scheduled,
            taken=day.taken,
            skipped=day.skipped,
            missed=day.missed,
        )


class MedicationHistoryResponse(BaseModel):
    days: list[MedicationAdherenceDay] = Field(
        description="Scheduled doses per day and how many were taken, skipped, or missed; "
        "today's doses still due or ahead count as scheduled only."
    )
    doses: list[MedicationDoseResponse] = Field(description="Every dose logged in the range.")

    @classmethod
    def of(cls, history: History) -> "MedicationHistoryResponse":
        return cls(
            days=[MedicationAdherenceDay.of(day) for day in history.days],
            doses=[MedicationDoseResponse.of(dose) for dose in history.doses],
        )
