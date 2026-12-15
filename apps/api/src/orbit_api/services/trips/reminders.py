"""What a trip's managed reminder announces next. Pure: no storage, no clock.

A trip with reminders on has alerts 7 days, 1 day, and 0 days before it starts, and one the day
before each booking, all at the trip's reminder time in its zone. The reminder points at the
earliest alert still ahead. Titles carry names, kinds, and days only: confirmation codes,
providers, and notes stay out of reminders.
"""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from orbit_api.services.reminders.managed import ReminderTarget
from orbit_api.services.reminders.recurrence import Schedule, local_to_utc
from orbit_api.services.trips.models import Booking, BookingKind, Trip

_TITLE_MAX = 200
_START_DAYS = (7, 1, 0)
_BOOKING_DAYS = 1

KIND_NAMES: dict[BookingKind, str] = {
    "flight": "Flight",
    "train": "Train",
    "bus": "Bus",
    "ferry": "Ferry",
    "stay": "Check-in",
    "car": "Car pick-up",
    "activity": "Activity",
    "other": "Booking",
}


@dataclass(frozen=True, slots=True)
class Alert:
    at: datetime
    kind: Literal["start", "booking"]
    # What it's about: the trip's name, or a booking's title.
    name: str
    # The booking's kind, for its title; `None` for the trip's start.
    booking_kind: BookingKind | None
    day: date
    days_before: int


def alerts(trip: Trip, bookings: Sequence[Booking]) -> Iterator[Alert]:
    """Every alert the trip's start and bookings produce, whether past or ahead."""
    zone = ZoneInfo(trip.timezone)

    def at(day: date) -> datetime:
        return local_to_utc(day, trip.reminder_time, zone)

    if trip.start_on is not None:
        for days in _START_DAYS:
            yield Alert(
                at(trip.start_on - timedelta(days=days)),
                "start",
                trip.name,
                None,
                trip.start_on,
                days,
            )
    for booking in bookings:
        yield Alert(
            at(booking.starts_on - timedelta(days=_BOOKING_DAYS)),
            "booking",
            booking.title,
            booking.kind,
            booking.starts_on,
            _BOOKING_DAYS,
        )


def reminder_target(
    trip: Trip, bookings: Sequence[Booking], now: datetime
) -> ReminderTarget | None:
    """What the trip's managed reminder should announce next, or `None` for nothing (reminders
    off, or every alert has passed)."""
    if not trip.reminders:
        return None
    upcoming = [alert for alert in alerts(trip, bookings) if alert.at > now]
    alert = min(
        upcoming,
        # The trip's own start before a booking at the same moment.
        key=lambda alert: (alert.at, alert.kind != "start", alert.name),
        default=None,
    )
    if alert is None:
        return None
    return ReminderTarget(
        schedule=Schedule(
            start_date=alert.day - timedelta(days=alert.days_before),
            time_of_day=trip.reminder_time,
            timezone=trip.timezone,
        ),
        title=_title(alert),
        description=f"{_clip(trip.name, 120)}: {alert.day.isoformat()}. Open Trips to see more.",
    )


def _when(days_before: int) -> str:
    if days_before == 0:
        return "today"
    if days_before == 1:
        return "tomorrow"
    return f"in {days_before} days"


def _clip(text: str, room: int) -> str:
    return text if len(text) <= room else text[: room - 1].rstrip() + "…"


def _title(alert: Alert) -> str:
    when = _when(alert.days_before)
    if alert.booking_kind is None:
        suffix = f" starts {when}"
        return _clip(alert.name, _TITLE_MAX - len(suffix)) + suffix
    prefix = f"{KIND_NAMES[alert.booking_kind]} {when}: "
    return prefix + _clip(alert.name, _TITLE_MAX - len(prefix))
