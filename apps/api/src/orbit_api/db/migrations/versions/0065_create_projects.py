"""Projects: things being built, with their repository, quick links, and milestones.

- `projects`, `project_links`, and `project_milestones` are new (RLS on PostgreSQL).
- `record_links` gains `project_id`, so tasks, notes, and documents can be related to a
  project. On SQLite this rebuilds `record_links` in batch mode (copy, drop, rename); migrations
  run with foreign keys off, and nothing references the table, so no rows are lost.

Revision ID: 0065
Revises: 0064
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.schema import SchemaItem

revision: str = "0065"
down_revision: str | None = "0064"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("projects", "project_links", "project_milestones")
COLORS = "('blue', 'green', 'amber', 'rose', 'violet', 'teal', 'orange', 'slate')"

SUBJECTS_BEFORE = ("person_id", "place_id", "savings_goal_id", "trip_id")
SUBJECTS_AFTER = (*SUBJECTS_BEFORE, "project_id")
ITEMS = (("task_id", "task"), ("note_id", "note"), ("document_id", "document"))


def _exactly_one(columns: Sequence[str]) -> str:
    return " + ".join(f"(CASE WHEN {column} IS NULL THEN 0 ELSE 1 END)" for column in columns) + (
        " = 1"
    )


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


def _project(table: str) -> list[SchemaItem]:
    return [
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.ForeignKeyConstraint(
            ["project_id", "workspace_id"],
            ["projects.id", "projects.workspace_id"],
            name=op.f(f"fk_{table}_project_id_projects"),
            ondelete="CASCADE",
        ),
    ]


def upgrade() -> None:
    op.create_table(
        "projects",
        *_base("projects"),
        sa.Column("name", sa.String(length=120), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("status", sa.String(length=16), nullable=False),
        sa.Column("favorite", sa.Boolean(), nullable=False),
        sa.Column("color", sa.String(length=16), nullable=False),
        sa.Column("tags", sa.JSON(), nullable=False),
        sa.Column("repo_url", sa.Text(), nullable=True),
        sa.Column("local_path", sa.Text(), nullable=True),
        sa.Column("homepage_url", sa.Text(), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint("length(name) BETWEEN 1 AND 120", name=op.f("ck_projects_name_length")),
        sa.CheckConstraint(
            "length(description) <= 2000", name=op.f("ck_projects_description_length")
        ),
        sa.CheckConstraint(
            "status IN ('active', 'paused', 'archived')", name=op.f("ck_projects_status")
        ),
        sa.CheckConstraint(f"color IN {COLORS}", name=op.f("ck_projects_color")),
        sa.CheckConstraint("length(repo_url) <= 2048", name=op.f("ck_projects_repo_url_length")),
        sa.CheckConstraint(
            "length(local_path) <= 1024", name=op.f("ck_projects_local_path_length")
        ),
        sa.CheckConstraint(
            "length(homepage_url) <= 2048", name=op.f("ck_projects_homepage_url_length")
        ),
        sa.UniqueConstraint("id", "workspace_id", name="uq_projects_id_workspace"),
    )
    op.create_index("ix_projects_workspace_name", "projects", ["workspace_id", "name"])

    op.create_table(
        "project_links",
        *_base("project_links"),
        *_project("project_links"),
        sa.Column("label", sa.String(length=60), nullable=False),
        sa.Column("url", sa.Text(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(label) BETWEEN 1 AND 60", name=op.f("ck_project_links_label_length")
        ),
        sa.CheckConstraint(
            "length(url) BETWEEN 1 AND 2048", name=op.f("ck_project_links_url_length")
        ),
        sa.CheckConstraint("position >= 0", name=op.f("ck_project_links_position_range")),
    )
    op.create_index("ix_project_links_project", "project_links", ["project_id", "position"])

    op.create_table(
        "project_milestones",
        *_base("project_milestones"),
        *_project("project_milestones"),
        sa.Column("title", sa.String(length=200), nullable=False),
        sa.Column("due_on", sa.Date(), nullable=True),
        sa.Column("done_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "length(title) BETWEEN 1 AND 200", name=op.f("ck_project_milestones_title_length")
        ),
        sa.CheckConstraint("position >= 0", name=op.f("ck_project_milestones_position_range")),
    )
    op.create_index(
        "ix_project_milestones_project", "project_milestones", ["project_id", "position"]
    )

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")

    with op.batch_alter_table("record_links", schema=None) as batch_op:
        batch_op.add_column(sa.Column("project_id", sa.Uuid(), nullable=True))
        batch_op.drop_constraint(op.f("ck_record_links_one_subject"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_record_links_one_subject"), _exactly_one(SUBJECTS_AFTER)
        )
        batch_op.create_foreign_key(
            "fk_record_links_project",
            "projects",
            ["project_id", "workspace_id"],
            ["id", "workspace_id"],
            ondelete="CASCADE",
        )
        for item, suffix in ITEMS:
            batch_op.create_unique_constraint(
                f"uq_record_links_project_{suffix}", ["project_id", item]
            )


def downgrade() -> None:
    # Links to projects can't survive without their column.
    op.execute("DELETE FROM record_links WHERE project_id IS NOT NULL")
    with op.batch_alter_table("record_links", schema=None) as batch_op:
        for _, suffix in ITEMS:
            batch_op.drop_constraint(f"uq_record_links_project_{suffix}", type_="unique")
        batch_op.drop_constraint("fk_record_links_project", type_="foreignkey")
        batch_op.drop_constraint(op.f("ck_record_links_one_subject"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_record_links_one_subject"), _exactly_one(SUBJECTS_BEFORE)
        )
        batch_op.drop_column("project_id")

    op.drop_index("ix_project_milestones_project", table_name="project_milestones")
    op.drop_table("project_milestones")
    op.drop_index("ix_project_links_project", table_name="project_links")
    op.drop_table("project_links")
    op.drop_index("ix_projects_workspace_name", table_name="projects")
    op.drop_table("projects")
