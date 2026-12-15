"""Trip packing lists.

Adds one new table, `trip_packing_items` (RLS on PostgreSQL). No existing table is changed.

Revision ID: 0061
Revises: 0060
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0061"
down_revision: str | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

CATEGORIES = "'clothes', 'toiletries', 'documents', 'electronics', 'health', 'other'"


def upgrade() -> None:
    op.create_table(
        "trip_packing_items",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.Column("label", sa.String(length=120), nullable=False),
        sa.Column("category", sa.String(length=16), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False),
        sa.Column("packed", sa.Boolean(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(label) BETWEEN 1 AND 120", name=op.f("ck_trip_packing_items_label_length")
        ),
        sa.CheckConstraint(
            f"category IN ({CATEGORIES})", name=op.f("ck_trip_packing_items_category")
        ),
        sa.CheckConstraint(
            "quantity BETWEEN 1 AND 99", name=op.f("ck_trip_packing_items_quantity_range")
        ),
        sa.CheckConstraint("position >= 0", name=op.f("ck_trip_packing_items_position_range")),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_trip_packing_items_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id", "workspace_id"],
            ["trips.id", "trips.workspace_id"],
            name=op.f("fk_trip_packing_items_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trip_packing_items")),
    )
    op.create_index("ix_trip_packing_items_trip", "trip_packing_items", ["trip_id", "position"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_packing_items ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_trip_packing_items_trip", table_name="trip_packing_items")
    op.drop_table("trip_packing_items")
