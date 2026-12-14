"""Garage: a person's vehicles, their papers (insurance, pollution certificate, registration, and
others), their service history, and their fuel or charging log.

Vehicles are personal, like health records: every row carries the owning `user_id` as well as
its `workspace_id`, and the child tables' composite foreign keys keep them with their vehicle's
owner and workspace. Money is integer minor units; fuel quantities are thousandths of a litre,
kilogram, or kilowatt-hour (`quantity_milli`).
"""

import uuid
from datetime import date, datetime, time

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    SmallInteger,
    String,
    Text,
    Time,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now
from orbit_api.db.models.finance import MAX_AMOUNT

# The most a vehicle's odometer reads, in kilometres.
MAX_ODOMETER_KM = 9_999_999
# The most fuel one entry records: 10,000 litres, kilograms, or kilowatt-hours, in thousandths.
MAX_QUANTITY_MILLI = 10_000_000

_CURRENCY = "length(currency) = 3 AND currency = upper(currency)"


def _owner_fk() -> ForeignKey:
    return ForeignKey("users.id", ondelete="CASCADE")


def _vehicle_fk() -> ForeignKeyConstraint:
    """A child row stays with its vehicle's workspace and owner, and goes when it does."""
    return ForeignKeyConstraint(
        ["vehicle_id", "workspace_id", "user_id"],
        ["vehicles.id", "vehicles.workspace_id", "vehicles.user_id"],
        ondelete="CASCADE",
    )


class VehicleModel(Base):
    """A vehicle one person owns. Deleting it deletes its papers, services, fuel entries, and
    managed reminder; Finance transactions recorded with them stay."""

    __tablename__ = "vehicles"
    __table_args__ = (
        CheckConstraint(
            "body_style IN ('hatchback', 'sedan', 'suv', 'muv', 'pickup', 'van', 'motorbike',"
            " 'scooter')",
            name="body_style",
        ),
        CheckConstraint(
            "fuel_type IN ('petrol', 'diesel', 'cng', 'electric', 'hybrid', 'lpg')",
            name="fuel_type",
        ),
        CheckConstraint("length(make) BETWEEN 1 AND 60", name="make_length"),
        CheckConstraint("length(model) BETWEEN 1 AND 60", name="model_length"),
        CheckConstraint("length(variant) <= 60", name="variant_length"),
        CheckConstraint("length(nickname) <= 60", name="nickname_length"),
        CheckConstraint("length(registration_number) <= 20", name="registration_number_length"),
        CheckConstraint("length(colour) = 7", name="colour_length"),
        CheckConstraint("year IS NULL OR year BETWEEN 1900 AND 2100", name="year_range"),
        CheckConstraint(
            f"purchase_price IS NULL OR (purchase_price > 0 AND purchase_price <= {MAX_AMOUNT})",
            name="purchase_price_range",
        ),
        CheckConstraint(_CURRENCY, name="currency"),
        CheckConstraint(
            f"odometer_km IS NULL OR odometer_km BETWEEN 0 AND {MAX_ODOMETER_KM}",
            name="odometer_range",
        ),
        CheckConstraint("length(chassis_number) <= 32", name="chassis_number_length"),
        CheckConstraint("length(engine_number) <= 32", name="engine_number_length"),
        CheckConstraint("length(notes) <= 2000", name="notes_length"),
        CheckConstraint("length(timezone) BETWEEN 1 AND 64", name="timezone_length"),
        # Targets of the child tables' and the reminder's composite foreign keys.
        UniqueConstraint("id", "workspace_id", name="uq_vehicles_id_workspace"),
        UniqueConstraint("id", "workspace_id", "user_id", name="uq_vehicles_id_owner"),
        Index("ix_vehicles_owner_created", "workspace_id", "user_id", "created_at"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(_owner_fk())
    body_style: Mapped[str] = mapped_column(String(16))
    fuel_type: Mapped[str] = mapped_column(String(16))
    make: Mapped[str] = mapped_column(String(60))
    model: Mapped[str] = mapped_column(String(60))
    variant: Mapped[str] = mapped_column(String(60))
    nickname: Mapped[str] = mapped_column(String(60))
    year: Mapped[int | None] = mapped_column(SmallInteger)
    # Upper case, letters and digits only; empty when not registered yet.
    registration_number: Mapped[str] = mapped_column(String(20))
    # `#rrggbb`, the paint the 3D view and silhouettes use.
    colour: Mapped[str] = mapped_column(String(7))
    purchased_on: Mapped[date | None] = mapped_column(Date)
    purchase_price: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3))
    # A reading the user typed; service and fuel entries can be higher.
    odometer_km: Mapped[int | None] = mapped_column(Integer)
    chassis_number: Mapped[str] = mapped_column(String(32))
    engine_number: Mapped[str] = mapped_column(String(32))
    notes: Mapped[str] = mapped_column(Text)
    # When renewal and service reminders fire, in the owner's own zone.
    reminder_time: Mapped[time] = mapped_column(Time)
    timezone: Mapped[str] = mapped_column(String(64))
    # Sold or scrapped: hidden from the garage, with no reminders, history kept.
    archived_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class VehiclePaperModel(Base):
    """One paper for a vehicle: an insurance policy, a pollution certificate, the registration,
    and so on. Renewing adds a new paper of the same kind; the one that runs latest is current,
    and the earlier ones are its history. Deleting a linked document or transaction clears the
    link."""

    __tablename__ = "vehicle_papers"
    __table_args__ = (
        CheckConstraint(
            "kind IN ('insurance', 'puc', 'registration', 'road_tax', 'fitness', 'permit',"
            " 'warranty', 'roadside_assistance', 'other')",
            name="kind",
        ),
        CheckConstraint("length(label) <= 60", name="label_length"),
        CheckConstraint("kind <> 'other' OR length(label) >= 1", name="other_has_label"),
        CheckConstraint("length(provider) <= 120", name="provider_length"),
        CheckConstraint("length(number) <= 60", name="number_length"),
        CheckConstraint(
            "starts_on IS NULL OR expires_on IS NULL OR starts_on <= expires_on",
            name="dates_in_order",
        ),
        CheckConstraint(f"cost IS NULL OR (cost > 0 AND cost <= {MAX_AMOUNT})", name="cost_range"),
        CheckConstraint(_CURRENCY, name="currency"),
        CheckConstraint(
            "insurance_type IS NULL OR (kind = 'insurance' AND insurance_type IN"
            " ('comprehensive', 'third_party', 'own_damage'))",
            name="insurance_type",
        ),
        CheckConstraint(
            f"insured_value IS NULL OR (kind = 'insurance' AND insured_value > 0"
            f" AND insured_value <= {MAX_AMOUNT})",
            name="insured_value_range",
        ),
        CheckConstraint(
            "no_claim_bonus IS NULL OR (kind = 'insurance' AND no_claim_bonus BETWEEN 0 AND 100)",
            name="no_claim_bonus_range",
        ),
        CheckConstraint(
            "remind_days_before IS NULL OR remind_days_before BETWEEN 0 AND 90",
            name="remind_days_before_range",
        ),
        CheckConstraint("length(notes) <= 2000", name="notes_length"),
        _vehicle_fk(),
        Index("ix_vehicle_papers_vehicle_kind", "vehicle_id", "kind"),
        Index("ix_vehicle_papers_document", "document_id"),
        Index("ix_vehicle_papers_transaction", "transaction_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(_owner_fk())
    vehicle_id: Mapped[uuid.UUID]
    kind: Mapped[str] = mapped_column(String(24))
    # The paper's name for `other`; empty for the named kinds.
    label: Mapped[str] = mapped_column(String(60))
    # The insurer, testing centre, or issuing office.
    provider: Mapped[str] = mapped_column(String(120))
    # The policy, certificate, or receipt number.
    number: Mapped[str] = mapped_column(String(60))
    starts_on: Mapped[date | None] = mapped_column(Date)
    # `NULL` for a paper that never lapses, such as lifetime road tax.
    expires_on: Mapped[date | None] = mapped_column(Date)
    cost: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3))
    insurance_type: Mapped[str | None] = mapped_column(String(16))
    insured_value: Mapped[int | None] = mapped_column(BigInteger)
    # No-claim bonus, a whole percentage.
    no_claim_bonus: Mapped[int | None] = mapped_column(SmallInteger)
    # A copy in the documents vault. The service keeps it in the same workspace.
    document_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("documents.id", ondelete="SET NULL")
    )
    # Days before `expires_on` to remind; `NULL` means no reminder.
    remind_days_before: Mapped[int | None] = mapped_column(SmallInteger)
    notes: Mapped[str] = mapped_column(Text)
    # The renewal's expense in Finance, when the user asked for one.
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("finance_transactions.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class VehicleServiceModel(Base):
    """A service or repair. The latest one with a next due date or reading sets when the next
    service is due. Deleting a linked transaction keeps the entry and clears the link."""

    __tablename__ = "vehicle_services"
    __table_args__ = (
        CheckConstraint(
            f"odometer_km IS NULL OR odometer_km BETWEEN 0 AND {MAX_ODOMETER_KM}",
            name="odometer_range",
        ),
        CheckConstraint(
            f"next_due_km IS NULL OR next_due_km BETWEEN 0 AND {MAX_ODOMETER_KM}",
            name="next_due_km_range",
        ),
        CheckConstraint("length(garage) <= 120", name="garage_length"),
        CheckConstraint("length(work_done) BETWEEN 1 AND 2000", name="work_done_length"),
        CheckConstraint(f"cost IS NULL OR (cost > 0 AND cost <= {MAX_AMOUNT})", name="cost_range"),
        CheckConstraint(_CURRENCY, name="currency"),
        _vehicle_fk(),
        Index("ix_vehicle_services_vehicle_date", "vehicle_id", "serviced_on"),
        Index("ix_vehicle_services_transaction", "transaction_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(_owner_fk())
    vehicle_id: Mapped[uuid.UUID]
    serviced_on: Mapped[date] = mapped_column(Date)
    odometer_km: Mapped[int | None] = mapped_column(Integer)
    garage: Mapped[str] = mapped_column(String(120))
    work_done: Mapped[str] = mapped_column(Text)
    cost: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3))
    next_due_on: Mapped[date | None] = mapped_column(Date)
    next_due_km: Mapped[int | None] = mapped_column(Integer)
    # The expense recorded in Finance with it, when the user asked for one.
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("finance_transactions.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class VehicleFuelEntryModel(Base):
    """A fill-up or charge. Mileage is worked out between full-tank entries. Deleting a linked
    transaction keeps the entry and clears the link."""

    __tablename__ = "vehicle_fuel_entries"
    __table_args__ = (
        CheckConstraint("unit IN ('litre', 'kg', 'kwh')", name="unit"),
        CheckConstraint(
            f"quantity_milli > 0 AND quantity_milli <= {MAX_QUANTITY_MILLI}",
            name="quantity_range",
        ),
        CheckConstraint(
            f"odometer_km IS NULL OR odometer_km BETWEEN 0 AND {MAX_ODOMETER_KM}",
            name="odometer_range",
        ),
        CheckConstraint(f"cost IS NULL OR (cost > 0 AND cost <= {MAX_AMOUNT})", name="cost_range"),
        CheckConstraint(_CURRENCY, name="currency"),
        CheckConstraint("length(station) <= 120", name="station_length"),
        _vehicle_fk(),
        Index("ix_vehicle_fuel_entries_vehicle_date", "vehicle_id", "filled_on"),
        Index("ix_vehicle_fuel_entries_transaction", "transaction_id"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(_owner_fk())
    vehicle_id: Mapped[uuid.UUID]
    filled_on: Mapped[date] = mapped_column(Date)
    odometer_km: Mapped[int | None] = mapped_column(Integer)
    quantity_milli: Mapped[int] = mapped_column(Integer)
    unit: Mapped[str] = mapped_column(String(8))
    cost: Mapped[int | None] = mapped_column(BigInteger)
    currency: Mapped[str] = mapped_column(String(3))
    # Filled to the top (or charged to full), so the next full entry can give the mileage.
    full_tank: Mapped[bool] = mapped_column(Boolean)
    station: Mapped[str] = mapped_column(String(120))
    transaction_id: Mapped[uuid.UUID | None] = mapped_column(
        ForeignKey("finance_transactions.id", ondelete="SET NULL")
    )
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
