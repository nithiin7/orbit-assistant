"""Trips: a journey's dates, the places it goes to (from Places), its day-by-day itinerary,
packing list, and bookings.

- Expenses and refunds in Finance count towards a trip through a link; the trip never copies
  or changes them. Recording an expense from the trip creates it in Finance and links it in one
  transaction. A transaction counts towards at most one trip.
- Each trip owns at most one managed reminder ("Managed in Trips"), pointed at the next alert
  (before the trip starts, and the day before each booking) in the same transaction as every
  change, and moved on by `after_delivery` once it fires. Deleting the trip deletes it (the
  foreign key cascades).

Every method takes a `workspace_id` that the caller has already authorized (the `WorkspaceDep`
API dependency does this), and repositories filter every query by it.
"""

import uuid
from collections.abc import Callable, Sequence
from dataclasses import replace
from datetime import date, datetime, time, timedelta
from typing import Protocol

from orbit_api.services.documents.models import DocumentNotFoundError
from orbit_api.services.finance.models import TransactionDraft
from orbit_api.services.finance.service import FinanceService
from orbit_api.services.places.models import PlaceNotFoundError
from orbit_api.services.reminders.managed import ReminderStore, point_reminder
from orbit_api.services.reminders.models import CommitmentLink, Reminder
from orbit_api.services.reminders.service import OccurrenceScheduler
from orbit_api.services.transactions import Transaction
from orbit_api.services.trips.models import (
    MAX_BOOKINGS,
    MAX_DESTINATIONS,
    MAX_EXPENSE_SUGGESTIONS,
    MAX_ITINERARY_ITEMS,
    MAX_PACKING_ITEMS,
    MAX_TRIP_DAYS,
    MAX_TRIP_EXPENSES,
    Booking,
    BookingChanges,
    BookingDraft,
    BookingNotFoundError,
    BookingTimesError,
    DestinationNotFoundError,
    DestinationOrderError,
    DuplicateDestinationError,
    DuplicatePackingItemError,
    ExpenseDraft,
    ExpenseNotFoundError,
    ExpenseOnAnotherTripError,
    ExpenseType,
    ItineraryChanges,
    ItineraryDayError,
    ItineraryDraft,
    ItineraryItem,
    ItineraryItemNotFoundError,
    ItineraryTimesError,
    PackingChanges,
    PackingDraft,
    PackingItem,
    PackingItemNotFoundError,
    Trip,
    TripBooking,
    TripChanges,
    TripDatesError,
    TripDraft,
    TripExpense,
    TripLimitError,
    TripNotFoundError,
    TripSpending,
)
from orbit_api.services.trips.reminders import reminder_target
from orbit_api.services.trips.spending import summarize
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now


class TripRepository(Protocol):
    async def all(self, workspace_id: uuid.UUID) -> list[Trip]:
        """Every trip in the workspace with its destinations: dated trips by start date, then
        trips without dates, newest first."""
        ...

    async def get(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> Trip | None:
        """The trip and its destinations, only if it belongs to `workspace_id`."""
        ...

    async def add(self, trip: Trip) -> None: ...

    async def save(self, trip: Trip) -> None:
        """Store an existing trip's own fields (not its destinations)."""
        ...

    async def delete(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> bool: ...

    async def place_exists(self, workspace_id: uuid.UUID, place_id: uuid.UUID) -> bool: ...

    async def add_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, place_id: uuid.UUID, position: int
    ) -> uuid.UUID:
        """Add the place to the trip; raises `ConflictError` if it's already there."""
        ...

    async def delete_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_id: uuid.UUID
    ) -> bool: ...

    async def set_positions(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_ids: Sequence[uuid.UUID]
    ) -> None:
        """Number the trip's destinations in this order, from 0."""
        ...

    async def itinerary(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[ItineraryItem]:
        """The trip's itinerary by day, untimed items first, then by start time."""
        ...

    async def count_items(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> int: ...

    async def item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> ItineraryItem | None: ...

    async def put_item(self, item: ItineraryItem) -> None:
        """Insert the item, or store its fields if it exists."""
        ...

    async def delete_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> bool: ...

    async def packing(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[PackingItem]:
        """The trip's packing list in its order."""
        ...

    async def packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> PackingItem | None: ...

    async def put_packing_item(self, item: PackingItem) -> None:
        """Insert the item, or store its fields if it exists."""
        ...

    async def delete_packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> bool: ...

    async def set_all_packed(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, packed: bool, now: datetime
    ) -> None: ...

    async def bookings(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[Booking]:
        """The trip's bookings by start day and time, untimed first."""
        ...

    async def all_bookings(self, workspace_id: uuid.UUID) -> list[TripBooking]:
        """Every booking in the workspace with its trip's name, by start day."""
        ...

    async def booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> Booking | None: ...

    async def put_booking(self, booking: Booking) -> None:
        """Insert the booking, or store its fields if it exists."""
        ...

    async def delete_booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> bool: ...

    async def document_exists(self, workspace_id: uuid.UUID, document_id: uuid.UUID) -> bool:
        """Whether the document is in the workspace (in the trash or not)."""
        ...

    async def expenses(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[TripExpense]:
        """The expenses and refunds counted towards the trip."""
        ...

    async def expense_suggestions(
        self, workspace_id: uuid.UUID, start_on: date, end_on: date, limit: int
    ) -> list[TripExpense]:
        """Expenses and refunds on days `start_on` to `end_on` that count towards no trip,
        newest first."""
        ...

    async def expense_type(
        self, workspace_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> ExpenseType | None:
        """The transaction's type if it's an expense or refund in the workspace, else `None`."""
        ...

    async def expense_trip(
        self, workspace_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> uuid.UUID | None:
        """The trip the transaction counts towards, if any."""
        ...

    async def link_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> None: ...

    async def unlink_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> bool: ...


def _label_key(label: str) -> str:
    """Labels that differ only in case or spacing name the same thing."""
    return " ".join(label.casefold().split())


def _next_position(items: Sequence[PackingItem]) -> int:
    return max((item.position for item in items), default=-1) + 1


def _check_dates(start_on: date | None, end_on: date | None) -> None:
    if (start_on is None) != (end_on is None):
        raise TripDatesError
    if (
        start_on is not None
        and end_on is not None
        and (end_on < start_on or (end_on - start_on).days >= MAX_TRIP_DAYS)
    ):
        raise TripDatesError


def _check_times(start_time: time | None, end_time: time | None) -> None:
    if end_time is not None and (start_time is None or end_time < start_time):
        raise ItineraryTimesError


def _check_day(trip: Trip, day: date) -> None:
    if trip.start_on is None or trip.end_on is None or not trip.start_on <= day <= trip.end_on:
        raise ItineraryDayError


def _check_booking_times(
    starts_on: date, start_time: time | None, ends_on: date | None, end_time: time | None
) -> None:
    if ends_on is None:
        if end_time is not None:
            raise BookingTimesError
        return
    if (ends_on - starts_on).days >= MAX_TRIP_DAYS or ends_on < starts_on:
        raise BookingTimesError
    if (
        ends_on == starts_on
        and start_time is not None
        and end_time is not None
        and end_time < start_time
    ):
        raise BookingTimesError


def _link(trip_id: uuid.UUID) -> CommitmentLink:
    return CommitmentLink(kind="trip", id=trip_id)


class TripReminders:
    """Keeps each trip's managed reminder pointed at its next alert."""

    def __init__(
        self,
        trips: TripRepository,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._trips = trips
        self._reminders = reminders
        self._occurrences = occurrences
        self._clock = clock

    async def sync(self, trip: Trip) -> None:
        """Point the trip's reminder at its next alert, within the caller's transaction."""
        now = self._clock()
        bookings = await self._trips.bookings(trip.workspace_id, trip.id)
        await point_reminder(
            self._reminders,
            self._occurrences,
            trip.workspace_id,
            _link(trip.id),
            reminder_target(trip, bookings, now),
            now,
        )

    async def after_delivery(self, reminder: Reminder, now: datetime) -> None:
        """Point a delivered reminder at the trip's next alert. Called by the reminder worker
        inside its delivery transaction, which commits."""
        link = reminder.commitment
        if link is None or link.kind != "trip":
            return
        trip = await self._trips.get(reminder.workspace_id, link.id)
        if trip is None:
            return
        bookings = await self._trips.bookings(trip.workspace_id, trip.id)
        await point_reminder(
            self._reminders,
            self._occurrences,
            trip.workspace_id,
            link,
            reminder_target(trip, bookings, now),
            now,
        )


class TripService:
    def __init__(
        self,
        trips: TripRepository,
        reminders: ReminderStore,
        occurrences: OccurrenceScheduler,
        finance: FinanceService,
        transaction: Transaction,
        *,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._trips = trips
        self._finance = finance
        self._transaction = transaction
        self._clock = clock
        self._reminders = TripReminders(trips, reminders, occurrences, clock)

    # Trips

    async def trips(self, workspace_id: uuid.UUID) -> list[Trip]:
        return await self._trips.all(workspace_id)

    async def get(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> Trip:
        trip = await self._trips.get(workspace_id, trip_id)
        if trip is None:
            raise TripNotFoundError
        return trip

    async def add(self, workspace_id: uuid.UUID, draft: TripDraft) -> Trip:
        """Add a trip. Raises `TripDatesError` for one date without the other, dates out of
        order, or a trip longer than a year."""
        _check_dates(draft.start_on, draft.end_on)
        now = self._clock()
        trip = Trip(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            name=draft.name,
            start_on=draft.start_on,
            end_on=draft.end_on,
            note=draft.note,
            destinations=(),
            created_at=now,
            updated_at=now,
            reminders=draft.reminders,
            reminder_time=draft.reminder_time,
            timezone=draft.timezone,
            budget=draft.budget[0] if draft.budget else None,
            budget_currency=draft.budget[1] if draft.budget else None,
        )
        await self._trips.add(trip)
        await self._reminders.sync(trip)
        await self._transaction.commit()
        return trip

    async def update(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, changes: TripChanges
    ) -> Trip:
        """Change some of a trip's fields. Itinerary items outside new dates stay, so nothing
        planned is lost; the itinerary shows them apart."""
        trip = await self.get(workspace_id, trip_id)
        start_on, end_on = trip.start_on, trip.end_on
        if changes.dates is not UNSET:
            start_on, end_on = changes.dates if changes.dates is not None else (None, None)
            _check_dates(start_on, end_on)
        updated = replace(
            trip,
            name=trip.name if changes.name is UNSET else changes.name,
            start_on=start_on,
            end_on=end_on,
            note=trip.note if changes.note is UNSET else changes.note,
            reminders=trip.reminders if changes.reminders is UNSET else changes.reminders,
            reminder_time=(
                trip.reminder_time if changes.reminder_time is UNSET else changes.reminder_time
            ),
            timezone=trip.timezone if changes.timezone is UNSET else changes.timezone,
        )
        if changes.budget is not UNSET:
            updated = replace(
                updated,
                budget=changes.budget[0] if changes.budget else None,
                budget_currency=changes.budget[1] if changes.budget else None,
            )
        if updated == trip:
            return trip
        updated = replace(updated, updated_at=self._clock())
        await self._trips.save(updated)
        await self._reminders.sync(updated)
        await self._transaction.commit()
        return updated

    async def delete(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> None:
        """Delete the trip, its destinations, itinerary, packing list, bookings, and reminder.
        The places and any documents stay."""
        if not await self._trips.delete(workspace_id, trip_id):
            raise TripNotFoundError
        await self._transaction.commit()

    # Destinations

    async def add_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, place_id: uuid.UUID
    ) -> Trip:
        """Add a place in this workspace to the end of the trip's route. Raises
        `PlaceNotFoundError`, `DuplicateDestinationError`, or `TripLimitError`."""
        trip = await self.get(workspace_id, trip_id)
        if not await self._trips.place_exists(workspace_id, place_id):
            raise PlaceNotFoundError
        if any(destination.place_id == place_id for destination in trip.destinations):
            raise DuplicateDestinationError
        if len(trip.destinations) >= MAX_DESTINATIONS:
            raise TripLimitError
        position = max((d.position for d in trip.destinations), default=-1) + 1
        await self._trips.add_destination(workspace_id, trip_id, place_id, position)
        await self._transaction.commit()
        return await self.get(workspace_id, trip_id)

    async def remove_destination(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_id: uuid.UUID
    ) -> Trip:
        await self.get(workspace_id, trip_id)
        if not await self._trips.delete_destination(workspace_id, trip_id, destination_id):
            raise DestinationNotFoundError
        await self._transaction.commit()
        return await self.get(workspace_id, trip_id)

    async def reorder_destinations(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, destination_ids: Sequence[uuid.UUID]
    ) -> Trip:
        """Put the trip's destinations in this order. Raises `DestinationOrderError` unless it
        names each of them exactly once."""
        trip = await self.get(workspace_id, trip_id)
        current = {destination.id for destination in trip.destinations}
        if len(destination_ids) != len(current) or set(destination_ids) != current:
            raise DestinationOrderError
        await self._trips.set_positions(workspace_id, trip_id, destination_ids)
        await self._transaction.commit()
        return await self.get(workspace_id, trip_id)

    # Itinerary

    async def itinerary(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[ItineraryItem]:
        await self.get(workspace_id, trip_id)
        return await self._trips.itinerary(workspace_id, trip_id)

    async def add_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, draft: ItineraryDraft
    ) -> ItineraryItem:
        """Plan something on a day of the trip. Raises `ItineraryDayError` for a day outside
        the trip's dates (or a trip without dates), `ItineraryTimesError`, or
        `TripLimitError`."""
        trip = await self.get(workspace_id, trip_id)
        _check_day(trip, draft.day)
        _check_times(draft.start_time, draft.end_time)
        if await self._trips.count_items(workspace_id, trip_id) >= MAX_ITINERARY_ITEMS:
            raise TripLimitError
        now = self._clock()
        item = ItineraryItem(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            trip_id=trip_id,
            day=draft.day,
            start_time=draft.start_time,
            end_time=draft.end_time,
            title=draft.title,
            location=draft.location,
            note=draft.note,
            created_at=now,
            updated_at=now,
        )
        await self._trips.put_item(item)
        await self._transaction.commit()
        return item

    async def update_item(
        self,
        workspace_id: uuid.UUID,
        trip_id: uuid.UUID,
        item_id: uuid.UUID,
        changes: ItineraryChanges,
    ) -> ItineraryItem:
        """Change some of an item's fields. A new day must fall within the trip's dates; an
        item left outside them by a date change may keep its day while other fields change.
        Clearing the start time clears the end time too."""
        trip = await self.get(workspace_id, trip_id)
        item = await self._trips.item(workspace_id, trip_id, item_id)
        if item is None:
            raise ItineraryItemNotFoundError
        if changes.day is not UNSET and changes.day != item.day:
            _check_day(trip, changes.day)
        start_time = item.start_time if changes.start_time is UNSET else changes.start_time
        end_time = item.end_time if changes.end_time is UNSET else changes.end_time
        if start_time is None and changes.end_time is UNSET:
            end_time = None
        _check_times(start_time, end_time)
        updated = replace(
            item,
            day=item.day if changes.day is UNSET else changes.day,
            start_time=start_time,
            end_time=end_time,
            title=item.title if changes.title is UNSET else changes.title,
            location=item.location if changes.location is UNSET else changes.location,
            note=item.note if changes.note is UNSET else changes.note,
        )
        if updated == item:
            return item
        updated = replace(updated, updated_at=self._clock())
        await self._trips.put_item(updated)
        await self._transaction.commit()
        return updated

    async def delete_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> None:
        await self.get(workspace_id, trip_id)
        if not await self._trips.delete_item(workspace_id, trip_id, item_id):
            raise ItineraryItemNotFoundError
        await self._transaction.commit()

    # Packing

    async def packing(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[PackingItem]:
        await self.get(workspace_id, trip_id)
        return await self._trips.packing(workspace_id, trip_id)

    async def add_packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, draft: PackingDraft
    ) -> PackingItem:
        """Add one thing to the end of the list. Raises `DuplicatePackingItemError` when
        something with the same name is already there, or `TripLimitError`."""
        await self.get(workspace_id, trip_id)
        current = await self._trips.packing(workspace_id, trip_id)
        if any(_label_key(item.label) == _label_key(draft.label) for item in current):
            raise DuplicatePackingItemError
        if len(current) >= MAX_PACKING_ITEMS:
            raise TripLimitError
        item = self._new_packing_item(workspace_id, trip_id, draft, _next_position(current))
        await self._trips.put_packing_item(item)
        await self._transaction.commit()
        return item

    async def add_packing_items(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, drafts: Sequence[PackingDraft]
    ) -> list[PackingItem]:
        """Add several things at once, such as a starter list or another trip's list. Names
        already on the list are skipped, so adding the same list twice changes nothing. Raises
        `TripLimitError` when the new ones wouldn't fit. Returns the whole list."""
        await self.get(workspace_id, trip_id)
        current = await self._trips.packing(workspace_id, trip_id)
        seen = {_label_key(item.label) for item in current}
        fresh: list[PackingDraft] = []
        for draft in drafts:
            key = _label_key(draft.label)
            if key not in seen:
                seen.add(key)
                fresh.append(draft)
        if len(current) + len(fresh) > MAX_PACKING_ITEMS:
            raise TripLimitError
        if not fresh:
            return current
        start = _next_position(current)
        for index, draft in enumerate(fresh):
            item = self._new_packing_item(workspace_id, trip_id, draft, start + index)
            await self._trips.put_packing_item(item)
        await self._transaction.commit()
        return await self._trips.packing(workspace_id, trip_id)

    async def update_packing_item(
        self,
        workspace_id: uuid.UUID,
        trip_id: uuid.UUID,
        item_id: uuid.UUID,
        changes: PackingChanges,
    ) -> PackingItem:
        """Rename, recategorize, change the quantity, or tick off an item. A new name that's
        already on the list raises `DuplicatePackingItemError`."""
        await self.get(workspace_id, trip_id)
        item = await self._trips.packing_item(workspace_id, trip_id, item_id)
        if item is None:
            raise PackingItemNotFoundError
        if changes.label is not UNSET and _label_key(changes.label) != _label_key(item.label):
            current = await self._trips.packing(workspace_id, trip_id)
            if any(_label_key(other.label) == _label_key(changes.label) for other in current):
                raise DuplicatePackingItemError
        updated = replace(
            item,
            label=item.label if changes.label is UNSET else changes.label,
            category=item.category if changes.category is UNSET else changes.category,
            quantity=item.quantity if changes.quantity is UNSET else changes.quantity,
            packed=item.packed if changes.packed is UNSET else changes.packed,
        )
        if updated == item:
            return item
        updated = replace(updated, updated_at=self._clock())
        await self._trips.put_packing_item(updated)
        await self._transaction.commit()
        return updated

    async def delete_packing_item(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, item_id: uuid.UUID
    ) -> None:
        await self.get(workspace_id, trip_id)
        if not await self._trips.delete_packing_item(workspace_id, trip_id, item_id):
            raise PackingItemNotFoundError
        await self._transaction.commit()

    async def set_all_packed(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, packed: bool
    ) -> list[PackingItem]:
        """Tick off, or clear, the whole list: clearing it is how to pack again for the way
        home. Returns the whole list."""
        await self.get(workspace_id, trip_id)
        await self._trips.set_all_packed(workspace_id, trip_id, packed, self._clock())
        await self._transaction.commit()
        return await self._trips.packing(workspace_id, trip_id)

    # Bookings

    async def bookings(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> list[Booking]:
        await self.get(workspace_id, trip_id)
        return await self._trips.bookings(workspace_id, trip_id)

    async def all_bookings(self, workspace_id: uuid.UUID) -> list[TripBooking]:
        """Every booking in the workspace, for the calendar."""
        return await self._trips.all_bookings(workspace_id)

    async def add_booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, draft: BookingDraft
    ) -> Booking:
        """Add a booking. Raises `BookingTimesError`, `DocumentNotFoundError` for a document
        outside the workspace, or `TripLimitError`."""
        trip = await self.get(workspace_id, trip_id)
        _check_booking_times(draft.starts_on, draft.start_time, draft.ends_on, draft.end_time)
        await self._check_document(workspace_id, draft.document_id)
        if len(await self._trips.bookings(workspace_id, trip_id)) >= MAX_BOOKINGS:
            raise TripLimitError
        now = self._clock()
        booking = Booking(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            trip_id=trip_id,
            kind=draft.kind,
            title=draft.title,
            provider=draft.provider,
            reference=draft.reference,
            starts_on=draft.starts_on,
            start_time=draft.start_time,
            ends_on=draft.ends_on,
            end_time=draft.end_time,
            location=draft.location,
            note=draft.note,
            document_id=draft.document_id,
            created_at=now,
            updated_at=now,
        )
        await self._trips.put_booking(booking)
        await self._reminders.sync(trip)
        await self._transaction.commit()
        return booking

    async def update_booking(
        self,
        workspace_id: uuid.UUID,
        trip_id: uuid.UUID,
        booking_id: uuid.UUID,
        changes: BookingChanges,
    ) -> Booking:
        """Change some of a booking's fields. Clearing the end day clears the end time too."""
        trip = await self.get(workspace_id, trip_id)
        booking = await self._trips.booking(workspace_id, trip_id, booking_id)
        if booking is None:
            raise BookingNotFoundError
        ends_on = booking.ends_on if changes.ends_on is UNSET else changes.ends_on
        end_time = booking.end_time if changes.end_time is UNSET else changes.end_time
        if ends_on is None and changes.end_time is UNSET:
            end_time = None
        updated = replace(
            booking,
            kind=booking.kind if changes.kind is UNSET else changes.kind,
            title=booking.title if changes.title is UNSET else changes.title,
            provider=booking.provider if changes.provider is UNSET else changes.provider,
            reference=booking.reference if changes.reference is UNSET else changes.reference,
            starts_on=booking.starts_on if changes.starts_on is UNSET else changes.starts_on,
            start_time=booking.start_time if changes.start_time is UNSET else changes.start_time,
            ends_on=ends_on,
            end_time=end_time,
            location=booking.location if changes.location is UNSET else changes.location,
            note=booking.note if changes.note is UNSET else changes.note,
            document_id=(
                booking.document_id if changes.document_id is UNSET else changes.document_id
            ),
        )
        _check_booking_times(updated.starts_on, updated.start_time, updated.ends_on, end_time)
        if updated.document_id != booking.document_id:
            await self._check_document(workspace_id, updated.document_id)
        if updated == booking:
            return booking
        updated = replace(updated, updated_at=self._clock())
        await self._trips.put_booking(updated)
        await self._reminders.sync(trip)
        await self._transaction.commit()
        return updated

    async def delete_booking(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, booking_id: uuid.UUID
    ) -> None:
        """Delete the booking; its document stays in Documents."""
        trip = await self.get(workspace_id, trip_id)
        if not await self._trips.delete_booking(workspace_id, trip_id, booking_id):
            raise BookingNotFoundError
        await self._reminders.sync(trip)
        await self._transaction.commit()

    async def _check_document(self, workspace_id: uuid.UUID, document_id: uuid.UUID | None) -> None:
        if document_id is not None and not await self._trips.document_exists(
            workspace_id, document_id
        ):
            raise DocumentNotFoundError

    # Spending

    async def spending(self, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> TripSpending:
        trip = await self.get(workspace_id, trip_id)
        expenses = await self._trips.expenses(workspace_id, trip_id)
        return summarize(trip.budget, trip.budget_currency, expenses)

    async def expense_suggestions(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID
    ) -> list[TripExpense]:
        """Expenses and refunds from the day before the trip to the day after it that count
        towards no trip yet. None for a trip without dates."""
        trip = await self.get(workspace_id, trip_id)
        if trip.start_on is None or trip.end_on is None:
            return []
        return await self._trips.expense_suggestions(
            workspace_id,
            trip.start_on - timedelta(days=1),
            trip.end_on + timedelta(days=1),
            MAX_EXPENSE_SUGGESTIONS,
        )

    async def add_expenses(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_ids: Sequence[uuid.UUID]
    ) -> TripSpending:
        """Count expenses or refunds towards the trip. Ones already on it are left as they are.
        Raises `ExpenseNotFoundError` for anything that isn't an expense or refund in the
        workspace, `ExpenseOnAnotherTripError`, or `TripLimitError`."""
        await self.get(workspace_id, trip_id)
        fresh: list[uuid.UUID] = []
        for transaction_id in dict.fromkeys(transaction_ids):
            if await self._trips.expense_type(workspace_id, transaction_id) is None:
                raise ExpenseNotFoundError
            on = await self._trips.expense_trip(workspace_id, transaction_id)
            if on == trip_id:
                continue
            if on is not None:
                raise ExpenseOnAnotherTripError
            fresh.append(transaction_id)
        current = await self._trips.expenses(workspace_id, trip_id)
        if len(current) + len(fresh) > MAX_TRIP_EXPENSES:
            raise TripLimitError
        for transaction_id in fresh:
            await self._trips.link_expense(workspace_id, trip_id, transaction_id)
        if fresh:
            await self._transaction.commit()
        return await self.spending(workspace_id, trip_id)

    async def remove_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, transaction_id: uuid.UUID
    ) -> TripSpending:
        """Stop counting it towards the trip. It stays in Finance."""
        await self.get(workspace_id, trip_id)
        if not await self._trips.unlink_expense(workspace_id, trip_id, transaction_id):
            raise ExpenseNotFoundError
        await self._transaction.commit()
        return await self.spending(workspace_id, trip_id)

    async def record_expense(
        self, workspace_id: uuid.UUID, trip_id: uuid.UUID, draft: ExpenseDraft
    ) -> TripSpending:
        """Record a new expense in Finance and count it towards the trip, together. Finance's
        own errors (an account outside the workspace, a category that isn't an expense one)
        pass through."""
        await self.get(workspace_id, trip_id)
        if len(await self._trips.expenses(workspace_id, trip_id)) >= MAX_TRIP_EXPENSES:
            raise TripLimitError
        transaction = await self._finance.create(
            workspace_id,
            TransactionDraft(
                type="expense",
                amount=draft.amount,
                occurred_on=draft.occurred_on,
                description=draft.description,
                account_id=draft.account_id,
                category_id=draft.category_id,
                notes=draft.notes,
            ),
            commit=False,
        )
        await self._trips.link_expense(workspace_id, trip_id, transaction.id)
        await self._transaction.commit()
        return await self.spending(workspace_id, trip_id)

    def _new_packing_item(
        self,
        workspace_id: uuid.UUID,
        trip_id: uuid.UUID,
        draft: PackingDraft,
        position: int,
    ) -> PackingItem:
        now = self._clock()
        return PackingItem(
            id=uuid.uuid4(),
            workspace_id=workspace_id,
            trip_id=trip_id,
            label=draft.label,
            category=draft.category,
            quantity=draft.quantity,
            packed=False,
            position=position,
            created_at=now,
            updated_at=now,
        )
