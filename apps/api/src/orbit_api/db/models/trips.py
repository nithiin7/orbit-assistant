"""Trips: a journey's dates, the places it goes to, its day-by-day itinerary, and what to pack.

Trips belong to the workspace, like places. Child rows carry `workspace_id`, and composite
foreign keys keep them in their trip's (and place's) workspace.
"""

import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now


def _trip_fk() -> ForeignKeyConstraint:
    """A child row stays in its trip's workspace and goes when the trip does."""
    return ForeignKeyConstraint(
        ["trip_id", "workspace_id"], ["trips.id", "trips.workspace_id"], ondelete="CASCADE"
    )


class TripModel(Base):
    """A trip. Dates are both set or both empty (a trip still being dreamt up). Deleting it
    deletes its destinations and itinerary; the places stay."""

    __tablename__ = "trips"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 120", name="name_length"),
        CheckConstraint("length(note) <= 2000", name="note_length"),
        CheckConstraint(
            "(start_on IS NULL AND end_on IS NULL)"
            " OR (start_on IS NOT NULL AND end_on IS NOT NULL AND end_on >= start_on)",
            name="dates",
        ),
        Index("ix_trips_workspace_start", "workspace_id", "start_on"),
        UniqueConstraint("id", "workspace_id", name="uq_trips_id_workspace"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(120))
    start_on: Mapped[date | None] = mapped_column(Date)
    end_on: Mapped[date | None] = mapped_column(Date)
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class TripDestinationModel(Base):
    """A place the trip goes to, in route order. Deleting the place removes it from the trip."""

    __tablename__ = "trip_destinations"
    __table_args__ = (
        CheckConstraint("position >= 0", name="position_range"),
        _trip_fk(),
        ForeignKeyConstraint(
            ["place_id", "workspace_id"], ["places.id", "places.workspace_id"], ondelete="CASCADE"
        ),
        UniqueConstraint("trip_id", "place_id", name="uq_trip_destinations_trip_place"),
        Index("ix_trip_destinations_place", "place_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    trip_id: Mapped[uuid.UUID]
    place_id: Mapped[uuid.UUID]
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class TripItineraryItemModel(Base):
    """Something planned on one day of a trip, optionally at a time."""

    __tablename__ = "trip_itinerary_items"
    __table_args__ = (
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("length(location) <= 200", name="location_length"),
        CheckConstraint("length(note) <= 2000", name="note_length"),
        CheckConstraint(
            "end_time IS NULL OR (start_time IS NOT NULL AND end_time >= start_time)",
            name="times",
        ),
        _trip_fk(),
        Index("ix_trip_itinerary_items_trip_day", "trip_id", "day"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    trip_id: Mapped[uuid.UUID]
    day: Mapped[date] = mapped_column(Date)
    start_time: Mapped[time | None] = mapped_column(Time)
    end_time: Mapped[time | None] = mapped_column(Time)
    title: Mapped[str] = mapped_column(String(200))
    # Where it happens, in the user's words. Empty when not given.
    location: Mapped[str] = mapped_column(String(200))
    note: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class TripPackingItemModel(Base):
    """Something to pack for a trip, in a category, ticked off once it's packed."""

    __tablename__ = "trip_packing_items"
    __table_args__ = (
        CheckConstraint("length(label) BETWEEN 1 AND 120", name="label_length"),
        CheckConstraint(
            "category IN ('clothes', 'toiletries', 'documents', 'electronics', 'health', 'other')",
            name="category",
        ),
        CheckConstraint("quantity BETWEEN 1 AND 99", name="quantity_range"),
        CheckConstraint("position >= 0", name="position_range"),
        _trip_fk(),
        Index("ix_trip_packing_items_trip", "trip_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    trip_id: Mapped[uuid.UUID]
    label: Mapped[str] = mapped_column(String(120))
    category: Mapped[str] = mapped_column(String(16))
    quantity: Mapped[int] = mapped_column(Integer)
    packed: Mapped[bool]
    # Order within the list; new items go last.
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
