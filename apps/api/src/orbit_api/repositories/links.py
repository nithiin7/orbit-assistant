"""Links between modules. Every query is filtered by workspace, so callers cannot reach other
workspaces' rows.

Linked records are read through universal search's catalog (`repositories/search/catalog.py`):
the same table, title, status, scope, and safe details as a search hit, so a related list
shows exactly what search would, never more (no amounts, contact details, or trashed records).
"""

import uuid
from collections.abc import Callable
from datetime import datetime
from typing import Any, Final

from sqlalchemy import ColumnElement, delete, func, label, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import InstrumentedAttribute

from orbit_api.db.models import RecordLinkModel
from orbit_api.repositories.search.catalog import (
    DOCUMENT,
    NOTE,
    PERSON,
    PLACE,
    PROJECT,
    SAVINGS_GOAL,
    TASK,
    TRIP,
)
from orbit_api.repositories.search.sources import DescribeContext, EntitySource
from orbit_api.repositories.transaction import flush
from orbit_api.services.links.models import (
    ITEM_KINDS,
    SUBJECT_KINDS,
    LinkKind,
    LinkPair,
    RecordRef,
    RelatedRecord,
)
from orbit_api.services.search.universal_models import SearchScope
from orbit_api.utils.clock import utc_now

_SOURCES: Final[dict[LinkKind, EntitySource]] = {
    "person": PERSON,
    "place": PLACE,
    "savings_goal": SAVINGS_GOAL,
    "trip": TRIP,
    "project": PROJECT,
    "task": TASK,
    "note": NOTE,
    "document": DOCUMENT,
}

_COLUMNS: Final[dict[LinkKind, InstrumentedAttribute[uuid.UUID | None]]] = {
    "person": RecordLinkModel.person_id,
    "place": RecordLinkModel.place_id,
    "savings_goal": RecordLinkModel.savings_goal_id,
    "trip": RecordLinkModel.trip_id,
    "project": RecordLinkModel.project_id,
    "task": RecordLinkModel.task_id,
    "note": RecordLinkModel.note_id,
    "document": RecordLinkModel.document_id,
}

_VALUES: Final[dict[LinkKind, Callable[[RecordLinkModel], uuid.UUID | None]]] = {
    "person": lambda model: model.person_id,
    "place": lambda model: model.place_id,
    "savings_goal": lambda model: model.savings_goal_id,
    "trip": lambda model: model.trip_id,
    "project": lambda model: model.project_id,
    "task": lambda model: model.task_id,
    "note": lambda model: model.note_id,
    "document": lambda model: model.document_id,
}


def _pair(workspace_id: uuid.UUID, pair: LinkPair) -> list[ColumnElement[bool]]:
    return [
        RecordLinkModel.workspace_id == workspace_id,
        _COLUMNS[pair.subject_kind] == pair.subject_id,
        _COLUMNS[pair.item_kind] == pair.item_id,
    ]


class SqlRecordLinkRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def visible(self, workspace_id: uuid.UUID, user_id: uuid.UUID, ref: RecordRef) -> bool:
        source = _SOURCES[ref.kind]
        found = await self._session.scalar(
            select(source.id)
            .select_from(source.table)
            .where(*source.scope(SearchScope(workspace_id, user_id)), source.id == ref.id)
        )
        return found is not None

    async def exists(self, workspace_id: uuid.UUID, pair: LinkPair) -> bool:
        found = await self._session.scalar(
            select(RecordLinkModel.id).where(*_pair(workspace_id, pair))
        )
        return found is not None

    async def count(self, workspace_id: uuid.UUID, ref: RecordRef) -> int:
        total = await self._session.scalar(
            select(func.count())
            .select_from(RecordLinkModel)
            .where(RecordLinkModel.workspace_id == workspace_id, _COLUMNS[ref.kind] == ref.id)
        )
        return total or 0

    async def add(self, workspace_id: uuid.UUID, pair: LinkPair) -> None:
        model = RecordLinkModel(id=uuid.uuid4(), workspace_id=workspace_id, created_at=utc_now())
        setattr(model, _COLUMNS[pair.subject_kind].key, pair.subject_id)
        setattr(model, _COLUMNS[pair.item_kind].key, pair.item_id)
        self._session.add(model)
        await flush(self._session)

    async def remove(self, workspace_id: uuid.UUID, pair: LinkPair) -> None:
        await self._session.execute(delete(RecordLinkModel).where(*_pair(workspace_id, pair)))

    async def related(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, ref: RecordRef
    ) -> list[RelatedRecord]:
        links = await self._session.scalars(
            select(RecordLinkModel).where(
                RecordLinkModel.workspace_id == workspace_id, _COLUMNS[ref.kind] == ref.id
            )
        )
        others = ITEM_KINDS if ref.kind in SUBJECT_KINDS else SUBJECT_KINDS
        linked: dict[LinkKind, dict[uuid.UUID, datetime]] = {}
        for link in links:
            for kind in others:
                other_id = _VALUES[kind](link)
                if other_id is not None:
                    linked.setdefault(kind, {})[other_id] = link.created_at

        scope = SearchScope(workspace_id, user_id)
        context = DescribeContext(utc_now().date(), None, None)
        records: list[RelatedRecord] = []
        for kind, ids in linked.items():
            source = _SOURCES[kind]
            columns: list[Any] = [
                label("id", source.id),
                label("title", source.title),
                label("status", source.status),
                label("active", source.active),
                *(label(name, column) for name, column in source.columns.items()),
            ]
            statement = source.joins(select(*columns).select_from(source.table)).where(
                *source.scope(scope), source.id.in_(list(ids))
            )
            for row in (await self._session.execute(statement)).mappings():
                described = source.describe(row, context)
                records.append(
                    RelatedRecord(
                        kind=kind,
                        id=row["id"],
                        title=row["title"] or "",
                        status=row["status"],
                        active=bool(row["active"]),
                        details=tuple((detail.key, detail.value) for detail in described.details),
                        linked_at=ids[row["id"]],
                    )
                )
        return records
