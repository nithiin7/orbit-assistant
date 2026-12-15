"""Weekly review types: a look back at the last seven days, what needs cleaning up, a look at
the coming week, and the person's plan for it.

The review itself is read live from each module's own service, like the briefing, and never
stored. Only the plan is kept: up to three priorities for a week, when the review was finished,
and an optional AI-written summary.
"""

import uuid
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Final, Literal

from orbit_api.services.ai.models import AiModule
from orbit_api.services.briefings.models import (
    BriefingEvent,
    BudgetSection,
    InvestmentSection,
    PaymentSection,
    PeopleSection,
    ReminderSection,
    WeekPriority,
)
from orbit_api.services.habits.progress import PeriodUnit
from orbit_api.services.tasks.models import TaskPriority

MAX_PRIORITIES: Final = 3
MAX_PRIORITY_TITLE: Final = 200
# How many days the review looks back (ending today) and ahead (starting tomorrow).
REVIEW_DAYS: Final = 7
# How many items a list holds; its `total` is complete.
REVIEW_ITEM_LIMIT: Final = 25
# Used for a ring the person hasn't set a target for, as on the Health page.
DEFAULT_STEPS_TARGET: Final = 10_000
DEFAULT_SLEEP_TARGET_S: Final = 8 * 60 * 60

# Each part of the review loads (or fails) on its own.
ReviewSource = Literal[
    "tasks",
    "focus",
    "habits",
    "activity",
    "budgets",
    "calendar",
    "reminders",
    "payments",
    "investments",
    "people",
]


def week_start(day: date) -> date:
    """The Monday of `day`'s week."""
    return day - timedelta(days=day.weekday())


def planning_week(today: date) -> date:
    """The week a review on `today` plans: the coming one at the weekend, else this one."""
    monday = week_start(today)
    return monday + timedelta(days=7) if today.weekday() >= 5 else monday


def plannable_weeks(today: date) -> tuple[date, date]:
    """This week and the next: the only weeks a plan can be saved for."""
    monday = week_start(today)
    return monday, monday + timedelta(days=7)


def pinned_weeks(day: date) -> tuple[date, date]:
    """The earliest and latest `week_start` whose plan can apply on `day`: its own week's, or
    from the weekend before, the coming week's (planned on Saturday or Sunday)."""
    return week_start(day), week_start(day + timedelta(days=2))


@dataclass(frozen=True, slots=True)
class ReviewTask:
    id: uuid.UUID
    title: str
    priority: TaskPriority
    due_date: date | None
    completed_at: datetime | None


@dataclass(frozen=True, slots=True)
class ReviewTaskList:
    items: tuple[ReviewTask, ...]
    total: int


@dataclass(frozen=True, slots=True)
class FocusWeek:
    focused_seconds: int
    sessions: int


@dataclass(frozen=True, slots=True)
class HabitWeekItem:
    id: uuid.UUID
    name: str
    # Due periods met and missed in the range, as the habits module counts them.
    met: int
    missed: int
    current_streak: int
    streak_unit: PeriodUnit


@dataclass(frozen=True, slots=True)
class HabitWeek:
    habits: tuple[HabitWeekItem, ...]
    met: int
    missed: int


@dataclass(frozen=True, slots=True)
class ActivityDay:
    day: date
    steps: int
    sleep_s: int


@dataclass(frozen=True, slots=True)
class ActivityWeek:
    """Steps and sleep per day (each day of the range, oldest first) against the person's
    targets. Health is personal: it is read as the person, never the workspace."""

    days: tuple[ActivityDay, ...]
    steps_target: int
    sleep_target_s: int
    steps_days_met: int
    sleep_days_met: int


@dataclass(frozen=True, slots=True)
class LookBack:
    start: date
    end: date
    # `None` when the part couldn't be read.
    completed: ReviewTaskList | None
    focus: FocusWeek | None
    habits: HabitWeek | None
    activity: ActivityWeek | None
    budgets: BudgetSection | None


@dataclass(frozen=True, slots=True)
class CleanUp:
    overdue: ReviewTaskList | None
    # Tasks the person snoozed from their briefing that are still snoozed.
    snoozed: ReviewTaskList | None


@dataclass(frozen=True, slots=True)
class LookAhead:
    start: date
    end: date
    events: tuple[BriefingEvent, ...] | None
    tasks: ReviewTaskList | None
    reminders: ReminderSection | None
    payments: PaymentSection | None
    investments: InvestmentSection | None
    people: PeopleSection | None


@dataclass(frozen=True, slots=True)
class ReviewNarrative:
    headline: str
    summary: str
    # The AI modules the provider was given.
    modules: tuple[AiModule, ...]
    provider_name: str
    model: str
    processing: str
    generated_at: datetime


@dataclass(frozen=True, slots=True)
class WeekPlan:
    id: uuid.UUID
    workspace_id: uuid.UUID
    user_id: uuid.UUID
    week_start: date
    priorities: tuple[WeekPriority, ...]
    completed_at: datetime | None
    narrative: ReviewNarrative | None
    created_at: datetime
    updated_at: datetime


@dataclass(frozen=True, slots=True)
class PlanDraft:
    week_start: date
    priorities: tuple[WeekPriority, ...]
    completed: bool


@dataclass(frozen=True, slots=True)
class WeeklyReview:
    today: date
    timezone: str
    # The Monday of the week being planned.
    week_start: date
    look_back: LookBack
    clean_up: CleanUp
    look_ahead: LookAhead
    plan: WeekPlan | None
    unavailable: tuple[ReviewSource, ...]


class InvalidPlanError(ValueError):
    """The plan breaks a rule; the message says which."""


class NothingToSummarizeError(Exception):
    """AI may read none of the review's modules."""
