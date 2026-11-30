"""Snoozing: putting something off until a chosen time.

Reminders, tasks, and briefing items all take the same kind of time, and the web offers the same
choices for each (later today, tomorrow, next week, or a picked date). Each module honors it in
its own way; this module only says which times are acceptable.
"""

from datetime import datetime, timedelta

# Far enough for "a date you pick", near enough to catch a mistyped year.
MAX_SNOOZE = timedelta(days=366)


class InvalidSnoozeError(ValueError):
    """The snooze time is in the past, or more than a year ahead."""


def check_snooze(until: datetime, now: datetime) -> None:
    if until <= now:
        raise InvalidSnoozeError("That time has already passed. Choose a time in the future.")
    if until - now > MAX_SNOOZE:
        raise InvalidSnoozeError("Snooze for at most a year.")
