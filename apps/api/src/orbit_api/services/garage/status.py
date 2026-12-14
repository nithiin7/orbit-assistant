"""What the garage works out from a vehicle's records: each paper's status, the next service,
the latest odometer reading, mileage, and the reminder the vehicle's dates call for. Pure
functions of the records and the time, so they're tested without a database.

A vehicle has one managed reminder, pointed at the earliest alert still ahead. A current paper
with an expiry date and `remind_days_before` alerts that many days before it, then 7 days, 1 day,
and on the day (only the offsets no larger than `remind_days_before`); the next service by date
alerts 7 days, 1 day, and on the day. Alerts fall at the vehicle's reminder time in its zone, and
those already past are never sent late. Archived vehicles have no reminder.
"""

from collections.abc import Iterable, Iterator, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Literal
from zoneinfo import ZoneInfo

from orbit_api.services.garage.models import (
    DUE_SOON_DAYS,
    DUE_SOON_KM,
    CurrentPaper,
    FuelEntry,
    Mileage,
    NextService,
    Paper,
    PaperKind,
    PaperStatus,
    ServiceEntry,
    Vehicle,
    VehicleSummary,
)
from orbit_api.services.reminders.managed import ReminderTarget
from orbit_api.services.reminders.recurrence import Schedule, local_to_utc

_REMINDER_TITLE_MAX = 200
_FOLLOW_UP_DAYS = (7, 1, 0)

PAPER_NAMES: dict[PaperKind, str] = {
    "insurance": "Insurance",
    "puc": "Pollution certificate",
    "registration": "Registration",
    "road_tax": "Road tax",
    "fitness": "Fitness certificate",
    "permit": "Permit",
    "warranty": "Warranty",
    "roadside_assistance": "Roadside assistance",
    "other": "Paper",
}


def today_in(timezone: str, now: datetime) -> date:
    return now.astimezone(ZoneInfo(timezone)).date()


def display_name(vehicle: Vehicle) -> str:
    return vehicle.nickname or f"{vehicle.make} {vehicle.model}"


def paper_name(paper: Paper) -> str:
    return paper.label if paper.kind == "other" else PAPER_NAMES[paper.kind]


def paper_status(expires_on: date | None, today: date) -> PaperStatus:
    if expires_on is None:
        return "none"
    if expires_on < today:
        return "expired"
    if expires_on <= today + timedelta(days=DUE_SOON_DAYS):
        return "expiring"
    return "valid"


def _runs_until(paper: Paper) -> tuple[date, datetime]:
    # A paper that never lapses outlasts any that do; ties go to the newest.
    return (paper.expires_on or date.max, paper.created_at)


def current_papers(papers: Iterable[Paper], today: date) -> tuple[CurrentPaper, ...]:
    """The paper of each kind (each label, for `other`) that runs latest, in kind order."""
    latest: dict[tuple[PaperKind, str], Paper] = {}
    for paper in papers:
        key = (paper.kind, paper.label.casefold() if paper.kind == "other" else "")
        held = latest.get(key)
        if held is None or _runs_until(paper) > _runs_until(held):
            latest[key] = paper
    order = list(PAPER_NAMES)
    chosen = sorted(latest.values(), key=lambda paper: (order.index(paper.kind), paper.label))
    return tuple(
        CurrentPaper(
            paper=paper,
            status=paper_status(paper.expires_on, today),
            days_left=(paper.expires_on - today).days if paper.expires_on else None,
        )
        for paper in chosen
    )


def latest_odometer(
    vehicle: Vehicle, services: Iterable[ServiceEntry], fuel: Iterable[FuelEntry]
) -> int | None:
    """The highest reading the user typed anywhere for the vehicle."""
    readings = [vehicle.odometer_km]
    readings += [entry.odometer_km for entry in services]
    readings += [entry.odometer_km for entry in fuel]
    known = [reading for reading in readings if reading is not None]
    return max(known, default=None)


def next_service(
    services: Iterable[ServiceEntry], odometer_km: int | None, today: date
) -> NextService | None:
    """When the latest service says the next one is due, by date, reading, or both."""
    latest = max(services, key=lambda entry: (entry.serviced_on, entry.created_at), default=None)
    if latest is None or (latest.next_due_on is None and latest.next_due_km is None):
        return None
    days_left = (latest.next_due_on - today).days if latest.next_due_on else None
    km_left = (
        latest.next_due_km - odometer_km
        if latest.next_due_km is not None and odometer_km is not None
        else None
    )
    if (days_left is not None and days_left < 0) or (km_left is not None and km_left <= 0):
        status = "overdue"
    elif (days_left is not None and days_left <= DUE_SOON_DAYS) or (
        km_left is not None and km_left <= DUE_SOON_KM
    ):
        status = "due_soon"
    else:
        status = "ok"
    return NextService(
        due_on=latest.next_due_on,
        due_km=latest.next_due_km,
        status=status,
        days_left=days_left,
        km_left=km_left,
    )


def _per_unit_milli(distance_km: int, quantity_milli: int) -> int:
    """Kilometres per unit in thousandths, rounded half up."""
    return (distance_km * 1_000_000 * 2 + quantity_milli) // (quantity_milli * 2)


def mileage(entries: Sequence[FuelEntry]) -> Mileage:
    """Distance per unit between full-tank entries with readings, counting every fill in
    between. Only the unit of the newest entry counts, so a switch from petrol to CNG starts
    afresh."""
    ordered = sorted(entries, key=lambda entry: (entry.filled_on, entry.created_at))
    if not ordered:
        return Mileage(latest_milli=None, average_milli=None, cost_per_km=None, unit=None)
    unit = ordered[-1].unit
    ordered = [entry for entry in ordered if entry.unit == unit]
    latest: int | None = None
    total_km = total_quantity = 0
    costed_km = costed_cost = 0
    anchor: FuelEntry | None = None
    quantity = 0
    cost: int | None = 0
    for entry in ordered:
        if anchor is not None:
            quantity += entry.quantity_milli
            cost = None if cost is None or entry.cost is None else cost + entry.cost
        if not entry.full_tank or entry.odometer_km is None:
            continue
        if anchor is not None and anchor.odometer_km is not None:
            distance = entry.odometer_km - anchor.odometer_km
            if distance > 0 and quantity > 0:
                latest = _per_unit_milli(distance, quantity)
                total_km += distance
                total_quantity += quantity
                if cost is not None:
                    costed_km += distance
                    costed_cost += cost
        anchor, quantity, cost = entry, 0, 0
    return Mileage(
        latest_milli=latest,
        average_milli=_per_unit_milli(total_km, total_quantity) if total_quantity else None,
        cost_per_km=(costed_cost * 2 + costed_km) // (costed_km * 2) if costed_km else None,
        unit=unit,
    )


def summarize(
    vehicle: Vehicle,
    papers: Iterable[Paper],
    services: Sequence[ServiceEntry],
    fuel: Sequence[FuelEntry],
    now: datetime,
) -> VehicleSummary:
    today = today_in(vehicle.timezone, now)
    odometer = latest_odometer(vehicle, services, fuel)
    return VehicleSummary(
        vehicle=vehicle,
        papers=current_papers(papers, today),
        odometer_km=odometer,
        next_service=next_service(services, odometer, today),
        mileage=mileage(fuel),
    )


@dataclass(frozen=True, slots=True)
class Alert:
    at: datetime
    kind: Literal["paper", "service"]
    name: str
    day: date
    days_before: int


def alerts(vehicle: Vehicle, summary: VehicleSummary) -> Iterator[Alert]:
    """Every alert the vehicle's current papers and next service produce."""
    zone = ZoneInfo(vehicle.timezone)

    def at(day: date) -> datetime:
        return local_to_utc(day, vehicle.reminder_time, zone)

    for current in summary.papers:
        paper = current.paper
        if paper.expires_on is None or paper.remind_days_before is None:
            continue
        lead = paper.remind_days_before
        for days in sorted({lead, *(d for d in _FOLLOW_UP_DAYS if d <= lead)}, reverse=True):
            day = paper.expires_on - timedelta(days=days)
            yield Alert(at(day), "paper", paper_name(paper), paper.expires_on, days)
    service = summary.next_service
    if service is not None and service.due_on is not None:
        for days in _FOLLOW_UP_DAYS:
            day = service.due_on - timedelta(days=days)
            yield Alert(at(day), "service", "Service", service.due_on, days)


def reminder_target(summary: VehicleSummary, now: datetime) -> ReminderTarget | None:
    """What the vehicle's managed reminder should announce next, or `None` for nothing."""
    vehicle = summary.vehicle
    if vehicle.archived_at is not None:
        return None
    upcoming = [alert for alert in alerts(vehicle, summary) if alert.at > now]
    alert = min(upcoming, key=lambda alert: (alert.at, alert.kind, alert.name), default=None)
    if alert is None:
        return None
    return ReminderTarget(
        schedule=Schedule(
            start_date=alert.day - timedelta(days=alert.days_before),
            time_of_day=vehicle.reminder_time,
            timezone=vehicle.timezone,
        ),
        title=_title(display_name(vehicle), alert),
        # Names and dates only: plates, policy numbers, and costs stay out of reminders.
        description=f"{'Due date' if alert.kind == 'service' else 'Expiry date'}: "
        f"{alert.day.isoformat()}. Open Garage to see more.",
    )


def _when(days_before: int) -> str:
    if days_before == 0:
        return "today"
    if days_before == 1:
        return "tomorrow"
    return f"in {days_before} days"


def _title(vehicle: str, alert: Alert) -> str:
    when = _when(alert.days_before)
    suffix = (
        f": service due {when}" if alert.kind == "service" else f": {alert.name} expires {when}"
    )
    room = _REMINDER_TITLE_MAX - len(suffix)
    name = vehicle if len(vehicle) <= room else vehicle[: room - 1].rstrip() + "…"
    return name + suffix
