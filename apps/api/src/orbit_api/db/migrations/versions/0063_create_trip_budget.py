"""Trip budgets and the Finance expenses counted towards a trip.

- `trips` gains `budget` and `budget_currency` (both nullable), added with plain ADD COLUMN: no
  table is rebuilt.
- `trip_transactions` (new, RLS on PostgreSQL) links an expense or refund in Finance to at most
  one trip. Both foreign keys cascade, so deleting the trip or the transaction removes the link;
  nothing in `finance_transactions` changes.

Revision ID: 0063
Revises: 0062
Create Date: 2026-12-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0063"
down_revision: str | None = "0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("trips", sa.Column("budget", sa.BigInteger(), nullable=True))
    op.add_column("trips", sa.Column("budget_currency", sa.String(length=3), nullable=True))

    op.create_table(
        "trip_transactions",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("trip_id", sa.Uuid(), nullable=False),
        sa.Column("transaction_id", sa.Uuid(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_trip_transactions_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["trip_id", "workspace_id"],
            ["trips.id", "trips.workspace_id"],
            name=op.f("fk_trip_transactions_trip_id_trips"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["transaction_id", "workspace_id"],
            ["finance_transactions.id", "finance_transactions.workspace_id"],
            name=op.f("fk_trip_transactions_transaction_id_finance_transactions"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_trip_transactions")),
        sa.UniqueConstraint("transaction_id", name="uq_trip_transactions_transaction"),
    )
    op.create_index("ix_trip_transactions_trip", "trip_transactions", ["trip_id"])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE trip_transactions ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_trip_transactions_trip", table_name="trip_transactions")
    op.drop_table("trip_transactions")
    with op.batch_alter_table("trips", schema=None) as batch_op:
        batch_op.drop_column("budget_currency")
        batch_op.drop_column("budget")
