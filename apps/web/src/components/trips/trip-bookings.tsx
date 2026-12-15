"use client";

import type { Trip, TripBooking, TripBookingKind } from "@orbit/contracts";
import {
  BedDouble,
  Bus,
  CarFront,
  FileText,
  type LucideIcon,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plane,
  Plus,
  Ship,
  Ticket,
  TrainFront,
  Trash2,
} from "lucide-react";
import Link from "next/link";

import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { bookingKind, bookingsByDay, formatDayHeading, formatTime } from "@/lib/trips";
import { cn } from "@/utils/common";
import { daysBetween, formatCalendarDate } from "@/utils/dates";

export const BOOKING_LOOK: Record<TripBookingKind, { icon: LucideIcon; tone: IconChipTone }> = {
  flight: { icon: Plane, tone: "blue" },
  train: { icon: TrainFront, tone: "violet" },
  bus: { icon: Bus, tone: "orange" },
  ferry: { icon: Ship, tone: "teal" },
  stay: { icon: BedDouble, tone: "rose" },
  car: { icon: CarFront, tone: "amber" },
  activity: { icon: Ticket, tone: "green" },
  other: { icon: Ticket, tone: "slate" },
};

/** The kinds offered as one-tap starts; the rest are in the form. */
const QUICK_KINDS: readonly TripBookingKind[] = ["flight", "stay", "train", "car", "activity"];

export type BookingActions = {
  add: (kind: TripBookingKind, day?: string) => void;
  edit: (booking: TripBooking) => void;
  remove: (booking: TripBooking) => void;
};

/** Where a day sits in the trip: "Day 2", "Before the trip", or "After the trip". */
function dayLabel(trip: Pick<Trip, "start_on" | "end_on">, day: string): string | null {
  if (!trip.start_on || !trip.end_on) return null;
  if (day < trip.start_on) return "Before the trip";
  if (day > trip.end_on) return "After the trip";
  return `Day ${daysBetween(trip.start_on, day) + 1}`;
}

/** "Check-out Fri, 5 Apr at 11:00 AM", or "Arrives 2:15 PM" on the same day. */
function endText(booking: TripBooking): string | null {
  if (!booking.ends_on) return null;
  const word = bookingKind(booking.kind).end;
  const time = booking.end_time ? formatTime(booking.end_time) : "";
  if (booking.ends_on === booking.starts_on) return time ? `${word} ${time}` : null;
  const day = formatCalendarDate(booking.ends_on);
  return time ? `${word} ${day} at ${time}` : `${word} ${day}`;
}

/** A trip's bookings by the day they start, with the trip's day numbers. */
export function BookingsView({
  trip,
  bookings,
  actions,
}: {
  trip: Trip;
  bookings: readonly TripBooking[];
  actions: BookingActions;
}) {
  return (
    <div className="space-y-6">
      <section
        aria-label={bookings.length === 0 ? "Add your first booking" : "Add a booking"}
        className={cn(
          "rounded-2xl border bg-card shadow-elevation-1",
          bookings.length === 0 ? "p-6 text-center" : "p-4",
        )}
      >
        {bookings.length === 0 ? (
          <div className="mx-auto mb-5 max-w-md space-y-1.5">
            <IconChip icon={Ticket} tone="brand" className="mx-auto" />
            <p className="text-lg font-semibold tracking-tight">Keep every booking in one place</p>
            <p className="text-sm text-muted-foreground">
              Flights, stays, trains, and tickets, with their confirmation codes. You’re reminded
              the day before each one.
            </p>
          </div>
        ) : null}
        <ul
          className={cn(
            "flex flex-wrap gap-2",
            bookings.length === 0 ? "justify-center" : "justify-start",
          )}
        >
          {QUICK_KINDS.map((kind) => {
            const look = BOOKING_LOOK[kind];
            return (
              <li key={kind}>
                <button
                  type="button"
                  onClick={() => actions.add(kind)}
                  aria-label={`Add a booking: ${bookingKind(kind).label}`}
                  className="inline-flex h-9 items-center gap-2 rounded-full border bg-background px-3 text-sm font-medium transition-colors outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <look.icon className="size-4 text-muted-foreground" aria-hidden="true" />
                  {bookingKind(kind).label}
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => actions.add("other")}
              className="inline-flex h-9 items-center gap-2 rounded-full border border-dashed px-3 text-sm text-muted-foreground transition-colors outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <Plus className="size-4" aria-hidden="true" />
              Something else
            </button>
          </li>
        </ul>
      </section>

      {bookingsByDay(bookings).map(({ day, bookings: onDay }) => {
        const label = dayLabel(trip, day);
        const headingId = `bookings-${day}`;
        return (
          <section key={day} aria-labelledby={headingId} className="space-y-2">
            <h3 id={headingId} className="flex items-baseline gap-2 font-semibold tracking-tight">
              {formatDayHeading(day)}
              {label ? (
                <span className="text-xs font-medium text-muted-foreground">{label}</span>
              ) : null}
            </h3>
            <ul className="space-y-3">
              {onDay.map((booking) => (
                <BookingCard key={booking.id} booking={booking} actions={actions} />
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

function BookingCard({ booking, actions }: { booking: TripBooking; actions: BookingActions }) {
  const look = BOOKING_LOOK[booking.kind];
  const info = bookingKind(booking.kind);
  const end = endText(booking);
  const more: MenuItem[] = [
    { id: "edit", label: "Edit", icon: Pencil, onSelect: () => actions.edit(booking) },
    {
      id: "delete",
      label: "Delete",
      icon: Trash2,
      destructive: true,
      onSelect: () => actions.remove(booking),
    },
  ];
  return (
    <li className="flex gap-4 rounded-2xl border bg-card p-4 shadow-elevation-1">
      <IconChip icon={look.icon} tone={look.tone} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <p className="min-w-0 font-medium text-balance">{booking.title}</p>
          <span className="text-xs text-muted-foreground">
            {info.label}
            {booking.provider ? ` · ${booking.provider}` : ""}
          </span>
        </div>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-sm text-muted-foreground">
          {booking.start_time ? (
            <span>
              {info.start} <span className="text-foreground">{formatTime(booking.start_time)}</span>
            </span>
          ) : null}
          {end ? <span>{end}</span> : null}
          {booking.location ? (
            <span className="inline-flex min-w-0 items-center gap-1">
              <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
              <span className="truncate">{booking.location}</span>
            </span>
          ) : null}
        </p>
        {booking.reference || booking.document_id ? (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {booking.reference ? (
              <span className="inline-flex items-center gap-1.5 rounded-md bg-muted px-2 py-0.5 text-xs">
                <span className="text-muted-foreground">Confirmation</span>
                <span className="font-mono font-medium tracking-wide select-all">
                  {booking.reference}
                </span>
              </span>
            ) : null}
            {booking.document_id ? (
              <Link
                href={`/documents?document=${encodeURIComponent(booking.document_id)}`}
                className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <FileText className="size-3.5" aria-hidden="true" />
                Open the ticket
                <span className="sr-only"> for {booking.title}</span>
              </Link>
            ) : null}
          </div>
        ) : null}
        {booking.note ? (
          <p className="text-sm whitespace-pre-line text-muted-foreground">{booking.note}</p>
        ) : null}
      </div>
      <Menu
        aria-label={`More for ${booking.title}`}
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        items={more}
      >
        <MoreHorizontal aria-hidden="true" />
      </Menu>
    </li>
  );
}
