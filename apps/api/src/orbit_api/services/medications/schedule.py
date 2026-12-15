"""Pure medication rules: which doses fall on a day, what state each is in, how long stock lasts,
what the reminder announces next, and adherence over a range. No I/O; times are UTC instants
compared with local slots in the medication's own zone.
"""

from collections.abc import Iterable, Sequence
from datetime import date, datetime, time, timedelta
from zoneinfo import ZoneInfo

from orbit_api.services.medications.models import (
    DayAdherence,
    DaySlot,
    Dose,
    DoseUnit,
    Medication,
    MedicationSummary,
    Slot,
    SlotStatus,
)
from orbit_api.services.reminders.managed import ReminderTarget
from orbit_api.services.reminders.recurrence import Schedule, local_to_utc

_REMINDER_TITLE_MAX = 200
# A weekly schedule always has a dose within a week; one more day covers DST and the zone.
_LOOKAHEAD_DAYS = 8
_UNIT_NAMES: dict[DoseUnit, tuple[str, str]] = {
    "tablet": ("tablet", "tablets"),
    "capsule": ("capsule", "capsules"),
    "ml": ("ml", "ml"),
    "drop": ("drop", "drops"),
    "puff": ("puff", "puffs"),
    "application": ("application", "applications"),
    "injection": ("injection", "injections"),
    "patch": ("patch", "patches"),
    "unit": ("unit", "units"),
}


def local_day(medication: Medication, now: datetime) -> date:
    return now.astimezone(ZoneInfo(medication.timezone)).date()


def slot_at(medication: Medication, slot: Slot) -> datetime:
    """The UTC instant of a scheduled dose."""
    return local_to_utc(slot.day, slot.time, ZoneInfo(medication.timezone))


def is_active(medication: Medication, day: date) -> bool:
    """Whether the medication is being taken on `day`: started, not ended, not archived."""
    if medication.archived_at is not None and day >= local_day(medication, medication.archived_at):
        return False
    if day < medication.start_on:
        return False
    return medication.end_on is None or day <= medication.end_on


def times_on(medication: Medication, day: date) -> tuple[time, ...]:
    """The scheduled dose times on `day`, empty when none fall on it."""
    if medication.kind != "scheduled" or not is_active(medication, day):
        return ()
    if day.weekday() not in medication.weekdays:
        return ()
    return medication.times


def logged_slots(doses: Iterable[Dose]) -> dict[Slot, Dose]:
    return {dose.slot: dose for dose in doses if dose.slot is not None}


def slot_status(medication: Medication, slot: Slot, dose: Dose | None, now: datetime) -> SlotStatus:
    if dose is not None:
        return dose.status
    if slot.day < local_day(medication, now):
        return "missed"
    return "due" if slot_at(medication, slot) <= now else "upcoming"


def day_slots(
    medication: Medication, doses: Sequence[Dose], day: date, now: datetime
) -> list[DaySlot]:
    logged = logged_slots(doses)
    result: list[DaySlot] = []
    for time_of_day in times_on(medication, day):
        slot = Slot(day=day, time=time_of_day)
        dose = logged.get(slot)
        result.append(
            DaySlot(
                medication_id=medication.id,
                slot=slot,
                at=slot_at(medication, slot),
                status=slot_status(medication, slot, dose, now),
                dose=dose,
            )
        )
    return result


def next_slot(medication: Medication, doses: Sequence[Dose], now: datetime) -> Slot | None:
    """The first scheduled dose after `now` that isn't logged yet."""
    logged = logged_slots(doses)
    today = local_day(medication, now)
    for offset in range(-1, _LOOKAHEAD_DAYS):
        day = today + timedelta(days=offset)
        for time_of_day in times_on(medication, day):
            slot = Slot(day=day, time=time_of_day)
            if slot not in logged and slot_at(medication, slot) > now:
                return slot
    return None


def days_left(medication: Medication) -> int | None:
    """Whole days the stock lasts on the schedule: units per week spread over seven days."""
    stock = medication.stock_milli
    if stock is None or medication.kind != "scheduled" or not medication.times:
        return None
    per_week = medication.dose_milli * len(medication.times) * len(medication.weekdays)
    if per_week == 0:
        return None
    return stock * 7 // per_week


def is_low(medication: Medication, left: int | None) -> bool:
    """Low when less than one dose is left, or the supply ends within `refill_days`."""
    stock = medication.stock_milli
    if stock is None:
        return False
    if stock < medication.dose_milli:
        return True
    return left is not None and left <= medication.refill_days


def summarize(medication: Medication, doses: Sequence[Dose], now: datetime) -> MedicationSummary:
    today = local_day(medication, now)
    zone = ZoneInfo(medication.timezone)
    left = days_left(medication)
    slot = next_slot(medication, doses, now)
    return MedicationSummary(
        medication=medication,
        active=is_active(medication, today),
        days_left=left,
        low_stock=is_low(medication, left),
        next_dose_at=slot_at(medication, slot) if slot else None,
        taken_today=sum(
            1
            for dose in doses
            if dose.status == "taken" and dose.taken_at.astimezone(zone).date() == today
        ),
    )


def format_amount(amount_milli: int, unit: DoseUnit) -> str:
    """`1500, tablet` is `1.5 tablets`; `5000, ml` is `5 ml`."""
    whole, rest = divmod(amount_milli, 1000)
    number = str(whole) if rest == 0 else f"{amount_milli / 1000:g}"
    singular, plural = _UNIT_NAMES[unit]
    return f"{number} {singular if amount_milli == 1000 else plural}"


def reminder_target(
    medication: Medication, doses: Sequence[Dose], now: datetime
) -> ReminderTarget | None:
    """What the medication's managed reminder announces next: its next dose not logged yet, or
    `None` for nothing. Without `show_name`, it says only that a dose is due."""
    if not medication.reminders or medication.archived_at is not None:
        return None
    slot = next_slot(medication, doses, now)
    if slot is None:
        return None
    left = days_left(medication)
    low = " Running low: refill soon." if is_low(medication, left) else ""
    clock = slot.time.strftime("%H:%M")
    if medication.show_name:
        name = medication.name
        if medication.strength:
            name = f"{name} {medication.strength}"
        title = f"Take {name}"
        if len(title) > _REMINDER_TITLE_MAX:
            title = title[: _REMINDER_TITLE_MAX - 1].rstrip() + "…"
        detail = format_amount(medication.dose_milli, medication.unit)
        if medication.instructions:
            detail = f"{detail}, {medication.instructions}"
        description = f"{detail}. Due at {clock}.{low}"
    else:
        title = "Time for your medication"
        description = f"A dose is due at {clock}. Open Health to log it.{low}"
    return ReminderTarget(
        schedule=Schedule(start_date=slot.day, time_of_day=slot.time, timezone=medication.timezone),
        title=title,
        description=description[:2000],
    )


def adherence(
    medications: Sequence[Medication],
    doses: Sequence[Dose],
    start: date,
    end: date,
    now: datetime,
) -> list[DayAdherence]:
    """Per day from `start` to `end`: scheduled doses, and how many were taken, skipped, or
    missed. Today's doses still due or ahead count as scheduled only."""
    by_medication: dict[object, list[Dose]] = {}
    for dose in doses:
        by_medication.setdefault(dose.medication_id, []).append(dose)
    result: list[DayAdherence] = []
    day = start
    while day <= end:
        counts: dict[SlotStatus, int] = {}
        scheduled = 0
        for medication in medications:
            for item in day_slots(medication, by_medication.get(medication.id, []), day, now):
                scheduled += 1
                counts[item.status] = counts.get(item.status, 0) + 1
        result.append(
            DayAdherence(
                day=day,
                scheduled=scheduled,
                taken=counts.get("taken", 0),
                skipped=counts.get("skipped", 0),
                missed=counts.get("missed", 0),
            )
        )
        day += timedelta(days=1)
    return result
