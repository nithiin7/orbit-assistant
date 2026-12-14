"""Garage types: a person's vehicles, their papers, services, and fuel or charging entries."""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Literal

from orbit_api.services.finance.money import Currency
from orbit_api.utils.changes import UNSET, Change

BodyStyle = Literal["hatchback", "sedan", "suv", "muv", "pickup", "van", "motorbike", "scooter"]
FuelType = Literal["petrol", "diesel", "cng", "electric", "hybrid", "lpg"]
PaperKind = Literal[
    "insurance",
    "puc",
    "registration",
    "road_tax",
    "fitness",
    "permit",
    "warranty",
    "roadside_assistance",
    "other",
]
InsuranceType = Literal["comprehensive", "third_party", "own_damage"]
FuelUnit = Literal["litre", "kg", "kwh"]
# `none`: the paper never lapses. `expiring`: within `DUE_SOON_DAYS`.
PaperStatus = Literal["valid", "expiring", "expired", "none"]
ServiceStatus = Literal["ok", "due_soon", "overdue"]

MAX_NAME_LENGTH = 60
MAX_REGISTRATION_LENGTH = 20
MAX_IDENTIFIER_LENGTH = 32
MAX_PROVIDER_LENGTH = 120
MAX_NUMBER_LENGTH = 60
MAX_NOTES_LENGTH = 2000
MAX_ODOMETER_KM = 9_999_999
MAX_QUANTITY_MILLI = 10_000_000
MAX_REMIND_DAYS = 90
MIN_YEAR = 1900
MAX_YEAR = 2100

# A paper or service this close is shown as due soon.
DUE_SOON_DAYS = 30
DUE_SOON_KM = 1000
DEFAULT_REMINDER_TIME = time(9, 0)
DEFAULT_COLOUR = "#9ca3af"


@dataclass(frozen=True, slots=True)
class Owner:
    """Whose garage this is: one person in one workspace. Every query filters by both."""

    workspace_id: uuid.UUID
    user_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class RecordInFinance:
    """Record the cost as an expense in Finance too, in the same commit."""

    account_id: uuid.UUID
    category_id: uuid.UUID | None


@dataclass(frozen=True, slots=True)
class Vehicle:
    id: uuid.UUID
    owner: Owner
    body_style: BodyStyle
    fuel_type: FuelType
    make: str
    model: str
    variant: str
    nickname: str
    year: int | None
    # Upper case letters and digits; empty when not registered yet.
    registration_number: str
    # `#rrggbb`.
    colour: str
    purchased_on: date | None
    purchase_price: int | None
    currency: Currency
    odometer_km: int | None
    chassis_number: str
    engine_number: str
    notes: str
    reminder_time: time
    timezone: str
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class VehicleDraft:
    make: str
    model: str
    timezone: str
    body_style: BodyStyle = "hatchback"
    fuel_type: FuelType = "petrol"
    variant: str = ""
    nickname: str = ""
    year: int | None = None
    registration_number: str = ""
    colour: str = DEFAULT_COLOUR
    purchased_on: date | None = None
    purchase_price: int | None = None
    currency: Currency = "INR"
    odometer_km: int | None = None
    chassis_number: str = ""
    engine_number: str = ""
    notes: str = ""
    reminder_time: time = DEFAULT_REMINDER_TIME


@dataclass(frozen=True, slots=True)
class VehicleChanges:
    """A partial update. `UNSET` leaves a field as it is; `None` clears an optional one."""

    body_style: Change[BodyStyle] = UNSET
    fuel_type: Change[FuelType] = UNSET
    make: Change[str] = UNSET
    model: Change[str] = UNSET
    variant: Change[str] = UNSET
    nickname: Change[str] = UNSET
    year: Change[int | None] = UNSET
    registration_number: Change[str] = UNSET
    colour: Change[str] = UNSET
    purchased_on: Change[date | None] = UNSET
    purchase_price: Change[int | None] = UNSET
    currency: Change[Currency] = UNSET
    odometer_km: Change[int | None] = UNSET
    chassis_number: Change[str] = UNSET
    engine_number: Change[str] = UNSET
    notes: Change[str] = UNSET
    reminder_time: Change[time] = UNSET
    timezone: Change[str] = UNSET
    archived: Change[bool] = UNSET


@dataclass(frozen=True, slots=True)
class Paper:
    id: uuid.UUID
    owner: Owner
    vehicle_id: uuid.UUID
    kind: PaperKind
    # The paper's name for `other`; empty for the named kinds.
    label: str
    provider: str
    number: str
    starts_on: date | None
    # `None` for a paper that never lapses.
    expires_on: date | None
    cost: int | None
    currency: Currency
    # Insurance only.
    insurance_type: InsuranceType | None
    insured_value: int | None
    no_claim_bonus: int | None
    document_id: uuid.UUID | None
    # Days before `expires_on` to remind; `None` means no reminder.
    remind_days_before: int | None
    notes: str
    # The renewal's expense in Finance, when the user asked for one.
    transaction_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class PaperDraft:
    kind: PaperKind
    label: str = ""
    provider: str = ""
    number: str = ""
    starts_on: date | None = None
    expires_on: date | None = None
    cost: int | None = None
    currency: Currency = "INR"
    insurance_type: InsuranceType | None = None
    insured_value: int | None = None
    no_claim_bonus: int | None = None
    document_id: uuid.UUID | None = None
    remind_days_before: int | None = DUE_SOON_DAYS
    notes: str = ""
    record: RecordInFinance | None = None


@dataclass(frozen=True, slots=True)
class PaperChanges:
    """A partial update. The kind stays; `None` clears an optional field."""

    label: Change[str] = UNSET
    provider: Change[str] = UNSET
    number: Change[str] = UNSET
    starts_on: Change[date | None] = UNSET
    expires_on: Change[date | None] = UNSET
    cost: Change[int | None] = UNSET
    currency: Change[Currency] = UNSET
    insurance_type: Change[InsuranceType | None] = UNSET
    insured_value: Change[int | None] = UNSET
    no_claim_bonus: Change[int | None] = UNSET
    document_id: Change[uuid.UUID | None] = UNSET
    remind_days_before: Change[int | None] = UNSET
    notes: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class ServiceEntry:
    id: uuid.UUID
    owner: Owner
    vehicle_id: uuid.UUID
    serviced_on: date
    odometer_km: int | None
    garage: str
    work_done: str
    cost: int | None
    currency: Currency
    next_due_on: date | None
    next_due_km: int | None
    transaction_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class ServiceDraft:
    serviced_on: date
    work_done: str
    odometer_km: int | None = None
    garage: str = ""
    cost: int | None = None
    currency: Currency = "INR"
    next_due_on: date | None = None
    next_due_km: int | None = None
    record: RecordInFinance | None = None


@dataclass(frozen=True, slots=True)
class ServiceChanges:
    serviced_on: Change[date] = UNSET
    work_done: Change[str] = UNSET
    odometer_km: Change[int | None] = UNSET
    garage: Change[str] = UNSET
    cost: Change[int | None] = UNSET
    currency: Change[Currency] = UNSET
    next_due_on: Change[date | None] = UNSET
    next_due_km: Change[int | None] = UNSET


@dataclass(frozen=True, slots=True)
class FuelEntry:
    id: uuid.UUID
    owner: Owner
    vehicle_id: uuid.UUID
    filled_on: date
    odometer_km: int | None
    # Thousandths of `unit`: 32.5 litres is 32500.
    quantity_milli: int
    unit: FuelUnit
    cost: int | None
    currency: Currency
    full_tank: bool
    station: str
    transaction_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class FuelDraft:
    filled_on: date
    quantity_milli: int
    unit: FuelUnit = "litre"
    odometer_km: int | None = None
    cost: int | None = None
    currency: Currency = "INR"
    full_tank: bool = True
    station: str = ""
    record: RecordInFinance | None = None


@dataclass(frozen=True, slots=True)
class FuelChanges:
    filled_on: Change[date] = UNSET
    quantity_milli: Change[int] = UNSET
    unit: Change[FuelUnit] = UNSET
    odometer_km: Change[int | None] = UNSET
    cost: Change[int | None] = UNSET
    currency: Change[Currency] = UNSET
    full_tank: Change[bool] = UNSET
    station: Change[str] = UNSET


@dataclass(frozen=True, slots=True)
class CurrentPaper:
    """The paper of its kind that runs latest, with its status today."""

    paper: Paper
    status: PaperStatus
    # Negative once expired; `None` for a paper that never lapses.
    days_left: int | None


@dataclass(frozen=True, slots=True)
class NextService:
    due_on: date | None
    due_km: int | None
    status: ServiceStatus
    days_left: int | None
    km_left: int | None


@dataclass(frozen=True, slots=True)
class Mileage:
    """Distance per unit of fuel or charge, from full-tank entries. `None` until two full
    entries with readings exist."""

    # Kilometres per unit, in thousandths: 18.25 km/l is 18250.
    latest_milli: int | None
    average_milli: int | None
    # Minor units of fuel cost per kilometre, over the same span as the average.
    cost_per_km: int | None
    unit: FuelUnit | None


@dataclass(frozen=True, slots=True)
class VehicleSummary:
    """A vehicle and what the garage shows about it."""

    vehicle: Vehicle
    papers: tuple[CurrentPaper, ...]
    odometer_km: int | None
    next_service: NextService | None
    mileage: Mileage


@dataclass(frozen=True, slots=True)
class VehicleDetail:
    summary: VehicleSummary
    # Every paper, history included: newest expiry first.
    papers: tuple[Paper, ...]
    services: tuple[ServiceEntry, ...]
    fuel: tuple[FuelEntry, ...]


class VehicleNotFoundError(Exception):
    """The vehicle does not exist for this person in this workspace."""


class GarageEntryNotFoundError(Exception):
    """The paper, service, or fuel entry does not exist on this vehicle."""


class GarageError(Exception):
    """A value that doesn't fit, such as a document from another workspace."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message
