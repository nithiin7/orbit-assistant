"""Garage vehicles, papers, services, and fuel entries. Every query is filtered by workspace and
owner, so callers cannot reach another person's or another workspace's rows."""

import uuid
from collections.abc import Callable, Sequence
from datetime import datetime
from typing import Any, cast

from sqlalchemy import ColumnElement, and_, delete, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import (
    DocumentModel,
    VehicleFuelEntryModel,
    VehicleModel,
    VehiclePaperModel,
    VehicleServiceModel,
)
from orbit_api.repositories.finance import (
    SqlFinanceAccountRepository,
    SqlFinanceCategoryRepository,
    SqlFinanceTransactionRepository,
)
from orbit_api.repositories.reminders import SqlOccurrenceRepository, SqlReminderRepository
from orbit_api.repositories.transaction import SqlTransaction, flush
from orbit_api.services.finance.money import Currency
from orbit_api.services.finance.service import FinanceService
from orbit_api.services.garage.models import (
    BodyStyle,
    FuelEntry,
    FuelType,
    FuelUnit,
    InsuranceType,
    Owner,
    Paper,
    PaperKind,
    ServiceEntry,
    Vehicle,
)
from orbit_api.services.garage.service import GarageReminders, GarageService
from orbit_api.services.transactions import Transaction
from orbit_api.utils.clock import utc_now

_ENTRY_MODELS: dict[type[Paper | ServiceEntry | FuelEntry], Any] = {
    Paper: VehiclePaperModel,
    ServiceEntry: VehicleServiceModel,
    FuelEntry: VehicleFuelEntryModel,
}


def _owned(model: Any, owner: Owner) -> ColumnElement[bool]:
    return and_(model.workspace_id == owner.workspace_id, model.user_id == owner.user_id)


def _owner(model: Any) -> Owner:
    return Owner(workspace_id=model.workspace_id, user_id=model.user_id)


# The tables' CHECK constraints limit the casted columns to these values.


def _to_vehicle(model: VehicleModel) -> Vehicle:
    return Vehicle(
        id=model.id,
        owner=_owner(model),
        body_style=cast(BodyStyle, model.body_style),
        fuel_type=cast(FuelType, model.fuel_type),
        make=model.make,
        model=model.model,
        variant=model.variant,
        nickname=model.nickname,
        year=model.year,
        registration_number=model.registration_number,
        colour=model.colour,
        purchased_on=model.purchased_on,
        purchase_price=model.purchase_price,
        currency=cast(Currency, model.currency),
        odometer_km=model.odometer_km,
        chassis_number=model.chassis_number,
        engine_number=model.engine_number,
        notes=model.notes,
        reminder_time=model.reminder_time,
        timezone=model.timezone,
        archived_at=model.archived_at,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _vehicle_fields(vehicle: Vehicle) -> dict[str, object]:
    return {
        "body_style": vehicle.body_style,
        "fuel_type": vehicle.fuel_type,
        "make": vehicle.make,
        "model": vehicle.model,
        "variant": vehicle.variant,
        "nickname": vehicle.nickname,
        "year": vehicle.year,
        "registration_number": vehicle.registration_number,
        "colour": vehicle.colour,
        "purchased_on": vehicle.purchased_on,
        "purchase_price": vehicle.purchase_price,
        "currency": vehicle.currency,
        "odometer_km": vehicle.odometer_km,
        "chassis_number": vehicle.chassis_number,
        "engine_number": vehicle.engine_number,
        "notes": vehicle.notes,
        "reminder_time": vehicle.reminder_time,
        "timezone": vehicle.timezone,
        "archived_at": vehicle.archived_at,
        "updated_at": vehicle.updated_at,
    }


def _to_paper(model: VehiclePaperModel) -> Paper:
    return Paper(
        id=model.id,
        owner=_owner(model),
        vehicle_id=model.vehicle_id,
        kind=cast(PaperKind, model.kind),
        label=model.label,
        provider=model.provider,
        number=model.number,
        starts_on=model.starts_on,
        expires_on=model.expires_on,
        cost=model.cost,
        currency=cast(Currency, model.currency),
        insurance_type=cast(InsuranceType | None, model.insurance_type),
        insured_value=model.insured_value,
        no_claim_bonus=model.no_claim_bonus,
        document_id=model.document_id,
        remind_days_before=model.remind_days_before,
        notes=model.notes,
        transaction_id=model.transaction_id,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _paper_fields(paper: Paper) -> dict[str, object]:
    return {
        "kind": paper.kind,
        "label": paper.label,
        "provider": paper.provider,
        "number": paper.number,
        "starts_on": paper.starts_on,
        "expires_on": paper.expires_on,
        "cost": paper.cost,
        "currency": paper.currency,
        "insurance_type": paper.insurance_type,
        "insured_value": paper.insured_value,
        "no_claim_bonus": paper.no_claim_bonus,
        "document_id": paper.document_id,
        "remind_days_before": paper.remind_days_before,
        "notes": paper.notes,
        "transaction_id": paper.transaction_id,
        "updated_at": paper.updated_at,
    }


def _to_service(model: VehicleServiceModel) -> ServiceEntry:
    return ServiceEntry(
        id=model.id,
        owner=_owner(model),
        vehicle_id=model.vehicle_id,
        serviced_on=model.serviced_on,
        odometer_km=model.odometer_km,
        garage=model.garage,
        work_done=model.work_done,
        cost=model.cost,
        currency=cast(Currency, model.currency),
        next_due_on=model.next_due_on,
        next_due_km=model.next_due_km,
        transaction_id=model.transaction_id,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _service_fields(entry: ServiceEntry) -> dict[str, object]:
    return {
        "serviced_on": entry.serviced_on,
        "odometer_km": entry.odometer_km,
        "garage": entry.garage,
        "work_done": entry.work_done,
        "cost": entry.cost,
        "currency": entry.currency,
        "next_due_on": entry.next_due_on,
        "next_due_km": entry.next_due_km,
        "transaction_id": entry.transaction_id,
        "updated_at": entry.updated_at,
    }


def _to_fuel(model: VehicleFuelEntryModel) -> FuelEntry:
    return FuelEntry(
        id=model.id,
        owner=_owner(model),
        vehicle_id=model.vehicle_id,
        filled_on=model.filled_on,
        odometer_km=model.odometer_km,
        quantity_milli=model.quantity_milli,
        unit=cast(FuelUnit, model.unit),
        cost=model.cost,
        currency=cast(Currency, model.currency),
        full_tank=model.full_tank,
        station=model.station,
        transaction_id=model.transaction_id,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _fuel_fields(entry: FuelEntry) -> dict[str, object]:
    return {
        "filled_on": entry.filled_on,
        "odometer_km": entry.odometer_km,
        "quantity_milli": entry.quantity_milli,
        "unit": entry.unit,
        "cost": entry.cost,
        "currency": entry.currency,
        "full_tank": entry.full_tank,
        "station": entry.station,
        "transaction_id": entry.transaction_id,
        "updated_at": entry.updated_at,
    }


class SqlGarageStore:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    # Vehicles

    async def vehicles(self, owner: Owner, *, archived: bool) -> list[Vehicle]:
        state = (
            VehicleModel.archived_at.is_not(None)
            if archived
            else VehicleModel.archived_at.is_(None)
        )
        models = await self._session.scalars(
            select(VehicleModel)
            .where(_owned(VehicleModel, owner), state)
            .order_by(VehicleModel.created_at, VehicleModel.id)
        )
        return [_to_vehicle(model) for model in models]

    async def vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> Vehicle | None:
        model = await self._vehicle_model(owner, vehicle_id)
        return _to_vehicle(model) if model else None

    async def owner_of(self, workspace_id: uuid.UUID, vehicle_id: uuid.UUID) -> Owner | None:
        user_id = await self._session.scalar(
            select(VehicleModel.user_id).where(
                VehicleModel.id == vehicle_id, VehicleModel.workspace_id == workspace_id
            )
        )
        return Owner(workspace_id=workspace_id, user_id=user_id) if user_id else None

    async def add_vehicle(self, vehicle: Vehicle) -> None:
        self._session.add(
            VehicleModel(
                id=vehicle.id,
                workspace_id=vehicle.owner.workspace_id,
                user_id=vehicle.owner.user_id,
                created_at=vehicle.created_at,
                **_vehicle_fields(vehicle),
            )
        )
        await flush(self._session)

    async def save_vehicle(self, vehicle: Vehicle) -> None:
        model = await self._vehicle_model(vehicle.owner, vehicle.id)
        if model is None:
            return
        for name, value in _vehicle_fields(vehicle).items():
            setattr(model, name, value)
        await flush(self._session)

    async def delete_vehicle(self, owner: Owner, vehicle_id: uuid.UUID) -> bool:
        return await self._delete(VehicleModel, owner, VehicleModel.id == vehicle_id)

    # Papers, services, and fuel entries

    async def papers(self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]) -> list[Paper]:
        models = await self._children(VehiclePaperModel, owner, vehicle_ids)
        return [_to_paper(model) for model in models]

    async def services(self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]) -> list[ServiceEntry]:
        models = await self._children(VehicleServiceModel, owner, vehicle_ids)
        return [_to_service(model) for model in models]

    async def fuel(self, owner: Owner, vehicle_ids: Sequence[uuid.UUID]) -> list[FuelEntry]:
        models = await self._children(VehicleFuelEntryModel, owner, vehicle_ids)
        return [_to_fuel(model) for model in models]

    async def put_paper(self, paper: Paper) -> None:
        await self._put(VehiclePaperModel, paper, _paper_fields(paper))

    async def put_service(self, entry: ServiceEntry) -> None:
        await self._put(VehicleServiceModel, entry, _service_fields(entry))

    async def put_fuel(self, entry: FuelEntry) -> None:
        await self._put(VehicleFuelEntryModel, entry, _fuel_fields(entry))

    async def delete_entry(
        self,
        kind: type[Paper | ServiceEntry | FuelEntry],
        owner: Owner,
        vehicle_id: uuid.UUID,
        entry_id: uuid.UUID,
    ) -> bool:
        model_type = _ENTRY_MODELS[kind]
        return await self._delete(
            model_type, owner, model_type.id == entry_id, model_type.vehicle_id == vehicle_id
        )

    async def document_exists(self, workspace_id: uuid.UUID, document_id: uuid.UUID) -> bool:
        found = await self._session.scalar(
            select(DocumentModel.id).where(
                DocumentModel.id == document_id, DocumentModel.workspace_id == workspace_id
            )
        )
        return found is not None

    # Helpers

    async def _vehicle_model(self, owner: Owner, vehicle_id: uuid.UUID) -> VehicleModel | None:
        return await self._session.scalar(
            select(VehicleModel).where(_owned(VehicleModel, owner), VehicleModel.id == vehicle_id)
        )

    async def _children(
        self, model_type: Any, owner: Owner, vehicle_ids: Sequence[uuid.UUID]
    ) -> Sequence[Any]:
        if not vehicle_ids:
            return []
        result = await self._session.scalars(
            select(model_type).where(
                _owned(model_type, owner), model_type.vehicle_id.in_(vehicle_ids)
            )
        )
        return result.all()

    async def _put(
        self, model_type: Any, entry: Paper | ServiceEntry | FuelEntry, fields: dict[str, object]
    ) -> None:
        """Insert the entry, or update it when it's already this owner's on this vehicle."""
        model = await self._session.scalar(
            select(model_type).where(
                _owned(model_type, entry.owner),
                model_type.id == entry.id,
                model_type.vehicle_id == entry.vehicle_id,
            )
        )
        if model is None:
            self._session.add(
                model_type(
                    id=entry.id,
                    workspace_id=entry.owner.workspace_id,
                    user_id=entry.owner.user_id,
                    vehicle_id=entry.vehicle_id,
                    created_at=entry.created_at,
                    **fields,
                )
            )
        else:
            for name, value in fields.items():
                setattr(model, name, value)
        await flush(self._session)

    async def _delete(
        self, model_type: Any, owner: Owner, *conditions: ColumnElement[bool]
    ) -> bool:
        deleted = await self._session.execute(
            delete(model_type)
            .where(_owned(model_type, owner), *conditions)
            .returning(model_type.id)
        )
        return deleted.first() is not None


def build_garage_service(
    session: AsyncSession,
    clock: Callable[[], datetime] = utc_now,
    *,
    transaction: Transaction | None = None,
) -> GarageService:
    """The garage with Finance in the same session, so an entry and the expense recorded with
    it commit together. `transaction` defaults to committing on `session`; the agent passes a
    flush-only one."""
    commit = transaction or SqlTransaction(session)
    return GarageService(
        SqlGarageStore(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        FinanceService(
            SqlFinanceAccountRepository(session),
            SqlFinanceCategoryRepository(session),
            SqlFinanceTransactionRepository(session),
            commit,
            clock,
        ),
        commit,
        clock,
    )


def build_garage_reminders(
    session: AsyncSession, clock: Callable[[], datetime] = utc_now
) -> GarageReminders:
    """Garage reminders sharing `session`'s transaction, for the reminder worker."""
    return GarageReminders(
        SqlGarageStore(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        clock,
    )
