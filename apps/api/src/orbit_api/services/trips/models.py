"""Trip types: a journey, the places it goes to, its itinerary, packing list, and bookings."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Literal

from orbit_api.services.finance.money import Currency
from orbit_api.services.places.models import Location, PlaceStatus
from orbit_api.utils.changes import UNSET, Change

MAX_NAME_LENGTH = 120
MAX_NOTE_LENGTH = 2000
MAX_TITLE_LENGTH = 200
MAX_LOCATION_LENGTH = 200
MAX_LABEL_LENGTH = 120
MAX_QUANTITY = 99
MAX_PROVIDER_LENGTH = 120
MAX_REFERENCE_LENGTH = 64
# The most destinations, itinerary items, and packing items one trip holds.
MAX_DESTINATIONS = 30
MAX_ITINERARY_ITEMS = 500
MAX_PACKING_ITEMS = 300
MAX_BOOKINGS = 100
MAX_TRIP_EXPENSES = 500
# The most expenses offered as suggestions from a trip's dates.
MAX_EXPENSE_SUGGESTIONS = 200
DEFAULT_REMINDER_TIME = time(9, 0)
# The longest trip, in days, so an itinerary stays a list a person can read.
MAX_TRIP_DAYS = 366

PackingCategory = Literal["clothes", "toiletries", "documents", "electronics", "health", "other"]
BookingKind = Literal["flight", "train", "bus", "ferry", "stay", "car", "activity", "other"]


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
    # The managed reminder (before the trip starts and before each booking): on or off, and
    # when it fires in which IANA zone.
    reminders: bool = True
    reminder_time: time = DEFAULT_REMINDER_TIME
    timezone: str = "UTC"
    # What the trip should cost, in minor units of `budget_currency`; both set or both empty.
    budget: int | None = None
    budget_currency: Currency | None = None
    # Counts for showing progress without loading the lists.
    itinerary_count: int = 0
    packing_total: int = 0
    packing_packed: int = 0
    booking_count: int = 0
    # Expenses less refunds counted towards the trip in `budget_currency` (0 without a budget),
    # and how many transactions count towards it in any currency.
    spent: int = 0
    expense_count: int = 0


@dataclass(frozen=True, slots=True)
class TripDraft:
    name: str
    start_on: date | None = None
    end_on: date | None = None
    note: str = ""
    reminders: bool = True
    reminder_time: time = DEFAULT_REMINDER_TIME
    timezone: str = "UTC"
    budget: tuple[int, Currency] | None = None


@dataclass(frozen=True, slots=True)
class TripChanges:
    """A partial update. `UNSET` leaves a field as it is; dates are changed together, and both
    `None` clears them."""

    name: Change[str] = UNSET
    dates: Change[tuple[date, date] | None] = UNSET
    note: Change[str] = UNSET
    reminders: Change[bool] = UNSET
    reminder_time: Change[time] = UNSET
    timezone: Change[str] = UNSET
    # The amount and currency together; `None` clears the budget.
    budget: Change[tuple[int, Currency] | None] = UNSET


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


@dataclass(frozen=True, slots=True)
class Booking:
    """A flight, train, stay, car, or activity booked for a trip. It may fall outside the
    trip's dates, such as a flight the night before."""

    id: uuid.UUID
    workspace_id: uuid.UUID
    trip_id: uuid.UUID
    kind: BookingKind
    title: str
    provider: str
    reference: str
    starts_on: date
    start_time: time | None
    # The end (arrival, check-out) is optional; an end time needs an end day.
    ends_on: date | None
    end_time: time | None
    location: str
    note: str
    # The ticket or voucher in Documents, if kept there.
    document_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class BookingDraft:
    kind: BookingKind
    title: str
    starts_on: date
    provider: str = ""
    reference: str = ""
    start_time: time | None = None
    ends_on: date | None = None
    end_time: time | None = None
    location: str = ""
    note: str = ""
    document_id: uuid.UUID | None = None


@dataclass(frozen=True, slots=True)
class BookingChanges:
    kind: Change[BookingKind] = UNSET
    title: Change[str] = UNSET
    provider: Change[str] = UNSET
    reference: Change[str] = UNSET
    starts_on: Change[date] = UNSET
    start_time: Change[time | None] = UNSET
    ends_on: Change[date | None] = UNSET
    end_time: Change[time | None] = UNSET
    location: Change[str] = UNSET
    note: Change[str] = UNSET
    document_id: Change[uuid.UUID | None] = UNSET


@dataclass(frozen=True, slots=True)
class TripBooking:
    """A booking with its trip's name, for the calendar."""

    booking: Booking
    trip_name: str


ExpenseType = Literal["expense", "refund"]


@dataclass(frozen=True, slots=True)
class TripExpense:
    """A Finance expense or refund counted towards a trip, as the trip shows it."""

    transaction_id: uuid.UUID
    type: ExpenseType
    amount: int
    currency: Currency
    occurred_on: date
    description: str
    category_id: uuid.UUID | None
    category_name: str | None
    account_id: uuid.UUID
    account_name: str


@dataclass(frozen=True, slots=True)
class ExpenseDraft:
    """A new expense to record in Finance and count towards the trip."""

    account_id: uuid.UUID
    amount: int
    occurred_on: date
    description: str
    category_id: uuid.UUID | None = None
    notes: str = ""


@dataclass(frozen=True, slots=True)
class CurrencyTotal:
    currency: Currency
    # Expenses less refunds; negative if refunds came to more.
    spent: int


@dataclass(frozen=True, slots=True)
class CategoryTotal:
    category_id: uuid.UUID | None
    # `None` for expenses without a category.
    name: str | None
    spent: int


@dataclass(frozen=True, slots=True)
class TripSpending:
    budget: int | None
    budget_currency: Currency | None
    # Newest first.
    expenses: tuple[TripExpense, ...]
    # Per currency, the budget's first, then the rest by most spent.
    totals: tuple[CurrencyTotal, ...]
    # Per category in the main currency (the budget's, or else the one with most spent), by
    # most spent.
    categories: tuple[CategoryTotal, ...]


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


class BookingNotFoundError(Exception):
    """The booking is not on this trip."""


class BookingTimesError(Exception):
    """A booking ends before it starts, or has an end time without an end day."""


class ExpenseNotFoundError(Exception):
    """The transaction isn't an expense or refund in this workspace, or isn't on this trip."""


class ExpenseOnAnotherTripError(Exception):
    """The transaction already counts towards another trip."""


class TripLimitError(Exception):
    """The trip already holds the most destinations, itinerary items, packing items, or bookings
    allowed."""
