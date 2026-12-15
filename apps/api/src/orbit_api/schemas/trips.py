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

from orbit_api.schemas.common import multi_line, single_line
from orbit_api.schemas.places import PlaceLocation
from orbit_api.services.places.models import PlaceStatus
from orbit_api.services.trips.models import (
    MAX_DESTINATIONS,
    MAX_LOCATION_LENGTH,
    MAX_NAME_LENGTH,
    MAX_NOTE_LENGTH,
    MAX_TITLE_LENGTH,
    Destination,
    ItineraryChanges,
    ItineraryDraft,
    ItineraryItem,
    Trip,
    TripChanges,
    TripDraft,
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

    def to_draft(self) -> TripDraft:
        return TripDraft(name=self.name, start_on=self.start_on, end_on=self.end_on, note=self.note)


class UpdateTripRequest(BaseModel):
    """Change some of a trip's fields. Dates change together: send both, or both null to
    clear them."""

    model_config = ConfigDict(extra="forbid")

    name: TripName | None = None
    start_on: date | None = None
    end_on: date | None = None
    note: TripNote | None = None

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        _require_values(self, {"start_on", "end_on"})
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
