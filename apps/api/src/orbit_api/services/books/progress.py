"""Reading progress: a page when the page count is known, otherwise a percentage."""

from orbit_api.services.books.models import Progress


def normalize(
    progress: Progress | None, page_count: int | None, *, was: int | None = None
) -> Progress | None:
    """`progress` in the form `page_count` calls for, where `was` is the page count it was
    recorded against. A page becomes a percentage when the page count is cleared, and a
    percentage becomes a page when one is set, so changing the count never loses how far along
    someone is. Values are clamped into range."""
    if progress is None:
        return None
    if page_count is None:
        if progress.percent is not None:
            return Progress(percent=_clamp(progress.percent, 1, 100))
        if progress.page is not None and was:
            return Progress(percent=_clamp(round(progress.page * 100 / was), 1, 100))
        return None  # A page means nothing without a page count.
    if progress.page is not None:
        return Progress(page=_clamp(progress.page, 1, page_count))
    if progress.percent is not None:
        return Progress(page=_clamp(round(page_count * progress.percent / 100), 1, page_count))
    return None


def fits(progress: Progress, page_count: int | None) -> bool:
    """Whether `progress` is in the form the page count calls for, and in range."""
    if (progress.page is None) == (progress.percent is None):
        return False
    if page_count is None:
        return progress.percent is not None and 1 <= progress.percent <= 100
    return progress.page is not None and 1 <= progress.page <= page_count


def is_finished(progress: Progress | None, page_count: int | None) -> bool:
    """Whether `progress` is the end of the book."""
    if progress is None:
        return False
    if page_count is None:
        return progress.percent == 100
    return progress.page == page_count


def the_end(page_count: int | None) -> Progress:
    """Progress at the end of the book, for marking it read."""
    return Progress(page=page_count) if page_count is not None else Progress(percent=100)


def fraction(progress: Progress | None, page_count: int | None) -> float:
    """How far along, from 0 to 1."""
    if progress is None:
        return 0.0
    if progress.page is not None and page_count:
        return progress.page / page_count
    return (progress.percent or 0) / 100


def _clamp(value: int, lowest: int, highest: int) -> int:
    return max(lowest, min(highest, value))
