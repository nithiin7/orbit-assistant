"""Medications: a person's medicines, when to take them, and the doses they log.

- Personal, like health records: every method takes an `Owner` (workspace and user) that the
  caller has already authorized, and the store filters every query by both.
- A scheduled medication has local dose times on chosen weekdays between its start and optional
  end date; an as-needed one is logged when taken. Missed doses are never stored: a scheduled
  dose whose day ended without a log is missed when read.
- Each medication owns at most one managed reminder ("Managed in Health"), pointed at its next
  dose not logged yet in the same transaction as every change, and moved on by
  `after_delivery` once it fires. Without `show_name` the reminder says only that a dose is due.
- Stock, when tracked, goes down by each dose taken and back up when that dose is deleted or
  changed to skipped; it never goes below zero. Nothing here gives medical advice.
"""

import uuid
from collections.abc import Callable, Sequence
from dataclasses import fields, replace
from datetime import date, datetime, timedelta
from typing import Any, Protocol

from orbit_api.services.medications.models import (
    MAX_HISTORY_DAYS,
    DayPlan,
    Dose,
    DoseDraft,
    DoseNotFoundError,
    History,
    Medication,
    MedicationChanges,
    MedicationDraft,
    MedicationError,
    MedicationNotFoundError,
    MedicationSummary,
    Owner,
)
from orbit_api.services.medications.schedule import (
    adherence,
    day_slots,
    local_day,
    reminder_target,
    summarize,
    times_on,
)
from orbit_api.services.reminders.managed import ReminderStore, point_reminder
from orbit_api.services.reminders.models import CommitmentLink, Reminder
from orbit_api.services.reminders.service import OccurrenceScheduler
from orbit_api.services.transactions import Transaction
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now

# A dose can be logged a little ahead of the clock (a phone slightly fast), not further.
_FUTURE_GRACE = timedelta(minutes=5)


class MedicationStore(Protocol):
    async def medications(self, owner: Owner, *, archived: bool) -> list[Medication]:
        """The owner's medications by name: archived ones only when `archived` is true,
        otherwise only the others."""
        ...

    async def medication(self, owner: Owner, medication_id: uuid.UUID) -> Medication | None: ...

    async def owner_of(self, workspace_id: uuid.UUID, medication_id: uuid.UUID) -> Owner | None:
        """Whose medication this is, for the reminder worker, which has no signed-in user."""
        ...

    async def add_medication(self, medication: Medication) -> None: ...

    async def save_medication(self, medication: Medication) -> None:
        """Save the fields and replace the dose times."""
        ...

    async def delete_medication(self, owner: Owner, medication_id: uuid.UUID) -> bool: ...

    async def doses(
        self,
        owner: Owner,
        medication_ids: Sequence[uuid.UUID],
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        days: tuple[date, date] | None = None,
    ) -> list[Dose]:
        """Doses of these medications, oldest first: taken within [`start`, `end`) or, when
        `days` is given, also any whose scheduled day falls within it (inclusive)."""
        ...

    async def put_dose(self, dose: Dose) -> None:
        """Insert the dose, or update it when it's already this owner's."""
        ...

    async def delete_dose(
        self, owner: Owner, medication_id: uuid.UUID, dose_id: uuid.UUID
    ) -> bool: ...


def _apply(medication: Medication, changes: MedicationChanges) -> Medication:
    updates: dict[str, Any] = {
        field.name: getattr(changes, field.name)
        for field in fields(changes)
        if field.name != "archived" and getattr(changes, field.name) is not UNSET
    }
    return replace(medication, **updates)


def _check(medication: Medication | MedicationDraft) -> None:
    if medication.end_on is not None and medication.end_on < medication.start_on:
        raise MedicationError("The end date can't be before the start date.")
    if medication.kind == "scheduled":
        if not medication.times:
            raise MedicationError("Add at least one time to take it.")
        if not medication.weekdays:
            raise MedicationError("Choose at least one day to take it.")
        if medication.max_per_day is not None:
            raise MedicationError("A daily limit is only for medications taken as needed.")
    elif medication.times or medication.weekdays:
        raise MedicationError("Medications taken as needed have no set times.")


# Doses within this window of now count towards the next reminder and today's totals.
def _recent(now: datetime) -> tuple[datetime, datetime]:
    return now - timedelta(days=2), now + timedelta(days=2)


class MedicationReminders:
    """Keeps each medication's managed reminder pointed at its next dose not logged yet."""

    def __init__(
        self,
        store: MedicationStore,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        clock: Callable[[], datetime],
    ) -> None:
        self._store = store
        self._reminders = reminders
        self._occurrences = occurrences
        self._clock = clock

    async def sync(self, medication: Medication, doses: Sequence[Dose]) -> None:
        now = self._clock()
        await point_reminder(
            self._reminders,
            self._occurrences,
            medication.owner.workspace_id,
            CommitmentLink(kind="medication", id=medication.id),
            reminder_target(medication, doses, now),
            now,
        )

    async def after_delivery(self, reminder: Reminder, now: datetime) -> None:
        """Point a delivered reminder at the next dose. Called by the reminder worker inside its
        delivery transaction, which commits."""
        link = reminder.commitment
        if link is None or link.kind != "medication":
            return
        owner = await self._store.owner_of(reminder.workspace_id, link.id)
        medication = await self._store.medication(owner, link.id) if owner else None
        if owner is None or medication is None:
            return
        doses = await self._store.doses(owner, [medication.id], days=_recent_days(medication, now))
        await point_reminder(
            self._reminders,
            self._occurrences,
            owner.workspace_id,
            link,
            reminder_target(medication, doses, now),
            now,
        )


def _recent_days(medication: Medication, now: datetime) -> tuple[date, date]:
    """Scheduled days the next reminder can fall on (see `next_slot`)."""
    today = local_day(medication, now)
    return today - timedelta(days=1), today + timedelta(days=8)


class MedicationService:
    def __init__(
        self,
        store: MedicationStore,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._store = store
        self._transaction = transaction
        self._clock = clock
        self._reminders = MedicationReminders(store, reminders, occurrences, clock)

    # Medications

    async def medications(self, owner: Owner, *, archived: bool = False) -> list[MedicationSummary]:
        medications = await self._store.medications(owner, archived=archived)
        now = self._clock()
        doses = await self._recent_doses(owner, medications, now)
        return [
            summarize(item, [d for d in doses if d.medication_id == item.id], now)
            for item in medications
        ]

    async def medication(self, owner: Owner, medication_id: uuid.UUID) -> MedicationSummary:
        medication = await self._medication(owner, medication_id)
        return await self._summary(medication)

    async def add_medication(self, owner: Owner, draft: MedicationDraft) -> MedicationSummary:
        _check(draft)
        now = self._clock()
        medication = Medication(
            id=uuid.uuid4(),
            owner=owner,
            name=draft.name,
            strength=draft.strength,
            unit=draft.unit,
            dose_milli=draft.dose_milli,
            instructions=draft.instructions,
            notes=draft.notes,
            kind=draft.kind,
            times=tuple(sorted(set(draft.times))),
            weekdays=draft.weekdays,
            max_per_day=draft.max_per_day,
            start_on=draft.start_on,
            end_on=draft.end_on,
            stock_milli=draft.stock_milli,
            refill_days=draft.refill_days,
            reminders=draft.reminders,
            show_name=draft.show_name,
            timezone=draft.timezone,
            archived_at=None,
            created_at=now,
            updated_at=now,
        )
        await self._store.add_medication(medication)
        await self._reminders.sync(medication, [])
        await self._transaction.commit()
        return summarize(medication, [], now)

    async def update_medication(
        self, owner: Owner, medication_id: uuid.UUID, changes: MedicationChanges
    ) -> MedicationSummary:
        """Change some fields. Switching to as needed clears the times and weekdays, and to
        scheduled clears the daily limit, unless the change sets them. `archived` hides the
        medication and stops its reminder; its doses stay."""
        medication = await self._medication(owner, medication_id)
        updated = _apply(medication, changes)
        if changes.kind == "as_needed":
            if changes.times is UNSET:
                updated = replace(updated, times=())
            if changes.weekdays is UNSET:
                updated = replace(updated, weekdays=frozenset())
        elif changes.kind == "scheduled" and changes.max_per_day is UNSET:
            updated = replace(updated, max_per_day=None)
        updated = replace(updated, times=tuple(sorted(set(updated.times))))
        archived = changes.archived
        if archived is not UNSET and archived != (medication.archived_at is not None):
            updated = replace(updated, archived_at=self._clock() if archived else None)
        if updated == medication:
            return await self._summary(medication)
        _check(updated)
        updated = replace(updated, updated_at=self._clock())
        await self._store.save_medication(updated)
        summary = await self._summary(updated, sync=True)
        await self._transaction.commit()
        return summary

    async def delete_medication(self, owner: Owner, medication_id: uuid.UUID) -> None:
        """Delete the medication, its doses, and its reminder."""
        if not await self._store.delete_medication(owner, medication_id):
            raise MedicationNotFoundError
        await self._transaction.commit()

    async def refill(
        self, owner: Owner, medication_id: uuid.UUID, amount_milli: int
    ) -> MedicationSummary:
        """Add `amount_milli` to the stock, starting tracking if it wasn't tracked."""
        medication = await self._medication(owner, medication_id)
        updated = replace(
            medication,
            stock_milli=(medication.stock_milli or 0) + amount_milli,
            updated_at=self._clock(),
        )
        await self._store.save_medication(updated)
        summary = await self._summary(updated, sync=True)
        await self._transaction.commit()
        return summary

    # Doses

    async def log_dose(self, owner: Owner, medication_id: uuid.UUID, draft: DoseDraft) -> Dose:
        """Log a dose taken or skipped. A scheduled dose names its slot, and logging the same
        slot again replaces the earlier log; other doses are extra (or as-needed) doses."""
        medication = await self._medication(owner, medication_id)
        now = self._clock()
        taken_at = draft.taken_at or now
        if taken_at > now + _FUTURE_GRACE:
            raise MedicationError("A dose can't be logged in the future.")
        slot = draft.slot
        if slot is not None and slot.time not in times_on(medication, slot.day):
            raise MedicationError("That dose isn't on this medication's schedule.")
        if slot is None and draft.status == "skipped":
            raise MedicationError("Only a scheduled dose can be skipped.")
        amount = 0 if draft.status == "skipped" else (draft.amount_milli or medication.dose_milli)
        previous = None
        if slot is not None:
            existing = await self._store.doses(owner, [medication.id], days=(slot.day, slot.day))
            previous = next((dose for dose in existing if dose.slot == slot), None)
        dose = Dose(
            id=previous.id if previous else uuid.uuid4(),
            owner=owner,
            medication_id=medication.id,
            status=draft.status,
            slot=slot,
            taken_at=taken_at,
            amount_milli=amount,
            note=draft.note,
            created_at=previous.created_at if previous else now,
        )
        await self._store.put_dose(dose)
        returned = previous.amount_milli if previous else 0
        await self._adjust_stock(medication, returned - amount)
        await self._transaction.commit()
        return dose

    async def delete_dose(self, owner: Owner, medication_id: uuid.UUID, dose_id: uuid.UUID) -> None:
        """Undo a log: a taken dose goes back into stock, and a scheduled one is due again."""
        medication = await self._medication(owner, medication_id)
        doses = await self._store.doses(owner, [medication.id])
        dose = next((item for item in doses if item.id == dose_id), None)
        if dose is None or not await self._store.delete_dose(owner, medication.id, dose_id):
            raise DoseNotFoundError
        await self._adjust_stock(medication, dose.amount_milli)
        await self._transaction.commit()

    # Reading

    async def day(self, owner: Owner, day: date) -> DayPlan:
        """The scheduled doses on `day` by time, the as-needed medications with that day's
        doses, and extra doses of scheduled medications. Archived medications only show days
        before they were archived."""
        now = self._clock()
        medications = await self._store.medications(owner, archived=False)
        medications += await self._store.medications(owner, archived=True)
        ids = [item.id for item in medications]
        doses = await self._store.doses(
            owner,
            ids,
            start=datetime.combine(day - timedelta(days=1), datetime.min.time(), now.tzinfo),
            end=datetime.combine(day + timedelta(days=2), datetime.min.time(), now.tzinfo),
            days=(day, day),
        )
        slots = [
            item
            for medication in medications
            for item in day_slots(
                medication, [d for d in doses if d.medication_id == medication.id], day, now
            )
        ]
        slots.sort(key=lambda item: (item.at, item.medication_id))
        recent = await self._recent_doses(owner, medications, now)
        as_needed: list[tuple[MedicationSummary, list[Dose]]] = []
        for medication in medications:
            if medication.kind != "as_needed" or medication.archived_at is not None:
                continue
            on_day = [
                dose
                for dose in doses
                if dose.medication_id == medication.id and _taken_on(medication, dose, day)
            ]
            mine = [d for d in recent if d.medication_id == medication.id]
            as_needed.append((summarize(medication, mine, now), on_day))
        by_id = {item.id: item for item in medications}
        extras = sorted(
            (
                dose
                for dose in doses
                if dose.slot is None
                and by_id[dose.medication_id].kind == "scheduled"
                and _taken_on(by_id[dose.medication_id], dose, day)
            ),
            key=lambda dose: dose.taken_at,
        )
        return DayPlan(day=day, slots=slots, as_needed=as_needed, extras=extras)

    async def history(self, owner: Owner, start: date, end: date) -> History:
        """Adherence per day and every dose logged from `start` to `end` (inclusive)."""
        if end < start:
            raise MedicationError("The end date can't be before the start date.")
        if (end - start).days + 1 > MAX_HISTORY_DAYS:
            raise MedicationError(f"Choose at most {MAX_HISTORY_DAYS} days.")
        now = self._clock()
        medications = await self._store.medications(owner, archived=False)
        medications += await self._store.medications(owner, archived=True)
        doses = await self._store.doses(
            owner,
            [item.id for item in medications],
            start=datetime.combine(start - timedelta(days=1), datetime.min.time(), now.tzinfo),
            end=datetime.combine(end + timedelta(days=2), datetime.min.time(), now.tzinfo),
            days=(start, end),
        )
        by_id = {item.id: item for item in medications}
        in_range = [
            dose
            for dose in doses
            if (dose.slot is not None and start <= dose.slot.day <= end)
            or (
                dose.slot is None
                and start <= local_day(by_id[dose.medication_id], dose.taken_at) <= end
            )
        ]
        return History(days=adherence(medications, doses, start, end, now), doses=in_range)

    # Helpers

    async def _medication(self, owner: Owner, medication_id: uuid.UUID) -> Medication:
        medication = await self._store.medication(owner, medication_id)
        if medication is None:
            raise MedicationNotFoundError
        return medication

    async def _recent_doses(
        self, owner: Owner, medications: Sequence[Medication], now: datetime
    ) -> list[Dose]:
        """Doses that decide the next reminder and today's totals."""
        if not medications:
            return []
        start, end = _recent(now)
        days = (
            min(_recent_days(m, now)[0] for m in medications),
            max(_recent_days(m, now)[1] for m in medications),
        )
        return await self._store.doses(
            owner, [item.id for item in medications], start=start, end=end, days=days
        )

    async def _summary(self, medication: Medication, *, sync: bool = False) -> MedicationSummary:
        now = self._clock()
        doses = await self._recent_doses(medication.owner, [medication], now)
        if sync:
            await self._reminders.sync(medication, doses)
        return summarize(medication, doses, now)

    async def _adjust_stock(self, medication: Medication, delta: int) -> None:
        """Change tracked stock by `delta` (never below zero), then point the reminder."""
        if medication.stock_milli is not None and delta != 0:
            medication = replace(
                medication,
                stock_milli=max(0, medication.stock_milli + delta),
                updated_at=self._clock(),
            )
            await self._store.save_medication(medication)
        await self._summary(medication, sync=True)


def _taken_on(medication: Medication, dose: Dose, day: date) -> bool:
    return local_day(medication, dose.taken_at) == day
