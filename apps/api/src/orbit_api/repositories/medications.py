"""Medications, their dose times, and their doses. Every query is filtered by workspace and owner,
so callers cannot reach another person's or another workspace's rows."""

import uuid
from collections.abc import Callable, Sequence
from datetime import date, datetime
from typing import Any, cast

from sqlalchemy import ColumnElement, and_, delete, or_, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import MedicationDoseModel, MedicationModel, MedicationTimeModel
from orbit_api.repositories.reminders import SqlOccurrenceRepository, SqlReminderRepository
from orbit_api.repositories.transaction import SqlTransaction, flush
from orbit_api.services.medications.models import (
    Dose,
    DoseStatus,
    DoseUnit,
    Medication,
    MedicationKind,
    Owner,
    Slot,
)
from orbit_api.services.medications.service import MedicationReminders, MedicationService
from orbit_api.services.transactions import Transaction
from orbit_api.utils.clock import utc_now


def _owned(model: Any, owner: Owner) -> ColumnElement[bool]:
    return and_(model.workspace_id == owner.workspace_id, model.user_id == owner.user_id)


def _owner(model: Any) -> Owner:
    return Owner(workspace_id=model.workspace_id, user_id=model.user_id)


def _to_mask(weekdays: frozenset[int]) -> int:
    """Monday is bit 0."""
    return sum(1 << day for day in weekdays)


def _from_mask(mask: int) -> frozenset[int]:
    return frozenset(day for day in range(7) if mask & (1 << day))


# The table's CHECK constraints limit the casted columns to these values.


def _to_medication(model: MedicationModel, times: Sequence[MedicationTimeModel]) -> Medication:
    return Medication(
        id=model.id,
        owner=_owner(model),
        name=model.name,
        strength=model.strength,
        unit=cast(DoseUnit, model.unit),
        dose_milli=model.dose_milli,
        instructions=model.instructions,
        notes=model.notes,
        kind=cast(MedicationKind, model.kind),
        times=tuple(sorted(item.time_of_day for item in times)),
        weekdays=_from_mask(model.weekdays),
        max_per_day=model.max_per_day,
        start_on=model.start_on,
        end_on=model.end_on,
        stock_milli=model.stock_milli,
        refill_days=model.refill_days,
        reminders=model.reminders,
        show_name=model.show_name,
        timezone=model.timezone,
        archived_at=model.archived_at,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _medication_fields(medication: Medication) -> dict[str, object]:
    return {
        "name": medication.name,
        "strength": medication.strength,
        "unit": medication.unit,
        "dose_milli": medication.dose_milli,
        "instructions": medication.instructions,
        "notes": medication.notes,
        "kind": medication.kind,
        "weekdays": _to_mask(medication.weekdays),
        "max_per_day": medication.max_per_day,
        "start_on": medication.start_on,
        "end_on": medication.end_on,
        "stock_milli": medication.stock_milli,
        "refill_days": medication.refill_days,
        "reminders": medication.reminders,
        "show_name": medication.show_name,
        "timezone": medication.timezone,
        "archived_at": medication.archived_at,
        "updated_at": medication.updated_at,
    }


def _to_dose(model: MedicationDoseModel) -> Dose:
    slot = None
    if model.scheduled_on is not None and model.scheduled_time is not None:
        slot = Slot(day=model.scheduled_on, time=model.scheduled_time)
    return Dose(
        id=model.id,
        owner=_owner(model),
        medication_id=model.medication_id,
        status=cast(DoseStatus, model.status),
        slot=slot,
        taken_at=model.taken_at,
        amount_milli=model.amount_milli,
        note=model.note,
        created_at=model.created_at,
    )


def _dose_fields(dose: Dose) -> dict[str, object]:
    return {
        "status": dose.status,
        "scheduled_on": dose.slot.day if dose.slot else None,
        "scheduled_time": dose.slot.time if dose.slot else None,
        "taken_at": dose.taken_at,
        "amount_milli": dose.amount_milli,
        "note": dose.note,
    }


class SqlMedicationStore:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # Medications

    async def medications(self, owner: Owner, *, archived: bool) -> list[Medication]:
        state = (
            MedicationModel.archived_at.is_not(None)
            if archived
            else MedicationModel.archived_at.is_(None)
        )
        models = (
            await self._session.scalars(
                select(MedicationModel)
                .where(_owned(MedicationModel, owner), state)
                .order_by(MedicationModel.name, MedicationModel.id)
            )
        ).all()
        times = await self._times(owner, [model.id for model in models])
        return [
            _to_medication(model, [item for item in times if item.medication_id == model.id])
            for model in models
        ]

    async def medication(self, owner: Owner, medication_id: uuid.UUID) -> Medication | None:
        model = await self._medication_model(owner, medication_id)
        if model is None:
            return None
        return _to_medication(model, await self._times(owner, [model.id]))

    async def owner_of(self, workspace_id: uuid.UUID, medication_id: uuid.UUID) -> Owner | None:
        user_id = await self._session.scalar(
            select(MedicationModel.user_id).where(
                MedicationModel.id == medication_id, MedicationModel.workspace_id == workspace_id
            )
        )
        return Owner(workspace_id=workspace_id, user_id=user_id) if user_id else None

    async def add_medication(self, medication: Medication) -> None:
        self._session.add(
            MedicationModel(
                id=medication.id,
                workspace_id=medication.owner.workspace_id,
                user_id=medication.owner.user_id,
                created_at=medication.created_at,
                **_medication_fields(medication),
            )
        )
        await flush(self._session)
        await self._replace_times(medication)

    async def save_medication(self, medication: Medication) -> None:
        model = await self._medication_model(medication.owner, medication.id)
        if model is None:
            return
        for name, value in _medication_fields(medication).items():
            setattr(model, name, value)
        await flush(self._session)
        await self._replace_times(medication)

    async def delete_medication(self, owner: Owner, medication_id: uuid.UUID) -> bool:
        deleted = await self._session.execute(
            delete(MedicationModel)
            .where(_owned(MedicationModel, owner), MedicationModel.id == medication_id)
            .returning(MedicationModel.id)
        )
        return deleted.first() is not None

    # Doses

    async def doses(
        self,
        owner: Owner,
        medication_ids: Sequence[uuid.UUID],
        *,
        start: datetime | None = None,
        end: datetime | None = None,
        days: tuple[date, date] | None = None,
    ) -> list[Dose]:
        if not medication_ids:
            return []
        conditions: list[ColumnElement[bool]] = []
        if start is not None and end is not None:
            conditions.append(
                and_(MedicationDoseModel.taken_at >= start, MedicationDoseModel.taken_at < end)
            )
        if days is not None:
            conditions.append(
                MedicationDoseModel.scheduled_on.between(days[0], days[1]),
            )
        query = select(MedicationDoseModel).where(
            _owned(MedicationDoseModel, owner),
            MedicationDoseModel.medication_id.in_(medication_ids),
        )
        if conditions:
            query = query.where(or_(*conditions))
        models = await self._session.scalars(
            query.order_by(MedicationDoseModel.taken_at, MedicationDoseModel.id)
        )
        return [_to_dose(model) for model in models]

    async def put_dose(self, dose: Dose) -> None:
        model = await self._session.scalar(
            select(MedicationDoseModel).where(
                _owned(MedicationDoseModel, dose.owner),
                MedicationDoseModel.id == dose.id,
                MedicationDoseModel.medication_id == dose.medication_id,
            )
        )
        if model is None:
            self._session.add(
                MedicationDoseModel(
                    id=dose.id,
                    workspace_id=dose.owner.workspace_id,
                    user_id=dose.owner.user_id,
                    medication_id=dose.medication_id,
                    created_at=dose.created_at,
                    **_dose_fields(dose),
                )
            )
        else:
            for name, value in _dose_fields(dose).items():
                setattr(model, name, value)
        await flush(self._session)

    async def delete_dose(self, owner: Owner, medication_id: uuid.UUID, dose_id: uuid.UUID) -> bool:
        deleted = await self._session.execute(
            delete(MedicationDoseModel)
            .where(
                _owned(MedicationDoseModel, owner),
                MedicationDoseModel.medication_id == medication_id,
                MedicationDoseModel.id == dose_id,
            )
            .returning(MedicationDoseModel.id)
        )
        return deleted.first() is not None

    # Helpers

    async def _medication_model(
        self, owner: Owner, medication_id: uuid.UUID
    ) -> MedicationModel | None:
        return await self._session.scalar(
            select(MedicationModel).where(
                _owned(MedicationModel, owner), MedicationModel.id == medication_id
            )
        )

    async def _times(
        self, owner: Owner, medication_ids: Sequence[uuid.UUID]
    ) -> Sequence[MedicationTimeModel]:
        if not medication_ids:
            return []
        result = await self._session.scalars(
            select(MedicationTimeModel).where(
                _owned(MedicationTimeModel, owner),
                MedicationTimeModel.medication_id.in_(medication_ids),
            )
        )
        return result.all()

    async def _replace_times(self, medication: Medication) -> None:
        """Make the stored times match the medication's, keeping the rows that stay."""
        owner = medication.owner
        existing = await self._times(owner, [medication.id])
        wanted = set(medication.times)
        stale = [item.id for item in existing if item.time_of_day not in wanted]
        if stale:
            await self._session.execute(
                delete(MedicationTimeModel).where(
                    _owned(MedicationTimeModel, owner), MedicationTimeModel.id.in_(stale)
                )
            )
        kept = {item.time_of_day for item in existing}
        for time_of_day in sorted(wanted - kept):
            self._session.add(
                MedicationTimeModel(
                    id=uuid.uuid4(),
                    workspace_id=owner.workspace_id,
                    user_id=owner.user_id,
                    medication_id=medication.id,
                    time_of_day=time_of_day,
                )
            )
        await flush(self._session)


def build_medication_service(
    session: AsyncSession,
    clock: Callable[[], datetime] = utc_now,
    *,
    transaction: Transaction | None = None,
) -> MedicationService:
    """`transaction` defaults to committing on `session`; the agent passes a flush-only one."""
    return MedicationService(
        SqlMedicationStore(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        transaction or SqlTransaction(session),
        clock,
    )


def build_medication_reminders(
    session: AsyncSession, clock: Callable[[], datetime] = utc_now
) -> MedicationReminders:
    """Medication reminders sharing `session`'s transaction, for the reminder worker."""
    return MedicationReminders(
        SqlMedicationStore(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        clock,
    )
