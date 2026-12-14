"""Garage calculations: paper status, current papers, the next service, mileage, and the
reminder a vehicle's dates call for. Pure functions, so no database."""

import uuid
from dataclasses import replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Any

from orbit_api.services.garage.models import (
    FuelEntry,
    FuelUnit,
    Owner,
    Paper,
    PaperKind,
    ServiceEntry,
    Vehicle,
)
from orbit_api.services.garage.status import (
    current_papers,
    latest_odometer,
    mileage,
    next_service,
    paper_status,
    reminder_target,
    summarize,
)

OWNER = Owner(workspace_id=uuid.uuid4(), user_id=uuid.uuid4())
NOW = datetime(2030, 3, 1, 6, 0, tzinfo=UTC)
TODAY = NOW.date()
CREATED = datetime(2030, 1, 1, tzinfo=UTC)


def vehicle(**fields: Any) -> Vehicle:
    base = Vehicle(
        id=uuid.uuid4(),
        owner=OWNER,
        body_style="hatchback",
        fuel_type="petrol",
        make="Maruti",
        model="Swift",
        variant="",
        nickname="",
        year=2022,
        registration_number="KA01AB1234",
        colour="#c81e1e",
        purchased_on=None,
        purchase_price=None,
        currency="INR",
        odometer_km=None,
        chassis_number="",
        engine_number="",
        notes="",
        reminder_time=time(9, 0),
        timezone="UTC",
        archived_at=None,
        created_at=CREATED,
        updated_at=CREATED,
    )
    return replace(base, **fields)


def paper(
    kind: PaperKind = "insurance",
    expires_on: date | None = None,
    *,
    remind: int | None = 30,
    label: str = "",
    created_at: datetime = CREATED,
) -> Paper:
    return Paper(
        id=uuid.uuid4(),
        owner=OWNER,
        vehicle_id=uuid.uuid4(),
        kind=kind,
        label=label,
        provider="",
        number="",
        starts_on=None,
        expires_on=expires_on,
        cost=None,
        currency="INR",
        insurance_type=None,
        insured_value=None,
        no_claim_bonus=None,
        document_id=None,
        remind_days_before=remind,
        notes="",
        transaction_id=None,
        created_at=created_at,
        updated_at=created_at,
    )


def service(
    on: date,
    *,
    km: int | None = None,
    due_on: date | None = None,
    due_km: int | None = None,
) -> ServiceEntry:
    return ServiceEntry(
        id=uuid.uuid4(),
        owner=OWNER,
        vehicle_id=uuid.uuid4(),
        serviced_on=on,
        odometer_km=km,
        garage="",
        work_done="Oil change",
        cost=None,
        currency="INR",
        next_due_on=due_on,
        next_due_km=due_km,
        transaction_id=None,
        created_at=CREATED,
        updated_at=CREATED,
    )


def fill(
    day: int,
    litres: float,
    km: int | None,
    *,
    full: bool = True,
    cost: int | None = None,
    unit: FuelUnit = "litre",
) -> FuelEntry:
    return FuelEntry(
        id=uuid.uuid4(),
        owner=OWNER,
        vehicle_id=uuid.uuid4(),
        filled_on=date(2030, 1, day),
        odometer_km=km,
        quantity_milli=round(litres * 1000),
        unit=unit,
        cost=cost,
        currency="INR",
        full_tank=full,
        station="",
        transaction_id=None,
        created_at=CREATED,
        updated_at=CREATED,
    )


def test_paper_status() -> None:
    assert paper_status(None, TODAY) == "none"
    assert paper_status(TODAY - timedelta(days=1), TODAY) == "expired"
    assert paper_status(TODAY, TODAY) == "expiring"
    assert paper_status(TODAY + timedelta(days=30), TODAY) == "expiring"
    assert paper_status(TODAY + timedelta(days=31), TODAY) == "valid"


def test_current_papers_pick_the_one_that_runs_latest() -> None:
    old = paper(expires_on=date(2030, 1, 10))
    renewed = paper(expires_on=date(2031, 1, 10))
    puc = paper("puc", date(2030, 3, 20))
    lifetime_tax = paper("road_tax", None)
    fastag = paper("other", date(2030, 2, 1), label="FASTag")
    fastag_again = paper("other", date(2031, 2, 1), label="fastag")
    rsa = paper("other", date(2030, 5, 1), label="Club")

    current = current_papers([puc, old, renewed, lifetime_tax, fastag, rsa, fastag_again], TODAY)

    assert [item.paper for item in current] == [renewed, puc, lifetime_tax, rsa, fastag_again]
    assert [item.status for item in current] == ["valid", "expiring", "none", "valid", "valid"]
    assert current[1].days_left == 19
    assert current[2].days_left is None


def test_latest_odometer_is_the_highest_reading_anywhere() -> None:
    car = vehicle(odometer_km=12_000)
    assert latest_odometer(car, [], []) == 12_000
    assert latest_odometer(car, [service(TODAY, km=15_000)], [fill(1, 30, 14_000)]) == 15_000
    assert latest_odometer(vehicle(), [], []) is None


def test_next_service_by_date_and_reading() -> None:
    assert next_service([], 10_000, TODAY) is None
    assert next_service([service(TODAY)], 10_000, TODAY) is None

    later = service(TODAY, due_on=TODAY + timedelta(days=90), due_km=20_000)
    upcoming = next_service([later], 10_000, TODAY)
    assert upcoming is not None
    assert (upcoming.status, upcoming.days_left, upcoming.km_left) == ("ok", 90, 10_000)

    near = next_service([later], 19_500, TODAY)
    assert near is not None and near.status == "due_soon"
    past = next_service([later], 20_000, TODAY)
    assert past is not None and past.status == "overdue"

    # The latest service decides, even if an older one had a sooner date.
    older = service(TODAY - timedelta(days=200), due_on=TODAY - timedelta(days=10))
    assert next_service([older, later], 10_000, TODAY) == upcoming


def test_mileage_between_full_tanks_counts_every_fill() -> None:
    assert mileage([]).average_milli is None
    entries = [
        fill(1, 30, 10_000, cost=300_000),
        # A part fill and a fill with no reading count towards the next full tank.
        fill(5, 10, 10_200, full=False, cost=100_000),
        fill(8, 10, None, full=False, cost=100_000),
        fill(12, 20, 10_800, cost=200_000),
        fill(20, 25, 11_300, cost=250_000),
    ]
    result = mileage(entries)
    # 800 km on 40 L, then 500 km on 25 L.
    assert result.latest_milli == 20_000
    assert result.average_milli == 20_000
    # ₹6,500 of fuel over 1,300 km: ₹5 a km.
    assert result.cost_per_km == 500
    assert result.unit == "litre"


def test_mileage_needs_two_full_tanks_and_one_unit() -> None:
    assert mileage([fill(1, 30, 10_000)]).latest_milli is None
    # The newest entry's unit wins; earlier CNG fills are left out.
    switched = [fill(1, 8, 10_000, unit="kg"), fill(2, 30, 10_100), fill(3, 20, 10_400)]
    result = mileage(switched)
    assert result.unit == "litre"
    assert result.average_milli == 15_000
    # Without every cost, there's no cost per km.
    assert result.cost_per_km is None


def test_reminder_announces_the_earliest_alert_still_ahead() -> None:
    car = vehicle(nickname="Red Swift")
    insurance = paper(expires_on=TODAY + timedelta(days=40))
    puc = paper("puc", TODAY + timedelta(days=12), remind=15)
    summary = summarize(car, [insurance, puc], [], [], NOW)

    target = reminder_target(summary, NOW)
    # The 15-day alert has passed; the 7-day follow-up is next.
    assert target is not None
    assert target.title == "Red Swift: Pollution certificate expires in 7 days"
    assert target.schedule.start_date == TODAY + timedelta(days=5)
    assert target.schedule.time_of_day == time(9, 0)
    assert "KA01AB1234" not in target.title + target.description

    # Later, the insurance's 30-day alert comes before the certificate's last one.
    later = NOW + timedelta(days=9)
    target = reminder_target(summarize(car, [insurance, puc], [], [], later), later)
    assert target is not None
    assert target.title == "Red Swift: Insurance expires in 30 days"


def test_reminder_for_the_next_service_and_none_when_archived() -> None:
    car = vehicle()
    due = service(TODAY - timedelta(days=170), due_on=TODAY + timedelta(days=1))
    target = reminder_target(summarize(car, [], [due], [], NOW), NOW)
    assert target is not None
    assert target.title == "Maruti Swift: service due tomorrow"

    no_reminder = paper(expires_on=TODAY + timedelta(days=5), remind=None)
    assert reminder_target(summarize(car, [no_reminder], [], [], NOW), NOW) is None
    archived = vehicle(archived_at=NOW)
    assert reminder_target(summarize(archived, [], [due], [], NOW), NOW) is None
