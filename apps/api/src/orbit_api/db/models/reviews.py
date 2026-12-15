"""Weekly review plans: one person's priorities for one week in a workspace."""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import JSON, Date, ForeignKey, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now


class WeeklyReviewModel(Base):
    """The plan from one person's weekly review for the week starting `week_start` (a Monday).

    `priorities` is a JSON list of up to three `{title, task_id, done}` objects; a task's own
    state decides `done` when it is read. `narrative` is the AI-written summary, if one was asked
    for. The review itself is read live and never stored.
    """

    __tablename__ = "weekly_reviews"
    __table_args__ = (UniqueConstraint("workspace_id", "user_id", "week_start"),)

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    user_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"))
    week_start: Mapped[date] = mapped_column(Date)
    priorities: Mapped[list[dict[str, Any]]] = mapped_column(JSON)
    completed_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    narrative: Mapped[dict[str, Any] | None] = mapped_column(JSON)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now, onupdate=utc_now)
