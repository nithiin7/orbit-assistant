"""Books to read next, worked out from the reading list.

Open Library has no recommendations of its own, so Orbit asks it for popular books by the authors,
and on the subjects, of the looked-up books that best show the reader's taste, then ranks what
comes back. Pure functions: `BookService.suggestions` does the asking.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Final, Literal

from orbit_api.services.books.models import Book, BookMatch, BookSuggestion

# Each author and subject costs one Open Library search, and it asks clients to stay near one a
# second, so few are used.
MAX_SEEDS: Final = 8
MAX_AUTHOR_LEADS: Final = 3
MAX_SUBJECT_LEADS: Final = 3
MAX_SUGGESTIONS: Final = 24
MAX_PER_AUTHOR: Final = 3
MAX_BECAUSE: Final = 3
LIKED_RATING: Final = 7

# Shared subjects say less about a book than its author does.
_SUBJECT_WEIGHT: Final = 0.8

# Open Library's subjects mix topics with cataloging notes and very broad shelves.
_BROAD: Final = frozenset(
    {
        "accessible book",
        "adult",
        "audiobooks",
        "bestseller",
        "biography",
        "books and reading",
        "children's fiction",
        "english fiction",
        "english language",
        "english literature",
        "fiction",
        "fiction, general",
        "general",
        "history",
        "in library",
        "internet archive wishlist",
        "juvenile fiction",
        "juvenile literature",
        "large type books",
        "literature",
        "long now manual for civilization",
        "new york times bestseller",
        "nonfiction",
        "novela",
        "novels",
        "open library staff picks",
        "overdrive",
        "popular print disabled books",
        "protected daisy",
        "translations into english",
    }
)
_NOTE: Final = re.compile(r"[:=]|^(?:reading level|nyt|new york times|award)|\bawards?\b", re.I)


@dataclass(frozen=True, slots=True)
class Lead:
    """An author or subject worth searching for, and the books that point to it."""

    kind: Literal["author", "subject"]
    value: str
    weight: float
    # Titles of the books it came from, strongest first.
    because: tuple[str, ...]


def leads(books: Sequence[Book]) -> list[Lead]:
    """The authors and subjects to search for, strongest first within each kind."""
    seeds = _seeds(books)
    authors = _collect("author", [(seed, weight, seed.authors) for seed, weight in seeds])
    subjects = _collect(
        "subject",
        [
            (seed, weight * _SUBJECT_WEIGHT, tuple(s for s in seed.subjects if _is_topic(s)))
            for seed, weight in seeds
        ],
    )
    return [*authors[:MAX_AUTHOR_LEADS], *subjects[:MAX_SUBJECT_LEADS]]


def rank(
    books: Sequence[Book], found: Sequence[tuple[Lead, Sequence[BookMatch]]]
) -> list[BookSuggestion]:
    """The books `found` for each lead, best first, without any already on the list (dropped ones
    included, and ones typed in by hand), and with no author taking over."""
    added = {book.source_id for book in books if book.source_id is not None}
    # Open Library often has several records of one book, so titles are compared too.
    known = {_same_book(book.title, book.authors) for book in books}
    scores: dict[str, float] = {}
    matches: dict[str, BookMatch] = {}
    authors: dict[str, str] = {}
    because: dict[str, dict[str, float]] = {}
    for lead, results in found:
        for position, match in enumerate(results):
            key = match.source_id
            if key in added or _same_book(match.title, match.authors) in known:
                continue
            score = lead.weight * (1 - position / (len(results) + 1))
            scores[key] = scores.get(key, 0) + score
            matches.setdefault(key, match)
            if lead.kind == "author":
                authors.setdefault(key, lead.value)
            titles = because.setdefault(key, {})
            for title in lead.because:
                titles[title] = titles.get(title, 0) + score

    suggestions: list[BookSuggestion] = []
    per_author: dict[str, int] = {}
    for key in sorted(scores, key=lambda key: (-scores[key], matches[key].title.casefold())):
        match = matches[key]
        same = _same_book(match.title, match.authors)
        author = match.authors[0].casefold() if match.authors else key
        if same in known or per_author.get(author, 0) == MAX_PER_AUTHOR:
            continue
        known.add(same)
        per_author[author] = per_author.get(author, 0) + 1
        titles = because[key]
        suggestions.append(
            BookSuggestion(
                match=match,
                author=authors.get(key),
                because=tuple(sorted(titles, key=lambda t: -titles[t])[:MAX_BECAUSE]),
            )
        )
        if len(suggestions) == MAX_SUGGESTIONS:
            break
    return suggestions


def _seeds(books: Sequence[Book]) -> list[tuple[Book, float]]:
    """The looked-up books that best show the reader's taste, each with a weight: liked ones
    first, then what they're reading, finished lately, and queued. Dropped books and ones rated
    low never seed."""

    def weight(book: Book) -> float | None:
        if book.source_id is None or book.status == "dropped":
            return None
        if book.rating is not None:
            return book.rating / 10 if book.rating >= LIKED_RATING else None
        return {"reading": 0.65, "read": 0.55, "want": 0.4}[book.status]

    def recency(book: Book) -> str:
        return (book.finished_at or book.started_at or book.updated_at).isoformat()

    weighted = [(book, w) for book in books if (w := weight(book)) is not None]
    weighted.sort(key=lambda pair: recency(pair[0]), reverse=True)
    weighted.sort(key=lambda pair: pair[1], reverse=True)
    return weighted[:MAX_SEEDS]


def _collect(
    kind: Literal["author", "subject"], rows: Sequence[tuple[Book, float, tuple[str, ...]]]
) -> list[Lead]:
    """One lead per distinct value, weighted by every book that has it. Ties keep their order."""
    names: dict[str, str] = {}
    weights: dict[str, float] = {}
    because: dict[str, list[str]] = {}
    for book, weight, values in rows:
        for key, value in {value.casefold(): value for value in values}.items():
            names.setdefault(key, value)
            weights[key] = weights.get(key, 0) + weight
            because.setdefault(key, []).append(book.title)
    return [
        Lead(kind, names[key], weights[key], tuple(because[key]))
        for key in sorted(weights, key=lambda key: -weights[key])
    ]


def _is_topic(subject: str) -> bool:
    return subject.casefold() not in _BROAD and _NOTE.search(subject) is None


def _same_book(title: str, authors: Sequence[str]) -> tuple[str, str]:
    words = re.sub(r"[\W_]+", " ", title.casefold()).strip()
    return words, authors[0].casefold() if authors else ""
