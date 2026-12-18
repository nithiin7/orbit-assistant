import type {
  AiItineraryIdea,
  AiItineraryRequest,
  CreateTripItineraryItemRequest,
  CreateTripRequest,
  Currency,
  Trip,
  TripItineraryItem,
  UpdateTripItineraryItemRequest,
  UpdateTripRequest,
} from "@orbit/contracts";
import { boolean, type InferType, mixed, object, string } from "yup";

import { CURRENCIES, DEFAULT_CURRENCY, parseAmount, toDecimalString } from "@/lib/finance";
import { type Option } from "@/utils/common";
import { addDays, daysBetween, formatCalendarDate, parseCalendarDate } from "@/utils/dates";
import { multiLineText, singleLineText } from "@/utils/validation";

// Limits, matching the API.
export const NAME_MAX_LENGTH = 120;
export const NOTE_MAX_LENGTH = 2000;
export const TITLE_MAX_LENGTH = 200;
export const LOCATION_MAX_LENGTH = 200;
export const MAX_TRIP_DAYS = 366;

// Views of one trip, in the side rail.

export type TripView = "overview" | "itinerary" | "bookings" | "budget" | "packing";

export const TRIP_VIEWS: readonly Option<TripView>[] = [
  { value: "overview", label: "Overview" },
  { value: "itinerary", label: "Itinerary" },
  { value: "bookings", label: "Bookings" },
  { value: "budget", label: "Budget" },
  { value: "packing", label: "Packing" },
];

export function parseTripView(params: URLSearchParams): TripView {
  const view = params.get("view");
  return TRIP_VIEWS.find((option) => option.value === view)?.value ?? "overview";
}

/** A link to the trips page, or to one trip's view. */
export function tripsHref(tripId?: string, view: TripView = "overview"): string {
  if (!tripId) return "/trips";
  const base = `/trips/${encodeURIComponent(tripId)}`;
  return view === "overview" ? base : `${base}?view=${view}`;
}

// Where a trip stands

/** `idea`: no dates yet. The rest follow the dates and today. */
export type TripPhase = "idea" | "upcoming" | "ongoing" | "past";

export function tripPhase(trip: Pick<Trip, "start_on" | "end_on">, today: string): TripPhase {
  if (!trip.start_on || !trip.end_on) return "idea";
  if (today < trip.start_on) return "upcoming";
  if (today > trip.end_on) return "past";
  return "ongoing";
}

/** How many days the trip lasts, counting both ends; `null` without dates. */
export function tripLength(trip: Pick<Trip, "start_on" | "end_on">): number | null {
  if (!trip.start_on || !trip.end_on) return null;
  return daysBetween(trip.start_on, trip.end_on) + 1;
}

export type TripGroups = {
  /** Happening now, then upcoming, soonest first. */
  ahead: Trip[];
  ideas: Trip[];
  /** Most recent first. */
  past: Trip[];
};

/** The trips page's sections. Expects the API's order (dated by start, then ideas). */
export function groupTrips(trips: readonly Trip[], today: string): TripGroups {
  const groups: TripGroups = { ahead: [], ideas: [], past: [] };
  for (const trip of trips) {
    const phase = tripPhase(trip, today);
    if (phase === "idea") groups.ideas.push(trip);
    else if (phase === "past") groups.past.push(trip);
    else groups.ahead.push(trip);
  }
  groups.past.reverse();
  return groups;
}

/** The trip happening now, or else the next one. */
export function nextTrip(trips: readonly Trip[], today: string): Trip | null {
  return groupTrips(trips, today).ahead[0] ?? null;
}

/** "Apr 1 – 10, 2027", "Mar 30 – Apr 2, 2027", or "No dates yet". */
export function formatTripDates(trip: Pick<Trip, "start_on" | "end_on">): string {
  if (!trip.start_on || !trip.end_on) return "No dates yet";
  const start = parseCalendarDate(trip.start_on);
  const end = parseCalendarDate(trip.end_on);
  if (trip.start_on === trip.end_on) return formatCalendarDate(trip.start_on);
  if (start.year !== end.year) {
    return `${formatCalendarDate(trip.start_on)} – ${formatCalendarDate(trip.end_on)}`;
  }
  const startText = formatCalendarDate(trip.start_on, { omitYearIn: start.year });
  if (start.month === end.month) {
    return `${startText} – ${end.day}, ${end.year}`;
  }
  return `${startText} – ${formatCalendarDate(trip.end_on)}`;
}

/** A short line on when the trip is, relative to today. */
export function countdownText(trip: Pick<Trip, "start_on" | "end_on">, today: string): string {
  const phase = tripPhase(trip, today);
  if (phase === "idea" || !trip.start_on || !trip.end_on) return "Still an idea";
  if (phase === "past") return "Done";
  if (phase === "ongoing") {
    const day = daysBetween(trip.start_on, today) + 1;
    return `Day ${day} of ${tripLength(trip) ?? day}`;
  }
  const days = daysBetween(today, trip.start_on);
  return days === 1 ? "Tomorrow" : `In ${days} days`;
}

/** The countries a trip goes to, in route order, once each. */
export function tripCountries(trip: Pick<Trip, "destinations">): string[] {
  return [...new Set(trip.destinations.map((destination) => destination.country_code))];
}

/** A colour for the trip's cover, the same every time for the same trip. */
export type TripTone = "blue" | "teal" | "violet" | "amber" | "rose" | "green" | "orange";

const TONES: readonly TripTone[] = ["blue", "teal", "violet", "amber", "rose", "green", "orange"];

export function tripTone(tripId: string): TripTone {
  let hash = 0;
  for (const character of tripId) hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  return TONES[hash % TONES.length] ?? "blue";
}

export type TravelStats = {
  /** Trips happening now or ahead. */
  ahead: number;
  /** Countries across every trip's destinations. */
  countries: number;
  /** Days away on trips that start this calendar year. */
  daysThisYear: number;
};

export function travelStats(trips: readonly Trip[], today: string): TravelStats {
  const year = today.slice(0, 4);
  return {
    ahead: groupTrips(trips, today).ahead.length,
    countries: new Set(trips.flatMap(tripCountries)).size,
    daysThisYear: trips
      .filter((trip) => trip.start_on?.startsWith(year))
      .reduce((sum, trip) => sum + (tripLength(trip) ?? 0), 0),
  };
}

// Itinerary

export type ItineraryDay = {
  /** `YYYY-MM-DD`. */
  day: string;
  /** 1 for the trip's first day. */
  number: number;
  items: TripItineraryItem[];
};

export type ItineraryPlan = {
  days: ItineraryDay[];
  /** Items whose day fell outside the trip after its dates changed. */
  outside: TripItineraryItem[];
};

/** Every day of the trip with what's planned on it, plus anything left outside its dates. */
export function planDays(
  trip: Pick<Trip, "start_on" | "end_on">,
  items: readonly TripItineraryItem[],
): ItineraryPlan {
  const length = tripLength(trip);
  if (!trip.start_on || length === null) return { days: [], outside: [...items] };
  const start = trip.start_on;
  const days: ItineraryDay[] = Array.from({ length }, (_, index) => ({
    day: addDays(start, index),
    number: index + 1,
    items: [],
  }));
  const byDay = new Map(days.map((entry) => [entry.day, entry]));
  const outside: TripItineraryItem[] = [];
  for (const item of items) {
    const entry = byDay.get(item.day);
    if (entry) entry.items.push(item);
    else outside.push(item);
  }
  return { days, outside };
}

const weekdayFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "long",
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});

/** "Thursday, Apr 1" for a `YYYY-MM-DD` day. */
export function formatDayHeading(day: string): string {
  const { year, month, day: date } = parseCalendarDate(day);
  return weekdayFormat.format(new Date(Date.UTC(year, month - 1, date)));
}

const timeFormat = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});

/** A `HH:MM[:SS]` time in the viewer's format, such as "9:00 AM". */
export function formatTime(value: string): string {
  const [hours = 0, minutes = 0] = value.split(":").map(Number);
  return timeFormat.format(new Date(Date.UTC(1970, 0, 1, hours, minutes)));
}

/** Paces to plan a trip at with AI. */
export const ITINERARY_PACES: readonly {
  value: AiItineraryRequest["pace"];
  label: string;
  hint: string;
}[] = [
  { value: "relaxed", label: "Relaxed", hint: "One or two a day" },
  { value: "balanced", label: "Balanced", hint: "A few a day" },
  { value: "packed", label: "Packed", hint: "See it all" },
];

/** A stable key for an AI itinerary idea: the same title twice on a day is one idea. */
export function ideaKey(idea: Pick<AiItineraryIdea, "day" | "title">): string {
  return `${idea.day}|${idea.title}`;
}

/** "9:00 AM – 11:00 AM", "9:00 AM", or "" for an untimed item. */
export function itemTimeText(item: Pick<TripItineraryItem, "start_time" | "end_time">): string {
  if (!item.start_time) return "";
  const start = formatTime(item.start_time);
  return item.end_time ? `${start} – ${formatTime(item.end_time)}` : start;
}

/** The day new itinerary items start on: today during the trip, else its first day. */
export function defaultItemDay(trip: Pick<Trip, "start_on" | "end_on">, today: string): string {
  if (!trip.start_on || !trip.end_on) return "";
  return today >= trip.start_on && today <= trip.end_on ? today : trip.start_on;
}

// Trip form

/** `HH:MM`, as a time input gives it, or empty. */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export const tripSchema = object({
  name: singleLineText(NAME_MAX_LENGTH).required("Name the trip."),
  startOn: string().defined(),
  endOn: string()
    .defined()
    .test("pair", "Pick both dates, or neither.", function (value) {
      const { startOn } = this.parent as { startOn: string };
      return Boolean(startOn) === Boolean(value);
    })
    .test("order", "The trip can’t end before it starts.", function (value) {
      const { startOn } = this.parent as { startOn: string };
      return !startOn || !value || value >= startOn;
    })
    .test("length", "Keep a trip within a year.", function (value) {
      const { startOn } = this.parent as { startOn: string };
      return !startOn || !value || daysBetween(startOn, value) < MAX_TRIP_DAYS;
    }),
  note: multiLineText(NOTE_MAX_LENGTH),
  reminders: boolean().defined(),
  reminderTime: string()
    .defined()
    .test("time", "Enter a time.", (value) => TIME.test(value)),
  /** Typed; blank for no budget. */
  budget: string()
    .trim()
    .defined()
    .test("amount", "Enter a budget, such as 1,50,000.", function (value) {
      const { budgetCurrency } = this.parent as { budgetCurrency: Currency };
      return value === "" || parseAmount(value, budgetCurrency) !== null;
    }),
  budgetCurrency: mixed<Currency>().oneOf(CURRENCIES).defined(),
});

export type TripValues = InferType<typeof tripSchema>;

export function newTripValues(): TripValues {
  return {
    name: "",
    startOn: "",
    endOn: "",
    note: "",
    reminders: true,
    reminderTime: "09:00",
    budget: "",
    budgetCurrency: DEFAULT_CURRENCY,
  };
}

export function tripValues(trip: Trip): TripValues {
  return {
    name: trip.name,
    startOn: trip.start_on ?? "",
    endOn: trip.end_on ?? "",
    note: trip.note,
    reminders: trip.reminders,
    reminderTime: trip.reminder_time.slice(0, 5),
    budget:
      trip.budget !== null && trip.budget_currency !== null
        ? toDecimalString(trip.budget, trip.budget_currency)
        : "",
    budgetCurrency: trip.budget_currency ?? DEFAULT_CURRENCY,
  };
}

/** The trip's fields; the reminder zone is left to the server (the user's zone) on create and
 * kept as it is on update. */
export function tripRequestOf(values: TripValues): CreateTripRequest & UpdateTripRequest {
  return {
    name: values.name.trim(),
    start_on: values.startOn || null,
    end_on: values.endOn || null,
    note: values.note.trim(),
    reminders: values.reminders,
    reminder_time: `${values.reminderTime}:00`,
    ...budgetOf(values),
  };
}

function budgetOf(values: Pick<TripValues, "budget" | "budgetCurrency">): {
  budget: number | null;
  budget_currency: Currency | null;
} {
  const budget = values.budget === "" ? null : parseAmount(values.budget, values.budgetCurrency);
  return budget === null
    ? { budget: null, budget_currency: null }
    : { budget, budget_currency: values.budgetCurrency };
}

// Itinerary item form

export const itemSchema = object({
  day: string().defined().required("Pick a day."),
  title: singleLineText(TITLE_MAX_LENGTH).required("Say what’s planned."),
  startTime: string()
    .defined()
    .test("time", "Enter a time.", (value) => !value || TIME.test(value)),
  endTime: string()
    .defined()
    .test("time", "Enter a time.", (value) => !value || TIME.test(value))
    .test("start", "Add a start time first.", function (value) {
      const { startTime } = this.parent as { startTime: string };
      return !value || Boolean(startTime);
    })
    .test("order", "End after it starts.", function (value) {
      const { startTime } = this.parent as { startTime: string };
      return !value || !startTime || value >= startTime;
    }),
  location: singleLineText(LOCATION_MAX_LENGTH),
  note: multiLineText(NOTE_MAX_LENGTH),
});

export type ItemValues = InferType<typeof itemSchema>;

export function newItemValues(day: string): ItemValues {
  return { day, title: "", startTime: "", endTime: "", location: "", note: "" };
}

/** `HH:MM` for a time input, from the API's `HH:MM:SS`. */
function inputTime(value: string | null): string {
  return value ? value.slice(0, 5) : "";
}

export function itemValues(item: TripItineraryItem): ItemValues {
  return {
    day: item.day,
    title: item.title,
    startTime: inputTime(item.start_time),
    endTime: inputTime(item.end_time),
    location: item.location,
    note: item.note,
  };
}

export function itemRequestOf(
  values: ItemValues,
): CreateTripItineraryItemRequest & UpdateTripItineraryItemRequest {
  return {
    day: values.day,
    title: values.title.trim(),
    start_time: values.startTime || null,
    end_time: values.startTime && values.endTime ? values.endTime : null,
    location: values.location.trim(),
    note: values.note.trim(),
  };
}
