"""Let the assistant and agent propose logging a fill-up in Garage.

`ai_action_proposals.kind` also allows `log_fuel`. On SQLite this rebuilds
`ai_action_proposals` (batch mode copies every row); no table references it.

Revision ID: 0068
Revises: 0067
Create Date: 2026-12-18
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0068"
down_revision: str | None = "0067"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_OLD_KINDS = (
    "'create_task', 'create_reminder', 'create_event', 'create_note', 'append_to_note', "
    "'add_note_tags', 'update_document_details', 'add_shopping_item', 'create_habit', "
    "'log_water', 'log_weight', 'log_activity', 'add_transaction', 'add_place', 'save_link', "
    "'add_watch_item', 'add_person', 'log_medication_dose'"
)


def upgrade() -> None:
    with op.batch_alter_table("ai_action_proposals", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_ai_action_proposals_kind"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_ai_action_proposals_kind"), f"kind IN ({_OLD_KINDS}, 'log_fuel')"
        )


def downgrade() -> None:
    op.execute("DELETE FROM ai_action_proposals WHERE kind = 'log_fuel'")
    with op.batch_alter_table("ai_action_proposals", schema=None) as batch_op:
        batch_op.drop_constraint(op.f("ck_ai_action_proposals_kind"), type_="check")
        batch_op.create_check_constraint(
            op.f("ck_ai_action_proposals_kind"), f"kind IN ({_OLD_KINDS})"
        )
