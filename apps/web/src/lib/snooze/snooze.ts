/**
 * Snoozing: one set of choices for reminders, tasks, and briefing items. Later today, tomorrow
 * morning, next week (Monday morning), or a picked date (that morning), all on the viewer's clock.
 * The API checks the same limits: a time in the future, at most a year ahead.
 */

import { object, string } from "yup";

import { addDays, daysBetween, formatCalendarDate, parseCalendarDate } from "@/utils/dates";
import { localParts, zonedTimeToInstant } from "@/utils/time-zones";

export type SnoozePreset = "later_today" | "tomorrow" | "next_week";

export type SnoozeOption = {
  id: SnoozePreset;
  label: string;
  /** When it comes back, such as "6:30 PM" or "Mon, 9:00 AM". */
  detail: string;
  until: Date;
};

/** The morning a day-sized snooze comes back. */
export const SNOOZE_MORNING = "09:00";
/** "Later today" is this many hours from now, rounded up to the half hour. */
export const LATER_TODAY_HOURS = 3;
/** "Later today" isn't offered once it would land after this local time. */
export const LATEST_LATER_TODAY = "22:00";
/** The furthest a picked date can be, in days (the API allows a year). */
export const MAX_SNOOZE_DAYS = 365;

const HALF_HOUR_MS = 30 * 60_000;

function weekday(date: string): number {
  const { year, month, day } = parseCalendarDate(date);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay();
}

function formatTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(instant);
}

function formatWeekdayTime(instant: Date, timeZone: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(instant);
}

/** The morning of `date` (`YYYY-MM-DD`) in `timeZone`. */
export function snoozeMorning(date: string, timeZone: string): Date {
  return zonedTimeToInstant(date, SNOOZE_MORNING, timeZone);
}

/** The preset choices at `now`. "Later today" is left out late in the evening. */
export function snoozeOptions(now: Date, timeZone: string): SnoozeOption[] {
  const today = localParts(now, timeZone).date;
  const options: SnoozeOption[] = [];

  const later = new Date(
    Math.ceil((now.getTime() + LATER_TODAY_HOURS * 3_600_000) / HALF_HOUR_MS) * HALF_HOUR_MS,
  );
  const laterParts = localParts(later, timeZone);
  if (laterParts.date === today && laterParts.time <= LATEST_LATER_TODAY) {
    options.push({
      id: "later_today",
      label: "Later today",
      detail: formatTime(later, timeZone),
      until: later,
    });
  }

  const tomorrow = snoozeMorning(addDays(today, 1), timeZone);
  options.push({
    id: "tomorrow",
    label: "Tomorrow",
    detail: formatWeekdayTime(tomorrow, timeZone),
    until: tomorrow,
  });

  // Next Monday; on a Monday, the one a week away.
  const toMonday = (8 - weekday(today)) % 7 || 7;
  const monday = addDays(today, toMonday);
  options.push({
    id: "next_week",
    label: "Next week",
    detail: `${formatWeekdayTime(snoozeMorning(monday, timeZone), timeZone)}, ${formatCalendarDate(monday, { omitYearIn: parseCalendarDate(today).year })}`,
    until: snoozeMorning(monday, timeZone),
  });
  return options;
}

/** "Snoozed until Mon, 9:00 AM", for the toast after snoozing. */
export function describeSnooze(until: Date, now: Date, timeZone: string): string {
  const days = daysBetween(localParts(now, timeZone).date, localParts(until, timeZone).date);
  if (days === 0) return `Snoozed until ${formatTime(until, timeZone)}`;
  if (days < 7) return `Snoozed until ${formatWeekdayTime(until, timeZone)}`;
  const date = localParts(until, timeZone).date;
  return `Snoozed until ${formatCalendarDate(date, { omitYearIn: parseCalendarDate(localParts(now, timeZone).date).year })}`;
}

/** The "Pick a date" form: a day from tomorrow to a year ahead (`today` on the viewer's clock). */
export function snoozeDateSchema(today: string) {
  return object({
    date: string()
      .defined()
      .required("Pick a date.")
      .test("future", "Pick a day after today.", (value) => daysBetween(today, value) >= 1)
      .test(
        "within-a-year",
        "Pick a day within the next year.",
        (value) => daysBetween(today, value) <= MAX_SNOOZE_DAYS,
      ),
  });
}
