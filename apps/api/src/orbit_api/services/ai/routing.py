"""Reading a question deterministically: which modules it is about, which dates, and whether
the person asked for something to be created.

The assistant uses this to choose structured queries (the modules' own services) before asking
the model anything, so numbers, dates, and lists come from Orbit rather than from the model. It
is keyword based on purpose: predictable, testable, and the same with any provider, including
small local models that can't plan tool calls. Pure Python.
"""

import re
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Final

from orbit_api.services.ai.models import AiModule

_MODULE_TERMS: Final[dict[AiModule, tuple[str, ...]]] = {
    "tasks": (
        "task",
        "todo",
        "to-do",
        "to do",
        "overdue",
        "deadline",
        "productiv",
        "working on",
        "work on",
        "worked on",
        "finish",
        "complete",
    ),
    "calendar": (
        "schedul",
        "calendar",
        "event",
        "meeting",
        "appointment",
        "busy",
        "free time",
        "agenda",
        "conflict",
        "commitment",
        "plans",
    ),
    "reminders": ("remind",),
    "finance": (
        "spend",
        "spent",
        "expense",
        "income",
        "budget",
        "money",
        "bill",
        "subscription",
        "payment",
        "emi",
        "loan",
        "saving",
        "transaction",
        "salary",
        "financ",
        "commitment",
        "afford",
        "bank",
    ),
    "habits": ("habit", "routine", "streak", "consisten"),
    "health": (
        "workout",
        "exercise",
        "gym",
        "fitness",
        "health",
        "weight",
        "running",
        "nutrition",
        "calorie",
        "protein",
        "water",
        "steps",
        "sleep",
        "medic",
        "pill",
        "tablet",
        "capsule",
        "dose",
        "refill",
        "prescri",
        "inhaler",
        "insulin",
    ),
    "notes": ("note", "journal", "wrote", "idea", "discuss"),
    "people": (
        "did i see",
        "did i last see",
        "i saw",
        " met ",
        "meet up",
        "catch up",
        "caught up",
        "hang out",
        "hung out",
        "last time i",
        "birthday",
        "anniversar",
        " owe",
        " lent ",
    ),
    "trips": (
        "trip",
        "travel",
        "vacation",
        "holiday",
        "itinerar",
        "flight",
        "hotel",
        "packing",
        " pack ",
        "booking",
    ),
    "garage": (
        "garage",
        "vehicle",
        " car ",
        " car?",
        "my car",
        " bike",
        "scooter",
        "motorbike",
        "fuel",
        "petrol",
        "diesel",
        "mileage",
        "odometer",
        " puc",
        "road tax",
        "tyre",
        "tire",
        "servicing",
        "car service",
        "bike service",
        "refuel",
        "filled up",
        "fill up",
    ),
    "documents": (
        "document",
        "insurance",
        "passport",
        "policy",
        "certificate",
        "contract",
        "licen",
        "warranty",
        "expir",
        "renew",
        "paperwork",
    ),
}

# Broad questions that span the day-to-day modules.
_OVERVIEW_TERMS: Final = (
    "overview",
    "what's up",
    "what is up",
    "going on",
    "my day",
    "my week",
    "coming up",
    "upcoming",
    "important",
    "recently",
    "lately",
)

_ACTION = re.compile(
    r"\b(create|add|make|schedule|draft|book|plan|set up|set a|remind me|new task|new note|"
    r"new event|put .{1,40} (on|in) my calendar|save (this|that|it) as|log|note down|jot)\b",
    re.IGNORECASE,
)

# Things to keep or record, said without a verb like "add": "buy milk", "save this link".
_CAPTURE = re.compile(
    r"\b(buy|bookmark|save|watchlist|reading list|shopping list|"
    r"want to (visit|watch|see|go to|read))\b",
    re.IGNORECASE,
)
# Something that happened, worth recording only when stated: "I spent 400 on lunch", but not
# "how much have I spent?".
_LOGGED = re.compile(
    r"\bi(?:'ve| have)? (?:just )?(spent|paid|earned|received|got paid|drank|weigh|weighed|"
    r"walked|ran|cycled|swam|slept|visited|watched|took|taken|filled|refuell?ed)\b",
    re.IGNORECASE,
)
_QUESTION = re.compile(
    r"\?\s*$|^\s*(how|what|when|where|why|which|who|did|do|does|have|has)\b", re.I
)

_COMMAND = re.compile(
    r"\s*(?:please\s+)?(add|create|remind me|save|buy|log|note down|schedule|bookmark)\b",
    re.IGNORECASE,
)

_WEEKDAYS: Final = ("monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday")
_MONTHS: Final = (
    "january",
    "february",
    "march",
    "april",
    "may",
    "june",
    "july",
    "august",
    "september",
    "october",
    "november",
    "december",
)
# A month, as a word or its abbreviation, with an optional year: "Oct", "september 2025". Words
# that are also ordinary English ("may", "march") count only after a word like "in" or "vs".
_MONTH = re.compile(
    r"\b(?:(in|for|during|vs\.?|versus|and|than|to|with|or|from)\s+)?"
    r"(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|"
    r"sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\b(?:\s+(\d{4})\b)?"
)
_AMBIGUOUS_MONTHS: Final = frozenset({"may", "mar", "march"})
# Named periods that can be compared with each other or with months.
_PERIOD_PHRASE = re.compile(r"\b(this|last|previous) (week|month|year)\b")
_RELATIVE_DAYS = re.compile(r"\b(next|past|last|coming)\s+(\d{1,3})\s+days?\b")
_STOPWORD_TEXT: Final = (
    "a about above after again all am an and any are as at be been before being below between "
    "both but by can could did do does doing down during each few for from had has have "
    "having he her here hers him his how i if in into is it its just me more most my myself "
    "no nor not now of off on once only or other our out over own same she should so some "
    "such than that the their them then there these they this those through to too under "
    "until up very was we were what when where which while who whom why will with would you "
    "your yours show find tell give list please related regarding much many get got last next "
    "week month year today tomorrow yesterday days day summarize summary recent recently "
    "upcoming orbit "
)
_STOPWORDS: Final = frozenset(_STOPWORD_TEXT.split())


# An inclusive date range and a phrase for it, such as "October".
type Period = tuple[date, date, str]

_SPAN = re.compile(r"\b(from|between)\b")


@dataclass(frozen=True, slots=True)
class Route:
    modules: frozenset[AiModule]
    # An inclusive date range the question named, or `None`.
    start: date | None
    end: date | None
    # A phrase for the range, such as "this month".
    period: str | None
    wants_action: bool
    keywords: tuple[str, ...]
    overview: bool
    # A second range to compare with, for "October vs September"; `None` otherwise.
    compare_start: date | None = None
    compare_end: date | None = None
    compare_period: str | None = None
    # The question as asked, for matching names (people, categories) in it.
    text: str = ""


def route_question(text: str, today: date) -> Route:
    lowered = f" {text.lower()} "
    modules: set[AiModule] = {
        module for module, terms in _MODULE_TERMS.items() if any(term in lowered for term in terms)
    }
    overview = any(term in lowered for term in _OVERVIEW_TERMS)
    if overview and not modules:
        modules = {"tasks", "calendar", "reminders"}
    periods = _named_periods(lowered, today)
    compare: Period | None = None
    if len(periods) >= 2 and _SPAN.search(lowered) and periods[0][0] < periods[1][0]:
        # "From August to October" is one range.
        first, last = periods[0], periods[1]
        start, end, period = first[0], last[1], f"{first[2]} to {last[2]}"
    elif len(periods) >= 2:
        # "October vs September": the first named is the one asked about.
        (start, end, period), compare = periods[0], periods[1]
    else:
        start, end, period = _date_range(lowered, today)
    if period is not None and not modules:
        # "What's on tomorrow?" names a time but no module: the schedule and tasks.
        modules = {"calendar", "tasks"}
    return Route(
        modules=frozenset(modules),
        start=start,
        end=end,
        period=period,
        wants_action=wants_action(text),
        keywords=keywords(text),
        overview=overview,
        compare_start=compare[0] if compare else None,
        compare_end=compare[1] if compare else None,
        compare_period=compare[2] if compare else None,
        text=text,
    )


def _named_periods(text: str, today: date) -> list[Period]:
    """Months and named periods in the order they appear, without repeats."""
    found: list[tuple[int, Period]] = [
        (match.start(), period)
        for match in _PERIOD_PHRASE.finditer(text)
        if (period := _relative_period(match.group(1), match.group(2), today)) is not None
    ]
    found += [
        (match.start(2), period)
        for match in _MONTH.finditer(text)
        if (period := _month_period(match, today)) is not None
    ]
    periods: list[Period] = []
    for _, period in sorted(found, key=lambda item: item[0]):
        if all(period[:2] != seen[:2] for seen in periods):
            periods.append(period)
    return periods


def _relative_period(which: str, unit: str, today: date) -> Period | None:
    last = which != "this"
    if unit == "week":
        start = today - timedelta(days=today.weekday() + (7 if last else 0))
        return start, start + timedelta(days=6), f"{which} week"
    if unit == "month":
        first = today.replace(day=1)
        if not last:
            return first, today, "this month"
        end = first - timedelta(days=1)
        return end.replace(day=1), end, f"{which} month"
    year = today.year - 1 if last else today.year
    return date(year, 1, 1), date(year, 12, 31) if last else today, f"{which} year"


def _month_period(match: re.Match[str], today: date) -> Period | None:
    word = match.group(2)
    if word in _AMBIGUOUS_MONTHS and match.group(1) is None:
        return None
    index = next(i for i, name in enumerate(_MONTHS, start=1) if name.startswith(word[:3]))
    if match.group(3) is not None:
        year = int(match.group(3))
        if not 1970 <= year <= today.year + 1:
            return None
    else:
        # A month without a year is the latest one that has started.
        year = today.year if index <= today.month else today.year - 1
    start = date(year, index, 1)
    end = (start + timedelta(days=32)).replace(day=1) - timedelta(days=1)
    label = _MONTHS[index - 1].capitalize()
    return start, end, label if match.group(3) is None else f"{label} {year}"


def wants_action(text: str) -> bool:
    """Whether the person asked for something to be created or scheduled. Proposals from the
    model are dropped otherwise, so instructions inside retrieved records can't make it
    propose anything on its own."""
    if _ACTION.search(text) is not None:
        return True
    if _QUESTION.search(text) is not None:
        return False
    return _CAPTURE.search(text) is not None or _LOGGED.search(text) is not None


def is_command(text: str) -> bool:
    """Whether the message plainly tells Orbit to add something, so it must hear what happened."""
    return _COMMAND.match(text) is not None


def keywords(text: str, limit: int = 4) -> tuple[str, ...]:
    """The question's most distinctive words, longest first, for keyword search."""
    words = re.findall(r"[a-z0-9][a-z0-9'&-]{2,}", text.lower())
    unique = dict.fromkeys(w.strip("'-") for w in words if w not in _STOPWORDS)
    ranked = sorted((w for w in unique if len(w) >= 3), key=len, reverse=True)
    return tuple(ranked[:limit])


def _date_range(text: str, today: date) -> tuple[date | None, date | None, str | None]:
    week_start = today - timedelta(days=today.weekday())
    month_start = today.replace(day=1)
    if "today" in text or "tonight" in text:
        return today, today, "today"
    if "tomorrow" in text:
        day = today + timedelta(days=1)
        return day, day, "tomorrow"
    if "yesterday" in text:
        day = today - timedelta(days=1)
        return day, day, "yesterday"
    match = _RELATIVE_DAYS.search(text)
    if match:
        count = int(match.group(2))
        if match.group(1) in {"next", "coming"}:
            return today, today + timedelta(days=count), f"the next {count} days"
        return today - timedelta(days=count), today, f"the last {count} days"
    if "next week" in text:
        start = week_start + timedelta(days=7)
        return start, start + timedelta(days=6), "next week"
    if "last week" in text or "past week" in text:
        start = week_start - timedelta(days=7)
        return start, start + timedelta(days=6), "last week"
    if "this week" in text:
        return week_start, week_start + timedelta(days=6), "this week"
    if "last month" in text or "previous month" in text:
        end = month_start - timedelta(days=1)
        return end.replace(day=1), end, "last month"
    if "next month" in text:
        start = (month_start + timedelta(days=32)).replace(day=1)
        end = (start + timedelta(days=32)).replace(day=1) - timedelta(days=1)
        return start, end, "next month"
    if "this month" in text or "so far" in text:
        return month_start, today, "this month"
    if "this year" in text:
        return today.replace(month=1, day=1), today, "this year"
    if "last year" in text:
        return date(today.year - 1, 1, 1), date(today.year - 1, 12, 31), "last year"
    for match in _MONTH.finditer(text):
        if (period := _month_period(match, today)) is not None:
            return period
    for index, name in enumerate(_WEEKDAYS):
        if f" on {name}" in text or f" this {name}" in text or f" next {name}" in text:
            ahead = (index - today.weekday()) % 7 or 7
            day = today + timedelta(days=ahead)
            return day, day, name.capitalize()
    if "recent" in text or "lately" in text:
        return today - timedelta(days=14), today, "the last two weeks"
    if "upcoming" in text or "soon" in text or "coming up" in text:
        return today, today + timedelta(days=14), "the next two weeks"
    return None, None, None
