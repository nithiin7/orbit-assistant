"""The weekly review over the modules' own services, sharing one session."""

from collections.abc import Callable
from datetime import date, datetime

from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.repositories.briefings import SqlBriefingSnoozes, build_briefing_aggregator
from orbit_api.repositories.calendar import build_calendar_service
from orbit_api.repositories.fitness import build_fitness
from orbit_api.repositories.focus import SqlFocusRepository
from orbit_api.repositories.habits import build_habit_service
from orbit_api.repositories.reminders import build_task_service
from orbit_api.repositories.review_plans import SqlWeeklyReviewRepository
from orbit_api.repositories.tasks import SqlTaskRepository
from orbit_api.repositories.transaction import SqlTransaction
from orbit_api.services.fitness.models import Activity, Owner, Profile
from orbit_api.services.fitness.overview import Fitness
from orbit_api.services.focus.service import FocusService
from orbit_api.services.reviews.service import WeeklyReviewService
from orbit_api.system.attachment_store import FileAttachmentStore
from orbit_api.utils.clock import utc_now


class FitnessActivitySource:
    """Steps and sleep, read through the fitness module's own services."""

    def __init__(self, fitness: Fitness) -> None:
        self._fitness = fitness

    async def profile(self, owner: Owner) -> Profile:
        return await self._fitness.library.profile(owner)

    async def activities(self, owner: Owner, start: date, end: date) -> list[Activity]:
        return await self._fitness.tracking.activities(owner, start, end)


def build_weekly_review_service(
    session: AsyncSession,
    files: FileAttachmentStore,
    clock: Callable[[], datetime] | None = None,
) -> WeeklyReviewService:
    now = clock or utc_now
    transaction = SqlTransaction(session)
    return WeeklyReviewService(
        plans=SqlWeeklyReviewRepository(session),
        tasks=build_task_service(session, transaction, now),
        focus=FocusService(
            SqlFocusRepository(session), SqlTaskRepository(session), transaction, clock=now
        ),
        habits=build_habit_service(session, clock),
        activity=FitnessActivitySource(build_fitness(session, files, clock)),
        calendar=build_calendar_service(session, clock),
        briefing=build_briefing_aggregator(session, files, clock),
        snoozes=SqlBriefingSnoozes(session),
        transaction=transaction,
        clock=now,
    )
