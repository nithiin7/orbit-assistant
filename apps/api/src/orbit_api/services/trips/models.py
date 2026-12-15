"""Trip types: a journey, the places it goes to, its itinerary, and its packing list."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Literal

from orbit_api.services.places.models import Location, PlaceStatus
from orbit_api.utils.changes import UNSET, Change

MAX_NAME_LENGTH = 120
MAX_NOTE_LENGTH = 2000
MAX_TITLE_LENGTH = 200
MAX_LOCATION_LENGTH = 200
MAX_LABEL_LENGTH = 120
MAX_QUANTITY = 99
# The most destinations, itinerary items, and packing items one trip holds.
MAX_DESTINATIONS = 30
MAX_ITINERARY_ITEMS = 500
MAX_PACKING_ITEMS = 300
# The longest trip, in days, so an itinerary stays a list a person can read.
MAX_TRIP_DAYS = 366

PackingCategory = Literal["clothes", "toiletries", "documents", "electronics", "health", "other"]


@dataclass(frozen=True, slots=True)
class Destination:
    """A place a trip goes to, with the place's details for showing it."""

    id: uuid.UUID
    place_id: uuid.UUID
    position: int
    name: str
    locality: str
    country_code: str
    location: Location | None
    status: PlaceStatus


@dataclass(frozen=True, slots=True)
class Trip:
    id: uuid.UUID
    workspace_id: uuid.UUID
    name: str
    # Both set or both empty: a trip without dates is still being dreamt up.
    start_on: date | None
    end_on: date | None
    note: str
    # In route order.
    destinations: tuple[Destination, ...]
    created_at: datetime
    updated_at: datetime
    # Counts for showing progress without loading the lists.
    itinerary_count: int = 0
    packing_total: int = 0
    packing_packed: int = 0


@dataclass(frozen=True, slots=True)
class TripDraft:
    name: str
    start_on: date | None = None
    end_on: date | None = None
    note: str = ""


@dataclass(frozen=True, slots=True)
class TripChanges:
    """A partial update. `UNSET` leaves a field as it is; dates are changed together, and both
    `None` clears them."""

    name: Change[str] = UNSET
    dates: Change[tuple[date, date] | None] = UNSET
    note: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class ItineraryItem:
    id: uuid.UUID
    workspace_id: uuid.UUID
    trip_id: uuid.UUID
    day: date
    start_time: time | None
    # Only with a start time, and not before it.
    end_time: time | None
    title: str
    location: str
    note: str
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ItineraryDraft:
    day: date
    title: str
    start_time: time | None = None
    end_time: time | None = None
    location: str = ""
    note: str = ""


@dataclass(frozen=True, slots=True)
class ItineraryChanges:
    day: Change[date] = UNSET
    start_time: Change[time | None] = UNSET
    end_time: Change[time | None] = UNSET
    title: Change[str] = UNSET
    location: Change[str] = UNSET
    note: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class PackingItem:
    id: uuid.UUID
    workspace_id: uuid.UUID
    trip_id: uuid.UUID
    label: str
    category: PackingCategory
    quantity: int
    packed: bool
    position: int
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class PackingDraft:
    label: str
    category: PackingCategory = "other"
    quantity: int = 1


@dataclass(frozen=True, slots=True)
class PackingChanges:
    label: Change[str] = UNSET
    category: Change[PackingCategory] = UNSET
    quantity: Change[int] = UNSET
    packed: Change[bool] = UNSET


class TripNotFoundError(Exception):
    """The trip does not exist in this workspace."""


class DestinationNotFoundError(Exception):
    """The destination is not on this trip."""


class ItineraryItemNotFoundError(Exception):
    """The itinerary item is not on this trip."""


class TripDatesError(Exception):
    """The trip's dates are out of order or span too long."""


class ItineraryDayError(Exception):
    """An itinerary day falls outside the trip's dates, or the trip has no dates yet."""


class ItineraryTimesError(Exception):
    """An end time was given without a start time, or before it."""


class DuplicateDestinationError(Exception):
    """The place is already on this trip."""


class DestinationOrderError(Exception):
    """A new destination order didn't name each of the trip's destinations exactly once."""


class PackingItemNotFoundError(Exception):
    """The packing item is not on this trip's list."""


class DuplicatePackingItemError(Exception):
    """Something with that name is already on the list."""


class TripLimitError(Exception):
    """The trip already holds the most destinations, itinerary items, or packing items allowed."""
