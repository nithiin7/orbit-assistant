"""Briefing items put off until later: hidden from the briefing's focus list and attention list
until the snooze time, for the person who snoozed them.

Only the item's place in the briefing is hidden; the record is untouched. Snoozing a task or a
reminder from the briefing also snoozes the record itself (the web calls its own endpoint first),
so it comes back as a reminder at that time.
"""

import re
import uuid
from collections.abc import Callable
from dataclasses import replace
from datetime import datetime
from typing import Final, Protocol

from orbit_api.services.briefings.models import Briefing
from orbit_api.services.snooze import check_snooze
from orbit_api.services.transactions import Transaction
from orbit_api.utils.clock import utc_now

# A `SourceRef.key`: `type:id`, with an optional occurrence (an ISO instant or a date).
ITEM_KEY_PATTERN: Final = r"^[a-z_]{1,32}:[0-9a-f-]{36}(:[0-9A-Za-z:+.\-]{1,40})?$"
_ITEM_KEY = re.compile(ITEM_KEY_PATTERN)


class InvalidBriefingItemKeyError(ValueError):
    """The key doesn't name a briefing item."""


class BriefingSnoozeRepository(Protocol):
    async def put(
        self,
        workspace_id: uuid.UUID,
        user_id: uuid.UUID,
        key: str,
        until: datetime,
        now: datetime,
    ) -> None:
        """Snooze `key` until `until`, replacing an earlier snooze of it, and forget the
        person's snoozes that have ended."""
        ...

    async def active(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, now: datetime
    ) -> frozenset[str]:
        """The keys snoozed until after `now`."""
        ...


class BriefingSnoozes:
    def __init__(
        self,
        snoozes: BriefingSnoozeRepository,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._snoozes = snoozes
        self._transaction = transaction
        self._clock = clock

    async def snooze(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, key: str, until: datetime
    ) -> None:
        if not _ITEM_KEY.fullmatch(key):
            raise InvalidBriefingItemKeyError
        now = self._clock()
        check_snooze(until, now)
        await self._snoozes.put(workspace_id, user_id, key, until, now)
        await self._transaction.commit()

    async def hide_snoozed(self, briefing: Briefing) -> Briefing:
        """The briefing without the person's snoozed items in its focus and attention lists.
        Sections keep them: they still describe the day."""
        hidden = await self._snoozes.active(briefing.workspace_id, briefing.user_id, self._clock())
        if not hidden:
            return briefing
        summary = briefing.content.summary
        content = replace(
            briefing.content,
            summary=replace(
                summary,
                attention=tuple(item for item in summary.attention if item.key not in hidden),
            ),
        )
        narrative = briefing.narrative
        if narrative is not None:
            narrative = replace(
                narrative,
                priorities=tuple(p for p in narrative.priorities if p.key not in hidden),
            )
        return replace(briefing, content=content, narrative=narrative)
