"""Links between modules: a task, note, or document related to a person, a place, or a savings
goal, shown as a "Related" list on both records.

A link is stored once, subject on one side and item on the other, so it reads the same from
either record and can't be duplicated. Both records must be in the workspace (and not in the
trash); the database cascades a link away with either of them.

Every method takes a `workspace_id` that the caller has already authorized (the `WorkspaceDep`
API dependency does this), and the repository filters every query by it.
"""

import uuid
from typing import Final, Protocol

from orbit_api.services.links.models import (
    ITEM_KINDS,
    MAX_LINKS_PER_RECORD,
    SUBJECT_KINDS,
    ItemKind,
    LinkedRecordNotFoundError,
    LinkPair,
    LinkPairError,
    RecordRef,
    RelatedRecord,
    SubjectKind,
    TooManyLinksError,
)
from orbit_api.services.transactions import ConflictError, Transaction


class RecordLinkRepository(Protocol):
    async def visible(self, workspace_id: uuid.UUID, user_id: uuid.UUID, ref: RecordRef) -> bool:
        """Whether the record is in the workspace and not in the trash."""
        ...

    async def exists(self, workspace_id: uuid.UUID, pair: LinkPair) -> bool: ...

    async def count(self, workspace_id: uuid.UUID, ref: RecordRef) -> int:
        """How many links the record has."""
        ...

    async def add(self, workspace_id: uuid.UUID, pair: LinkPair) -> None: ...

    async def remove(self, workspace_id: uuid.UUID, pair: LinkPair) -> None: ...

    async def related(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, ref: RecordRef
    ) -> list[RelatedRecord]:
        """The records linked to `ref` that the person can see; trashed ones are left out."""
        ...


_SUBJECTS: Final[dict[str, SubjectKind]] = {kind: kind for kind in SUBJECT_KINDS}
_ITEMS: Final[dict[str, ItemKind]] = {kind: kind for kind in ITEM_KINDS}


def pair_of(first: RecordRef, second: RecordRef) -> LinkPair:
    """The link between two records, subject first. Raises `LinkPairError` unless exactly one
    is a person, place, or savings goal and the other a task, note, or document."""
    for subject, item in ((first, second), (second, first)):
        subject_kind = _SUBJECTS.get(subject.kind)
        item_kind = _ITEMS.get(item.kind)
        if subject_kind is not None and item_kind is not None:
            return LinkPair(subject_kind, subject.id, item_kind, item.id)
    raise LinkPairError


class RecordLinkService:
    def __init__(self, links: RecordLinkRepository, transaction: Transaction) -> None:
        self._links = links
        self._transaction = transaction

    async def related(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, ref: RecordRef
    ) -> list[RelatedRecord]:
        """The records linked to `ref`, people, places, and goals first, then by title."""
        records = await self._links.related(workspace_id, user_id, ref)
        order = {kind: index for index, kind in enumerate((*SUBJECT_KINDS, *ITEM_KINDS))}
        return sorted(records, key=lambda r: (order[r.kind], r.title.casefold(), str(r.id)))

    async def link(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, first: RecordRef, second: RecordRef
    ) -> None:
        """Link two records. Linking an already linked pair changes nothing.

        Raises `LinkPairError`, `LinkedRecordNotFoundError` when either record isn't in the
        workspace or is in the trash, or `TooManyLinksError`.
        """
        pair = pair_of(first, second)
        for ref in (first, second):
            if not await self._links.visible(workspace_id, user_id, ref):
                raise LinkedRecordNotFoundError
        if await self._links.exists(workspace_id, pair):
            return
        for ref in (first, second):
            if await self._links.count(workspace_id, ref) >= MAX_LINKS_PER_RECORD:
                raise TooManyLinksError
        await self._links.add(workspace_id, pair)
        try:
            await self._transaction.commit()
        except ConflictError:
            # A concurrent request linked the same pair first, or a record was just deleted.
            if not await self._links.exists(workspace_id, pair):
                raise LinkedRecordNotFoundError from None

    async def unlink(self, workspace_id: uuid.UUID, first: RecordRef, second: RecordRef) -> None:
        """Remove the link between two records, if there is one. Raises `LinkPairError`."""
        pair = pair_of(first, second)
        await self._links.remove(workspace_id, pair)
        await self._transaction.commit()
