"""Structured context: exact answers from the modules' own services, for the modules a question
is about and the person allows.

Numbers here are Orbit's, not the model's: spending totals, budget use, streaks, counts, and
dates come from the modules' calculations (or, for a total of listed figures, from integer
arithmetic in this file), and are handed to the model as facts to repeat. Each module loads on
its own: a failure is logged, the session is rolled back, and the rest still answers.
"""

import logging
import uuid
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Final, Protocol
from zoneinfo import ZoneInfo

from orbit_api.services.ai.lookups import (
    change_percent,
    first_name,
    matching_categories,
    mentions,
    people_named,
)
from orbit_api.services.ai.models import AiModule, RecordRef
from orbit_api.services.ai.routing import Period, Route
from orbit_api.services.budgets.models import BudgetView
from orbit_api.services.calendar.models import CalendarRange, DateWindow, EventOccurrence
from orbit_api.services.commitments.models import PaymentItem, PaymentQuery
from orbit_api.services.documents.models import DateRange, Document, DocumentCounts, DocumentQuery
from orbit_api.services.finance.models import AccountView, CashFlow, Category, CategorySpending
from orbit_api.services.finance.money import CURRENCY_EXPONENTS, Currency, month_bounds
from orbit_api.services.fitness.models import Overview, Owner, SessionStatus, SessionSummary
from orbit_api.services.garage.models import Owner as GarageOwner
from orbit_api.services.garage.models import VehicleSummary
from orbit_api.services.garage.status import display_name, paper_name
from orbit_api.services.habits.models import HabitProgress, HabitStatus
from orbit_api.services.medications.models import DayPlan, MedicationSummary
from orbit_api.services.medications.models import Owner as MedicationOwner
from orbit_api.services.medications.schedule import format_amount
from orbit_api.services.notes.models import NotePage, NoteQuery
from orbit_api.services.people.models import Ledger, LedgerEntry, LedgerKind, Person
from orbit_api.services.reminders.models import ReminderView
from orbit_api.services.tasks.models import Task, TaskPage, TaskQuery, TaskSummary
from orbit_api.services.transactions import Transaction
from orbit_api.services.trips.models import Booking, Trip, TripBooking
from orbit_api.services.trips.outlook import TripOutlook, outlook, route_text, when_text

logger = logging.getLogger(__name__)

ITEMS: Final = 15
# Words that bring the person's medications into a health answer.
MEDICATION_TERMS: Final = (
    "medic",
    "medicine",
    "pill",
    "tablet",
    "capsule",
    "dose",
    "refill",
    "prescri",
    "inhaler",
    "insulin",
)
_WEEKDAY_NAMES: Final = ("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
# How far back and ahead a person's history looks in the calendar.
HISTORY_DAYS_BACK: Final = 365
HISTORY_DAYS_AHEAD: Final = 60
# At most this many people named in one question get a history.
PEOPLE_PER_QUESTION: Final = 3
_LEDGER_WORDS: Final[dict[LedgerKind, str]] = {
    "they_owe": "they owe you",
    "i_owe": "you owe them",
    "they_paid": "they paid you back",
    "i_paid": "you paid them back",
}


class TaskSource(Protocol):
    async def summarize(self, workspace_id: uuid.UUID, today: date) -> TaskSummary: ...

    async def find(self, workspace_id: uuid.UUID, query: TaskQuery) -> TaskPage: ...


class CalendarSource(Protocol):
    async def range(self, workspace_id: uuid.UUID, window: DateWindow) -> CalendarRange: ...


class ReminderSource(Protocol):
    async def upcoming(self, workspace_id: uuid.UUID, limit: int) -> list[ReminderView]: ...


class FinanceSource(Protocol):
    async def accounts(
        self, workspace_id: uuid.UUID, as_of: date | None = None
    ) -> list[AccountView]: ...

    async def categories(self, workspace_id: uuid.UUID) -> list[Category]: ...

    async def cash_flow(
        self, workspace_id: uuid.UUID, currency: Currency, month: date
    ) -> CashFlow: ...

    async def spending_by_category(
        self, workspace_id: uuid.UUID, currency: Currency, start: date, end: date
    ) -> list[CategorySpending]: ...


class PaymentSource(Protocol):
    async def payments(self, workspace_id: uuid.UUID, query: PaymentQuery) -> list[PaymentItem]: ...


class BudgetSource(Protocol):
    async def views(self, workspace_id: uuid.UUID, today: date) -> list[BudgetView]: ...


class HabitSource(Protocol):
    async def find(
        self, workspace_id: uuid.UUID, statuses: Sequence[HabitStatus] | None
    ) -> list[HabitProgress]: ...


class WorkoutSource(Protocol):
    async def find(
        self,
        owner: Owner,
        *,
        start: date | None = None,
        end: date | None = None,
        statuses: Sequence[SessionStatus] = (),
        limit: int | None = None,
        offset: int = 0,
    ) -> list[SessionSummary]: ...


class HealthSource(Protocol):
    async def overview(self, owner: Owner, day: date, timezone: str) -> Overview: ...


class DocumentSource(Protocol):
    async def counts(self, workspace_id: uuid.UUID, today: date) -> DocumentCounts: ...

    async def find(
        self, workspace_id: uuid.UUID, query: DocumentQuery
    ) -> tuple[list[Document], int]: ...


class NoteSource(Protocol):
    async def find(self, workspace_id: uuid.UUID, query: NoteQuery) -> NotePage: ...


class PeopleSource(Protocol):
    async def people(self, workspace_id: uuid.UUID) -> list[Person]: ...


class LedgerSource(Protocol):
    async def ledger(self, workspace_id: uuid.UUID) -> Ledger: ...


class TripSource(Protocol):
    async def trips(self, workspace_id: uuid.UUID) -> list[Trip]: ...

    async def all_bookings(self, workspace_id: uuid.UUID) -> list[TripBooking]: ...


class MedicationSource(Protocol):
    async def medications(
        self, owner: MedicationOwner, *, archived: bool = False
    ) -> list[MedicationSummary]: ...

    async def day(self, owner: MedicationOwner, day: date) -> DayPlan: ...


class GarageSource(Protocol):
    async def garage(
        self, owner: GarageOwner, *, archived: bool = False
    ) -> list[VehicleSummary]: ...


@dataclass(frozen=True, slots=True)
class ContextItem:
    ref: RecordRef
    body: str


@dataclass(frozen=True, slots=True)
class ContextBlock:
    module: AiModule
    heading: str
    items: list[ContextItem] = field(default_factory=list[ContextItem])


@dataclass(frozen=True, slots=True)
class Sources:
    tasks: TaskSource
    calendar: CalendarSource
    reminders: ReminderSource
    finance: FinanceSource
    payments: PaymentSource
    budgets: BudgetSource
    habits: HabitSource
    workouts: WorkoutSource
    health: HealthSource
    documents: DocumentSource
    notes: NoteSource
    people: PeopleSource
    ledger: LedgerSource
    trips: TripSource
    medications: MedicationSource
    garage: GarageSource


@dataclass(frozen=True, slots=True)
class Viewer:
    workspace_id: uuid.UUID
    user_id: uuid.UUID
    today: date
    timezone: str
    now: datetime


class ContextBuilder:
    def __init__(self, sources: Sources, transaction: Transaction) -> None:
        self._s = sources
        self._transaction = transaction

    @property
    def sources(self) -> Sources:
        return self._s

    async def build(
        self, viewer: Viewer, route: Route, permitted: frozenset[AiModule]
    ) -> tuple[list[ContextBlock], list[AiModule]]:
        """Blocks for the routed modules the person allows, and the modules that failed."""
        loaders: dict[AiModule, Callable[[], Awaitable[list[ContextBlock]]]] = {
            "tasks": lambda: self.tasks(viewer, route),
            "calendar": lambda: self.calendar(viewer, route),
            "reminders": lambda: self.reminders(viewer, route),
            "finance": lambda: self.finance(viewer, route),
            "habits": lambda: self.habits(viewer),
            "health": lambda: self.health(viewer, route),
            "documents": lambda: self.documents(viewer),
            "notes": lambda: self.notes(viewer, route),
            "people": lambda: self.people(viewer, route, permitted),
            "trips": lambda: self.trips(viewer, permitted),
            "garage": lambda: self.garage(viewer),
        }
        blocks: list[ContextBlock] = []
        failed: list[AiModule] = []
        for module, loader in loaders.items():
            if module not in permitted:
                continue
            # A saved person's name is enough to look them up, without words like "met".
            if module not in route.modules and module != "people":
                continue
            try:
                blocks += await loader()
            # A deliberate boundary: one module failing must not stop the answer. The error is
            # logged (IDs only) and the session rolled back so the next module can query.
            except Exception:
                logger.exception("AI context for %r failed to load.", module)
                await self._transaction.rollback()
                failed.append(module)
        return blocks, failed

    # Tasks

    async def tasks(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        ws, today = viewer.workspace_id, viewer.today
        summary = await self._s.tasks.summarize(ws, today)
        items = [
            ContextItem(
                ref=RecordRef(kind="tasks_summary", id=None, title="Task counts", day=today),
                body=(
                    f"Calculated by Orbit on {today:%d %b %Y}: {summary.open} open, "
                    f"{summary.overdue} overdue, {summary.due_today} due today, "
                    f"{summary.completed} completed."
                ),
            )
        ]
        if route.start is not None and route.end is not None:
            page = await self._s.tasks.find(
                ws,
                TaskQuery(
                    status="open",
                    due_from=route.start,
                    due_to=route.end,
                    sort="due_date",
                    limit=ITEMS,
                ),
            )
            heading = f"Open tasks due {route.period}"
            items += [_task_item(t, today) for t in page.tasks]
        else:
            heading = "Overdue and upcoming tasks"
            overdue = await self._s.tasks.find(
                ws,
                TaskQuery(
                    status="open", due_to=today - timedelta(days=1), sort="due_date", limit=10
                ),
            )
            upcoming = await self._s.tasks.find(
                ws,
                TaskQuery(
                    status="open",
                    due_from=today,
                    due_to=today + timedelta(days=7),
                    sort="due_date",
                    limit=10,
                ),
            )
            items += [_task_item(t, today) for t in overdue.tasks + upcoming.tasks]
        blocks = [ContextBlock(module="tasks", heading=heading, items=items)]
        start = route.start or today - timedelta(days=14)
        end = route.end or today
        if _mentions(route, "complet", "done", "finish", "productiv", "working on", "worked on"):
            done = await self._s.tasks.find(
                ws, TaskQuery(status="completed", sort="completed_at", limit=50)
            )
            completed = [
                t
                for t in done.tasks
                if t.completed_at is not None and start <= t.completed_at.date() <= end
            ]
            blocks.append(
                ContextBlock(
                    module="tasks",
                    heading=f"Completed {start:%d %b} to {end:%d %b} ({len(completed)} tasks)",
                    items=[_task_item(t, today) for t in completed[:ITEMS]],
                )
            )
        return blocks

    # Calendar

    async def calendar(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        start = route.start or viewer.today
        end = route.end or viewer.today + timedelta(days=7)
        window = DateWindow(
            start=start, end=end + timedelta(days=1), timezone=viewer.timezone, include_tasks=False
        )
        result = await self._s.calendar.range(viewer.workspace_id, window)
        occurrences = sorted(
            (o for o in result.occurrences if o.status != "cancelled"), key=lambda o: o.start_at
        )
        items = [_event_item(o) for o in occurrences[:25]]
        conflicts = find_conflicts(occurrences)
        if conflicts:
            lines = [
                f"{a.title} ({a.start:%a %d %b %H:%M}) overlaps {b.title} ({b.start:%H:%M})"
                for a, b in conflicts[:10]
            ]
            items.append(
                ContextItem(
                    ref=RecordRef(
                        kind="calendar_summary", id=None, title="Overlapping events", day=start
                    ),
                    body="Calculated by Orbit: " + "; ".join(lines) + ".",
                )
            )
        heading = f"Calendar from {start:%a %d %b} to {end:%a %d %b} ({len(occurrences)} events)"
        return [ContextBlock(module="calendar", heading=heading, items=items)]

    # Reminders

    async def reminders(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        views = await self._s.reminders.upcoming(viewer.workspace_id, 25)
        end = route.end or viewer.today + timedelta(days=14)
        items = [
            ContextItem(
                ref=RecordRef(
                    kind="reminder",
                    id=v.reminder.id,
                    title=v.reminder.title,
                    day=v.next_occurrence_at.date() if v.next_occurrence_at else None,
                ),
                body=(
                    f"Next: {v.next_occurrence_at:%a %d %b %Y %H:%M} UTC"
                    if v.next_occurrence_at
                    else "No upcoming time"
                ),
            )
            for v in views
            if v.next_occurrence_at is None or v.next_occurrence_at.date() <= end
        ]
        return [ContextBlock(module="reminders", heading="Upcoming reminders", items=items[:ITEMS])]

    # Finance

    async def finance(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        today = viewer.today
        first: Period = (
            route.start or today.replace(day=1),
            route.end or today,
            route.period or "this month",
        )
        second: Period | None = (
            (route.compare_start, route.compare_end, route.compare_period or "the other period")
            if route.compare_start is not None and route.compare_end is not None
            else None
        )
        blocks = await self.spending(viewer, first, second, about=route.text)
        ws = viewer.workspace_id

        payments = await self._s.payments.payments(
            ws,
            PaymentQuery(
                today=today,
                date_from=today,
                date_to=max(route.end or today, today) + timedelta(days=30),
                include_overdue=True,
            ),
        )
        due = [p for p in payments if p.status != "paid"][:ITEMS]
        if due:
            blocks.append(
                ContextBlock(
                    module="finance",
                    heading="Upcoming and overdue payments (loans, subscriptions, bills)",
                    items=[_payment_item(p) for p in due],
                )
            )
        budgets = [
            view for view in await self._s.budgets.views(ws, today) if view.status == "active"
        ]
        if budgets:
            blocks.append(
                ContextBlock(
                    module="finance",
                    heading="Active budgets (current period)",
                    items=[_budget_item(view) for view in budgets[:ITEMS]],
                )
            )
        return blocks

    async def spending(
        self,
        viewer: Viewer,
        first: Period,
        second: Period | None = None,
        *,
        about: str = "",
        insist: bool = False,
    ) -> list[ContextBlock]:
        """Net spending by category for one period, or two to compare, in each currency. When
        `about` names categories ("eating out"), their totals are given too; with `insist`, a
        name that matches no category is said so."""
        ws = viewer.workspace_id
        periods = [_clip(first, viewer.today), *([_clip(second, viewer.today)] if second else [])]
        accounts = await self._s.finance.accounts(ws)
        currencies: list[Currency] = sorted({view.account.currency for view in accounts})
        categories = await self._s.finance.categories(ws)
        names = {c.id: c.name for c in categories}
        chosen = matching_categories(about, categories) if about else []
        chosen_ids = {c.id for c in chosen}
        chosen_names = ", ".join(c.name for c in chosen)
        blocks: list[ContextBlock] = []
        for currency in currencies:
            items: list[ContextItem] = []
            totals: list[tuple[int, int]] = []
            for start, end, period in periods:
                spending = await self._s.finance.spending_by_category(ws, currency, start, end)
                total = sum(entry.net for entry in spending)
                picked = sum(e.net for e in spending if e.category_id in chosen_ids)
                totals.append((total, picked))
                lines = [
                    f"{_category_name(names, e.category_id)}: {format_money(e.net, currency)}"
                    for e in spending[:10]
                ]
                body = (
                    f"Calculated by Orbit for {start:%d %b %Y} to {end:%d %b %Y}: net spending "
                    f"(expenses minus refunds, transfers excluded) {format_money(total, currency)}."
                )
                if chosen:
                    body += f" In {chosen_names}: {format_money(picked, currency)}."
                first_day, last_day = month_bounds(start)
                if start == first_day and end <= last_day:
                    flow = await self._s.finance.cash_flow(ws, currency, start)
                    body += (
                        f" Income in {start:%B}: {format_money(flow.income, currency)} across "
                        f"{flow.transactions} transactions."
                    )
                if lines:
                    body += " By category: " + "; ".join(lines) + "."
                items.append(
                    ContextItem(
                        ref=RecordRef(
                            kind="finance_summary",
                            id=None,
                            title=f"Spending {period} ({currency})",
                            day=start,
                            detail=format_money(total, currency),
                        ),
                        body=body,
                    )
                )
            if len(periods) == 2:
                items.append(_comparison(periods, totals, currency, chosen_names))
            blocks.append(
                ContextBlock(module="finance", heading=f"Spending ({currency})", items=items)
            )
        if insist and about and not chosen:
            blocks.append(
                ContextBlock(
                    module="finance",
                    heading=f"No spending category matches “{about[:60]}”. Categories: "
                    + ", ".join(c.name for c in categories if c.type == "expense")[:600],
                )
            )
        return blocks

    # Trips

    async def trips(self, viewer: Viewer, permitted: frozenset[AiModule]) -> list[ContextBlock]:
        """Trips under way and coming up (with their bookings), then ideas and recent past
        trips. Budgets and spending only when Finance is readable too; never confirmation
        codes, notes, or tickets."""
        ws, today = viewer.workspace_id, viewer.today
        trips = await self._s.trips.trips(ws)
        bookings: dict[uuid.UUID, list[Booking]] = {}
        for entry in await self._s.trips.all_bookings(ws):
            bookings.setdefault(entry.booking.trip_id, []).append(entry.booking)
        found = [outlook(trip, today) for trip in trips]
        rank = {"ongoing": 0, "upcoming": 1, "idea": 2, "past": 3}
        found.sort(
            key=lambda entry: (
                rank[entry.phase],
                # Past trips most recent first; the rest soonest first.
                -(entry.trip.end_on or today).toordinal()
                if entry.phase == "past"
                else (entry.trip.start_on or today).toordinal(),
            )
        )
        items = [
            _trip_item(entry, bookings.get(entry.trip.id, []), money="finance" in permitted)
            for entry in found[:ITEMS]
        ]
        return [ContextBlock(module="trips", heading=f"Trips as of {today:%d %b %Y}", items=items)]

    # People

    async def people(
        self, viewer: Viewer, route: Route, permitted: frozenset[AiModule]
    ) -> list[ContextBlock]:
        everyone = await self._s.people.people(viewer.workspace_id)
        named = people_named(route.text, everyone)
        if not named:
            if "people" in route.modules and route.text:
                return [ContextBlock(module="people", heading="Saved people named in the question")]
            return []
        return [
            await self.person_history(viewer, person, permitted)
            for person in named[:PEOPLE_PER_QUESTION]
        ]

    async def person_history(
        self, viewer: Viewer, person: Person, permitted: frozenset[AiModule]
    ) -> ContextBlock:
        """What Orbit knows about time with a person: calendar events naming them in the past
        year and the next two months, notes naming them, and money between you. Each part only
        when AI may read its module."""
        ws, today = viewer.workspace_id, viewer.today
        facts: list[str] = [f"{person.name} ({person.relationship})."]
        birthday = next((d for d in person.dates if d.kind == "birthday"), None)
        if birthday is not None:
            facts.append(f"Birthday: {birthday.day} {date(2000, birthday.month, 1):%B}.")
        items: list[ContextItem] = []

        if "calendar" in permitted:
            window = DateWindow(
                start=today - timedelta(days=HISTORY_DAYS_BACK),
                end=today + timedelta(days=HISTORY_DAYS_AHEAD + 1),
                timezone=viewer.timezone,
                include_tasks=False,
            )
            result = await self._s.calendar.range(ws, window)
            together = [
                o
                for o in result.occurrences
                if o.status != "cancelled"
                and mentions(f"{o.title}\n{o.location}\n{o.description}", person)
            ]
            past = sorted((o for o in together if o.start_at <= viewer.now), key=_starts)
            ahead = sorted((o for o in together if o.start_at > viewer.now), key=_starts)
            if past:
                last = past[-1]
                days = (today - last.start.date()).days
                ago = "today" if days == 0 else f"{days} days ago"
                facts.append(
                    f"Calculated by Orbit: the latest calendar event naming them was “{last.title}”"
                    f" on {last.start:%a %d %b %Y} ({ago}); {len(past)} such events in the past "
                    "year."
                )
            else:
                facts.append("No calendar event in the past year names them.")
            if ahead:
                facts.append(f"Next planned: “{ahead[0].title}” on {ahead[0].start:%a %d %b %Y}.")
            items += [_event_item(o) for o in reversed(past[-5:])]
            items += [_event_item(o) for o in ahead[:3]]
        else:
            facts.append("AI may not read Calendar, so meetings with them aren't known.")

        if "notes" in permitted:
            page = await self._s.notes.find(
                ws, NoteQuery(search=first_name(person) or person.name, limit=5)
            )
            items += [
                ContextItem(
                    ref=RecordRef(
                        kind="note",
                        id=item.note.id,
                        title=item.note.title or "Untitled note",
                        day=item.note.updated_at.date(),
                    ),
                    body=f"Updated {item.note.updated_at:%d %b %Y}. Excerpt: {item.excerpt}",
                )
                for item in page.items
            ]

        if "finance" in permitted:
            ledger = await self._s.ledger.ledger(ws)
            entries = [e for e in ledger.entries if e.person_id == person.id]
            for balance in ledger.balances:
                if balance.person_id != person.id:
                    continue
                amount = format_money(abs(balance.amount), balance.currency)
                facts.append(
                    f"Calculated by Orbit: they owe you {amount}."
                    if balance.amount > 0
                    else f"Calculated by Orbit: you owe them {amount}."
                )
            if entries:
                facts.append(f"Latest money between you: {entries[0].occurred_on:%d %b %Y}.")
            items += [_ledger_item(person, entry) for entry in entries[:5]]

        summary = ContextItem(
            ref=RecordRef(kind="person", id=person.id, title=person.name),
            body=" ".join(facts),
        )
        return ContextBlock(
            module="people", heading=f"About {person.name}", items=[summary, *items]
        )

    # Habits

    async def habits(self, viewer: Viewer) -> list[ContextBlock]:
        progress = await self._s.habits.find(viewer.workspace_id, ("active",))
        items = [_habit_item(p) for p in progress[:25]]
        return [
            ContextBlock(
                module="habits", heading="Active habits (calculated by Orbit)", items=items
            )
        ]

    # Health

    async def health(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        owner = Owner(workspace_id=viewer.workspace_id, user_id=viewer.user_id)
        start = route.start or viewer.today - timedelta(days=14)
        end = route.end or viewer.today
        sessions = await self._s.workouts.find(owner, start=start, end=end, statuses=("completed",))
        overview = await self._s.health.overview(owner, viewer.today, viewer.timezone)
        items = [
            ContextItem(
                ref=RecordRef(
                    kind="workout", id=s.session.id, title=s.session.name, day=s.session.day
                ),
                body=(
                    f"Workout on {s.session.day:%a %d %b}: {s.exercise_count} exercises, "
                    f"{s.set_count} sets"
                    + (f", {round(s.session.duration_s / 60)} min" if s.session.duration_s else "")
                    + "."
                ),
            )
            for s in sessions[:ITEMS]
        ]
        weight = overview.weight_trend[-1] if overview.weight_trend else None
        summary = (
            f"Calculated by Orbit: {len(sessions)} completed workouts from {start:%d %b} to "
            f"{end:%d %b}; {overview.week_workouts} this week. Today: {overview.water_ml} ml "
            f"water, {overview.nutrition.energy_cal} kcal recorded."
        )
        if weight is not None:
            summary += f" Latest weight: {weight.weight_g / 1000:.1f} kg on {weight.day:%d %b}."
        items.insert(
            0,
            ContextItem(
                ref=RecordRef(
                    kind="health_summary", id=None, title="Health summary", day=viewer.today
                ),
                body=summary,
            ),
        )
        blocks = [
            ContextBlock(module="health", heading="Recorded health and fitness data", items=items)
        ]
        if route.overview or _mentions(route, *MEDICATION_TERMS):
            blocks += await self.medications(viewer)
        return blocks

    async def medications(self, viewer: Viewer) -> list[ContextBlock]:
        """The person's own medications (schedule, stock, next dose) and today's doses, as
        Orbit counts them. Never another member's."""
        owner = MedicationOwner(workspace_id=viewer.workspace_id, user_id=viewer.user_id)
        summaries = await self._s.medications.medications(owner)
        if not summaries:
            return []
        plan = await self._s.medications.day(owner, viewer.today)
        names = {
            s.medication.id: f"{s.medication.name} {s.medication.strength}".strip()
            for s in summaries
        }
        items: list[ContextItem] = []
        for summary in summaries:
            medication = summary.medication
            name = names[medication.id]
            if medication.kind == "as_needed":
                schedule = "as needed" + (
                    f", up to {medication.max_per_day} a day" if medication.max_per_day else ""
                )
            else:
                schedule = "at " + ", ".join(f"{at:%H:%M}" for at in medication.times)
                if len(medication.weekdays) < 7:
                    schedule += " on " + ", ".join(
                        _WEEKDAY_NAMES[day] for day in sorted(medication.weekdays)
                    )
            body = f"{name}: {format_amount(medication.dose_milli, medication.unit)} {schedule}"
            if medication.instructions:
                body += f", {medication.instructions}"
            if medication.stock_milli is not None:
                body += f". Stock: {format_amount(medication.stock_milli, medication.unit)}"
                if summary.days_left is not None:
                    body += f", about {summary.days_left} days"
                if summary.low_stock:
                    body += ", running low"
            if summary.next_dose_at is not None:
                body += f". Next dose: {_local(summary.next_dose_at, viewer.timezone)}"
            items.append(
                ContextItem(
                    ref=RecordRef(kind="medication", id=medication.id, title=name),
                    body=body + ".",
                )
            )
        today: list[str] = [
            f"{slot.slot.time:%H:%M} {names.get(slot.medication_id, 'a medication')}: "
            + slot.status
            + (
                f" at {_local(slot.dose.taken_at, viewer.timezone)}"
                if slot.dose is not None and slot.status == "taken"
                else ""
            )
            for slot in plan.slots
        ]
        today += [
            f"{names[summary.medication.id]} as needed: {len(doses)} doses"
            for summary, doses in plan.as_needed
            if doses
        ]
        today += [
            f"Extra dose of {names.get(dose.medication_id, 'a medication')} at "
            f"{_local(dose.taken_at, viewer.timezone)}"
            for dose in plan.extras
        ]
        items.insert(
            0,
            ContextItem(
                ref=RecordRef(
                    kind="medications_today", id=None, title="Today's doses", day=viewer.today
                ),
                body=f"Calculated by Orbit for {viewer.today:%a %d %b}: "
                + ("; ".join(today) if today else "no doses scheduled or logged")
                + ".",
            ),
        )
        return [
            ContextBlock(
                module="health",
                heading="Medications (the person's own log; not medical advice)",
                items=items,
            )
        ]

    # Garage

    async def garage(self, viewer: Viewer) -> list[ContextBlock]:
        """The person's own vehicles: odometer, next service, papers, and mileage as Orbit
        works them out. Never registration, chassis, engine, or policy numbers, or notes."""
        owner = GarageOwner(workspace_id=viewer.workspace_id, user_id=viewer.user_id)
        summaries = await self._s.garage.garage(owner)
        items: list[ContextItem] = []
        for summary in summaries[:ITEMS]:
            vehicle = summary.vehicle
            name = display_name(vehicle)
            what = " ".join(p for p in (vehicle.make, vehicle.model, vehicle.variant) if p)
            body = f"{name} ({what}, {vehicle.fuel_type}"
            body += f", {vehicle.year})" if vehicle.year else ")"
            if summary.odometer_km is not None:
                body += f". Odometer: {summary.odometer_km} km"
            nxt = summary.next_service
            if nxt is not None:
                due = " or ".join(
                    d
                    for d in (
                        f"by {nxt.due_on:%d %b %Y}" if nxt.due_on else "",
                        f"at {nxt.due_km} km" if nxt.due_km is not None else "",
                    )
                    if d
                )
                body += f". Next service {due} ({nxt.status.replace('_', ' ')})"
            for current in summary.papers:
                expires = current.paper.expires_on
                if expires is None:
                    continue
                state = "expired" if current.status == "expired" else "valid until"
                body += f". {paper_name(current.paper)}: {state} {expires:%d %b %Y}"
            mileage = summary.mileage
            if mileage.average_milli is not None and mileage.unit is not None:
                body += f". Mileage: {mileage.average_milli / 1000:.1f} km per {mileage.unit}"
            items.append(
                ContextItem(
                    ref=RecordRef(kind="vehicle", id=vehicle.id, title=name), body=body + "."
                )
            )
        if not items:
            return []
        return [
            ContextBlock(module="garage", heading="Garage (the person's own vehicles)", items=items)
        ]

    # Documents

    async def documents(self, viewer: Viewer) -> list[ContextBlock]:
        today = viewer.today
        expiring, _ = await self._s.documents.find(
            viewer.workspace_id,
            DocumentQuery(
                expiry=DateRange(today - timedelta(days=30), today + timedelta(days=90)),
                sort="expiry",
                order="asc",
                limit=ITEMS,
            ),
        )
        items = [
            ContextItem(
                ref=RecordRef(
                    kind="document",
                    id=d.id,
                    title=d.title,
                    day=d.details.expiry_date,
                    detail=f"Expires {d.details.expiry_date:%d %b %Y}"
                    if d.details.expiry_date
                    else "",
                ),
                body=f"Expires: {d.details.expiry_date}" if d.details.expiry_date else "",
            )
            for d in expiring
        ]
        return [
            ContextBlock(
                module="documents", heading="Documents expiring recently or soon", items=items
            )
        ]

    # Notes

    async def notes(self, viewer: Viewer, route: Route) -> list[ContextBlock]:
        if not _mentions(route, "recent", "lately", "latest", "last", "journal"):
            return []
        page = await self._s.notes.find(viewer.workspace_id, NoteQuery(limit=8))
        items = [
            ContextItem(
                ref=RecordRef(
                    kind="note",
                    id=item.note.id,
                    title=item.note.title or "Untitled note",
                    day=item.note.updated_at.date(),
                ),
                body=f"Updated {item.note.updated_at:%d %b %Y}. Excerpt: {item.excerpt}",
            )
            for item in page.items
        ]
        return [ContextBlock(module="notes", heading="Recently updated notes", items=items)]


def find_conflicts(
    occurrences: Sequence[EventOccurrence],
) -> list[tuple[EventOccurrence, EventOccurrence]]:
    """Pairs of timed, non-cancelled occurrences that overlap, in start order."""
    timed = sorted(
        (o for o in occurrences if not o.event.all_day and o.status != "cancelled"),
        key=lambda o: o.start_at,
    )
    pairs: list[tuple[EventOccurrence, EventOccurrence]] = []
    for index, first in enumerate(timed):
        for second in timed[index + 1 :]:
            if second.start_at >= first.end_at:
                break
            pairs.append((first, second))
    return pairs


def format_money(amount: int, currency: Currency) -> str:
    """`INR 1,23,456.50`, `USD 1,234.50`: exact, from minor units, grouped like the web app."""
    exponent = CURRENCY_EXPONENTS[currency]
    sign = "-" if amount < 0 else ""
    whole, fraction = divmod(abs(amount), 10**exponent)
    digits = str(whole)
    if currency == "INR" and len(digits) > 3:
        head, tail = digits[:-3], digits[-3:]
        groups: list[str] = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        grouped = ",".join([*groups, tail])
    else:
        grouped = f"{whole:,}"
    decimals = f".{fraction:0{exponent}d}" if exponent else ""
    return f"{currency} {sign}{grouped}{decimals}"


def _local(instant: datetime, timezone: str) -> str:
    """An instant as the person's local day and time, such as `Thu 18 Dec 20:00`."""
    return f"{instant.astimezone(ZoneInfo(timezone)):%a %d %b %H:%M}"


def _clip(period: Period, today: date) -> Period:
    """A period that has started ends today at the latest; a future one is left as it is."""
    start, end, label = period
    return (start, min(end, today), label) if start <= today else period


def _comparison(
    periods: Sequence[Period], totals: Sequence[tuple[int, int]], currency: Currency, chosen: str
) -> ContextItem:
    (first, second), ((total, picked), (other_total, other_picked)) = periods, totals

    def line(what: str, now: int, before: int) -> str:
        percent = change_percent(now, before)
        return (
            f"{what}: {first[2]} {format_money(now, currency)}, {second[2]} "
            f"{format_money(before, currency)}, difference {format_money(now - before, currency)}"
            + (f" ({percent})" if percent else "")
        )

    lines = [line("All spending", total, other_total)]
    if chosen:
        lines.insert(0, line(chosen, picked, other_picked))
    return ContextItem(
        ref=RecordRef(
            kind="finance_summary",
            id=None,
            title=f"Spending {first[2]} vs {second[2]} ({currency})",
            day=first[0],
        ),
        body="Calculated by Orbit: " + "; ".join(lines) + ".",
    )


def _starts(occurrence: EventOccurrence) -> datetime:
    return occurrence.start_at


def _ledger_item(person: Person, entry: LedgerEntry) -> ContextItem:
    amount = format_money(entry.amount, entry.currency)
    body = f"{entry.occurred_on:%d %b %Y}: {_LEDGER_WORDS[entry.kind]} {amount}"
    return ContextItem(
        ref=RecordRef(
            kind="person_money",
            id=entry.id,
            title=f"{person.name}: {entry.description or _LEDGER_WORDS[entry.kind]}",
            day=entry.occurred_on,
            detail=amount,
        ),
        body=body + (f" for {entry.description}." if entry.description else "."),
    )


def _category_name(names: dict[uuid.UUID, str], category_id: uuid.UUID | None) -> str:
    return names.get(category_id, "Uncategorized") if category_id else "Uncategorized"


def _mentions(route: Route, *terms: str) -> bool:
    text = " ".join(route.keywords)
    return any(term in text for term in terms) or (
        route.period is not None and "recent" in terms and "recent" in route.period
    )


def _task_item(task: Task, today: date) -> ContextItem:
    due = ""
    if task.due_date is not None:
        overdue = task.status == "open" and task.due_date < today
        due = f", due {task.due_date:%a %d %b %Y}" + (" (overdue)" if overdue else "")
    body = f"Status: {task.status}, priority: {task.priority}{due}."
    if task.completed_at is not None:
        body += f" Completed {task.completed_at:%d %b %Y}."
    if task.description:
        body += f" Notes: {task.description[:300]}"
    return ContextItem(
        ref=RecordRef(kind="task", id=task.id, title=task.title, day=task.due_date), body=body
    )


def _event_item(occurrence: EventOccurrence) -> ContextItem:
    when = (
        f"{occurrence.start:%a %d %b %Y} (all day)"
        if occurrence.event.all_day
        else (
            f"{occurrence.start:%a %d %b %Y %H:%M} to {occurrence.end:%H:%M} "
            f"({occurrence.event.timezone})"
        )
    )
    body = f"When: {when}."
    if occurrence.location:
        body += f" Where: {occurrence.location}."
    if occurrence.description:
        body += f" Details: {occurrence.description[:300]}"
    return ContextItem(
        ref=RecordRef(
            kind="event",
            id=occurrence.event.id,
            title=occurrence.title,
            day=occurrence.start.date(),
            detail=when,
        ),
        body=body,
    )


def _payment_item(payment: PaymentItem) -> ContextItem:
    amount = format_money(payment.amount, payment.currency)
    estimate = " (estimated)" if payment.estimated else ""
    return ContextItem(
        ref=RecordRef(
            kind=payment.kind,
            id=payment.commitment_id,
            title=payment.name,
            day=payment.due_date,
            detail=amount,
        ),
        body=(
            f"{payment.kind.capitalize()} payment of {amount}{estimate} due "
            f"{payment.due_date:%a %d %b %Y}; status: {payment.status}."
            + (f" To: {payment.counterparty}." if payment.counterparty else "")
        ),
    )


def _budget_item(view: BudgetView) -> ContextItem:
    budget = view.budget
    body = f"{budget.name}: no current period."
    if view.current is not None:
        use = view.current.utilization
        percent = f"{use.utilization_bps / 100:.1f}%" if use.utilization_bps is not None else "n/a"
        body = (
            f"Calculated by Orbit for {view.current.period.start:%d %b} to "
            f"{view.current.period.end:%d %b %Y}: spent {format_money(use.spent, budget.currency)} "
            f"of {format_money(use.available, budget.currency)} ({percent}); remaining "
            f"{format_money(use.remaining, budget.currency)}; "
            f"status: {use.status.replace('_', ' ')}."
        )
        if use.projected is not None:
            body += f" Projected by period end: {format_money(use.projected, budget.currency)}."
    return ContextItem(ref=RecordRef(kind="budget", id=budget.id, title=budget.name), body=body)


# Bookings listed per trip in the context.
TRIP_BOOKINGS: Final = 8


def _trip_item(entry: TripOutlook, bookings: Sequence[Booking], *, money: bool) -> ContextItem:
    trip = entry.trip
    parts = [trip.name]
    route = route_text(trip)
    if route:
        parts.append(f"({route})")
    text = " ".join(parts)
    if trip.start_on is not None and trip.end_on is not None:
        text += f", {trip.start_on:%a %d %b %Y} to {trip.end_on:%a %d %b %Y}"
    text += f"; {when_text(entry)}."
    if trip.packing_total:
        text += f" Packing: {trip.packing_packed} of {trip.packing_total} packed."
    if money and trip.budget is not None and trip.budget_currency is not None:
        text += (
            f" Calculated by Orbit: spent {format_money(trip.spent, trip.budget_currency)} of a "
            f"{format_money(trip.budget, trip.budget_currency)} budget."
        )
    if entry.phase in ("ongoing", "upcoming") and bookings:
        lines = [_booking_line(booking) for booking in bookings[:TRIP_BOOKINGS]]
        text += " Bookings: " + "; ".join(lines) + "."
    return ContextItem(
        ref=RecordRef(kind="trip", id=trip.id, title=trip.name, day=trip.start_on), body=text
    )


def _booking_line(booking: Booking) -> str:
    at = f" at {booking.start_time:%H:%M}" if booking.start_time is not None else ""
    line = f"{booking.kind} “{booking.title}” on {booking.starts_on:%a %d %b}{at}"
    if booking.ends_on is not None and booking.ends_on != booking.starts_on:
        line += f" until {booking.ends_on:%a %d %b}"
    if booking.location:
        line += f", {booking.location}"
    return line


def _habit_item(progress: HabitProgress) -> ContextItem:
    def rate(value: float | None) -> str:
        return f"{value * 100:.0f}%" if value is not None else "n/a"

    habit = progress.habit
    unit = progress.streak_unit
    body = (
        f"Today: {progress.state.replace('_', ' ')}. Current streak: {progress.current_streak} "
        f"{unit}(s); longest: {progress.longest_streak}. Completion over the last 7 days: "
        f"{rate(progress.weekly_rate)}; last 30 days: {rate(progress.monthly_rate)}; total "
        f"completions: {progress.total_completions}."
    )
    return ContextItem(ref=RecordRef(kind="habit", id=habit.id, title=habit.name), body=body)
