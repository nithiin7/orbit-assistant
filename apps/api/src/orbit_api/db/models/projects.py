"""Projects: things being built, with their repository, quick links, and milestones.

Projects belong to the workspace. Child rows carry `workspace_id`, and composite foreign keys
keep them in their project's workspace.
"""

import uuid
from datetime import date, datetime
from typing import Any

from sqlalchemy import (
    JSON,
    CheckConstraint,
    Date,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    Integer,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column

from orbit_api.db.base import Base
from orbit_api.db.columns import UTCDateTime, utc_now

PROJECT_COLORS = "('blue', 'green', 'amber', 'rose', 'violet', 'teal', 'orange', 'slate')"


def _project_fk() -> ForeignKeyConstraint:
    """A child row stays in its project's workspace and goes when the project does."""
    return ForeignKeyConstraint(
        ["project_id", "workspace_id"],
        ["projects.id", "projects.workspace_id"],
        ondelete="CASCADE",
    )


class ProjectModel(Base):
    """A project. Deleting it deletes its links and milestones; related tasks, notes, and
    documents stay."""

    __tablename__ = "projects"
    __table_args__ = (
        CheckConstraint("length(name) BETWEEN 1 AND 120", name="name_length"),
        CheckConstraint("length(description) <= 2000", name="description_length"),
        CheckConstraint("status IN ('active', 'paused', 'archived')", name="status"),
        CheckConstraint(f"color IN {PROJECT_COLORS}", name="color"),
        CheckConstraint("length(repo_url) <= 2048", name="repo_url_length"),
        CheckConstraint("length(local_path) <= 1024", name="local_path_length"),
        CheckConstraint("length(homepage_url) <= 2048", name="homepage_url_length"),
        Index("ix_projects_workspace_name", "workspace_id", "name"),
        UniqueConstraint("id", "workspace_id", name="uq_projects_id_workspace"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    name: Mapped[str] = mapped_column(String(120))
    description: Mapped[str] = mapped_column(Text)
    status: Mapped[str] = mapped_column(String(16))
    favorite: Mapped[bool]
    color: Mapped[str] = mapped_column(String(16))
    # A list of tag names.
    tags: Mapped[list[Any]] = mapped_column(JSON)
    # A web address or an SSH remote; checked by the API.
    repo_url: Mapped[str | None] = mapped_column(Text)
    # The folder on this computer, for opening the project in an editor.
    local_path: Mapped[str | None] = mapped_column(Text)
    homepage_url: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class ProjectLinkModel(Base):
    """A page about the project, such as its deployment, analytics, or CMS."""

    __tablename__ = "project_links"
    __table_args__ = (
        _project_fk(),
        CheckConstraint("length(label) BETWEEN 1 AND 60", name="label_length"),
        CheckConstraint("length(url) BETWEEN 1 AND 2048", name="url_length"),
        CheckConstraint("position >= 0", name="position_range"),
        Index("ix_project_links_project", "project_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    project_id: Mapped[uuid.UUID]
    label: Mapped[str] = mapped_column(String(60))
    url: Mapped[str] = mapped_column(Text)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)


class ProjectMilestoneModel(Base):
    """A step towards finishing the project, done or not."""

    __tablename__ = "project_milestones"
    __table_args__ = (
        _project_fk(),
        CheckConstraint("length(title) BETWEEN 1 AND 200", name="title_length"),
        CheckConstraint("position >= 0", name="position_range"),
        Index("ix_project_milestones_project", "project_id", "position"),
    )

    id: Mapped[uuid.UUID] = mapped_column(primary_key=True)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"))
    project_id: Mapped[uuid.UUID]
    title: Mapped[str] = mapped_column(String(200))
    due_on: Mapped[date | None] = mapped_column(Date)
    done_at: Mapped[datetime | None] = mapped_column(UTCDateTime)
    position: Mapped[int] = mapped_column(Integer)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, default=utc_now)
