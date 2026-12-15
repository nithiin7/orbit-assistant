"""The weekly review: a look back at the last seven days, what needs cleaning up, the coming
week, and up to three priorities for it."""

from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, status

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import AiServicesDep, WeeklyReviewServiceDep
from orbit_api.api.v1.ai import ai_errors
from orbit_api.schemas.reviews import (
    PinnedPlanResponse,
    ReviewParams,
    ReviewSummaryRequest,
    WeeklyReviewResponse,
    WeekPlanRequest,
    WeekPlanResponse,
)
from orbit_api.services.accounts.models import User
from orbit_api.services.reviews.models import InvalidPlanError, NothingToSummarizeError
from orbit_api.services.reviews.narrative import ReviewNarrator
from orbit_api.services.transactions import ConflictError

router = APIRouter(
    prefix="/workspaces/{workspace_id}/reviews",
    tags=["reviews"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace does not exist or is not accessible."},
    },
)

_CONFLICT = "The plan was just saved elsewhere. Try again."


def _timezone(requested: str | None, user: User) -> str:
    return requested or user.timezone or "UTC"


@router.get("/week", summary="Your weekly review")
async def week(
    params: Annotated[ReviewParams, Query()],
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    reviews: WeeklyReviewServiceDep,
) -> WeeklyReviewResponse:
    """The last seven days (tasks finished, focus, habits, steps and sleep against your targets,
    budgets), what needs cleaning up (overdue and snoozed tasks), the coming seven days
    (events, tasks, reminders, payments, SIPs, people's dates), and your plan for the week it
    plans. Read live each time; a part that can't be read is listed in `unavailable`."""
    review = await reviews.review(workspace.id, user.id, _timezone(params.timezone, user))
    return WeeklyReviewResponse.of(review)


@router.get("/pinned", summary="This week's priorities")
async def pinned(
    params: Annotated[ReviewParams, Query()],
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    reviews: WeeklyReviewServiceDep,
) -> PinnedPlanResponse:
    """The plan from your weekly review whose priorities apply today: this week's, or from the
    weekend before, the coming week's. `null` without one."""
    plan = await reviews.pinned_today(workspace.id, user.id, _timezone(params.timezone, user))
    return PinnedPlanResponse(plan=WeekPlanResponse.of(plan) if plan is not None else None)


@router.put(
    "/plan",
    summary="Save your plan for a week",
    responses={
        409: {"description": "The plan was saved at the same moment by another request."},
        422: {"description": "Another week, too many priorities, or an unknown task."},
    },
)
async def save_plan(
    body: WeekPlanRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    reviews: WeeklyReviewServiceDep,
) -> WeekPlanResponse:
    """Replace the week's priorities (up to three) and say whether the review is finished.
    Only this week and the next can be planned. A task priority's `done` follows its task."""
    try:
        plan = await reviews.save_plan(
            workspace.id, user.id, _timezone(body.timezone, user), body.to_draft()
        )
    except InvalidPlanError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    except ConflictError:
        raise HTTPException(status.HTTP_409_CONFLICT, _CONFLICT) from None
    return WeekPlanResponse.of(plan)


@router.post(
    "/summary",
    summary="Write a summary of your weekly review with AI",
    responses={
        409: {"description": "AI is off or not set up, or the plan was saved at that moment."},
        403: {"description": "AI may not read any of the review's modules."},
    },
)
async def summarize(
    body: ReviewSummaryRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    reviews: WeeklyReviewServiceDep,
    ai: AiServicesDep,
) -> WeekPlanResponse:
    """A headline and a few sentences, written by your AI provider from the review as it is now
    and kept with the week's plan. As with the briefing summary, the provider sees only modules
    Settings → AI allows, and never money amounts or health measurements."""
    narrator = ReviewNarrator(config=ai.config)
    try:
        with ai_errors():
            plan = await reviews.summarize(
                workspace.id, user.id, _timezone(body.timezone, user), narrator
            )
    except NothingToSummarizeError:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            "AI isn't allowed to read any of this review's modules. Change it in Settings → AI.",
        ) from None
    except ConflictError:
        raise HTTPException(status.HTTP_409_CONFLICT, _CONFLICT) from None
    return WeekPlanResponse.of(plan)
