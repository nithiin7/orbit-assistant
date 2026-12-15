"""Links between modules: a task, note, or document related to a person, place, or savings
goal. Every route authorizes the workspace through `WorkspaceDep` first; the records named in
the path must belong to it. Routes log nothing about the records."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response, status

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import RecordLinkServiceDep
from orbit_api.schemas.links import RelatedRecordResponse, RelatedRecordsResponse
from orbit_api.services.links.models import (
    MAX_LINKS_PER_RECORD,
    LinkedRecordNotFoundError,
    LinkKind,
    LinkPairError,
    RecordRef,
    TooManyLinksError,
)

router = APIRouter(
    prefix="/workspaces/{workspace_id}/links",
    tags=["links"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace or a record is not accessible."},
    },
)

Kind = Annotated[LinkKind, Path(description="The record's kind.")]
RecordId = Annotated[uuid.UUID, Path(description="The record's ID.")]
OtherKind = Annotated[LinkKind, Path(description="The other record's kind.")]
OtherId = Annotated[uuid.UUID, Path(description="The other record's ID.")]


@contextmanager
def _link_errors() -> Generator[None]:
    """Map service errors from link routes to safe HTTP responses."""
    try:
        yield
    except LinkPairError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Link a task, note, or document to a person, place, or savings goal.",
        ) from None
    except LinkedRecordNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Record not found.") from None
    except TooManyLinksError:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            f"A record can have at most {MAX_LINKS_PER_RECORD} related records.",
        ) from None


@router.get("/{kind}/{record_id}", summary="List a record's related records")
async def list_related(
    kind: Kind,
    record_id: RecordId,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    links: RecordLinkServiceDep,
) -> RelatedRecordsResponse:
    """Records linked to this one that the person can see. Trashed notes and documents are
    left out; a record with no links, or not in the workspace, has none."""
    records = await links.related(workspace.id, user.id, RecordRef(kind, record_id))
    return RelatedRecordsResponse(records=[RelatedRecordResponse.of(r) for r in records])


@router.put(
    "/{kind}/{record_id}/{other_kind}/{other_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Link two records",
)
async def link_records(
    kind: Kind,
    record_id: RecordId,
    other_kind: OtherKind,
    other_id: OtherId,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    links: RecordLinkServiceDep,
) -> Response:
    """Idempotent. One record must be a person, place, or savings goal and the other a task,
    note, or document (422 otherwise); both must be in the workspace and not trashed (404)."""
    with _link_errors():
        await links.link(
            workspace.id, user.id, RecordRef(kind, record_id), RecordRef(other_kind, other_id)
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.delete(
    "/{kind}/{record_id}/{other_kind}/{other_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Unlink two records",
)
async def unlink_records(
    kind: Kind,
    record_id: RecordId,
    other_kind: OtherKind,
    other_id: OtherId,
    workspace: WorkspaceDep,
    links: RecordLinkServiceDep,
) -> Response:
    """Idempotent: removing a link that doesn't exist changes nothing."""
    with _link_errors():
        await links.unlink(
            workspace.id, RecordRef(kind, record_id), RecordRef(other_kind, other_id)
        )
    return Response(status_code=status.HTTP_204_NO_CONTENT)
