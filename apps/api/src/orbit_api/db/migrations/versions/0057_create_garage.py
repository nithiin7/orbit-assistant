"""Garage: a person's vehicles, their papers, services, and fuel or charging entries.

- `vehicles`: a vehicle one person owns (make, model, body style, fuel, plate, colour, purchase,
  odometer, chassis and engine numbers), when its reminders fire, and whether it's archived.
- `vehicle_papers`: insurance, pollution certificate, registration, road tax, and other papers,
  each with dates, cost, an optional vault document, and days before expiry to remind.
- `vehicle_services`: services and repairs, with the next one due by date or reading.
- `vehicle_fuel_entries`: fill-ups and charges, in thousandths of a litre, kilogram, or kWh.
- `reminders` gains an optional, unique link to a vehicle, whose managed reminder announces its
  next renewal or service. On SQLite this rebuilds `reminders` in batch mode (copy, drop,
  rename); migrations run with foreign keys off, so no occurrence or notification rows are lost.

On PostgreSQL the new tables have Row Level Security enabled with no policies, like the others;
the API enforces access itself.

Revision ID: 0057
Revises: 0056
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.schema import SchemaItem

revision: str = "0057"
down_revision: str | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

MAX_AMOUNT = 10**13
MAX_ODOMETER_KM = 9_999_999
MAX_QUANTITY_MILLI = 10_000_000

VEHICLE_MANAGER = (
    "vehicle_id IS NULL OR (finance_loan_id IS NULL AND finance_recurring_payment_id IS NULL"
    " AND finance_deposit_id IS NULL AND calendar_event_alert_id IS NULL"
    " AND habit_reminder_id IS NULL AND document_id IS NULL AND person_id IS NULL)"
)

_CURRENCY = "length(currency) = 3 AND currency = upper(currency)"

_TABLES = ("vehicles", "vehicle_papers", "vehicle_services", "vehicle_fuel_entries")


def _owned(table: str) -> list[SchemaItem]:
    """The id, workspace, and owner columns and keys every garage table has."""
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f(f"fk_{table}_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["user_id"], ["users.id"], name=op.f(f"fk_{table}_user_id_users"), ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
    ]


def _child(table: str) -> list[SchemaItem]:
    """A child table's vehicle link, which keeps it with its vehicle's workspace and owner."""
    return [
        sa.Column("vehicle_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["vehicle_id", "workspace_id", "user_id"],
            ["vehicles.id", "vehicles.workspace_id", "vehicles.user_id"],
            name=op.f(f"fk_{table}_vehicle_id_vehicles"),
            ondelete="CASCADE",
        ),
    ]


def _money(table: str, column: str = "cost") -> list[SchemaItem]:
    return [
        sa.Column(column, sa.BigInteger(), nullable=True),
        sa.Column("currency", sa.String(length=3), nullable=False),
        sa.CheckConstraint(
            f"{column} IS NULL OR ({column} > 0 AND {column} <= {MAX_AMOUNT})",
            name=op.f(f"ck_{table}_{column}_range"),
        ),
        sa.CheckConstraint(_CURRENCY, name=op.f(f"ck_{table}_currency")),
    ]


def _odometer(
    table: str, column: str = "odometer_km", name: str = "odometer_range"
) -> list[SchemaItem]:
    return [
        sa.Column(column, sa.Integer(), nullable=True),
        sa.CheckConstraint(
            f"{column} IS NULL OR {column} BETWEEN 0 AND {MAX_ODOMETER_KM}",
            name=op.f(f"ck_{table}_{name}"),
        ),
    ]


def _transaction(table: str) -> list[SchemaItem]:
    return [
        sa.Column("transaction_id", sa.Uuid(), nullable=True),
        sa.ForeignKeyConstraint(
            ["transaction_id"],
            ["finance_transactions.id"],
            name=op.f(f"fk_{table}_transaction_id_finance_transactions"),
            ondelete="SET NULL",
        ),
    ]


def _timestamps() -> list[SchemaItem]:
    return [
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
    ]


def _length(table: str, column: str, check: str) -> sa.CheckConstraint:
    return sa.CheckConstraint(check, name=op.f(f"ck_{table}_{column}_length"))


def upgrade() -> None:
    op.create_table(
        "vehicles",
        *_owned("vehicles"),
        sa.Column("body_style", sa.String(length=16), nullable=False),
        sa.Column("fuel_type", sa.String(length=16), nullable=False),
        sa.Column("make", sa.String(length=60), nullable=False),
        sa.Column("model", sa.String(length=60), nullable=False),
        sa.Column("variant", sa.String(length=60), nullable=False),
        sa.Column("nickname", sa.String(length=60), nullable=False),
        sa.Column("year", sa.SmallInteger(), nullable=True),
        sa.Column("registration_number", sa.String(length=20), nullable=False),
        sa.Column("colour", sa.String(length=7), nullable=False),
        sa.Column("purchased_on", sa.Date(), nullable=True),
        *_money("vehicles", "purchase_price"),
        *_odometer("vehicles"),
        sa.Column("chassis_number", sa.String(length=32), nullable=False),
        sa.Column("engine_number", sa.String(length=32), nullable=False),
        sa.Column("notes", sa.Text(), nullable=False),
        sa.Column("reminder_time", sa.Time(), nullable=False),
        sa.Column("timezone", sa.String(length=64), nullable=False),
        sa.Column("archived_at", sa.DateTime(timezone=True), nullable=True),
        *_timestamps(),
        sa.CheckConstraint(
            "body_style IN ('hatchback', 'sedan', 'suv', 'muv', 'pickup', 'van', 'motorbike',"
            " 'scooter')",
            name=op.f("ck_vehicles_body_style"),
        ),
        sa.CheckConstraint(
            "fuel_type IN ('petrol', 'diesel', 'cng', 'electric', 'hybrid', 'lpg')",
            name=op.f("ck_vehicles_fuel_type"),
        ),
        _length("vehicles", "make", "length(make) BETWEEN 1 AND 60"),
        _length("vehicles", "model", "length(model) BETWEEN 1 AND 60"),
        _length("vehicles", "variant", "length(variant) <= 60"),
        _length("vehicles", "nickname", "length(nickname) <= 60"),
        _length("vehicles", "registration_number", "length(registration_number) <= 20"),
        _length("vehicles", "colour", "length(colour) = 7"),
        sa.CheckConstraint(
            "year IS NULL OR year BETWEEN 1900 AND 2100", name=op.f("ck_vehicles_year_range")
        ),
        _length("vehicles", "chassis_number", "length(chassis_number) <= 32"),
        _length("vehicles", "engine_number", "length(engine_number) <= 32"),
        _length("vehicles", "notes", "length(notes) <= 2000"),
        _length("vehicles", "timezone", "length(timezone) BETWEEN 1 AND 64"),
        sa.UniqueConstraint("id", "workspace_id", name="uq_vehicles_id_workspace"),
        sa.UniqueConstraint("id", "workspace_id", "user_id", name="uq_vehicles_id_owner"),
    )
    op.create_index(
        "ix_vehicles_owner_created", "vehicles", ["workspace_id", "user_id", "created_at"]
    )

    op.create_table(
        "vehicle_papers",
        *_owned("vehicle_papers"),
        *_child("vehicle_papers"),
        sa.Column("kind", sa.String(length=24), nullable=False),
        sa.Column("label", sa.String(length=60), nullable=False),
        sa.Column("provider", sa.String(length=120), nullable=False),
        sa.Column("number", sa.String(length=60), nullable=False),
        sa.Column("starts_on", sa.Date(), nullable=True),
        sa.Column("expires_on", sa.Date(), nullable=True),
        *_money("vehicle_papers"),
        sa.Column("insurance_type", sa.String(length=16), nullable=True),
        sa.Column("insured_value", sa.BigInteger(), nullable=True),
        sa.Column("no_claim_bonus", sa.SmallInteger(), nullable=True),
        sa.Column("document_id", sa.Uuid(), nullable=True),
        sa.Column("remind_days_before", sa.SmallInteger(), nullable=True),
        sa.Column("notes", sa.Text(), nullable=False),
        *_transaction("vehicle_papers"),
        *_timestamps(),
        sa.CheckConstraint(
            "kind IN ('insurance', 'puc', 'registration', 'road_tax', 'fitness', 'permit',"
            " 'warranty', 'roadside_assistance', 'other')",
            name=op.f("ck_vehicle_papers_kind"),
        ),
        _length("vehicle_papers", "label", "length(label) <= 60"),
        sa.CheckConstraint(
            "kind <> 'other' OR length(label) >= 1", name=op.f("ck_vehicle_papers_other_has_label")
        ),
        _length("vehicle_papers", "provider", "length(provider) <= 120"),
        _length("vehicle_papers", "number", "length(number) <= 60"),
        sa.CheckConstraint(
            "starts_on IS NULL OR expires_on IS NULL OR starts_on <= expires_on",
            name=op.f("ck_vehicle_papers_dates_in_order"),
        ),
        sa.CheckConstraint(
            "insurance_type IS NULL OR (kind = 'insurance' AND insurance_type IN"
            " ('comprehensive', 'third_party', 'own_damage'))",
            name=op.f("ck_vehicle_papers_insurance_type"),
        ),
        sa.CheckConstraint(
            f"insured_value IS NULL OR (kind = 'insurance' AND insured_value > 0"
            f" AND insured_value <= {MAX_AMOUNT})",
            name=op.f("ck_vehicle_papers_insured_value_range"),
        ),
        sa.CheckConstraint(
            "no_claim_bonus IS NULL OR (kind = 'insurance' AND no_claim_bonus BETWEEN 0 AND 100)",
            name=op.f("ck_vehicle_papers_no_claim_bonus_range"),
        ),
        sa.CheckConstraint(
            "remind_days_before IS NULL OR remind_days_before BETWEEN 0 AND 90",
            name=op.f("ck_vehicle_papers_remind_days_before_range"),
        ),
        _length("vehicle_papers", "notes", "length(notes) <= 2000"),
        sa.ForeignKeyConstraint(
            ["document_id"],
            ["documents.id"],
            name=op.f("fk_vehicle_papers_document_id_documents"),
            ondelete="SET NULL",
        ),
    )
    op.create_index("ix_vehicle_papers_vehicle_kind", "vehicle_papers", ["vehicle_id", "kind"])
    op.create_index("ix_vehicle_papers_document", "vehicle_papers", ["document_id"])
    op.create_index("ix_vehicle_papers_transaction", "vehicle_papers", ["transaction_id"])

    op.create_table(
        "vehicle_services",
        *_owned("vehicle_services"),
        *_child("vehicle_services"),
        sa.Column("serviced_on", sa.Date(), nullable=False),
        *_odometer("vehicle_services"),
        sa.Column("garage", sa.String(length=120), nullable=False),
        sa.Column("work_done", sa.Text(), nullable=False),
        *_money("vehicle_services"),
        sa.Column("next_due_on", sa.Date(), nullable=True),
        *_odometer("vehicle_services", "next_due_km", "next_due_km_range"),
        *_transaction("vehicle_services"),
        *_timestamps(),
        _length("vehicle_services", "garage", "length(garage) <= 120"),
        _length("vehicle_services", "work_done", "length(work_done) BETWEEN 1 AND 2000"),
    )
    op.create_index(
        "ix_vehicle_services_vehicle_date", "vehicle_services", ["vehicle_id", "serviced_on"]
    )
    op.create_index("ix_vehicle_services_transaction", "vehicle_services", ["transaction_id"])

    op.create_table(
        "vehicle_fuel_entries",
        *_owned("vehicle_fuel_entries"),
        *_child("vehicle_fuel_entries"),
        sa.Column("filled_on", sa.Date(), nullable=False),
        *_odometer("vehicle_fuel_entries"),
        sa.Column("quantity_milli", sa.Integer(), nullable=False),
        sa.Column("unit", sa.String(length=8), nullable=False),
        *_money("vehicle_fuel_entries"),
        sa.Column("full_tank", sa.Boolean(), nullable=False),
        sa.Column("station", sa.String(length=120), nullable=False),
        *_transaction("vehicle_fuel_entries"),
        *_timestamps(),
        sa.CheckConstraint(
            "unit IN ('litre', 'kg', 'kwh')", name=op.f("ck_vehicle_fuel_entries_unit")
        ),
        sa.CheckConstraint(
            f"quantity_milli > 0 AND quantity_milli <= {MAX_QUANTITY_MILLI}",
            name=op.f("ck_vehicle_fuel_entries_quantity_range"),
        ),
        _length("vehicle_fuel_entries", "station", "length(station) <= 120"),
    )
    op.create_index(
        "ix_vehicle_fuel_entries_vehicle_date",
        "vehicle_fuel_entries",
        ["vehicle_id", "filled_on"],
    )
    op.create_index(
        "ix_vehicle_fuel_entries_transaction", "vehicle_fuel_entries", ["transaction_id"]
    )

    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.add_column(sa.Column("vehicle_id", sa.Uuid(), nullable=True))
        batch_op.create_unique_constraint("uq_reminders_vehicle_id", ["vehicle_id"])
        batch_op.create_foreign_key(
            "fk_reminders_vehicle",
            "vehicles",
            ["vehicle_id", "workspace_id"],
            ["id", "workspace_id"],
            ondelete="CASCADE",
        )
        batch_op.create_check_constraint(op.f("ck_reminders_one_vehicle_manager"), VEHICLE_MANAGER)

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    # Vehicle reminders can't survive without their link; their notifications stay.
    op.execute("DELETE FROM reminders WHERE vehicle_id IS NOT NULL")
    with op.batch_alter_table("reminders", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_reminders_one_vehicle_manager"), type_="check")
        batch_op.drop_constraint("fk_reminders_vehicle", type_="foreignkey")
        batch_op.drop_constraint("uq_reminders_vehicle_id", type_="unique")
        batch_op.drop_column("vehicle_id")
    for table, indexes in (
        (
            "vehicle_fuel_entries",
            ("ix_vehicle_fuel_entries_transaction", "ix_vehicle_fuel_entries_vehicle_date"),
        ),
        (
            "vehicle_services",
            ("ix_vehicle_services_transaction", "ix_vehicle_services_vehicle_date"),
        ),
        (
            "vehicle_papers",
            (
                "ix_vehicle_papers_transaction",
                "ix_vehicle_papers_document",
                "ix_vehicle_papers_vehicle_kind",
            ),
        ),
        ("vehicles", ("ix_vehicles_owner_created",)),
    ):
        for index in indexes:
            op.drop_index(index, table_name=table)
        op.drop_table(table)
