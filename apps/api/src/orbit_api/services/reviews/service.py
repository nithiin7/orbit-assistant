"""The weekly review: reading the person's week from each module's own service, and keeping
their plan for the next one.

Like the briefing, the review repeats no module's rules. Completed and overdue tasks come from
the task service, focus from focus sessions, habit periods met and missed from habit analytics,
steps and sleep from the person's own activity log, and budgets, reminders, payments, SIP
installments, and people's dates from the briefing aggregator over a seven-day horizon. Each part
loads on its own: one that fails is logged, rolled back, and reported in `unavailable`.

The plan (up to three priorities) applies to one week. It shows on the dashboard and in the
daily briefing during that week, and from the weekend before it once planned.
"""

import logging
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import date, datetime, timedelta
from typing import Final, Protocol
from zoneinfo import ZoneInfo

from orbit_api.services.briefings.aggregation import briefing_event, day_window, event_order
from orbit_api.services.briefings.models import (
    BriefingContent,
    BriefingEvent,
    BriefingSettings,
    Source,
    WeekPriority,
)
from orbit_api.services.calendar.models import CalendarRange, DateWindow
from orbit_api.services.fitness.models import Activity, Owner, Profile
from orbit_api.services.focus.models import FocusTotal
from orbit_api.services.habits.models import HabitAnalytics
from orbit_api.services.reviews.models import (
    DEFAULT_SLEEP_TARGET_S,
    DEFAULT_STEPS_TARGET,
    MAX_PRIORITIES,
    MAX_PRIORITY_TITLE,
    REVIEW_DAYS,
    REVIEW_ITEM_LIMIT,
    ActivityDay,
    ActivityWeek,
    CleanUp,
    FocusWeek,
    HabitWeek,
    HabitWeekItem,
    InvalidPlanError,
    LookAhead,
    LookBack,
    PlanDraft,
    ReviewNarrative,
    ReviewSource,
    ReviewTask,
    ReviewTaskList,
    WeeklyReview,
    WeekPlan,
    pinned_weeks,
    plannable_weeks,
    planning_week,
)
from orbit_api.services.tasks.models import Task, TaskNotFoundError, TaskPage, TaskQuery
from orbit_api.services.transactions import ConflictError, Transaction
from orbit_api.utils.clock import utc_now

logger = logging.getLogger(__name__)

# Completed tasks are read newest first; this bounds how far back a busy week is counted.
COMPLETED_SCAN: Final = 500
# Briefing sources the review doesn't use. Habits and documents still load, so their reminders
# count as shown elsewhere rather than crowding the week's reminders.
_HIDDEN_SOURCES: Final[frozenset[Source]] = frozenset(
    {"notes", "shopping", "health", "routines", "goals"}
)
# The briefing sources the review shows, under the review's own names.
_FROM_BRIEFING: Final[dict[Source, ReviewSource]] = {
    "budgets": "budgets",
    "reminders": "reminders",
    "payments": "payments",
    "investments": "investments",
    "people": "people",
}
_SNOOZED_TASK_PREFIX: Final = "task:"
_UUID_LENGTH: Final = 36


class TaskSource(Protocol):
    async def find(self, workspace_id: uuid.UUID, query: TaskQuery) -> TaskPage: ...

    async def get(self, workspace_id: uuid.UUID, task_id: uuid.UUID) -> Task:
        """Raises `TaskNotFoundError`."""
        ...


class FocusSource(Protocol):
    async def total(self, workspace_id: uuid.UUID, start: date, end: date) -> FocusTotal: ...


class HabitSource(Protocol):
    async def analytics(
        self,
        workspace_id: uuid.UUID,
        start: date,
        end: date,
        timezone: str,
        category_id: uuid.UUID | None = None,
    ) -> HabitAnalytics: ...


class ActivitySource(Protocol):
    async def profile(self, owner: Owner) -> Profile: ...

    async def activities(self, owner: Owner, start: date, end: date) -> list[Activity]: ...


class CalendarSource(Protocol):
    async def range(self, workspace_id: uuid.UUID, window: DateWindow) -> CalendarRange: ...


class BriefingSource(Protocol):
    async def collect(
        self,
        workspace_id: uuid.UUID,
        user_id: uuid.UUID,
        day: date,
        timezone: str,
        settings: BriefingSettings | None = None,
    ) -> BriefingContent: ...


class SnoozeSource(Protocol):
    async def active(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, now: datetime
    ) -> frozenset[str]: ...


class PlanRepository(Protocol):
    async def get(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, week: date
    ) -> WeekPlan | None: ...

    async def between(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, first: date, last: date
    ) -> list[WeekPlan]:
        """Plans for weeks starting `first` to `last`, inclusive, latest week first."""
        ...

    async def add(self, plan: WeekPlan) -> None:
        """Raises `ConflictError` when the person already has a plan for that week."""
        ...

    async def save(self, plan: WeekPlan) -> None: ...


class ReviewWriter(Protocol):
    async def write(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, review: WeeklyReview
    ) -> ReviewNarrative: ...


def _today(timezone: str, now: datetime) -> date:
    return now.astimezone(ZoneInfo(timezone)).date()


def _review_task(task: Task) -> ReviewTask:
    return ReviewTask(
        id=task.id,
        title=task.title,
        priority=task.priority,
        due_date=task.due_date,
        completed_at=task.completed_at,
    )


def _task_list(tasks: list[ReviewTask], total: int | None = None) -> ReviewTaskList:
    return ReviewTaskList(
        items=tuple(tasks[:REVIEW_ITEM_LIMIT]), total=len(tasks) if total is None else total
    )


def snoozed_task_ids(keys: frozenset[str]) -> list[uuid.UUID]:
    """The tasks among snoozed briefing item keys (`task:<id>`), in a stable order."""
    ids: set[uuid.UUID] = set()
    for key in keys:
        if not key.startswith(_SNOOZED_TASK_PREFIX):
            continue
        text = key[len(_SNOOZED_TASK_PREFIX) :][:_UUID_LENGTH]
        try:
            ids.add(uuid.UUID(text))
        except ValueError:
            continue
    return sorted(ids, key=str)


def activity_week(
    activities: list[Activity], profile: Profile, start: date, end: date
) -> ActivityWeek:
    """Each day's steps and sleep from `start` to `end` against the person's targets."""
    steps: dict[date, int] = {}
    sleep: dict[date, int] = {}
    for activity in activities:
        details = activity.details
        if details.kind == "steps":
            steps[details.day] = steps.get(details.day, 0) + (details.steps or 0)
        elif details.kind == "sleep":
            sleep[details.day] = sleep.get(details.day, 0) + (details.duration_s or 0)
    targets = profile.settings.targets
    steps_target = targets.steps or DEFAULT_STEPS_TARGET
    sleep_target = targets.sleep_s or DEFAULT_SLEEP_TARGET_S
    days = tuple(
        ActivityDay(day=day, steps=steps.get(day, 0), sleep_s=sleep.get(day, 0))
        for day in (start + timedelta(days=offset) for offset in range((end - start).days + 1))
    )
    return ActivityWeek(
        days=days,
        steps_target=steps_target,
        sleep_target_s=sleep_target,
        steps_days_met=sum(1 for d in days if d.steps >= steps_target),
        sleep_days_met=sum(1 for d in days if d.sleep_s >= sleep_target),
    )


def habit_week(analytics: HabitAnalytics) -> HabitWeek:
    """Habits that were due in the range, least kept first."""
    items = [
        HabitWeekItem(
            id=p.habit.id,
            name=p.habit.name,
            met=p.met,
            missed=p.missed,
            current_streak=p.current_streak,
            streak_unit=p.streak_unit,
        )
        for p in analytics.habits
        if p.met + p.missed > 0
    ]
    items.sort(key=lambda h: (h.met / (h.met + h.missed), h.name.casefold(), str(h.id)))
    return HabitWeek(
        habits=tuple(items),
        met=sum(h.met for h in items),
        missed=sum(h.missed for h in items),
    )


class PlanReader:
    """Plans as they stand now: each task priority's `done` read from its task."""

    def __init__(self, plans: PlanRepository, tasks: TaskSource) -> None:
        self._plans = plans
        self._tasks = tasks

    async def resolved(self, workspace_id: uuid.UUID, plan: WeekPlan) -> WeekPlan:
        """The plan with each task priority's `done` read from its task. A deleted task leaves
        a plain priority with the person's own tick."""
        priorities: list[WeekPriority] = []
        for priority in plan.priorities:
            if priority.task_id is None:
                priorities.append(priority)
                continue
            try:
                task = await self._tasks.get(workspace_id, priority.task_id)
            except TaskNotFoundError:
                priorities.append(replace(priority, task_id=None))
                continue
            priorities.append(replace(priority, done=task.status == "completed"))
        return replace(plan, priorities=tuple(priorities))

    async def pinned(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, day: date
    ) -> WeekPlan | None:
        """The plan whose priorities apply on `day`: the latest with any, for `day`'s week or,
        from the weekend before, the coming week."""
        first, last = pinned_weeks(day)
        for plan in await self._plans.between(workspace_id, user_id, first, last):
            if plan.priorities:
                return await self.resolved(workspace_id, plan)
        return None


class BriefingPriorities:
    """The week's priorities for the daily briefing."""

    def __init__(self, reader: PlanReader) -> None:
        self._reader = reader

    async def pinned(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, day: date
    ) -> tuple[WeekPriority, ...]:
        plan = await self._reader.pinned(workspace_id, user_id, day)
        return plan.priorities if plan is not None else ()


class WeeklyReviewService:
    def __init__(
        self,
        *,
        plans: PlanRepository,
        tasks: TaskSource,
        focus: FocusSource,
        habits: HabitSource,
        activity: ActivitySource,
        calendar: CalendarSource,
        briefing: BriefingSource,
        snoozes: SnoozeSource,
        transaction: Transaction,
        clock: Callable[[], datetime] = utc_now,
    ) -> None:
        self._plans = plans
        self._tasks = tasks
        self._focus = focus
        self._habits = habits
        self._activity = activity
        self._calendar = calendar
        self._briefing = briefing
        self._snoozes = snoozes
        self._transaction = transaction
        self._clock = clock
        self._reader = PlanReader(plans, tasks)

    async def review(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, timezone: str
    ) -> WeeklyReview:
        """The review as of now, in `timezone`, with the plan for the week it plans."""
        now = self._clock()
        today = _today(timezone, now)
        unavailable: list[ReviewSource] = []

        async def load[T](name: ReviewSource, loader: Callable[[], Awaitable[T]]) -> T | None:
            try:
                return await loader()
            # A deliberate boundary, as in the briefing: one module failing must not take the
            # review down. Logged with its traceback (no record content) and rolled back so the
            # next part starts clean.
            except Exception:
                logger.exception(
                    "Weekly review part %r failed to load for workspace %s.", name, workspace_id
                )
                await self._transaction.rollback()
                unavailable.append(name)
                return None

        back_start = today - timedelta(days=REVIEW_DAYS - 1)
        ahead_start = today + timedelta(days=1)
        ahead_end = today + timedelta(days=REVIEW_DAYS)
        owner = Owner(workspace_id=workspace_id, user_id=user_id)

        completed = await load(
            "tasks", lambda: self._completed(workspace_id, day_window(back_start, timezone).start)
        )
        focus = await load("focus", lambda: self._focus_week(workspace_id, back_start, today))
        habits = await load(
            "habits",
            lambda: self._habit_week(workspace_id, back_start, today, timezone),
        )
        activity = await load("activity", lambda: self._activity_week(owner, back_start, today))
        overdue = await load("tasks", lambda: self._overdue(workspace_id, today))
        snoozed = await load("tasks", lambda: self._snoozed(workspace_id, user_id, now))
        upcoming = await load("tasks", lambda: self._upcoming(workspace_id, ahead_start, ahead_end))
        events = await load(
            "calendar", lambda: self._events(workspace_id, ahead_start, ahead_end, timezone)
        )
        content = await self._briefing.collect(
            workspace_id,
            user_id,
            today,
            timezone,
            BriefingSettings(horizon_days=REVIEW_DAYS, hidden=_HIDDEN_SOURCES),
        )
        for source in content.unavailable:
            name = _FROM_BRIEFING.get(source)
            if name is not None and name not in unavailable:
                unavailable.append(name)

        week = planning_week(today)
        plan = await self._plans.get(workspace_id, user_id, week)
        return WeeklyReview(
            today=today,
            timezone=timezone,
            week_start=week,
            look_back=LookBack(
                start=back_start,
                end=today,
                completed=completed,
                focus=focus,
                habits=habits,
                activity=activity,
                budgets=content.budgets,
            ),
            clean_up=CleanUp(overdue=overdue, snoozed=snoozed),
            look_ahead=LookAhead(
                start=ahead_start,
                end=ahead_end,
                events=events,
                tasks=upcoming,
                reminders=content.reminders,
                payments=content.payments,
                investments=content.investments,
                people=content.people,
            ),
            plan=await self._reader.resolved(workspace_id, plan) if plan is not None else None,
            unavailable=tuple(dict.fromkeys(unavailable)),
        )

    async def save_plan(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, timezone: str, draft: PlanDraft
    ) -> WeekPlan:
        """Replace the week's priorities and mark the review finished (or not). Only this week
        and the next can be planned."""
        now = self._clock()
        if draft.week_start not in plannable_weeks(_today(timezone, now)):
            raise InvalidPlanError("Plan this week or the next.")
        priorities = await self._checked(workspace_id, draft.priorities)
        stored = await self._plans.get(workspace_id, user_id, draft.week_start)
        completed_at = (stored.completed_at if stored else None) or now
        if stored is None:
            plan = WeekPlan(
                id=uuid.uuid4(),
                workspace_id=workspace_id,
                user_id=user_id,
                week_start=draft.week_start,
                priorities=priorities,
                completed_at=completed_at if draft.completed else None,
                narrative=None,
                created_at=now,
                updated_at=now,
            )
            await self._add(plan)
        else:
            plan = replace(
                stored,
                priorities=priorities,
                completed_at=completed_at if draft.completed else None,
                updated_at=now,
            )
            await self._plans.save(plan)
            await self._transaction.commit()
        return await self._reader.resolved(workspace_id, plan)

    async def summarize(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, timezone: str, writer: ReviewWriter
    ) -> WeekPlan:
        """Write (or rewrite) an AI summary of the review as it is now, and keep it with the
        plan for the week it plans."""
        review = await self.review(workspace_id, user_id, timezone)
        narrative = await writer.write(workspace_id, user_id, review)
        now = self._clock()
        stored = await self._plans.get(workspace_id, user_id, review.week_start)
        if stored is None:
            plan = WeekPlan(
                id=uuid.uuid4(),
                workspace_id=workspace_id,
                user_id=user_id,
                week_start=review.week_start,
                priorities=(),
                completed_at=None,
                narrative=narrative,
                created_at=now,
                updated_at=now,
            )
            await self._add(plan)
        else:
            plan = replace(stored, narrative=narrative, updated_at=now)
            await self._plans.save(plan)
            await self._transaction.commit()
        return await self._reader.resolved(workspace_id, plan)

    async def pinned_today(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, timezone: str
    ) -> WeekPlan | None:
        return await self._reader.pinned(workspace_id, user_id, _today(timezone, self._clock()))

    # Parts of the review

    async def _completed(self, workspace_id: uuid.UUID, since: datetime) -> ReviewTaskList:
        page = await self._tasks.find(
            workspace_id,
            TaskQuery(status="completed", sort="completed_at", order="desc", limit=COMPLETED_SCAN),
        )
        done = [
            _review_task(t)
            for t in page.tasks
            if t.completed_at is not None and t.completed_at >= since
        ]
        return _task_list(done)

    async def _focus_week(self, workspace_id: uuid.UUID, start: date, end: date) -> FocusWeek:
        total = await self._focus.total(workspace_id, start, end)
        return FocusWeek(focused_seconds=total.focused_seconds, sessions=total.sessions)

    async def _habit_week(
        self, workspace_id: uuid.UUID, start: date, end: date, timezone: str
    ) -> HabitWeek:
        return habit_week(await self._habits.analytics(workspace_id, start, end, timezone))

    async def _activity_week(self, owner: Owner, start: date, end: date) -> ActivityWeek:
        profile = await self._activity.profile(owner)
        activities = await self._activity.activities(owner, start, end)
        return activity_week(activities, profile, start, end)

    async def _overdue(self, workspace_id: uuid.UUID, today: date) -> ReviewTaskList:
        page = await self._tasks.find(
            workspace_id,
            TaskQuery(
                status="open",
                due_to=today - timedelta(days=1),
                sort="due_date",
                limit=REVIEW_ITEM_LIMIT,
            ),
        )
        return _task_list([_review_task(t) for t in page.tasks], page.total)

    async def _snoozed(
        self, workspace_id: uuid.UUID, user_id: uuid.UUID, now: datetime
    ) -> ReviewTaskList:
        keys = await self._snoozes.active(workspace_id, user_id, now)
        tasks: list[ReviewTask] = []
        for task_id in snoozed_task_ids(keys):
            try:
                task = await self._tasks.get(workspace_id, task_id)
            except TaskNotFoundError:
                continue
            if task.status == "open":
                tasks.append(_review_task(task))
        tasks.sort(key=lambda t: (t.due_date or date.max, t.title.casefold(), str(t.id)))
        return _task_list(tasks)

    async def _upcoming(self, workspace_id: uuid.UUID, start: date, end: date) -> ReviewTaskList:
        page = await self._tasks.find(
            workspace_id,
            TaskQuery(
                status="open", due_from=start, due_to=end, sort="due_date", limit=REVIEW_ITEM_LIMIT
            ),
        )
        return _task_list([_review_task(t) for t in page.tasks], page.total)

    async def _events(
        self, workspace_id: uuid.UUID, start: date, end: date, timezone: str
    ) -> tuple[BriefingEvent, ...]:
        result = await self._calendar.range(
            workspace_id,
            DateWindow(
                start=start,
                end=end + timedelta(days=1),
                timezone=timezone,
                include_tasks=False,
                include_completed_tasks=False,
            ),
        )
        confirmed = sorted(
            (item for item in result.occurrences if item.status != "cancelled"), key=event_order
        )
        return tuple(briefing_event(item) for item in confirmed[:REVIEW_ITEM_LIMIT])

    # Plans

    async def _checked(
        self, workspace_id: uuid.UUID, priorities: tuple[WeekPriority, ...]
    ) -> tuple[WeekPriority, ...]:
        if len(priorities) > MAX_PRIORITIES:
            raise InvalidPlanError(f"Choose at most {MAX_PRIORITIES} priorities.")
        checked: list[WeekPriority] = []
        seen: set[uuid.UUID] = set()
        for priority in priorities:
            title = " ".join(priority.title.split())
            if priority.task_id is not None:
                if priority.task_id in seen:
                    raise InvalidPlanError("Each task can be a priority only once.")
                seen.add(priority.task_id)
                try:
                    task = await self._tasks.get(workspace_id, priority.task_id)
                except TaskNotFoundError:
                    raise InvalidPlanError("That task no longer exists.") from None
                title = title or task.title
            if not title:
                raise InvalidPlanError("Give each priority a title.")
            if len(title) > MAX_PRIORITY_TITLE:
                raise InvalidPlanError(
                    f"Keep each priority to {MAX_PRIORITY_TITLE} characters or fewer."
                )
            checked.append(replace(priority, title=title))
        return tuple(checked)

    async def _add(self, plan: WeekPlan) -> None:
        try:
            await self._plans.add(plan)
            await self._transaction.commit()
        except ConflictError:
            # Planned at the same moment elsewhere: the caller can read it and try again.
            await self._transaction.rollback()
            raise
