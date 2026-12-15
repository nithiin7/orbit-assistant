"""Trip models."""

import uuid
from datetime import date, datetime, time
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.common import TimeZoneName, multi_line, single_line
from orbit_api.schemas.finance import Amount, Description, Notes
from orbit_api.schemas.places import PlaceLocation
from orbit_api.services.finance.money import Currency
from orbit_api.services.places.models import PlaceStatus
from orbit_api.services.trips.models import (
    DEFAULT_REMINDER_TIME,
    MAX_DESTINATIONS,
    MAX_LABEL_LENGTH,
    MAX_LOCATION_LENGTH,
    MAX_NAME_LENGTH,
    MAX_NOTE_LENGTH,
    MAX_PACKING_ITEMS,
    MAX_PROVIDER_LENGTH,
    MAX_QUANTITY,
    MAX_REFERENCE_LENGTH,
    MAX_TITLE_LENGTH,
    MAX_TRIP_EXPENSES,
    Booking,
    BookingChanges,
    BookingDraft,
    BookingKind,
    CategoryTotal,
    CurrencyTotal,
    Destination,
    ExpenseDraft,
    ItineraryChanges,
    ItineraryDraft,
    ItineraryItem,
    PackingCategory,
    PackingChanges,
    PackingDraft,
    PackingItem,
    Trip,
    TripBooking,
    TripChanges,
    TripDraft,
    TripExpense,
    TripSpending,
)
from orbit_api.utils.changes import UNSET

TripName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_LENGTH),
    AfterValidator(single_line),
]
TripNote = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_NOTE_LENGTH),
    AfterValidator(multi_line),
]
ItemTitle = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_TITLE_LENGTH),
    AfterValidator(single_line),
]
ItemLocation = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_LOCATION_LENGTH),
    AfterValidator(single_line),
]


def _require_values(model: BaseModel, nullable: set[str]) -> None:
    """A partial update names at least one field, and only `nullable` ones may be null."""
    if not model.model_fields_set:
        raise ValueError("include at least one field to change")
    for name in model.model_fields_set - nullable:
        if getattr(model, name) is None:
            raise ValueError(f"{name} cannot be null")


class TripDestinationResponse(BaseModel):
    id: uuid.UUID
    place_id: uuid.UUID
    name: str
    locality: str = Field(description="The place's city or region. Empty when not given.")
    country_code: str = Field(description="ISO 3166-1 alpha-2, upper case.")
    location: PlaceLocation | None = Field(description="The place's pin, when it has one.")
    status: PlaceStatus = Field(description="Whether the place has been visited yet.")

    @classmethod
    def of(cls, destination: Destination) -> "TripDestinationResponse":
        return cls(
            id=destination.id,
            place_id=destination.place_id,
            name=destination.name,
            locality=destination.locality,
            country_code=destination.country_code,
            location=PlaceLocation.of(destination.location) if destination.location else None,
            status=destination.status,
        )


class TripResponse(BaseModel):
    id: uuid.UUID
    name: str
    start_on: date | None = Field(description="Set together with `end_on`, or both null.")
    end_on: date | None
    note: str = Field(description="Empty when not given.")
    destinations: list[TripDestinationResponse] = Field(description="In route order.")
    itinerary_count: int = Field(description="How many things are planned on the itinerary.")
    packing_total: int = Field(description="How many things are on the packing list.")
    packing_packed: int = Field(description="How many of those are packed.")
    booking_count: int = Field(description="How many bookings the trip has.")
    reminders: bool = Field(
        description="Whether the trip's reminder announces its start and each booking."
    )
    reminder_time: time = Field(description="When its reminders fire, in `timezone`.")
    timezone: str = Field(description="IANA time zone for its reminders.")
    budget: int | None = Field(
        description="What the trip should cost, in minor units of `budget_currency`."
    )
    budget_currency: Currency | None
    spent: int = Field(
        description="Expenses less refunds counted towards the trip in `budget_currency`; 0 "
        "without a budget."
    )
    expense_count: int = Field(description="How many transactions count towards the trip.")
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, trip: Trip) -> "TripResponse":
        return cls(
            id=trip.id,
            name=trip.name,
            start_on=trip.start_on,
            end_on=trip.end_on,
            note=trip.note,
            destinations=[TripDestinationResponse.of(d) for d in trip.destinations],
            itinerary_count=trip.itinerary_count,
            packing_total=trip.packing_total,
            packing_packed=trip.packing_packed,
            booking_count=trip.booking_count,
            reminders=trip.reminders,
            reminder_time=trip.reminder_time,
            timezone=trip.timezone,
            budget=trip.budget,
            budget_currency=trip.budget_currency,
            spent=trip.spent,
            expense_count=trip.expense_count,
            created_at=trip.created_at,
            updated_at=trip.updated_at,
        )


class TripsResponse(BaseModel):
    trips: list[TripResponse] = Field(
        description="Dated trips by start date, then trips without dates, newest first."
    )


class CreateTripRequest(BaseModel):
    """Add a trip. Dates are optional while it's still an idea, but come as a pair."""

    model_config = ConfigDict(extra="forbid")

    name: TripName
    start_on: date | None = None
    end_on: date | None = None
    note: TripNote = ""
    reminders: bool = Field(
        default=True,
        description="Remind 7 days, 1 day, and on the day before it starts, and the day before "
        "each booking.",
    )
    reminder_time: time | None = Field(
        default=None, description="When reminders fire; 09:00 if omitted."
    )
    timezone: TimeZoneName | None = Field(
        default=None, description="Reminder time zone; the user's zone if omitted."
    )
    budget: Amount | None = Field(default=None, description="Set with `budget_currency`.")
    budget_currency: Currency | None = None

    @model_validator(mode="after")
    def _check_budget(self) -> Self:
        if (self.budget is None) != (self.budget_currency is None):
            raise ValueError("budget and budget_currency are both set or both null")
        return self

    def to_draft(self, default_timezone: str | None) -> TripDraft:
        return TripDraft(
            name=self.name,
            start_on=self.start_on,
            end_on=self.end_on,
            note=self.note,
            reminders=self.reminders,
            reminder_time=self.reminder_time or DEFAULT_REMINDER_TIME,
            timezone=self.timezone or default_timezone or "UTC",
            budget=(
                (self.budget, self.budget_currency)
                if self.budget is not None and self.budget_currency is not None
                else None
            ),
        )


class UpdateTripRequest(BaseModel):
    """Change some of a trip's fields. Dates change together: send both, or both null to
    clear them."""

    model_config = ConfigDict(extra="forbid")

    name: TripName | None = None
    start_on: date | None = None
    end_on: date | None = None
    note: TripNote | None = None
    reminders: bool | None = None
    reminder_time: time | None = None
    timezone: TimeZoneName | None = None
    budget: Amount | None = Field(
        default=None, description="Sent with `budget_currency`; both null clear the budget."
    )
    budget_currency: Currency | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, {"start_on", "end_on", "budget", "budget_currency"})
        if len(self.model_fields_set & {"budget", "budget_currency"}) == 1:
            raise ValueError("send budget and budget_currency together")
        if (self.budget is None) != (self.budget_currency is None):
            raise ValueError("budget and budget_currency are both set or both null")
        dates = self.model_fields_set & {"start_on", "end_on"}
        if len(dates) == 1:
            raise ValueError("send start_on and end_on together")
        if (self.start_on is None) != (self.end_on is None):
            raise ValueError("start_on and end_on are both set or both null")
        return self

    def to_changes(self) -> TripChanges:
        dates: tuple[date, date] | None = (
            (self.start_on, self.end_on)
            if self.start_on is not None and self.end_on is not None
            else None
        )
        return TripChanges(
            name=self.name if self.name is not None else UNSET,
            dates=dates if "start_on" in self.model_fields_set else UNSET,
            note=self.note if self.note is not None else UNSET,
            reminders=self.reminders if self.reminders is not None else UNSET,
            reminder_time=self.reminder_time if self.reminder_time is not None else UNSET,
            timezone=self.timezone if self.timezone is not None else UNSET,
            budget=(
                (
                    (self.budget, self.budget_currency)
                    if self.budget is not None and self.budget_currency is not None
                    else None
                )
                if "budget" in self.model_fields_set
                else UNSET
            ),
        )


class AddTripDestinationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    place_id: uuid.UUID = Field(description="A place in this workspace.")


class ReorderTripDestinationsRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    destination_ids: list[uuid.UUID] = Field(
        max_length=MAX_DESTINATIONS,
        description="Every destination on the trip, once each, in the new route order.",
    )


class TripItineraryItemResponse(BaseModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    day: date
    start_time: time | None
    end_time: time | None = Field(description="Only with a start time, and not before it.")
    title: str
    location: str = Field(description="Where it happens. Empty when not given.")
    note: str = Field(description="Empty when not given.")
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, item: ItineraryItem) -> "TripItineraryItemResponse":
        return cls(
            id=item.id,
            trip_id=item.trip_id,
            day=item.day,
            start_time=item.start_time,
            end_time=item.end_time,
            title=item.title,
            location=item.location,
            note=item.note,
            created_at=item.created_at,
            updated_at=item.updated_at,
        )


class TripItineraryResponse(BaseModel):
    items: list[TripItineraryItemResponse] = Field(
        description="By day, untimed items first, then by start time."
    )


class CreateTripItineraryItemRequest(BaseModel):
    """Plan something on a day within the trip's dates."""

    model_config = ConfigDict(extra="forbid")

    day: date
    title: ItemTitle
    start_time: time | None = None
    end_time: time | None = None
    location: ItemLocation = ""
    note: TripNote = ""

    def to_draft(self) -> ItineraryDraft:
        return ItineraryDraft(
            day=self.day,
            title=self.title,
            start_time=self.start_time,
            end_time=self.end_time,
            location=self.location,
            note=self.note,
        )


class UpdateTripItineraryItemRequest(BaseModel):
    """Change some of an item's fields. `start_time: null` clears both times; `end_time: null`
    clears the end time."""

    model_config = ConfigDict(extra="forbid")

    day: date | None = None
    title: ItemTitle | None = None
    start_time: time | None = None
    end_time: time | None = None
    location: ItemLocation | None = None
    note: TripNote | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, {"start_time", "end_time"})
        return self

    def to_changes(self) -> ItineraryChanges:
        fields = self.model_fields_set
        return ItineraryChanges(
            day=self.day if self.day is not None else UNSET,
            start_time=self.start_time if "start_time" in fields else UNSET,
            end_time=self.end_time if "end_time" in fields else UNSET,
            title=self.title if self.title is not None else UNSET,
            location=self.location if self.location is not None else UNSET,
            note=self.note if self.note is not None else UNSET,
        )


PackingLabel = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_LABEL_LENGTH),
    AfterValidator(single_line),
]
Quantity = Annotated[int, Field(ge=1, le=MAX_QUANTITY)]


class TripPackingItemResponse(BaseModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    label: str
    category: PackingCategory
    quantity: int
    packed: bool
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, item: PackingItem) -> "TripPackingItemResponse":
        return cls(
            id=item.id,
            trip_id=item.trip_id,
            label=item.label,
            category=item.category,
            quantity=item.quantity,
            packed=item.packed,
            created_at=item.created_at,
            updated_at=item.updated_at,
        )


class TripPackingResponse(BaseModel):
    items: list[TripPackingItemResponse] = Field(description="In the order they were added.")

    @classmethod
    def of(cls, items: list[PackingItem]) -> "TripPackingResponse":
        return cls(items=[TripPackingItemResponse.of(item) for item in items])


class CreateTripPackingItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: PackingLabel
    category: PackingCategory = "other"
    quantity: Quantity = 1

    def to_draft(self) -> PackingDraft:
        return PackingDraft(label=self.label, category=self.category, quantity=self.quantity)


class AddTripPackingItemsRequest(BaseModel):
    """Add several things at once. Names already on the list are skipped."""

    model_config = ConfigDict(extra="forbid")

    items: list[CreateTripPackingItemRequest] = Field(min_length=1, max_length=MAX_PACKING_ITEMS)


class UpdateTripPackingItemRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    label: PackingLabel | None = None
    category: PackingCategory | None = None
    quantity: Quantity | None = None
    packed: bool | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, set())
        return self

    def to_changes(self) -> PackingChanges:
        return PackingChanges(
            label=self.label if self.label is not None else UNSET,
            category=self.category if self.category is not None else UNSET,
            quantity=self.quantity if self.quantity is not None else UNSET,
            packed=self.packed if self.packed is not None else UNSET,
        )


class SetTripPackingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    packed: bool = Field(description="Tick off everything, or clear every tick.")


BookingTitle = ItemTitle
BookingProvider = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_PROVIDER_LENGTH),
    AfterValidator(single_line),
]
BookingReference = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_REFERENCE_LENGTH),
    AfterValidator(single_line),
]


class TripBookingResponse(BaseModel):
    id: uuid.UUID
    trip_id: uuid.UUID
    kind: BookingKind
    title: str
    provider: str = Field(description="Who it's with, such as an airline or hotel.")
    reference: str = Field(description="The confirmation code. Empty when not given.")
    starts_on: date = Field(description="Departure, check-in, or pick-up day.")
    start_time: time | None
    ends_on: date | None = Field(description="Arrival, check-out, or drop-off day, if known.")
    end_time: time | None = Field(description="Only with `ends_on`.")
    location: str = Field(description="Where, in the user's words. Empty when not given.")
    note: str = Field(description="Empty when not given.")
    document_id: uuid.UUID | None = Field(description="The ticket or voucher in Documents.")
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, booking: Booking) -> "TripBookingResponse":
        return cls(
            id=booking.id,
            trip_id=booking.trip_id,
            kind=booking.kind,
            title=booking.title,
            provider=booking.provider,
            reference=booking.reference,
            starts_on=booking.starts_on,
            start_time=booking.start_time,
            ends_on=booking.ends_on,
            end_time=booking.end_time,
            location=booking.location,
            note=booking.note,
            document_id=booking.document_id,
            created_at=booking.created_at,
            updated_at=booking.updated_at,
        )


class TripBookingsResponse(BaseModel):
    bookings: list[TripBookingResponse] = Field(
        description="By start day, untimed ones first, then by start time."
    )


class TripCalendarBookingResponse(BaseModel):
    """A booking with its trip's name, for the calendar."""

    booking: TripBookingResponse
    trip_name: str

    @classmethod
    def of(cls, entry: TripBooking) -> "TripCalendarBookingResponse":
        return cls(booking=TripBookingResponse.of(entry.booking), trip_name=entry.trip_name)


class TripCalendarBookingsResponse(BaseModel):
    bookings: list[TripCalendarBookingResponse] = Field(description="By start day.")


class CreateTripBookingRequest(BaseModel):
    """Add a booking. It may fall outside the trip's dates."""

    model_config = ConfigDict(extra="forbid")

    kind: BookingKind
    title: BookingTitle
    starts_on: date
    start_time: time | None = None
    ends_on: date | None = None
    end_time: time | None = None
    provider: BookingProvider = ""
    reference: BookingReference = ""
    location: ItemLocation = ""
    note: TripNote = ""
    document_id: uuid.UUID | None = Field(default=None, description="A document in this workspace.")

    def to_draft(self) -> BookingDraft:
        return BookingDraft(
            kind=self.kind,
            title=self.title,
            starts_on=self.starts_on,
            start_time=self.start_time,
            ends_on=self.ends_on,
            end_time=self.end_time,
            provider=self.provider,
            reference=self.reference,
            location=self.location,
            note=self.note,
            document_id=self.document_id,
        )


class UpdateTripBookingRequest(BaseModel):
    """Change some of a booking's fields. `ends_on: null` clears the end time too; `null`
    clears `start_time`, `end_time`, or `document_id`."""

    model_config = ConfigDict(extra="forbid")

    kind: BookingKind | None = None
    title: BookingTitle | None = None
    starts_on: date | None = None
    start_time: time | None = None
    ends_on: date | None = None
    end_time: time | None = None
    provider: BookingProvider | None = None
    reference: BookingReference | None = None
    location: ItemLocation | None = None
    note: TripNote | None = None
    document_id: uuid.UUID | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, {"start_time", "ends_on", "end_time", "document_id"})
        return self

    def to_changes(self) -> BookingChanges:
        fields = self.model_fields_set
        return BookingChanges(
            kind=self.kind if self.kind is not None else UNSET,
            title=self.title if self.title is not None else UNSET,
            starts_on=self.starts_on if self.starts_on is not None else UNSET,
            start_time=self.start_time if "start_time" in fields else UNSET,
            ends_on=self.ends_on if "ends_on" in fields else UNSET,
            end_time=self.end_time if "end_time" in fields else UNSET,
            provider=self.provider if self.provider is not None else UNSET,
            reference=self.reference if self.reference is not None else UNSET,
            location=self.location if self.location is not None else UNSET,
            note=self.note if self.note is not None else UNSET,
            document_id=self.document_id if "document_id" in fields else UNSET,
        )


class TripExpenseResponse(BaseModel):
    """A Finance expense or refund counted towards the trip."""

    transaction_id: uuid.UUID
    type: str = Field(description="`expense` or `refund` (a refund takes its amount back off).")
    amount: int = Field(description="Minor units, always positive.")
    currency: Currency
    occurred_on: date
    description: str
    category_id: uuid.UUID | None
    category_name: str | None = Field(description="Null without a category.")
    account_id: uuid.UUID
    account_name: str

    @classmethod
    def of(cls, expense: TripExpense) -> "TripExpenseResponse":
        return cls(
            transaction_id=expense.transaction_id,
            type=expense.type,
            amount=expense.amount,
            currency=expense.currency,
            occurred_on=expense.occurred_on,
            description=expense.description,
            category_id=expense.category_id,
            category_name=expense.category_name,
            account_id=expense.account_id,
            account_name=expense.account_name,
        )


class TripCurrencyTotalResponse(BaseModel):
    currency: Currency
    spent: int = Field(description="Expenses less refunds, in minor units; may be negative.")

    @classmethod
    def of(cls, total: CurrencyTotal) -> "TripCurrencyTotalResponse":
        return cls(currency=total.currency, spent=total.spent)


class TripCategoryTotalResponse(BaseModel):
    category_id: uuid.UUID | None
    name: str | None = Field(description="Null for expenses without a category.")
    spent: int

    @classmethod
    def of(cls, total: CategoryTotal) -> "TripCategoryTotalResponse":
        return cls(category_id=total.category_id, name=total.name, spent=total.spent)


class TripSpendingResponse(BaseModel):
    budget: int | None
    budget_currency: Currency | None
    totals: list[TripCurrencyTotalResponse] = Field(
        description="Per currency, never converted: the budget's first, then by most spent."
    )
    categories: list[TripCategoryTotalResponse] = Field(
        description="Per category in the first currency of `totals`, by most spent."
    )
    expenses: list[TripExpenseResponse] = Field(description="Newest first.")

    @classmethod
    def of(cls, spending: TripSpending) -> "TripSpendingResponse":
        return cls(
            budget=spending.budget,
            budget_currency=spending.budget_currency,
            totals=[TripCurrencyTotalResponse.of(total) for total in spending.totals],
            categories=[TripCategoryTotalResponse.of(total) for total in spending.categories],
            expenses=[TripExpenseResponse.of(expense) for expense in spending.expenses],
        )


class TripExpenseSuggestionsResponse(BaseModel):
    expenses: list[TripExpenseResponse] = Field(
        description="Expenses and refunds from the day before the trip to the day after it "
        "that count towards no trip yet, newest first."
    )


class AddTripExpensesRequest(BaseModel):
    """Count existing Finance expenses or refunds towards the trip."""

    model_config = ConfigDict(extra="forbid")

    transaction_ids: list[uuid.UUID] = Field(min_length=1, max_length=MAX_TRIP_EXPENSES)


class RecordTripExpenseRequest(BaseModel):
    """Record a new expense in Finance and count it towards the trip."""

    model_config = ConfigDict(extra="forbid")

    account_id: uuid.UUID = Field(description="An account in this workspace; sets the currency.")
    amount: Amount
    occurred_on: date
    description: Description
    category_id: uuid.UUID | None = Field(default=None, description="An expense category.")
    notes: Notes = ""

    def to_draft(self) -> ExpenseDraft:
        return ExpenseDraft(
            account_id=self.account_id,
            amount=self.amount,
            occurred_on=self.occurred_on,
            description=self.description,
            category_id=self.category_id,
            notes=self.notes,
        )
