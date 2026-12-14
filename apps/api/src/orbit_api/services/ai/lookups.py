"""Finding what a question names in the person's own records: spending categories ("eating
out") and people ("Rahul"). Pure Python and deterministic, so the same question finds the same
records with any provider, including small local models.
"""

import re
from collections.abc import Sequence
from typing import Final

from orbit_api.services.finance.models import Category
from orbit_api.services.people.models import Person

# Everyday words for spending, grouped with words that categories for them are often named.
# A group applies when the question has a word starting with one of its words; a category
# matches when its name has one too ("grocer" matches "Groceries", not "Vinegrocer").
_CATEGORY_WORDS: Final[tuple[tuple[str, ...], ...]] = (
    (
        "eating out",
        "eat out",
        "ate out",
        "dining",
        "restaurant",
        "takeaway",
        "takeout",
        "food delivery",
        "dine",
        "food",
    ),
    ("grocer", "supermarket"),
    ("fuel", "petrol", "diesel"),
    ("travel", "trip", "flight", "holiday", "vacation"),
    ("transport", "commute", "cab", "taxi", "uber", "ola", "metro"),
    ("entertainment", "movie", "cinema", "concert"),
    ("utilit", "electricity", "internet", "broadband"),
    ("rent", "housing"),
    ("medical", "health", "doctor", "pharmac", "medicine"),
    ("shopping", "clothes", "clothing"),
    ("coffee", "cafe"),
)
# Names too general to be what a question means.
_VAGUE_NAMES: Final = frozenset({"other", "others", "misc", "miscellaneous", "general"})


def matching_categories(text: str, categories: Sequence[Category]) -> list[Category]:
    """Expense categories the question names, by name or by an everyday word for them."""
    lowered = f" {text.lower()} "
    groups = [g for g in _CATEGORY_WORDS if any(_starts_word(lowered, w) for w in g)]
    found: list[Category] = []
    for category in categories:
        name = category.name.lower().strip()
        if category.type != "expense" or not name or name in _VAGUE_NAMES:
            continue
        named = len(name) >= 3 and _has_word(lowered, name)
        if named or any(_starts_word(name, word) for group in groups for word in group):
            found.append(category)
    return found


def people_named(text: str, people: Sequence[Person]) -> list[Person]:
    """Saved people the question names: by full name when any match it, else by first name."""
    lowered = text.lower()
    full = [p for p in people if _has_word(lowered, p.name.lower())]
    if full:
        return full
    return [p for p in people if (first := first_name(p)) and _has_word(lowered, first)]


def first_name(person: Person) -> str:
    """The first word of the name, lowercased, if it's long enough to search for safely."""
    words = person.name.lower().split()
    return words[0] if words and len(words[0]) >= 3 else ""


def mentions(text: str, person: Person) -> bool:
    """Whether a record's text names the person, by full or first name, as a whole word."""
    lowered = text.lower()
    names = {person.name.lower(), first_name(person)} - {""}
    return any(_has_word(lowered, name) for name in names)


def change_percent(current: int, previous: int) -> str:
    """`+25%`, `-10%`, or empty when there is nothing to compare with."""
    if previous <= 0:
        return ""
    percent = round((current - previous) * 100 / previous)
    return f"{percent:+d}%"


def _starts_word(text: str, stem: str) -> bool:
    return re.search(rf"(?<![\w]){re.escape(stem)}", text) is not None


def _has_word(text: str, phrase: str) -> bool:
    return re.search(rf"(?<![\w]){re.escape(phrase)}(?![\w])", text) is not None
