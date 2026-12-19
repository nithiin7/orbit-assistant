import type {
  AiBookingDraft,
  CreateTripBookingRequest,
  Trip,
  TripBooking,
  TripBookingKind,
  TripCalendarBooking,
  UpdateTripBookingRequest,
} from "@orbit/contracts";
import { type InferType, object, string } from "yup";

import { addDays, daysBetween } from "@/utils/dates";
import { multiLineText, singleLineText } from "@/utils/validation";

import { formatTime, MAX_TRIP_DAYS, tripsHref } from "./trips";

export const BOOKING_TITLE_MAX_LENGTH = 200;
export const PROVIDER_MAX_LENGTH = 120;
export const REFERENCE_MAX_LENGTH = 64;
export const BOOKING_LOCATION_MAX_LENGTH = 200;
export const BOOKING_NOTE_MAX_LENGTH = 2000;

type KindInfo = {
  value: TripBookingKind;
  label: string;
  /** What the start and end are called: "Departs" and "Arrives", "Check-in" and "Check-out". */
  start: string;
  end: string;
  /** An example title for the form. */
  example: string;
  provider: string;
};

/** Each kind of booking, in the order the form offers them. */
export const BOOKING_KINDS: readonly KindInfo[] = [
  {
    value: "flight",
    label: "Flight",
    start: "Departs",
    end: "Arrives",
    example: "AI 302 Delhi to Tokyo",
    provider: "Airline",
  },
  {
    value: "train",
    label: "Train",
    start: "Departs",
    end: "Arrives",
    example: "Shinkansen to Kyoto",
    provider: "Operator",
  },
  {
    value: "bus",
    label: "Bus",
    start: "Departs",
    end: "Arrives",
    example: "Night bus to Hakone",
    provider: "Operator",
  },
  {
    value: "ferry",
    label: "Ferry",
    start: "Departs",
    end: "Arrives",
    example: "Ferry to Miyajima",
    provider: "Operator",
  },
  {
    value: "stay",
    label: "Stay",
    start: "Check-in",
    end: "Check-out",
    example: "Hotel Gracery Shinjuku",
    provider: "Booked through",
  },
  {
    value: "car",
    label: "Car hire",
    start: "Pick-up",
    end: "Drop-off",
    example: "Compact car from Naha airport",
    provider: "Rental company",
  },
  {
    value: "activity",
    label: "Activity",
    start: "Starts",
    end: "Ends",
    example: "Ghibli Museum tickets",
    provider: "Booked with",
  },
  {
    value: "other",
    label: "Other",
    start: "Starts",
    end: "Ends",
    example: "Airport lounge",
    provider: "Booked with",
  },
];

export function bookingKind(kind: TripBookingKind): KindInfo {
  return BOOKING_KINDS.find((info) => info.value === kind) ?? (BOOKING_KINDS.at(-1) as KindInfo);
}

/** `HH:MM:SS` from the API as `HH:MM`. */
export function shortTime(time: string | null): string {
  return time ? time.slice(0, 5) : "";
}

/** Bookings grouped by their start day, in day order (the API already sorts them). */
export function bookingsByDay(
  bookings: readonly TripBooking[],
): { day: string; bookings: TripBooking[] }[] {
  const days = new Map<string, TripBooking[]>();
  for (const booking of bookings) {
    const list = days.get(booking.starts_on);
    if (list) list.push(booking);
    else days.set(booking.starts_on, [booking]);
  }
  return [...days].map(([day, list]) => ({ day, bookings: list }));
}

/** The first booking on or after `today`, or `null`. */
export function nextBooking(bookings: readonly TripBooking[], today: string): TripBooking | null {
  return bookings.find((booking) => booking.starts_on >= today) ?? null;
}

/** Bookings by the day they start, for the itinerary's days. */
export function bookingsOnDays(bookings: readonly TripBooking[]): Map<string, TripBooking[]> {
  return new Map(bookingsByDay(bookings).map((group) => [group.day, group.bookings]));
}

// Booking form

/** `HH:MM`, as a time input gives it. */
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const KIND_VALUES = BOOKING_KINDS.map((info) => info.value);

export const bookingSchema = object({
  kind: string<TripBookingKind>().defined().oneOf(KIND_VALUES).required(),
  title: singleLineText(BOOKING_TITLE_MAX_LENGTH).required("Name the booking."),
  startsOn: string().defined().required("Pick the day it starts."),
  startTime: string()
    .defined()
    .test("time", "Enter a time.", (value) => !value || TIME.test(value)),
  endsOn: string()
    .defined()
    .test("order", "It can’t end before it starts.", function (value) {
      const { startsOn } = this.parent as { startsOn: string };
      return !value || !startsOn || value >= startsOn;
    })
    .test("length", "Keep a booking within a year.", function (value) {
      const { startsOn } = this.parent as { startsOn: string };
      return !value || !startsOn || daysBetween(startsOn, value) < MAX_TRIP_DAYS;
    }),
  endTime: string()
    .defined()
    .test("time", "Enter a time.", (value) => !value || TIME.test(value))
    .test("day", "Add the day it ends first.", function (value) {
      const { endsOn } = this.parent as { endsOn: string };
      return !value || Boolean(endsOn);
    })
    .test("order", "End after it starts.", function (value) {
      const { startsOn, endsOn, startTime } = this.parent as {
        startsOn: string;
        endsOn: string;
        startTime: string;
      };
      return !value || !startTime || endsOn !== startsOn || value >= startTime;
    }),
  provider: singleLineText(PROVIDER_MAX_LENGTH),
  reference: singleLineText(REFERENCE_MAX_LENGTH),
  location: singleLineText(BOOKING_LOCATION_MAX_LENGTH),
  note: multiLineText(BOOKING_NOTE_MAX_LENGTH),
  documentId: string().defined(),
});

export type BookingValues = InferType<typeof bookingSchema>;

export function newBookingValues(kind: TripBookingKind, startsOn: string): BookingValues {
  return {
    kind,
    title: "",
    startsOn,
    startTime: "",
    endsOn: "",
    endTime: "",
    provider: "",
    reference: "",
    location: "",
    note: "",
    documentId: "",
  };
}

export function bookingValues(booking: TripBooking): BookingValues {
  return {
    kind: booking.kind,
    title: booking.title,
    startsOn: booking.starts_on,
    startTime: shortTime(booking.start_time),
    endsOn: booking.ends_on ?? "",
    endTime: shortTime(booking.end_time),
    provider: booking.provider,
    reference: booking.reference,
    location: booking.location,
    note: booking.note,
    documentId: booking.document_id ?? "",
  };
}

/** The form with a draft read from a pasted confirmation; the note and ticket stay as they were. */
export function applyBookingDraft(values: BookingValues, draft: AiBookingDraft): BookingValues {
  return {
    ...values,
    kind: draft.kind,
    title: draft.title,
    startsOn: draft.starts_on,
    startTime: shortTime(draft.start_time),
    endsOn: draft.ends_on ?? "",
    endTime: shortTime(draft.end_time),
    provider: draft.provider,
    reference: draft.reference,
    location: draft.location,
  };
}

/** Every field, so the same body adds a booking or replaces an existing one's fields. */
export function bookingRequestOf(
  values: BookingValues,
): CreateTripBookingRequest & UpdateTripBookingRequest {
  return {
    kind: values.kind,
    title: values.title.trim(),
    starts_on: values.startsOn,
    start_time: values.startTime || null,
    ends_on: values.endsOn || null,
    end_time: values.endsOn ? values.endTime || null : null,
    provider: values.provider.trim(),
    reference: values.reference.trim(),
    location: values.location.trim(),
    note: values.note.trim(),
    document_id: values.documentId || null,
  };
}

// On the calendar

export type CalendarTripDate = {
  tripId: string;
  /** The trip itself (all its days) or one of its bookings (the day it starts). */
  kind: "trip" | "booking";
  title: string;
  /** Local days `[start, end)`, `YYYY-MM-DD`. */
  start: string;
  end: string;
  href: string;
};

/**
 * Trips and bookings on local days `start` (inclusive) to `end` (exclusive): each dated trip
 * across its days, and each booking on the day it starts, its time in the title. Read only;
 * nothing is stored in the calendar.
 */
export function tripDatesBetween(
  trips: readonly Trip[],
  bookings: readonly TripCalendarBooking[],
  start: string,
  end: string,
): CalendarTripDate[] {
  const found: CalendarTripDate[] = [];
  for (const trip of trips) {
    if (!trip.start_on || !trip.end_on) continue;
    const after = addDays(trip.end_on, 1);
    if (trip.start_on >= end || after <= start) continue;
    found.push({
      tripId: trip.id,
      kind: "trip",
      title: trip.name,
      start: trip.start_on,
      end: after,
      href: tripsHref(trip.id),
    });
  }
  for (const { booking, trip_name } of bookings) {
    if (booking.starts_on < start || booking.starts_on >= end) continue;
    const info = bookingKind(booking.kind);
    const time = booking.start_time ? ` ${formatTime(booking.start_time)}` : "";
    found.push({
      tripId: booking.trip_id,
      kind: "booking",
      title: `${info.label}${time}: ${booking.title} (${trip_name})`,
      start: booking.starts_on,
      end: addDays(booking.starts_on, 1),
      href: tripsHref(booking.trip_id, "bookings"),
    });
  }
  return found;
}
