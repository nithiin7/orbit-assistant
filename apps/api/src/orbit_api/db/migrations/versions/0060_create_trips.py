"""Trips: a journey's dates, its destinations (places), and its day-by-day itinerary.

Adds three new tables, `trips`, `trip_destinations`, and `trip_itinerary_items` (RLS on
PostgreSQL). No existing table is changed: destinations reference places through the existing
`uq_places_id_workspace` index.

Revision ID: 0060
Revises: 0059
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.schema import SchemaItem

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("trips", "trip_destinations", "trip_itinerary_items")


def _base(table: str) -> list[SchemaItem]:
    return [
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f(f"fk_{table}_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{table}")),
    ]


def _trip(table: str) -> list[SchemaItem]:
    return [
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["trip_id", "workspace_id"],
            ["trips.id", "trips.workspace_id"],
            name=op.f(f"fk_{table}_trip_id_trips"),
            ondelete="CASCADE",
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "trips",
        *_base("trips"),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("start_on", sa.Date(), nullable=True),
        sa.Column("end_on", sa.Date(), nullable=True),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("length(name) BETWEEN 1 AND 120", name=op.f("ck_trips_name_length")),
        sa.CheckConstraint("length(note) <= 2000", name=op.f("ck_trips_note_length")),
        sa.CheckConstraint(
            "(start_on IS NULL AND end_on IS NULL)"
            " OR (start_on IS NOT NULL AND end_on IS NOT NULL AND end_on >= start_on)",
            name=op.f("ck_trips_dates"),
        ),
        sa.UniqueConstraint("id", "workspace_id", name="uq_trips_id_workspace"),
    )
    op.create_index("ix_trips_workspace_start", "trips", ["workspace_id", "start_on"])

    op.create_table(
        "trip_destinations",
        *_base("trip_destinations"),
        *_trip("trip_destinations"),
        sa.Column("place_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("position >= 0", name=op.f("ck_trip_destinations_position_range")),
        sa.ForeignKeyConstraint(
            ["place_id", "workspace_id"],
            ["places.id", "places.workspace_id"],
            name=op.f("fk_trip_destinations_place_id_places"),
            ondelete="CASCADE",
        ),
        sa.UniqueConstraint("trip_id", "place_id", name="uq_trip_destinations_trip_place"),
    )
    op.create_index("ix_trip_destinations_place", "trip_destinations", ["place_id"])

    op.create_table(
        "trip_itinerary_items",
        *_base("trip_itinerary_items"),
        *_trip("trip_itinerary_items"),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=True),
        sa.Column("end_time", sa.Time(), nullable=True),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("location", sa.String(length=200), nullable=False),
        sa.Column("note", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(title) BETWEEN 1 AND 200", name=op.f("ck_trip_itinerary_items_title_length")
        ),
        sa.CheckConstraint(
            "length(location) <= 200", name=op.f("ck_trip_itinerary_items_location_length")
        ),
        sa.CheckConstraint(
            "length(note) <= 2000", name=op.f("ck_trip_itinerary_items_note_length")
        ),
        sa.CheckConstraint(
            "end_time IS NULL OR (start_time IS NOT NULL AND end_time >= start_time)",
            name=op.f("ck_trip_itinerary_items_times"),
        ),
    )
    op.create_index("ix_trip_itinerary_items_trip_day", "trip_itinerary_items", ["trip_id", "day"])

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_trip_itinerary_items_trip_day", table_name="trip_itinerary_items")
    op.drop_table("trip_itinerary_items")
    op.drop_index("ix_trip_destinations_place", table_name="trip_destinations")
    op.drop_table("trip_destinations")
    op.drop_index("ix_trips_workspace_start", table_name="trips")
    op.drop_table("trips")
