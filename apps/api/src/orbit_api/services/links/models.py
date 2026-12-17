"""Link types: a task, note, or document related to a person, place, savings goal, or trip."""

import uuid
from dataclasses import dataclass
from datetime import datetime
from typing import Final, Literal, get_args

SubjectKind = Literal["person", "place", "savings_goal", "trip", "project"]
ItemKind = Literal["task", "note", "document"]
LinkKind = Literal["person", "place", "savings_goal", "trip", "project", "task", "note", "document"]

SUBJECT_KINDS: Final[tuple[SubjectKind, ...]] = get_args(SubjectKind)
ITEM_KINDS: Final[tuple[ItemKind, ...]] = get_args(ItemKind)
LINK_KINDS: Final[tuple[LinkKind, ...]] = get_args(LinkKind)

# Enough for any real record; keeps a related list readable and its query bounded.
MAX_LINKS_PER_RECORD = 100


@dataclass(frozen=True, slots=True)
class RecordRef:
    kind: LinkKind
    id: uuid.UUID


@dataclass(frozen=True, slots=True)
class LinkPair:
    """A link, always stored with the subject (who, where, what for) on one side and the item
    (task, note, document) on the other, whichever way round it was asked for."""

    subject_kind: SubjectKind
    subject_id: uuid.UUID
    item_kind: ItemKind
    item_id: uuid.UUID


@dataclass(frozen=True, slots=True)
class RelatedRecord:
    """A record linked to another, described as universal search describes it: its title,
    status, and a few safe details (never amounts or contact details)."""

    kind: LinkKind
    id: uuid.UUID
    title: str
    status: str
    # Not completed, archived, cancelled, or paused.
    active: bool
    details: tuple[tuple[str, str], ...]
    linked_at: datetime


class LinkPairError(Exception):
    """The two kinds can't be linked: one must be a person, place, or savings goal and the
    other a task, note, or document."""


class LinkedRecordNotFoundError(Exception):
    """A record isn't in the workspace, or is in the trash."""


class TooManyLinksError(Exception):
    """A record already has `MAX_LINKS_PER_RECORD` links."""
