"""Link models: records related across modules."""

import uuid
from datetime import datetime

from pydantic import BaseModel, Field

from orbit_api.schemas.search import SearchDetailResponse
from orbit_api.services.links.models import LinkKind, RelatedRecord


class RelatedRecordResponse(BaseModel):
    kind: LinkKind
    id: uuid.UUID
    title: str = Field(description="May be empty (an untitled note).")
    status: str = Field(description="The record's status as its module names it.")
    active: bool = Field(description="Not completed, archived, cancelled, or paused.")
    details: list[SearchDetailResponse] = Field(
        description="Safe facts, as search shows them: never amounts or contact details."
    )
    linked_at: datetime

    @classmethod
    def of(cls, record: RelatedRecord) -> "RelatedRecordResponse":
        return cls(
            kind=record.kind,
            id=record.id,
            title=record.title,
            status=record.status,
            active=record.active,
            details=[SearchDetailResponse(key=key, value=value) for key, value in record.details],
            linked_at=record.linked_at,
        )


class RelatedRecordsResponse(BaseModel):
    records: list[RelatedRecordResponse] = Field(
        description="People, places, and savings goals first, then tasks, notes, documents."
    )
