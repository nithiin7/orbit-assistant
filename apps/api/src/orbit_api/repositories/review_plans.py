"""Weekly review plans, always addressed by workspace and person."""

import uuid
from datetime import date
from typing import Any, Final, cast

from pydantic import TypeAdapter
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import WeeklyReviewModel
from orbit_api.repositories.reminders import build_task_service
from orbit_api.repositories.transaction import SqlTransaction, flush
from orbit_api.services.briefings.models import WeekPriority
from orbit_api.services.reviews.models import ReviewNarrative, WeekPlan
from orbit_api.services.reviews.service import PlanReader

_PRIORITIES: Final = TypeAdapter(tuple[WeekPriority, ...])
_NARRATIVE: Final = TypeAdapter(ReviewNarrative)


def _to_plan(model: WeeklyReviewModel) -> WeekPlan:
    return WeekPlan(
        id=model.id,
        workspace_id=model.workspace_id,
        user_id=model.user_id,
        week_start=model.week_start,
        priorities=_PRIORITIES.validate_python(model.priorities),
        completed_at=model.completed_at,
        narrative=_NARRATIVE.validate_python(model.narrative) if model.narrative else None,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _dump_priorities(plan: WeekPlan) -> list[dict[str, Any]]:
    return cast(list[dict[str, Any]], _PRIORITIES.dump_python(plan.priorities, mode="json"))


def _dump_narrative(plan: WeekPlan) -> dict[str, Any] | None:
    if plan.narrative is None:
        return None
    return cast(dict[str, Any], _NARRATIVE.dump_python(plan.narrative, mode="json"))


class SqlWeeklyReviewRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def get(self, workspace_id: uuid.UUID, user_id: uuid.UUID, week: date) -> WeekPlan | None:
        model = await self._session.scalar(
            select(WeeklyReviewModel).where(
                WeeklyReviewModel.workspace_id == workspace_id,
                WeeklyReviewModel.user_id == user_id,
                WeeklyReviewModel.week_start == week,
            )
        )
        return _to_plan(model) if model is not None else None

    async def between(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, first: date, last: date
    ) -> list[WeekPlan]:
        models = await self._session.scalars(
            select(WeeklyReviewModel)
            .where(
                WeeklyReviewModel.workspace_id == workspace_id,
                WeeklyReviewModel.user_id == user_id,
                WeeklyReviewModel.week_start >= first,
                WeeklyReviewModel.week_start <= last,
            )
            .order_by(WeeklyReviewModel.week_start.desc())
        )
        return [_to_plan(model) for model in models]

    async def add(self, plan: WeekPlan) -> None:
        self._session.add(
            WeeklyReviewModel(
                id=plan.id,
                workspace_id=plan.workspace_id,
                user_id=plan.user_id,
                week_start=plan.week_start,
                priorities=_dump_priorities(plan),
                completed_at=plan.completed_at,
                narrative=_dump_narrative(plan),
                created_at=plan.created_at,
                updated_at=plan.updated_at,
            )
        )
        await flush(self._session)

    async def save(self, plan: WeekPlan) -> None:
        model = await self._session.scalar(
            select(WeeklyReviewModel).where(
                WeeklyReviewModel.id == plan.id,
                WeeklyReviewModel.workspace_id == plan.workspace_id,
                WeeklyReviewModel.user_id == plan.user_id,
            )
        )
        if model is None:
            return
        model.priorities = _dump_priorities(plan)
        model.completed_at = plan.completed_at
        model.narrative = _dump_narrative(plan)
        model.updated_at = plan.updated_at
        await flush(self._session)


def build_plan_reader(session: AsyncSession) -> PlanReader:
    return PlanReader(
        SqlWeeklyReviewRepository(session),
        build_task_service(session, SqlTransaction(session)),
    )
