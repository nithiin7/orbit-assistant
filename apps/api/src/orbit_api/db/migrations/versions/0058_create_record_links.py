"""Links between modules: a task, note, or document related to a person, place, or savings goal.

- `record_links`: one nullable column per kind on each side (person, place, or savings goal;
  task, note, or document), each a composite foreign key that cascades, so a link stays in its
  workspace and disappears with either record. CHECKs require exactly one per side; each pair
  is unique.
- `places` gains a unique index on `(id, workspace_id)`, the target of the place key. Creating
  an index changes no rows and rebuilds no table.

On PostgreSQL the new table has Row Level Security enabled with no policies, like the others;
the API enforces access itself.

Revision ID: 0058
Revises: 0057
Create Date: 2026-12-14
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.schema import SchemaItem

revision: str = "0058"
down_revision: str | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SUBJECTS = (
    ("person_id", "people", "person"),
    ("place_id", "places", "place"),
    ("savings_goal_id", "finance_savings_goals", "savings_goal"),
)
ITEMS = (
    ("task_id", "tasks", "task"),
    ("note_id", "notes", "note"),
    ("document_id", "documents", "document"),
)


def _exactly_one(columns: tuple[tuple[str, str, str], ...]) -> str:
    return (
        " + ".join(f"(CASE WHEN {column} IS NULL THEN 0 ELSE 1 END)" for column, _, _ in columns)
        + " = 1"
    )


def upgrade() -> None:
    op.create_index("uq_places_id_workspace", "places", ["id", "workspace_id"], unique=True)

    constraints: list[SchemaItem] = [
        sa.CheckConstraint(_exactly_one(SUBJECTS), name=op.f("ck_record_links_one_subject")),
        sa.CheckConstraint(_exactly_one(ITEMS), name=op.f("ck_record_links_one_item")),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_record_links_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        *(
            sa.ForeignKeyConstraint(
                [column, "workspace_id"],
                [f"{table}.id", f"{table}.workspace_id"],
                name=f"fk_record_links_{suffix}",
                ondelete="CASCADE",
            )
            for column, table, suffix in (*SUBJECTS, *ITEMS)
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_record_links")),
        *(
            sa.UniqueConstraint(subject, item, name=f"uq_record_links_{s_suffix}_{i_suffix}")
            for subject, _, s_suffix in SUBJECTS
            for item, _, i_suffix in ITEMS
        ),
    ]
    op.create_table(
        "record_links",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        *(sa.Column(column, sa.Uuid(), nullable=True) for column, _, _ in (*SUBJECTS, *ITEMS)),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        *constraints,
    )
    for column, _, suffix in ITEMS:
        op.create_index(f"ix_record_links_{suffix}", "record_links", [column])
    if op.get_bind().dialect.name == "postgresql":
        op.execute("ALTER TABLE record_links ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    for _, _, suffix in ITEMS:
        op.drop_index(f"ix_record_links_{suffix}", table_name="record_links")
    op.drop_table("record_links")
    op.drop_index("uq_places_id_workspace", table_name="places")
