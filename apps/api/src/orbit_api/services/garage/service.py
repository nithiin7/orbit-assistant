"""Garage: a person's vehicles, with their papers, services, and fuel or charging entries.

- Vehicles are personal, like health records: every method takes an `Owner` (workspace and user)
  that the caller has already authorized, and the store filters every query by both.
- Each vehicle owns at most one managed reminder (marked "Managed in Garage"), pointed at its
  earliest renewal or service alert still ahead in the same transaction as every change, and
  moved on by `after_delivery` once it fires. Archiving the vehicle removes it; deleting the
  vehicle deletes it (the foreign key cascades). Reminders carry names and dates only.
- A paper, service, or fuel entry with a cost can be recorded as a Finance expense too, only
  when the user asks (`record`), in the same commit. Deleting the entry leaves the expense
  alone; deleting the expense keeps the entry and clears the link.
"""

import uuid
from collections.abc import Callable, Sequence
from dataclasses import fields, replace
from datetime import date, datetime
from typing import TYPE_CHECKING, Any, Protocol

from orbit_api.services.finance.models import AccountNotFoundError, TransactionDraft
from orbit_api.services.finance.money import Currency
from orbit_api.services.finance.service import FinanceService
from orbit_api.services.garage.models import (
    FuelChanges,
    FuelDraft,
    FuelEntry,
    GarageEntryNotFoundError,
    GarageError,
    Owner,
    Paper,
    PaperChanges,
    PaperDraft,
    RecordInFinance,
    ServiceChanges,
    ServiceDraft,
    ServiceEntry,
    Vehicle,
    VehicleChanges,
    VehicleDetail,
    VehicleDraft,
    VehicleNotFoundError,
    VehicleSummary,
)
from orbit_api.services.garage.status import (
    PAPER_NAMES,
    display_name,
    reminder_target,
    summarize,
)
from orbit_api.services.reminders.managed import ReminderStore, point_reminder
from orbit_api.services.reminders.models import CommitmentLink, Reminder
from orbit_api.services.reminders.service import OccurrenceScheduler
from orbit_api.services.transactions import Transaction
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now

if TYPE_CHECKING:
    from _typeshed import DataclassInstance


class GarageStore(Protocol):
    async def vehicles(self, owner: Owner, *, archived: bool) -> list[Vehicle]:
        """The owner's vehicles, oldest first: archived ones only when `archived` is true,
        otherwise only the others."""
        ...

    async def vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> Vehicle | None: ...

    async def owner_of(self, workspace_id: uuid.UUID, vehicle_id: uuid.UUID) -> Owner | None:
        """Whose vehicle this is, for the reminder worker, which has no signed-in user."""
        ...

    async def add_vehicle(self, vehicle: Vehicle) -> None: ...

    async def save_vehicle(self, vehicle: Vehicle) -> None: ...

    async def delete_vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> bool: ...

    async def papers(self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]) -> list[Paper]: ...

    async def services(
        self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]
    ) -> list[ServiceEntry]: ...

    async def fuel(self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]) -> list[FuelEntry]: ...

    async def put_paper(self, paper: Paper) -> None:
        """Insert or update the paper, matching on its ID and owner."""
        ...

    async def put_service(self, entry: ServiceEntry) -> None: ...

    async def put_fuel(self, entry: FuelEntry) -> None: ...

    async def delete_entry(
        self,
        kind: type[Paper | ServiceEntry | FuelEntry],
        owner: Owner,
        vehicle_id: uuid.UUID,
        entry_id: uuid.UUID,
    ) -> bool: ...

    async def document_exists(self, workspace_id: uuid.UUID, document_id: uuid.UUID) -> bool: ...


def _apply[T: "DataclassInstance"](item: T, changes: "DataclassInstance") -> T:
    """`item` with every field `changes` sets; fields left `UNSET` keep their values."""
    updates: dict[str, Any] = {
        field.name: getattr(changes, field.name)
        for field in fields(changes)
        if getattr(changes, field.name) is not UNSET
    }
    return replace(item, **updates)


def _pick[T: Paper | ServiceEntry | FuelEntry](items: list[T], entry_id: uuid.UUID) -> T:
    for item in items:
        if item.id == entry_id:
            return item
    raise GarageEntryNotFoundError


class GarageReminders:
    """Keeps each vehicle's managed reminder pointed at its next renewal or service alert."""

    def __init__(
        self,
        store: GarageStore,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        clock: Callable[[], datetime],
    ) -> None:
        self._store = store
        self._reminders = reminders
        self._occurrences = occurrences
        self._clock = clock

    async def sync(self, summary: VehicleSummary) -> None:
        now = self._clock()
        vehicle = summary.vehicle
        await point_reminder(
            self._reminders,
            self._occurrences,
            vehicle.owner.workspace_id,
            CommitmentLink(kind="vehicle", id=vehicle.id),
            reminder_target(summary, now),
            now,
        )

    async def after_delivery(self, reminder: Reminder, now: datetime) -> None:
        """Point a delivered reminder at the vehicle's next alert. Called by the reminder worker
        inside its delivery transaction, which commits."""
        link = reminder.commitment
        if link is None or link.kind != "vehicle":
            return
        owner = await self._store.owner_of(reminder.workspace_id, link.id)
        vehicle = await self._store.vehicle(owner, link.id) if owner else None
        if owner is None or vehicle is None:
            return
        ids = [vehicle.id]
        summary = summarize(
            vehicle,
            await self._store.papers(owner, ids),
            await self._store.services(owner, ids),
            await self._store.fuel(owner, ids),
            now,
        )
        await point_reminder(
            self._reminders,
            self._occurrences,
            owner.workspace_id,
            link,
            reminder_target(summary, now),
            now,
        )


class GarageService:
    def __init__(
        self,
        store: GarageStore,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        finance: FinanceService,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._store = store
        self._finance = finance
        self._transaction = transaction
        self._clock = clock
        self._reminders = GarageReminders(store, reminders, occurrences, clock)

    # Vehicles

    async def garage(self, owner: Owner, *, archived: bool = False) -> list[VehicleSummary]:
        """The owner's vehicles with their current papers, next service, and mileage."""
        vehicles = await self._store.vehicles(owner, archived=archived)
        ids = [vehicle.id for vehicle in vehicles]
        papers = await self._store.papers(owner, ids)
        services = await self._store.services(owner, ids)
        fuel = await self._store.fuel(owner, ids)
        now = self._clock()
        return [
            summarize(
                vehicle,
                [item for item in papers if item.vehicle_id == vehicle.id],
                [item for item in services if item.vehicle_id == vehicle.id],
                [item for item in fuel if item.vehicle_id == vehicle.id],
                now,
            )
            for vehicle in vehicles
        ]

    async def vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> VehicleDetail:
        vehicle = await self._vehicle(owner, vehicle_id)
        return await self._detail(vehicle)

    async def add_vehicle(self, owner: Owner, draft: VehicleDraft) -> VehicleDetail:
        now = self._clock()
        vehicle = Vehicle(
            id=uuid.uuid4(),
            owner=owner,
            body_style=draft.body_style,
            fuel_type=draft.fuel_type,
            make=draft.make,
            model=draft.model,
            variant=draft.variant,
            nickname=draft.nickname,
            year=draft.year,
            registration_number=draft.registration_number,
            colour=draft.colour,
            purchased_on=draft.purchased_on,
            purchase_price=draft.purchase_price,
            currency=draft.currency,
            odometer_km=draft.odometer_km,
            chassis_number=draft.chassis_number,
            engine_number=draft.engine_number,
            notes=draft.notes,
            reminder_time=draft.reminder_time,
            timezone=draft.timezone,
            archived_at=None,
            created_at=now,
            updated_at=now,
        )
        await self._store.add_vehicle(vehicle)
        await self._transaction.commit()
        return await self._detail(vehicle)

    async def update_vehicle(
        self, owner: Owner, vehicle_id: uuid.UUID, changes: VehicleChanges
    ) -> VehicleDetail:
        """Change some of a vehicle's fields. `archived` hides it from the garage and stops its
        reminder; un-archiving brings both back."""
        vehicle = await self._vehicle(owner, vehicle_id)
        archived = changes.archived
        updated = _apply(vehicle, replace(changes, archived=UNSET))
        if archived is not UNSET and archived != (vehicle.archived_at is not None):
            updated = replace(updated, archived_at=self._clock() if archived else None)
        if updated == vehicle:
            return await self._detail(vehicle)
        updated = replace(updated, updated_at=self._clock())
        await self._store.save_vehicle(updated)
        detail = await self._detail(updated)
        await self._reminders.sync(detail.summary)
        await self._transaction.commit()
        return detail

    async def delete_vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> None:
        """Delete the vehicle, its papers, services, fuel entries, and reminder. Finance
        expenses recorded with them stay."""
        if not await self._store.delete_vehicle(owner, vehicle_id):
            raise VehicleNotFoundError
        await self._transaction.commit()

    # Papers

    async def add_paper(self, owner: Owner, vehicle_id: uuid.UUID, draft: PaperDraft) -> Paper:
        """Add a paper; a renewal is a new paper of the same kind. Raises `GarageError` for a
        document from elsewhere or a cost to record without one."""
        vehicle = await self._vehicle(owner, vehicle_id)
        await self._check_document(owner, draft.document_id)
        _check_paper(draft)
        now = self._clock()
        transaction_id = None
        if draft.record is not None:
            name = draft.label if draft.kind == "other" else PAPER_NAMES[draft.kind]
            transaction_id = await self._record(
                owner,
                vehicle,
                draft.record,
                draft.cost,
                draft.currency,
                draft.starts_on or now.date(),
                name,
            )
        paper = Paper(
            id=uuid.uuid4(),
            owner=owner,
            vehicle_id=vehicle.id,
            kind=draft.kind,
            label=draft.label,
            provider=draft.provider,
            number=draft.number,
            starts_on=draft.starts_on,
            expires_on=draft.expires_on,
            cost=draft.cost,
            currency=draft.currency,
            insurance_type=draft.insurance_type,
            insured_value=draft.insured_value,
            no_claim_bonus=draft.no_claim_bonus,
            document_id=draft.document_id,
            remind_days_before=draft.remind_days_before,
            notes=draft.notes,
            transaction_id=transaction_id,
            created_at=now,
            updated_at=now,
        )
        await self._store.put_paper(paper)
        await self._sync(vehicle)
        await self._transaction.commit()
        return paper

    async def update_paper(
        self, owner: Owner, vehicle_id: uuid.UUID, paper_id: uuid.UUID, changes: PaperChanges
    ) -> Paper:
        vehicle = await self._vehicle(owner, vehicle_id)
        paper = _pick(await self._store.papers(owner, [vehicle.id]), paper_id)
        if changes.document_id is not UNSET:
            await self._check_document(owner, changes.document_id)
        updated = _apply(paper, changes)
        _check_paper(updated)
        if updated == paper:
            return paper
        updated = replace(updated, updated_at=self._clock())
        await self._store.put_paper(updated)
        await self._sync(vehicle)
        await self._transaction.commit()
        return updated

    async def delete_paper(self, owner: Owner, vehicle_id: uuid.UUID, paper_id: uuid.UUID) -> None:
        await self._delete_entry(Paper, owner, vehicle_id, paper_id)

    # Services

    async def add_service(
        self, owner: Owner, vehicle_id: uuid.UUID, draft: ServiceDraft
    ) -> ServiceEntry:
        vehicle = await self._vehicle(owner, vehicle_id)
        transaction_id = None
        if draft.record is not None:
            transaction_id = await self._record(
                owner,
                vehicle,
                draft.record,
                draft.cost,
                draft.currency,
                draft.serviced_on,
                "Service",
            )
        now = self._clock()
        entry = ServiceEntry(
            id=uuid.uuid4(),
            owner=owner,
            vehicle_id=vehicle.id,
            serviced_on=draft.serviced_on,
            odometer_km=draft.odometer_km,
            garage=draft.garage,
            work_done=draft.work_done,
            cost=draft.cost,
            currency=draft.currency,
            next_due_on=draft.next_due_on,
            next_due_km=draft.next_due_km,
            transaction_id=transaction_id,
            created_at=now,
            updated_at=now,
        )
        await self._store.put_service(entry)
        await self._sync(vehicle)
        await self._transaction.commit()
        return entry

    async def update_service(
        self, owner: Owner, vehicle_id: uuid.UUID, entry_id: uuid.UUID, changes: ServiceChanges
    ) -> ServiceEntry:
        vehicle = await self._vehicle(owner, vehicle_id)
        entry = _pick(await self._store.services(owner, [vehicle.id]), entry_id)
        updated = _apply(entry, changes)
        if updated == entry:
            return entry
        updated = replace(updated, updated_at=self._clock())
        await self._store.put_service(updated)
        await self._sync(vehicle)
        await self._transaction.commit()
        return updated

    async def delete_service(
        self, owner: Owner, vehicle_id: uuid.UUID, entry_id: uuid.UUID
    ) -> None:
        await self._delete_entry(ServiceEntry, owner, vehicle_id, entry_id)

    # Fuel and charging

    async def add_fuel(self, owner: Owner, vehicle_id: uuid.UUID, draft: FuelDraft) -> FuelEntry:
        vehicle = await self._vehicle(owner, vehicle_id)
        transaction_id = None
        if draft.record is not None:
            name = "Charging" if draft.unit == "kwh" else "Fuel"
            transaction_id = await self._record(
                owner, vehicle, draft.record, draft.cost, draft.currency, draft.filled_on, name
            )
        now = self._clock()
        entry = FuelEntry(
            id=uuid.uuid4(),
            owner=owner,
            vehicle_id=vehicle.id,
            filled_on=draft.filled_on,
            odometer_km=draft.odometer_km,
            quantity_milli=draft.quantity_milli,
            unit=draft.unit,
            cost=draft.cost,
            currency=draft.currency,
            full_tank=draft.full_tank,
            station=draft.station,
            transaction_id=transaction_id,
            created_at=now,
            updated_at=now,
        )
        await self._store.put_fuel(entry)
        await self._sync(vehicle)
        await self._transaction.commit()
        return entry

    async def update_fuel(
        self, owner: Owner, vehicle_id: uuid.UUID, entry_id: uuid.UUID, changes: FuelChanges
    ) -> FuelEntry:
        vehicle = await self._vehicle(owner, vehicle_id)
        entry = _pick(await self._store.fuel(owner, [vehicle.id]), entry_id)
        updated = _apply(entry, changes)
        if updated == entry:
            return entry
        updated = replace(updated, updated_at=self._clock())
        await self._store.put_fuel(updated)
        await self._sync(vehicle)
        await self._transaction.commit()
        return updated

    async def delete_fuel(self, owner: Owner, vehicle_id: uuid.UUID, entry_id: uuid.UUID) -> None:
        await self._delete_entry(FuelEntry, owner, vehicle_id, entry_id)

    # Helpers

    async def _vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> Vehicle:
        vehicle = await self._store.vehicle(owner, vehicle_id)
        if vehicle is None:
            raise VehicleNotFoundError
        return vehicle

    async def _detail(self, vehicle: Vehicle) -> VehicleDetail:
        owner, ids = vehicle.owner, [vehicle.id]
        papers = await self._store.papers(owner, ids)
        services = await self._store.services(owner, ids)
        fuel = await self._store.fuel(owner, ids)
        return VehicleDetail(
            summary=summarize(vehicle, papers, services, fuel, self._clock()),
            papers=tuple(
                sorted(
                    papers,
                    key=lambda paper: (paper.expires_on or date.max, paper.created_at),
                    reverse=True,
                )
            ),
            services=tuple(
                sorted(
                    services, key=lambda entry: (entry.serviced_on, entry.created_at), reverse=True
                )
            ),
            fuel=tuple(
                sorted(fuel, key=lambda entry: (entry.filled_on, entry.created_at), reverse=True)
            ),
        )

    async def _sync(self, vehicle: Vehicle) -> None:
        await self._reminders.sync((await self._detail(vehicle)).summary)

    async def _delete_entry(
        self,
        kind: type[Paper | ServiceEntry | FuelEntry],
        owner: Owner,
        vehicle_id: uuid.UUID,
        entry_id: uuid.UUID,
    ) -> None:
        vehicle = await self._vehicle(owner, vehicle_id)
        if not await self._store.delete_entry(kind, owner, vehicle.id, entry_id):
            raise GarageEntryNotFoundError
        await self._sync(vehicle)
        await self._transaction.commit()

    async def _check_document(self, owner: Owner, document_id: uuid.UUID | None) -> None:
        if document_id is not None and not await self._store.document_exists(
            owner.workspace_id, document_id
        ):
            raise GarageError("That document doesn't exist in this workspace.")

    async def _record(
        self,
        owner: Owner,
        vehicle: Vehicle,
        record: RecordInFinance,
        cost: int | None,
        currency: Currency,
        occurred_on: date,
        what: str,
    ) -> uuid.UUID:
        """Record the cost as a Finance expense, uncommitted. Finance's own errors (a category
        that isn't an expense one, say) pass through."""
        if cost is None:
            raise GarageError("Add a cost to record it in Finance.")
        try:
            view = await self._finance.account(owner.workspace_id, record.account_id)
        except AccountNotFoundError:
            raise GarageError("That account doesn't exist in this workspace.") from None
        if view.account.currency != currency:
            raise GarageError(f"Use the account's currency, {view.account.currency}.")
        transaction = await self._finance.create(
            owner.workspace_id,
            TransactionDraft(
                type="expense",
                amount=cost,
                occurred_on=occurred_on,
                description=f"{what} · {display_name(vehicle)}",
                account_id=record.account_id,
                category_id=record.category_id,
            ),
            commit=False,
        )
        return transaction.id


def _check_paper(paper: Paper | PaperDraft) -> None:
    """Rules the request can't check alone, since an update changes only some fields."""
    if paper.starts_on and paper.expires_on and paper.starts_on > paper.expires_on:
        raise GarageError("The start date must be on or before the expiry date.")
    if paper.kind != "insurance" and (
        paper.insurance_type is not None
        or paper.insured_value is not None
        or paper.no_claim_bonus is not None
    ):
        raise GarageError("Only insurance has a policy type, insured value, or no-claim bonus.")
    if paper.kind == "other" and not paper.label:
        raise GarageError("Name the paper.")
    if paper.kind != "other" and paper.label:
        raise GarageError("Only papers of kind other have a name.")
