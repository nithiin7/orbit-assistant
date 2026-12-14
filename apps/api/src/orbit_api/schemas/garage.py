"""Garage models: vehicles, their papers, services, and fuel or charging entries."""

import re
import uuid
from datetime import date, datetime, time
from typing import Annotated, Any, ClassVar, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.common import TimeZoneName, multi_line, single_line
from orbit_api.schemas.finance import Amount
from orbit_api.services.finance.money import Currency
from orbit_api.services.garage.models import (
    DEFAULT_COLOUR,
    DEFAULT_REMINDER_TIME,
    DUE_SOON_DAYS,
    MAX_IDENTIFIER_LENGTH,
    MAX_NAME_LENGTH,
    MAX_NOTES_LENGTH,
    MAX_NUMBER_LENGTH,
    MAX_ODOMETER_KM,
    MAX_PROVIDER_LENGTH,
    MAX_QUANTITY_MILLI,
    MAX_REGISTRATION_LENGTH,
    MAX_REMIND_DAYS,
    MAX_YEAR,
    MIN_YEAR,
    BodyStyle,
    CurrentPaper,
    FuelChanges,
    FuelDraft,
    FuelEntry,
    FuelType,
    FuelUnit,
    InsuranceType,
    Mileage,
    NextService,
    Paper,
    PaperChanges,
    PaperDraft,
    PaperKind,
    PaperStatus,
    RecordInFinance,
    ServiceChanges,
    ServiceDraft,
    ServiceEntry,
    ServiceStatus,
    Vehicle,
    VehicleChanges,
    VehicleDetail,
    VehicleDraft,
    VehicleSummary,
)


def _registration(value: str) -> str:
    """Upper case, without the spaces and dashes people type: `ka 01-ab 1234` is `KA01AB1234`."""
    plate = re.sub(r"[\s\-.]", "", value).upper()
    if not re.fullmatch(r"[A-Z0-9]*", plate):
        raise ValueError("use letters and digits only")
    if len(plate) > MAX_REGISTRATION_LENGTH:
        raise ValueError(f"at most {MAX_REGISTRATION_LENGTH} letters and digits")
    return plate


def _identifier(value: str) -> str:
    return re.sub(r"\s", "", value).upper()


def _colour(value: str) -> str:
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", value):
        raise ValueError("use a hex colour such as #1f2937")
    return value.lower()


Name = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NAME_LENGTH),
    AfterValidator(single_line),
]
OptionalName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_NAME_LENGTH),
    AfterValidator(single_line),
]
Registration = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=40),
    AfterValidator(_registration),
]
Identifier = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_IDENTIFIER_LENGTH),
    AfterValidator(single_line),
    AfterValidator(_identifier),
]
Colour = Annotated[str, AfterValidator(_colour)]
Provider = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_PROVIDER_LENGTH),
    AfterValidator(single_line),
]
Reference = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_NUMBER_LENGTH),
    AfterValidator(single_line),
]
Notes = Annotated[
    str,
    StringConstraints(strip_whitespace=True, max_length=MAX_NOTES_LENGTH),
    AfterValidator(multi_line),
]
WorkDone = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=MAX_NOTES_LENGTH),
    AfterValidator(multi_line),
]
Odometer = Annotated[int, Field(ge=0, le=MAX_ODOMETER_KM, description="Kilometres.")]
Year = Annotated[int, Field(ge=MIN_YEAR, le=MAX_YEAR)]
RemindDays = Annotated[
    int,
    Field(
        ge=0,
        le=MAX_REMIND_DAYS,
        description="Days before expiry to remind (0 is on the day); null for no reminder. "
        "Reminders follow up 7 days, 1 day, and on the day.",
    ),
]
NoClaimBonus = Annotated[int, Field(ge=0, le=100, description="A whole percentage.")]
QuantityMilli = Annotated[
    int,
    Field(
        gt=0,
        le=MAX_QUANTITY_MILLI,
        description="Thousandths of the unit: 32.5 litres is 32500.",
    ),
]


class _Update(BaseModel):
    """A partial update: omitted fields keep their values, and only the fields named in
    `NULLABLE` may be null, which clears them."""

    model_config = ConfigDict(extra="forbid")

    NULLABLE: ClassVar[frozenset[str]] = frozenset()

    @model_validator(mode="after")
    def _check_fields(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        for name in self.model_fields_set - self.NULLABLE:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self

    def _provided(self) -> dict[str, Any]:
        return {name: getattr(self, name) for name in self.model_fields_set}


class GarageFinanceRecordRequest(BaseModel):
    """Record the cost as an expense in Finance too, in the same commit."""

    model_config = ConfigDict(extra="forbid")

    account_id: uuid.UUID = Field(description="The account it was paid from, in the same currency.")
    category_id: uuid.UUID | None = Field(default=None, description="An expense category.")

    def to_record(self) -> RecordInFinance:
        return RecordInFinance(account_id=self.account_id, category_id=self.category_id)


# Vehicles


class CreateVehicleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    make: Name
    model: Name
    body_style: BodyStyle = "hatchback"
    fuel_type: FuelType = "petrol"
    variant: OptionalName = ""
    nickname: OptionalName = ""
    year: Year | None = None
    registration_number: Registration = Field(
        default="", description="Stored as upper-case letters and digits; empty if not yet."
    )
    colour: Colour = Field(default=DEFAULT_COLOUR, description="`#rrggbb`.")
    purchased_on: date | None = None
    purchase_price: Amount | None = None
    currency: Currency = "INR"
    odometer_km: Odometer | None = None
    chassis_number: Identifier = ""
    engine_number: Identifier = ""
    notes: Notes = ""
    reminder_time: time | None = Field(
        default=None, description="When reminders fire; 09:00 if omitted."
    )
    timezone: TimeZoneName | None = Field(
        default=None, description="Reminder time zone; the user's zone if omitted."
    )

    def to_draft(self, default_timezone: str | None) -> VehicleDraft:
        return VehicleDraft(
            make=self.make,
            model=self.model,
            body_style=self.body_style,
            fuel_type=self.fuel_type,
            variant=self.variant,
            nickname=self.nickname,
            year=self.year,
            registration_number=self.registration_number,
            colour=self.colour,
            purchased_on=self.purchased_on,
            purchase_price=self.purchase_price,
            currency=self.currency,
            odometer_km=self.odometer_km,
            chassis_number=self.chassis_number,
            engine_number=self.engine_number,
            notes=self.notes,
            reminder_time=self.reminder_time or DEFAULT_REMINDER_TIME,
            timezone=self.timezone or default_timezone or "UTC",
        )


class UpdateVehicleRequest(_Update):
    """Change some of a vehicle's fields. `archived: true` hides it from the garage and stops
    its reminders (for a vehicle sold or scrapped); its history stays."""

    NULLABLE = frozenset({"year", "purchased_on", "purchase_price", "odometer_km"})

    make: Name | None = None
    model: Name | None = None
    body_style: BodyStyle | None = None
    fuel_type: FuelType | None = None
    variant: OptionalName | None = None
    nickname: OptionalName | None = None
    year: Year | None = None
    registration_number: Registration | None = None
    colour: Colour | None = None
    purchased_on: date | None = None
    purchase_price: Amount | None = None
    currency: Currency | None = None
    odometer_km: Odometer | None = None
    chassis_number: Identifier | None = None
    engine_number: Identifier | None = None
    notes: Notes | None = None
    reminder_time: time | None = None
    timezone: TimeZoneName | None = None
    archived: bool | None = None

    def to_changes(self) -> VehicleChanges:
        return VehicleChanges(**self._provided())


class VehicleResponse(BaseModel):
    id: uuid.UUID
    body_style: BodyStyle
    fuel_type: FuelType
    make: str
    model: str
    variant: str = Field(description="Empty when not given.")
    nickname: str = Field(description="Empty when not given.")
    year: int | None
    registration_number: str = Field(description="Empty when not registered yet.")
    colour: str
    purchased_on: date | None
    purchase_price: int | None
    currency: Currency
    odometer_km: int | None = Field(description="The reading typed on the vehicle itself.")
    chassis_number: str
    engine_number: str
    notes: str
    reminder_time: time
    timezone: str
    archived_at: datetime | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, vehicle: Vehicle) -> "VehicleResponse":
        return cls(
            id=vehicle.id,
            body_style=vehicle.body_style,
            fuel_type=vehicle.fuel_type,
            make=vehicle.make,
            model=vehicle.model,
            variant=vehicle.variant,
            nickname=vehicle.nickname,
            year=vehicle.year,
            registration_number=vehicle.registration_number,
            colour=vehicle.colour,
            purchased_on=vehicle.purchased_on,
            purchase_price=vehicle.purchase_price,
            currency=vehicle.currency,
            odometer_km=vehicle.odometer_km,
            chassis_number=vehicle.chassis_number,
            engine_number=vehicle.engine_number,
            notes=vehicle.notes,
            reminder_time=vehicle.reminder_time,
            timezone=vehicle.timezone,
            archived_at=vehicle.archived_at,
            created_at=vehicle.created_at,
            updated_at=vehicle.updated_at,
        )


# Papers


class VehiclePaperResponse(BaseModel):
    id: uuid.UUID
    vehicle_id: uuid.UUID
    kind: PaperKind
    label: str = Field(description="The paper's name for `other`; empty otherwise.")
    provider: str
    number: str
    starts_on: date | None
    expires_on: date | None = Field(description="`null` for a paper that never lapses.")
    cost: int | None
    currency: Currency
    insurance_type: InsuranceType | None
    insured_value: int | None
    no_claim_bonus: int | None
    document_id: uuid.UUID | None
    remind_days_before: int | None
    notes: str
    transaction_id: uuid.UUID | None = Field(
        description="The expense recorded in Finance with it, if any."
    )
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, paper: Paper) -> "VehiclePaperResponse":
        return cls(
            id=paper.id,
            vehicle_id=paper.vehicle_id,
            kind=paper.kind,
            label=paper.label,
            provider=paper.provider,
            number=paper.number,
            starts_on=paper.starts_on,
            expires_on=paper.expires_on,
            cost=paper.cost,
            currency=paper.currency,
            insurance_type=paper.insurance_type,
            insured_value=paper.insured_value,
            no_claim_bonus=paper.no_claim_bonus,
            document_id=paper.document_id,
            remind_days_before=paper.remind_days_before,
            notes=paper.notes,
            transaction_id=paper.transaction_id,
            created_at=paper.created_at,
            updated_at=paper.updated_at,
        )


class CreateVehiclePaperRequest(BaseModel):
    """Add a paper. To renew one, add a new paper of the same kind: the one that runs latest is
    current, and earlier ones are kept as history."""

    model_config = ConfigDict(extra="forbid")

    kind: PaperKind
    label: OptionalName = Field(default="", description="Required for `other`, empty otherwise.")
    provider: Provider = ""
    number: Reference = ""
    starts_on: date | None = None
    expires_on: date | None = None
    cost: Amount | None = None
    currency: Currency = "INR"
    insurance_type: InsuranceType | None = None
    insured_value: Amount | None = None
    no_claim_bonus: NoClaimBonus | None = None
    document_id: uuid.UUID | None = Field(default=None, description="A document in the vault.")
    remind_days_before: RemindDays | None = DUE_SOON_DAYS
    notes: Notes = ""
    record_in_finance: GarageFinanceRecordRequest | None = Field(
        default=None, description="Also record the cost as a Finance expense."
    )

    def to_draft(self) -> PaperDraft:
        return PaperDraft(
            kind=self.kind,
            label=self.label,
            provider=self.provider,
            number=self.number,
            starts_on=self.starts_on,
            expires_on=self.expires_on,
            cost=self.cost,
            currency=self.currency,
            insurance_type=self.insurance_type,
            insured_value=self.insured_value,
            no_claim_bonus=self.no_claim_bonus,
            document_id=self.document_id,
            remind_days_before=self.remind_days_before,
            notes=self.notes,
            record=self.record_in_finance.to_record() if self.record_in_finance else None,
        )


class UpdateVehiclePaperRequest(_Update):
    """Change some of a paper's fields; its kind stays."""

    NULLABLE = frozenset(
        {
            "starts_on",
            "expires_on",
            "cost",
            "insurance_type",
            "insured_value",
            "no_claim_bonus",
            "document_id",
            "remind_days_before",
        }
    )

    label: OptionalName | None = None
    provider: Provider | None = None
    number: Reference | None = None
    starts_on: date | None = None
    expires_on: date | None = None
    cost: Amount | None = None
    currency: Currency | None = None
    insurance_type: InsuranceType | None = None
    insured_value: Amount | None = None
    no_claim_bonus: NoClaimBonus | None = None
    document_id: uuid.UUID | None = None
    remind_days_before: RemindDays | None = None
    notes: Notes | None = None

    def to_changes(self) -> PaperChanges:
        return PaperChanges(**self._provided())


class CurrentVehiclePaperResponse(BaseModel):
    paper: VehiclePaperResponse
    status: PaperStatus = Field(
        description=f"`expiring` within {DUE_SOON_DAYS} days; `none` when it never lapses."
    )
    days_left: int | None = Field(description="Negative once expired; null when it never lapses.")

    @classmethod
    def of(cls, current: CurrentPaper) -> "CurrentVehiclePaperResponse":
        return cls(
            paper=VehiclePaperResponse.of(current.paper),
            status=current.status,
            days_left=current.days_left,
        )


# Services


class VehicleServiceResponse(BaseModel):
    id: uuid.UUID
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

    @classmethod
    def of(cls, entry: ServiceEntry) -> "VehicleServiceResponse":
        return cls(
            id=entry.id,
            vehicle_id=entry.vehicle_id,
            serviced_on=entry.serviced_on,
            odometer_km=entry.odometer_km,
            garage=entry.garage,
            work_done=entry.work_done,
            cost=entry.cost,
            currency=entry.currency,
            next_due_on=entry.next_due_on,
            next_due_km=entry.next_due_km,
            transaction_id=entry.transaction_id,
            created_at=entry.created_at,
            updated_at=entry.updated_at,
        )


class CreateVehicleServiceRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    serviced_on: date
    work_done: WorkDone
    odometer_km: Odometer | None = None
    garage: Provider = ""
    cost: Amount | None = None
    currency: Currency = "INR"
    next_due_on: date | None = None
    next_due_km: Odometer | None = None
    record_in_finance: GarageFinanceRecordRequest | None = Field(
        default=None, description="Also record the cost as a Finance expense."
    )

    def to_draft(self) -> ServiceDraft:
        return ServiceDraft(
            serviced_on=self.serviced_on,
            work_done=self.work_done,
            odometer_km=self.odometer_km,
            garage=self.garage,
            cost=self.cost,
            currency=self.currency,
            next_due_on=self.next_due_on,
            next_due_km=self.next_due_km,
            record=self.record_in_finance.to_record() if self.record_in_finance else None,
        )


class UpdateVehicleServiceRequest(_Update):
    NULLABLE = frozenset({"odometer_km", "cost", "next_due_on", "next_due_km"})

    serviced_on: date | None = None
    work_done: WorkDone | None = None
    odometer_km: Odometer | None = None
    garage: Provider | None = None
    cost: Amount | None = None
    currency: Currency | None = None
    next_due_on: date | None = None
    next_due_km: Odometer | None = None

    def to_changes(self) -> ServiceChanges:
        return ServiceChanges(**self._provided())


# Fuel and charging


class VehicleFuelResponse(BaseModel):
    id: uuid.UUID
    vehicle_id: uuid.UUID
    filled_on: date
    odometer_km: int | None
    quantity_milli: int = Field(description="Thousandths of `unit`.")
    unit: FuelUnit
    cost: int | None
    currency: Currency
    full_tank: bool
    station: str
    transaction_id: uuid.UUID | None
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, entry: FuelEntry) -> "VehicleFuelResponse":
        return cls(
            id=entry.id,
            vehicle_id=entry.vehicle_id,
            filled_on=entry.filled_on,
            odometer_km=entry.odometer_km,
            quantity_milli=entry.quantity_milli,
            unit=entry.unit,
            cost=entry.cost,
            currency=entry.currency,
            full_tank=entry.full_tank,
            station=entry.station,
            transaction_id=entry.transaction_id,
            created_at=entry.created_at,
            updated_at=entry.updated_at,
        )


class CreateVehicleFuelRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    filled_on: date
    quantity_milli: QuantityMilli
    unit: FuelUnit = "litre"
    odometer_km: Odometer | None = None
    cost: Amount | None = None
    currency: Currency = "INR"
    full_tank: bool = Field(
        default=True, description="Filled to the top or charged to full; mileage needs these."
    )
    station: Provider = ""
    record_in_finance: GarageFinanceRecordRequest | None = Field(
        default=None, description="Also record the cost as a Finance expense."
    )

    def to_draft(self) -> FuelDraft:
        return FuelDraft(
            filled_on=self.filled_on,
            quantity_milli=self.quantity_milli,
            unit=self.unit,
            odometer_km=self.odometer_km,
            cost=self.cost,
            currency=self.currency,
            full_tank=self.full_tank,
            station=self.station,
            record=self.record_in_finance.to_record() if self.record_in_finance else None,
        )


class UpdateVehicleFuelRequest(_Update):
    NULLABLE = frozenset({"odometer_km", "cost"})

    filled_on: date | None = None
    quantity_milli: QuantityMilli | None = None
    unit: FuelUnit | None = None
    odometer_km: Odometer | None = None
    cost: Amount | None = None
    currency: Currency | None = None
    full_tank: bool | None = None
    station: Provider | None = None

    def to_changes(self) -> FuelChanges:
        return FuelChanges(**self._provided())


# The garage


class VehicleNextServiceResponse(BaseModel):
    due_on: date | None
    due_km: int | None
    status: ServiceStatus
    days_left: int | None
    km_left: int | None = Field(description="Null without both a due reading and a reading.")

    @classmethod
    def of(cls, service: NextService) -> "VehicleNextServiceResponse":
        return cls(
            due_on=service.due_on,
            due_km=service.due_km,
            status=service.status,
            days_left=service.days_left,
            km_left=service.km_left,
        )


class VehicleMileageResponse(BaseModel):
    """From full-tank entries with readings; null until there are two."""

    latest_milli: int | None = Field(description="Km per unit in thousandths, last fill.")
    average_milli: int | None = Field(description="Km per unit in thousandths, all fills.")
    cost_per_km: int | None = Field(description="Minor units of fuel cost per km.")
    unit: FuelUnit | None

    @classmethod
    def of(cls, mileage: Mileage) -> "VehicleMileageResponse":
        return cls(
            latest_milli=mileage.latest_milli,
            average_milli=mileage.average_milli,
            cost_per_km=mileage.cost_per_km,
            unit=mileage.unit,
        )


class VehicleSummaryResponse(BaseModel):
    vehicle: VehicleResponse
    papers: list[CurrentVehiclePaperResponse] = Field(
        description="The current paper of each kind, in a fixed kind order."
    )
    odometer_km: int | None = Field(description="The highest reading typed anywhere.")
    next_service: VehicleNextServiceResponse | None
    mileage: VehicleMileageResponse

    @classmethod
    def of(cls, summary: VehicleSummary) -> "VehicleSummaryResponse":
        return cls(
            vehicle=VehicleResponse.of(summary.vehicle),
            papers=[CurrentVehiclePaperResponse.of(paper) for paper in summary.papers],
            odometer_km=summary.odometer_km,
            next_service=VehicleNextServiceResponse.of(summary.next_service)
            if summary.next_service
            else None,
            mileage=VehicleMileageResponse.of(summary.mileage),
        )


class GarageResponse(BaseModel):
    vehicles: list[VehicleSummaryResponse]


class VehicleDetailResponse(BaseModel):
    summary: VehicleSummaryResponse
    papers: list[VehiclePaperResponse] = Field(
        description="Every paper, history included, latest expiry first."
    )
    services: list[VehicleServiceResponse] = Field(description="Newest first.")
    fuel: list[VehicleFuelResponse] = Field(description="Newest first.")

    @classmethod
    def of(cls, detail: VehicleDetail) -> "VehicleDetailResponse":
        return cls(
            summary=VehicleSummaryResponse.of(detail.summary),
            papers=[VehiclePaperResponse.of(paper) for paper in detail.papers],
            services=[VehicleServiceResponse.of(entry) for entry in detail.services],
            fuel=[VehicleFuelResponse.of(entry) for entry in detail.fuel],
        )


class GarageParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    archived: bool = Field(
        default=False, description="List archived vehicles instead of the others."
    )
