"""Trips, their destinations, itineraries, packing lists, and bookings. Every query is filtered
by workspace (and child rows by trip), so callers cannot reach other workspaces' rows."""

import uuid
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, cast

from sqlalchemy import Select, case, delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.sql.elements import ColumnElement

from orbit_api.db.models import (
    DocumentModel,
    FinanceAccountModel,
    FinanceCategoryModel,
    FinanceTransactionModel,
    PlaceModel,
    TripBookingModel,
    TripDestinationModel,
    TripItineraryItemModel,
    TripModel,
    TripPackingItemModel,
    TripTransactionModel,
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
from orbit_api.services.places.models import Location, PlaceStatus
from orbit_api.services.trips.models import (
    Booking,
    BookingKind,
    Destination,
    ExpenseType,
    ItineraryItem,
    PackingCategory,
    PackingItem,
    Trip,
    TripBooking,
    TripExpense,
)
from orbit_api.services.trips.service import TripReminders, TripService
from orbit_api.utils.clock import utc_now


@dataclass(frozen=True, slots=True)
class _Counts:
    itinerary: int = 0
    packing_total: int = 0
    packing_packed: int = 0
    bookings: int = 0
    spent: int = 0
    expenses: int = 0


def _to_trip(
    model: TripModel, destinations: Sequence[Destination], counts: _Counts | None = None
) -> Trip:
    counts = counts or _Counts()
    return Trip(
        id=model.id,
        workspace_id=model.workspace_id,
        name=model.name,
        start_on=model.start_on,
        end_on=model.end_on,
        note=model.note,
        destinations=tuple(destinations),
        created_at=model.created_at,
        updated_at=model.updated_at,
        reminders=model.reminders,
        reminder_time=model.reminder_time,
        timezone=model.timezone,
        budget=model.budget,
        # Written only from the API's currency list.
        budget_currency=cast(Currency | None, model.budget_currency),
        itinerary_count=counts.itinerary,
        packing_total=counts.packing_total,
        packing_packed=counts.packing_packed,
        booking_count=counts.bookings,
        spent=counts.spent,
        expense_count=counts.expenses,
    )


def _to_destination(destination: TripDestinationModel, place: PlaceModel) -> Destination:
    location = (
        Location(latitude=place.latitude, longitude=place.longitude)
        if place.latitude is not None and place.longitude is not None
        else None
    )
    return Destination(
        id=destination.id,
        place_id=place.id,
        position=destination.position,
        name=place.name,
        locality=place.locality,
        country_code=place.country_code,
        location=location,
        # The places table's CHECK constraint limits `status` to these values.
        status=cast(PlaceStatus, place.status),
    )


def _to_item(model: TripItineraryItemModel) -> ItineraryItem:
    return ItineraryItem(
        id=model.id,
        workspace_id=model.workspace_id,
        trip_id=model.trip_id,
        day=model.day,
        start_time=model.start_time,
        end_time=model.end_time,
        title=model.title,
        location=model.location,
        note=model.note,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _to_packing_item(model: TripPackingItemModel) -> PackingItem:
    return PackingItem(
        id=model.id,
        workspace_id=model.workspace_id,
        trip_id=model.trip_id,
        label=model.label,
        # The table's CHECK constraint limits `category` to these values.
        category=cast(PackingCategory, model.category),
        quantity=model.quantity,
        packed=model.packed,
        position=model.position,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _to_booking(model: TripBookingModel) -> Booking:
    return Booking(
        id=model.id,
        workspace_id=model.workspace_id,
        trip_id=model.trip_id,
        # The table's CHECK constraint limits `kind` to these values.
        kind=cast(BookingKind, model.kind),
        title=model.title,
        provider=model.provider,
        reference=model.reference,
        starts_on=model.starts_on,
        start_time=model.start_time,
        ends_on=model.ends_on,
        end_time=model.end_time,
        location=model.location,
        note=model.note,
        document_id=model.document_id,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


# The category's name is null for expenses without one: an outer join the type can't show.
def _expense_query(workspace_id: uuid.UUID) -> Select[FinanceTransactionModel, str, str]:
    """Expenses and refunds in the workspace with their category's and account's names, newest
    first."""
    return (
        select(FinanceTransactionModel, FinanceCategoryModel.name, FinanceAccountModel.name)
        .join(
            FinanceAccountModel,
            (FinanceAccountModel.id == FinanceTransactionModel.account_id)
            & (FinanceAccountModel.workspace_id == FinanceTransactionModel.workspace_id),
        )
        .outerjoin(
            FinanceCategoryModel,
            (FinanceCategoryModel.id == FinanceTransactionModel.category_id)
            & (FinanceCategoryModel.workspace_id == FinanceTransactionModel.workspace_id),
        )
        .where(
            FinanceTransactionModel.workspace_id == workspace_id,
            FinanceTransactionModel.type.in_(("expense", "refund")),
        )
        .order_by(
            FinanceTransactionModel.occurred_on.desc(),
            FinanceTransactionModel.created_at.desc(),
            FinanceTransactionModel.id,
        )
    )


def _to_expense(
    model: FinanceTransactionModel, category_name: str | None, account_name: str
) -> TripExpense:
    return TripExpense(
        transaction_id=model.id,
        # The query keeps only expenses and refunds; the table's CHECKs fix the currency list.
        type=cast(ExpenseType, model.type),
        amount=model.amount,
        currency=cast(Currency, model.currency),
        occurred_on=model.occurred_on,
        description=model.description,
        category_id=model.category_id,
        category_name=category_name,
        account_id=model.account_id,
        account_name=account_name,
    )


def _booking_order() -> tuple[ColumnElement[Any], ...]:
    """By start day, untimed first, then by start time."""
    return (
        TripBookingModel.starts_on.asc(),
        case((TripBookingModel.start_time.is_(None), 0), else_=1).asc(),
        TripBookingModel.start_time.asc(),
        TripBookingModel.created_at.asc(),
        TripBookingModel.id.asc(),
    )


class SqlTripRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def all(self, workspace_id: uuid.UUID) -> list[Trip]:
        models = list(
            await self._session.scalars(
                select(TripModel)
                .where(TripModel.workspace_id == workspace_id)
                .order_by(
                    # Dated trips first, by start date; then undated ones, newest first.
                    case((TripModel.start_on.is_(None), 1), else_=0),
                    TripModel.start_on,
                    TripModel.created_at.desc(),
                    TripModel.id,
                )
            )
        )
        ids = [model.id for model in models]
        destinations = await self._destinations(workspace_id, ids)
        counts = await self._counts(workspace_id, models)
        return [_to_trip(model, destinations[model.id], counts.get(model.id)) for model in models]

    async def get(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> Trip | None:
        model = await self._trip_model(workspace_id, trip_id)
        if model is None:
            return None
        destinations = await self._destinations(workspace_id, [model.id])
        counts = await self._counts(workspace_id, [model])
        return _to_trip(model, destinations[model.id], counts.get(model.id))

    async def add(self, trip: Trip) -> None:
        self._session.add(
            TripModel(
                id=trip.id,
                workspace_id=trip.workspace_id,
                name=trip.name,
                start_on=trip.start_on,
                end_on=trip.end_on,
                note=trip.note,
                reminders=trip.reminders,
                reminder_time=trip.reminder_time,
                timezone=trip.timezone,
                budget=trip.budget,
                budget_currency=trip.budget_currency,
                created_at=trip.created_at,
                updated_at=trip.updated_at,
            )
        )
        await flush(self._session)

    async def save(self, trip: Trip) -> None:
        model = await self._trip_model(trip.workspace_id, trip.id)
        if model is None:
            return
        model.name = trip.name
        model.start_on = trip.start_on
        model.end_on = trip.end_on
        model.note = trip.note
        model.reminders = trip.reminders
        model.reminder_time = trip.reminder_time
        model.timezone = trip.timezone
        model.budget = trip.budget
        model.budget_currency = trip.budget_currency
        model.updated_at = trip.updated_at
        await flush(self._session)

    async def delete(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> bool:
        deleted = await self._session.scalars(
            delete(TripModel)
            .where(TripModel.id == trip_id, TripModel.workspace_id == workspace_id)
            .returning(TripModel.id)
        )
        return deleted.first() is not None

    async def place_exists(self, workspace_id: uuid.UUID, place_id: uuid.UUID) -> bool:
        found = await self._session.scalar(
            select(PlaceModel.id).where(
                PlaceModel.id == place_id, PlaceModel.workspace_id == workspace_id
            )
        )
        return found is not None

    async def add_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, place_id: uuid.UUID, position: int
    ) -> uuid.UUID:
        destination_id = uuid.uuid4()
        self._session.add(
            TripDestinationModel(
                id=destination_id,
                workspace_id=workspace_id,
                trip_id=trip_id,
                place_id=place_id,
                position=position,
            )
        )
        await flush(self._session)
        return destination_id

    async def delete_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_id: uuid.UUID
    ) -> bool:
        deleted = await self._session.scalars(
            delete(TripDestinationModel)
            .where(
                TripDestinationModel.id == destination_id,
                TripDestinationModel.trip_id == trip_id,
                TripDestinationModel.workspace_id == workspace_id,
            )
            .returning(TripDestinationModel.id)
        )
        return deleted.first() is not None

    async def set_positions(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_ids: Sequence[uuid.UUID]
    ) -> None:
        models = await self._session.scalars(
            select(TripDestinationModel).where(
                TripDestinationModel.trip_id == trip_id,
                TripDestinationModel.workspace_id == workspace_id,
            )
        )
        positions = {destination_id: index for index, destination_id in enumerate(destination_ids)}
        for model in models:
            if model.id in positions:
                model.position = positions[model.id]
        await flush(self._session)

    async def itinerary(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[ItineraryItem]:
        models = await self._session.scalars(
            select(TripItineraryItemModel)
            .where(
                TripItineraryItemModel.trip_id == trip_id,
                TripItineraryItemModel.workspace_id == workspace_id,
            )
            .order_by(
                TripItineraryItemModel.day,
                case((TripItineraryItemModel.start_time.is_(None), 0), else_=1),
                TripItineraryItemModel.start_time,
                TripItineraryItemModel.created_at,
                TripItineraryItemModel.id,
            )
        )
        return [_to_item(model) for model in models]

    async def count_items(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> int:
        count = await self._session.scalar(
            select(func.count())
            .select_from(TripItineraryItemModel)
            .where(
                TripItineraryItemModel.trip_id == trip_id,
                TripItineraryItemModel.workspace_id == workspace_id,
            )
        )
        return count or 0

    async def item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> ItineraryItem | None:
        model = await self._item_model(workspace_id, trip_id, item_id)
        return None if model is None else _to_item(model)

    async def put_item(self, item: ItineraryItem) -> None:
        model = await self._item_model(item.workspace_id, item.trip_id, item.id)
        if model is None:
            model = TripItineraryItemModel(
                id=item.id,
                workspace_id=item.workspace_id,
                trip_id=item.trip_id,
                created_at=item.created_at,
            )
            self._session.add(model)
        model.day = item.day
        model.start_time = item.start_time
        model.end_time = item.end_time
        model.title = item.title
        model.location = item.location
        model.note = item.note
        model.updated_at = item.updated_at
        await flush(self._session)

    async def delete_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> bool:
        deleted = await self._session.scalars(
            delete(TripItineraryItemModel)
            .where(
                TripItineraryItemModel.id == item_id,
                TripItineraryItemModel.trip_id == trip_id,
                TripItineraryItemModel.workspace_id == workspace_id,
            )
            .returning(TripItineraryItemModel.id)
        )
        return deleted.first() is not None

    async def packing(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[PackingItem]:
        models = await self._session.scalars(
            select(TripPackingItemModel)
            .where(
                TripPackingItemModel.trip_id == trip_id,
                TripPackingItemModel.workspace_id == workspace_id,
            )
            .order_by(TripPackingItemModel.position, TripPackingItemModel.created_at)
        )
        return [_to_packing_item(model) for model in models]

    async def packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> PackingItem | None:
        model = await self._packing_model(workspace_id, trip_id, item_id)
        return None if model is None else _to_packing_item(model)

    async def put_packing_item(self, item: PackingItem) -> None:
        model = await self._packing_model(item.workspace_id, item.trip_id, item.id)
        if model is None:
            model = TripPackingItemModel(
                id=item.id,
                workspace_id=item.workspace_id,
                trip_id=item.trip_id,
                created_at=item.created_at,
            )
            self._session.add(model)
        model.label = item.label
        model.category = item.category
        model.quantity = item.quantity
        model.packed = item.packed
        model.position = item.position
        model.updated_at = item.updated_at
        await flush(self._session)

    async def delete_packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> bool:
        deleted = await self._session.scalars(
            delete(TripPackingItemModel)
            .where(
                TripPackingItemModel.id == item_id,
                TripPackingItemModel.trip_id == trip_id,
                TripPackingItemModel.workspace_id == workspace_id,
            )
            .returning(TripPackingItemModel.id)
        )
        return deleted.first() is not None

    async def set_all_packed(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, packed: bool, now: datetime
    ) -> None:
        await self._session.execute(
            update(TripPackingItemModel)
            .where(
                TripPackingItemModel.trip_id == trip_id,
                TripPackingItemModel.workspace_id == workspace_id,
                TripPackingItemModel.packed != packed,
            )
            .values(packed=packed, updated_at=now)
        )

    async def _packing_model(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> TripPackingItemModel | None:
        return await self._session.scalar(
            select(TripPackingItemModel).where(
                TripPackingItemModel.id == item_id,
                TripPackingItemModel.trip_id == trip_id,
                TripPackingItemModel.workspace_id == workspace_id,
            )
        )

    async def bookings(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[Booking]:
        models = await self._session.scalars(
            select(TripBookingModel)
            .where(
                TripBookingModel.trip_id == trip_id,
                TripBookingModel.workspace_id == workspace_id,
            )
            .order_by(*_booking_order())
        )
        return [_to_booking(model) for model in models]

    async def all_bookings(self, workspace_id: uuid.UUID) -> list[TripBooking]:
        rows = await self._session.execute(
            select(TripBookingModel, TripModel.name)
            .join(
                TripModel,
                (TripModel.id == TripBookingModel.trip_id)
                & (TripModel.workspace_id == TripBookingModel.workspace_id),
            )
            .where(TripBookingModel.workspace_id == workspace_id)
            .order_by(*_booking_order())
        )
        return [TripBooking(booking=_to_booking(model), trip_name=name) for model, name in rows]

    async def booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> Booking | None:
        model = await self._booking_model(workspace_id, trip_id, booking_id)
        return None if model is None else _to_booking(model)

    async def put_booking(self, booking: Booking) -> None:
        model = await self._booking_model(booking.workspace_id, booking.trip_id, booking.id)
        if model is None:
            model = TripBookingModel(
                id=booking.id,
                workspace_id=booking.workspace_id,
                trip_id=booking.trip_id,
                created_at=booking.created_at,
            )
            self._session.add(model)
        model.kind = booking.kind
        model.title = booking.title
        model.provider = booking.provider
        model.reference = booking.reference
        model.starts_on = booking.starts_on
        model.start_time = booking.start_time
        model.ends_on = booking.ends_on
        model.end_time = booking.end_time
        model.location = booking.location
        model.note = booking.note
        model.document_id = booking.document_id
        model.updated_at = booking.updated_at
        await flush(self._session)

    async def delete_booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> bool:
        deleted = await self._session.scalars(
            delete(TripBookingModel)
            .where(
                TripBookingModel.id == booking_id,
                TripBookingModel.trip_id == trip_id,
                TripBookingModel.workspace_id == workspace_id,
            )
            .returning(TripBookingModel.id)
        )
        return deleted.first() is not None

    async def document_exists(self, workspace_id: uuid.UUID, document_id: uuid.UUID) -> bool:
        found = await self._session.scalar(
            select(DocumentModel.id).where(
                DocumentModel.id == document_id, DocumentModel.workspace_id == workspace_id
            )
        )
        return found is not None

    async def expenses(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[TripExpense]:
        rows = await self._session.execute(
            _expense_query(workspace_id)
            .join(
                TripTransactionModel,
                (TripTransactionModel.transaction_id == FinanceTransactionModel.id)
                & (TripTransactionModel.workspace_id == FinanceTransactionModel.workspace_id),
            )
            .where(TripTransactionModel.trip_id == trip_id)
        )
        return [_to_expense(*row) for row in rows]

    async def expense_suggestions(
        self, workspace_id: uuid.UUID, start_on: date, end_on: date, limit: int
    ) -> list[TripExpense]:
        linked = select(TripTransactionModel.transaction_id).where(
            TripTransactionModel.workspace_id == workspace_id
        )
        rows = await self._session.execute(
            _expense_query(workspace_id)
            .where(
                FinanceTransactionModel.occurred_on >= start_on,
                FinanceTransactionModel.occurred_on <= end_on,
                FinanceTransactionModel.id.not_in(linked),
            )
            .limit(limit)
        )
        return [_to_expense(*row) for row in rows]

    async def expense_type(
        self, workspace_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> ExpenseType | None:
        kind = await self._session.scalar(
            select(FinanceTransactionModel.type).where(
                FinanceTransactionModel.id == transaction_id,
                FinanceTransactionModel.workspace_id == workspace_id,
            )
        )
        return kind if kind == "expense" or kind == "refund" else None

    async def expense_trip(
        self, workspace_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> uuid.UUID | None:
        return await self._session.scalar(
            select(TripTransactionModel.trip_id).where(
                TripTransactionModel.transaction_id == transaction_id,
                TripTransactionModel.workspace_id == workspace_id,
            )
        )

    async def link_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> None:
        self._session.add(
            TripTransactionModel(
                id=uuid.uuid4(),
                workspace_id=workspace_id,
                trip_id=trip_id,
                transaction_id=transaction_id,
                created_at=utc_now(),
            )
        )
        await flush(self._session)

    async def unlink_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> bool:
        deleted = await self._session.scalars(
            delete(TripTransactionModel)
            .where(
                TripTransactionModel.transaction_id == transaction_id,
                TripTransactionModel.trip_id == trip_id,
                TripTransactionModel.workspace_id == workspace_id,
            )
            .returning(TripTransactionModel.id)
        )
        return deleted.first() is not None

    async def _booking_model(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> TripBookingModel | None:
        return await self._session.scalar(
            select(TripBookingModel).where(
                TripBookingModel.id == booking_id,
                TripBookingModel.trip_id == trip_id,
                TripBookingModel.workspace_id == workspace_id,
            )
        )

    async def _counts(
        self, workspace_id: uuid.UUID, trips: Sequence[TripModel]
    ) -> dict[uuid.UUID, _Counts]:
        """How many itinerary items, packing items (and packed ones), and bookings each trip
        has, and its spending in its budget's currency."""
        if not trips:
            return {}
        trip_ids = [trip.id for trip in trips]
        budget_currency = {trip.id: trip.budget_currency for trip in trips}
        itinerary = dict(
            (
                await self._session.execute(
                    select(TripItineraryItemModel.trip_id, func.count())
                    .where(
                        TripItineraryItemModel.workspace_id == workspace_id,
                        TripItineraryItemModel.trip_id.in_(trip_ids),
                    )
                    .group_by(TripItineraryItemModel.trip_id)
                )
            ).all()
        )
        packing = {
            trip_id: (total, packed or 0)
            for trip_id, total, packed in (
                await self._session.execute(
                    select(
                        TripPackingItemModel.trip_id,
                        func.count(),
                        func.sum(case((TripPackingItemModel.packed, 1), else_=0)),
                    )
                    .where(
                        TripPackingItemModel.workspace_id == workspace_id,
                        TripPackingItemModel.trip_id.in_(trip_ids),
                    )
                    .group_by(TripPackingItemModel.trip_id)
                )
            ).all()
        }
        bookings = dict(
            (
                await self._session.execute(
                    select(TripBookingModel.trip_id, func.count())
                    .where(
                        TripBookingModel.workspace_id == workspace_id,
                        TripBookingModel.trip_id.in_(trip_ids),
                    )
                    .group_by(TripBookingModel.trip_id)
                )
            ).all()
        )
        spent: dict[uuid.UUID, int] = {}
        expenses: dict[uuid.UUID, int] = {}
        for trip_id, kind, currency, total, count in await self._session.execute(
            select(
                TripTransactionModel.trip_id,
                FinanceTransactionModel.type,
                FinanceTransactionModel.currency,
                func.sum(FinanceTransactionModel.amount),
                func.count(),
            )
            .join(
                FinanceTransactionModel,
                (FinanceTransactionModel.id == TripTransactionModel.transaction_id)
                & (FinanceTransactionModel.workspace_id == TripTransactionModel.workspace_id),
            )
            .where(
                TripTransactionModel.workspace_id == workspace_id,
                TripTransactionModel.trip_id.in_(trip_ids),
            )
            .group_by(
                TripTransactionModel.trip_id,
                FinanceTransactionModel.type,
                FinanceTransactionModel.currency,
            )
        ):
            expenses[trip_id] = expenses.get(trip_id, 0) + count
            if currency == budget_currency[trip_id]:
                sign = -1 if kind == "refund" else 1
                spent[trip_id] = spent.get(trip_id, 0) + sign * int(total or 0)
        return {
            trip_id: _Counts(
                itinerary=itinerary.get(trip_id, 0),
                bookings=bookings.get(trip_id, 0),
                spent=spent.get(trip_id, 0),
                expenses=expenses.get(trip_id, 0),
                packing_total=packing.get(trip_id, (0, 0))[0],
                packing_packed=packing.get(trip_id, (0, 0))[1],
            )
            for trip_id in trip_ids
        }

    async def _trip_model(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> TripModel | None:
        return await self._session.scalar(
            select(TripModel).where(TripModel.id == trip_id, TripModel.workspace_id == workspace_id)
        )

    async def _item_model(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> TripItineraryItemModel | None:
        return await self._session.scalar(
            select(TripItineraryItemModel).where(
                TripItineraryItemModel.id == item_id,
                TripItineraryItemModel.trip_id == trip_id,
                TripItineraryItemModel.workspace_id == workspace_id,
            )
        )

    async def _destinations(
        self, workspace_id: uuid.UUID, trip_ids: Sequence[uuid.UUID]
    ) -> defaultdict[uuid.UUID, list[Destination]]:
        """Each trip's destinations in route order, keyed by trip."""
        by_trip: defaultdict[uuid.UUID, list[Destination]] = defaultdict(list)
        if not trip_ids:
            return by_trip
        rows = await self._session.execute(
            select(TripDestinationModel, PlaceModel)
            .join(
                PlaceModel,
                (PlaceModel.id == TripDestinationModel.place_id)
                & (PlaceModel.workspace_id == TripDestinationModel.workspace_id),
            )
            .where(
                TripDestinationModel.workspace_id == workspace_id,
                TripDestinationModel.trip_id.in_(trip_ids),
            )
            .order_by(TripDestinationModel.position, TripDestinationModel.created_at)
        )
        for destination, place in rows:
            by_trip[destination.trip_id].append(_to_destination(destination, place))
        return by_trip


def build_trip_service(
    session: AsyncSession, clock: Callable[[], datetime] = utc_now
) -> TripService:
    """Trips with Finance in the same session, so an expense recorded from a trip and its link
    commit together."""
    return TripService(
        SqlTripRepository(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        FinanceService(
            SqlFinanceAccountRepository(session),
            SqlFinanceCategoryRepository(session),
            SqlFinanceTransactionRepository(session),
            SqlTransaction(session),
            clock,
        ),
        SqlTransaction(session),
        clock=clock,
    )


def build_trip_reminders(
    session: AsyncSession, clock: Callable[[], datetime] = utc_now
) -> TripReminders:
    """Trip reminders sharing `session`'s transaction, for the reminder worker."""
    return TripReminders(
        SqlTripRepository(session),
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        clock,
    )
