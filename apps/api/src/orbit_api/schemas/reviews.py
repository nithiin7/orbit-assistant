"""Weekly review request and response models.

Responses read the review's dataclasses by attribute; budget, reminder, payment, SIP, people,
and event items are the briefing's own item models.
"""

import uuid
from datetime import date, datetime
from typing import Annotated

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from orbit_api.schemas.briefings import (
    BriefingBudgets,
    BriefingEventItem,
    BriefingInvestments,
    BriefingPayments,
    BriefingPeople,
    BriefingReminders,
    BriefingWeekPriority,
)
from orbit_api.schemas.common import TimeZoneName
from orbit_api.services.ai.models import AiModule
from orbit_api.services.briefings.models import WeekPriority
from orbit_api.services.habits.progress import PeriodUnit
from orbit_api.services.reviews.models import (
    MAX_PRIORITIES,
    MAX_PRIORITY_TITLE,
    PlanDraft,
    ReviewSource,
    WeeklyReview,
    WeekPlan,
)
from orbit_api.services.tasks.models import TaskPriority


class _Review(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ReviewParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    timezone: TimeZoneName | None = Field(
        default=None, description="Where today is. Defaults to the user's preference, else UTC."
    )


class ReviewTaskItem(_Review):
    id: uuid.UUID
    title: str
    priority: TaskPriority
    due_date: date | None
    completed_at: datetime | None


class ReviewTaskListResponse(_Review):
    items: list[ReviewTaskItem]
    total: int = Field(description="Every matching task; `items` holds at most 25.")


class ReviewFocus(_Review):
    focused_seconds: int
    sessions: int


class ReviewHabitItem(_Review):
    id: uuid.UUID
    name: str
    met: int = Field(description="Due periods kept in the range.")
    missed: int
    current_streak: int
    streak_unit: PeriodUnit


class ReviewHabits(_Review):
    habits: list[ReviewHabitItem] = Field(description="Habits due in the range, least kept first.")
    met: int
    missed: int


class ReviewActivityDay(_Review):
    day: date
    steps: int
    sleep_s: int


class ReviewActivity(_Review):
    days: list[ReviewActivityDay] = Field(description="Every day of the range, oldest first.")
    steps_target: int = Field(description="The person's target, else 10,000.")
    sleep_target_s: int = Field(description="The person's target, else eight hours.")
    steps_days_met: int
    sleep_days_met: int


class ReviewLookBack(_Review):
    start: date
    end: date = Field(description="Today; the range is seven days.")
    completed: ReviewTaskListResponse | None = Field(
        description="Tasks completed in the range; `null` when a part is unavailable."
    )
    focus: ReviewFocus | None
    habits: ReviewHabits | None
    activity: ReviewActivity | None
    budgets: BriefingBudgets | None = Field(description="Budgets in their current period.")


class ReviewCleanUp(_Review):
    overdue: ReviewTaskListResponse | None = Field(description="Open tasks due before today.")
    snoozed: ReviewTaskListResponse | None = Field(
        description="Open tasks snoozed from the briefing and still snoozed."
    )


class ReviewLookAhead(_Review):
    start: date = Field(description="Tomorrow; the range is seven days.")
    end: date
    events: list[BriefingEventItem] | None = Field(description="At most 25, soonest first.")
    tasks: ReviewTaskListResponse | None = Field(description="Open tasks due in the range.")
    reminders: BriefingReminders | None
    payments: BriefingPayments | None = Field(description="Bills, loans, and other payments due.")
    investments: BriefingInvestments | None = Field(
        description="SIP installments due and deposits maturing."
    )
    people: BriefingPeople | None = Field(description="Birthdays, anniversaries, and other dates.")


class ReviewNarrativeResponse(_Review):
    headline: str
    summary: str
    modules: list[AiModule] = Field(
        description="The modules the provider was given; AI permissions left out the rest."
    )
    provider_name: str
    model: str
    processing: str
    generated_at: datetime


class WeekPlanResponse(_Review):
    id: uuid.UUID
    week_start: date = Field(description="The Monday of the week the plan is for.")
    priorities: list[BriefingWeekPriority]
    completed_at: datetime | None = Field(description="When the review was finished, if it was.")
    narrative: ReviewNarrativeResponse | None = Field(
        description="The AI-written summary, if one was asked for."
    )
    updated_at: datetime

    @classmethod
    def of(cls, plan: WeekPlan) -> "WeekPlanResponse":
        return cls.model_validate(plan)


class WeeklyReviewResponse(_Review):
    today: date
    timezone: str
    week_start: date = Field(
        description="The Monday of the week being planned: the coming one on Saturday and "
        "Sunday, else this one."
    )
    look_back: ReviewLookBack
    clean_up: ReviewCleanUp
    look_ahead: ReviewLookAhead
    plan: WeekPlanResponse | None = Field(description="The saved plan for `week_start`, if any.")
    unavailable: list[ReviewSource] = Field(description="Parts that couldn't be read.")

    @classmethod
    def of(cls, review: WeeklyReview) -> "WeeklyReviewResponse":
        return cls.model_validate(review)


class PinnedPlanResponse(_Review):
    plan: WeekPlanResponse | None = Field(
        description="The plan whose priorities apply today; `null` without one."
    )


class WeekPriorityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: Annotated[str, StringConstraints(max_length=MAX_PRIORITY_TITLE)] = Field(
        description="Required unless `task_id` is set; then empty uses the task's title."
    )
    task_id: uuid.UUID | None = Field(description="A task in this workspace, if picked from tasks.")
    done: bool = Field(description="Your own tick; a task's state is used instead when set.")


class WeekPlanRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_start: date = Field(description="The Monday of this week or the next.")
    priorities: list[WeekPriorityInput] = Field(max_length=MAX_PRIORITIES)
    completed: bool = Field(description="Whether the review is finished.")
    timezone: TimeZoneName | None = Field(
        default=None, description="Where today is. Defaults to the user's preference, else UTC."
    )

    def to_draft(self) -> PlanDraft:
        return PlanDraft(
            week_start=self.week_start,
            priorities=tuple(
                WeekPriority(title=p.title, task_id=p.task_id, done=p.done) for p in self.priorities
            ),
            completed=self.completed,
        )


class ReviewSummaryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    timezone: TimeZoneName | None = Field(
        default=None, description="Where today is. Defaults to the user's preference, else UTC."
    )
