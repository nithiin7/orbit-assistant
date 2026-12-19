"""Where trips stand on a given day, for the briefing, the assistant, and the agent.

Pure: callers pass the trips, their bookings, and today. Nothing here reads confirmation codes,
providers' notes, or tickets: only names, places, dates, and counts.
"""

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Literal

from orbit_api.services.trips.models import Booking, Trip

TripPhase = Literal["idea", "upcoming", "ongoing", "past"]


def phase(trip: Trip, today: date) -> TripPhase:
    """A trip without dates is an idea; otherwise where today falls against its dates."""
    if trip.start_on is None or trip.end_on is None:
        return "idea"
    if today < trip.start_on:
        return "upcoming"
    if today > trip.end_on:
        return "past"
    return "ongoing"


@dataclass(frozen=True, slots=True)
class TripOutlook:
    trip: Trip
    phase: TripPhase
    # Days until it starts (upcoming), or which day of the trip today is (ongoing, from 1).
    days_away: int | None
    day_number: int | None
    # Days the trip lasts, counting both ends.
    length: int | None


def outlook(trip: Trip, today: date) -> TripOutlook:
    current = phase(trip, today)
    start, end = trip.start_on, trip.end_on
    return TripOutlook(
        trip=trip,
        phase=current,
        days_away=(start - today).days if start is not None and current == "upcoming" else None,
        day_number=(today - start).days + 1 if start is not None and current == "ongoing" else None,
        length=(end - start).days + 1 if start is not None and end is not None else None,
    )


def coming_up(trips: Sequence[Trip], today: date, horizon: int) -> list[TripOutlook]:
    """Trips under way, then trips starting within `horizon` days, soonest first."""
    found = [outlook(trip, today) for trip in trips]
    ongoing = [entry for entry in found if entry.phase == "ongoing"]
    upcoming = [
        entry
        for entry in found
        if entry.phase == "upcoming" and entry.days_away is not None and entry.days_away <= horizon
    ]
    ongoing.sort(key=lambda entry: (entry.trip.start_on or today, entry.trip.name.casefold()))
    upcoming.sort(key=lambda entry: (entry.days_away or 0, entry.trip.name.casefold()))
    return [*ongoing, *upcoming]


def route_text(trip: Trip) -> str:
    """The route, such as "Tokyo -> Kyoto"; empty without destinations."""
    return " -> ".join(destination.name for destination in trip.destinations)


def when_text(entry: TripOutlook) -> str:
    """Such as "starts today", "starts in 3 days", "day 2 of 7", "ended", or "no dates yet"."""
    if entry.phase == "idea":
        return "no dates yet"
    if entry.phase == "past":
        return "ended"
    if entry.phase == "ongoing":
        return f"day {entry.day_number} of {entry.length}"
    if entry.days_away == 0:
        return "starts today"
    if entry.days_away == 1:
        return "starts tomorrow"
    return f"starts in {entry.days_away} days"


def bookings_on(bookings: Sequence[Booking], day: date) -> list[Booking]:
    """Bookings starting on `day`, untimed first, then by time and title."""
    found = [booking for booking in bookings if booking.starts_on == day]
    found.sort(
        key=lambda booking: (
            booking.start_time is not None,
            booking.start_time or booking.created_at.time(),
            booking.title.casefold(),
        )
    )
    return found


def nights_without_stay(trip: Trip, bookings: Sequence[Booking]) -> list[date]:
    """The trip's nights (each day but the last) that no stay booking covers."""
    if trip.start_on is None or trip.end_on is None:
        return []
    stays = [
        (b.starts_on, b.ends_on or b.starts_on + timedelta(days=1))
        for b in bookings
        if b.kind == "stay"
    ]
    nights: list[date] = []
    night = trip.start_on
    while night < trip.end_on:
        if not any(start <= night < end for start, end in stays):
            nights.append(night)
        night += timedelta(days=1)
    return nights
