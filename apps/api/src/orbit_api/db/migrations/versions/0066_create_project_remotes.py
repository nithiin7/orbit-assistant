"""Projects from code hosts: connected GitHub, Bitbucket, and Hugging Face accounts, and the
repository each imported project came from.

- `project_accounts` and `project_remotes` are new (RLS on PostgreSQL). No existing table
  changes, so no rows are touched.

Revision ID: 0066
Revises: 0065
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "0066"
down_revision: str | None = "0065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("project_accounts", "project_remotes")
HOSTS = "('github', 'bitbucket', 'huggingface')"


def upgrade() -> None:
    op.create_table(
        "project_accounts",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("host", sa.String(length=16), nullable=False),
        sa.Column("account_name", sa.String(length=200), nullable=False),
        sa.Column("credentials", sa.Text(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(f"host IN {HOSTS}", name=op.f("ck_project_accounts_host")),
        sa.CheckConstraint(
            "length(account_name) BETWEEN 1 AND 200",
            name=op.f("ck_project_accounts_account_name_length"),
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_project_accounts_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_project_accounts")),
        sa.UniqueConstraint("workspace_id", "host", name="uq_project_accounts_workspace_host"),
    )

    op.create_table(
        "project_remotes",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("workspace_id", sa.Uuid(), nullable=False),
        sa.Column("project_id", sa.Uuid(), nullable=False),
        sa.Column("host", sa.String(length=16), nullable=False),
        sa.Column("kind", sa.String(length=16), nullable=False),
        sa.Column("full_name", sa.String(length=300), nullable=False),
        sa.Column("private", sa.Boolean(), nullable=False),
        sa.Column("html_url", sa.Text(), nullable=False),
        sa.Column("default_branch", sa.String(length=255), nullable=True),
        sa.Column("language", sa.String(length=100), nullable=True),
        sa.Column("pushed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("metrics", sa.JSON(), nullable=False),
        sa.Column("synced_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("sync_error", sa.String(length=16), nullable=True),
        sa.CheckConstraint(f"host IN {HOSTS}", name=op.f("ck_project_remotes_host")),
        sa.CheckConstraint(
            "kind IN ('repository', 'model', 'dataset', 'space')",
            name=op.f("ck_project_remotes_kind"),
        ),
        sa.CheckConstraint(
            "length(full_name) BETWEEN 1 AND 300", name=op.f("ck_project_remotes_full_name_length")
        ),
        sa.CheckConstraint(
            "length(html_url) BETWEEN 1 AND 2048", name=op.f("ck_project_remotes_html_url_length")
        ),
        sa.CheckConstraint(
            "sync_error IS NULL OR sync_error IN ('access_denied', 'not_found', 'unavailable')",
            name=op.f("ck_project_remotes_sync_error"),
        ),
        sa.ForeignKeyConstraint(
            ["workspace_id"],
            ["workspaces.id"],
            name=op.f("fk_project_remotes_workspace_id_workspaces"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["project_id", "workspace_id"],
            ["projects.id", "projects.workspace_id"],
            name=op.f("fk_project_remotes_project_id_projects"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_project_remotes")),
        sa.UniqueConstraint("project_id", name="uq_project_remotes_project"),
        sa.UniqueConstraint(
            "workspace_id", "host", "kind", "full_name", name="uq_project_remotes_repository"
        ),
    )
    op.create_index("ix_project_remotes_synced_at", "project_remotes", ["synced_at"])

    if op.get_bind().dialect.name == "postgresql":
        for table in _TABLES:
            op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.drop_index("ix_project_remotes_synced_at", table_name="project_remotes")
    op.drop_table("project_remotes")
    op.drop_table("project_accounts")
