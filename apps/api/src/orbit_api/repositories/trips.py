"""Trips, their destinations, and their itineraries. Every query is filtered by workspace (and
child rows by trip), so callers cannot reach other workspaces' rows."""

import uuid
from collections import defaultdict
from collections.abc import Sequence
from typing import cast

from sqlalchemy import case, delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import (
    PlaceModel,
    TripDestinationModel,
    TripItineraryItemModel,
    TripModel,
)
from orbit_api.repositories.transaction import SqlTransaction, flush
from orbit_api.services.places.models import Location, PlaceStatus
from orbit_api.services.trips.models import Destination, ItineraryItem, Trip
from orbit_api.services.trips.service import TripService


def _to_trip(model: TripModel, destinations: Sequence[Destination]) -> Trip:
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
        destinations = await self._destinations(workspace_id, [model.id for model in models])
        return [_to_trip(model, destinations[model.id]) for model in models]

    async def get(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> Trip | None:
        model = await self._trip_model(workspace_id, trip_id)
        if model is None:
            return None
        destinations = await self._destinations(workspace_id, [model.id])
        return _to_trip(model, destinations[model.id])

    async def add(self, trip: Trip) -> None:
        self._session.add(
            TripModel(
                id=trip.id,
                workspace_id=trip.workspace_id,
                name=trip.name,
                start_on=trip.start_on,
                end_on=trip.end_on,
                note=trip.note,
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


def build_trip_service(session: AsyncSession) -> TripService:
    return TripService(SqlTripRepository(session), SqlTransaction(session))
