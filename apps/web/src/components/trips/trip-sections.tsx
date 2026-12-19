"use client";

import type { Trip, TripBooking, TripDestination, TripItineraryItem } from "@orbit/contracts";
import {
  ArrowDown,
  ArrowRight,
  ArrowUp,
  CalendarDays,
  CalendarRange,
  Luggage,
  MapPin,
  MoreHorizontal,
  NotebookPen,
  Pencil,
  Plus,
  Route,
  Ticket,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import Link from "next/link";
import { type FormEvent, type ReactNode, useState } from "react";

import { CountryFlag } from "@/components/places/country-flag";
import { WorldMap } from "@/components/places/world-map";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Input } from "@/components/ui/input";
import { Menu } from "@/components/ui/menu";
import { formatMoney } from "@/lib/finance";
import { countryName, STATUS_LABELS } from "@/lib/places";
import {
  bookingKind,
  formatDayHeading,
  formatTime,
  itemTimeText,
  type ItineraryPlan,
  nextBooking,
  packedShare,
  TITLE_MAX_LENGTH,
  tripsHref,
} from "@/lib/trips";
import { cn } from "@/utils/common";

import { BOOKING_LOOK } from "./trip-bookings";
import { ProgressRing } from "./trip-parts";

export type DestinationActions = {
  add: () => void;
  move: (destination: TripDestination, offset: -1 | 1) => void;
  remove: (destination: TripDestination) => void;
};

export type ItemActions = {
  /** Open the full form for a new item on this day. */
  add: (day: string) => void;
  /** Add an untimed item by its title alone. Throws to keep the text for another try. */
  quickAdd: (day: string, title: string) => Promise<void>;
  edit: (item: TripItineraryItem) => void;
  remove: (item: TripItineraryItem) => void;
};

function CardHeader({
  id,
  title,
  icon,
  tone,
  action,
}: {
  id: string;
  title: string;
  icon: typeof Route;
  tone: "brand" | "teal" | "violet" | "amber" | "blue";
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5">
        <IconChip icon={icon} tone={tone} />
        <h3 id={id} className="truncate font-semibold tracking-tight">
          {title}
        </h3>
      </div>
      {action}
    </div>
  );
}

// Overview

export function OverviewView({
  trip,
  plan,
  bookings,
  today,
  related,
  actions,
  ai,
  mapStyleUrl,
}: {
  trip: Trip;
  /** The itinerary, or `null` while it loads. */
  plan: ItineraryPlan | null;
  /** The bookings, or `null` while they load. */
  bookings: readonly TripBooking[] | null;
  today: string;
  /** Tasks, notes, and documents linked to the trip. */
  related: ReactNode;
  actions: DestinationActions;
  /** The AI trip check, when AI is ready for trips. */
  ai?: ReactNode;
  /** The online map style, or `null` for the offline map. */
  mapStyleUrl: string | null;
}) {
  return (
    <div className="grid items-start gap-6 @4xl/trip:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid min-w-0 gap-6">
        <RouteCard trip={trip} actions={actions} mapStyleUrl={mapStyleUrl} />
        {related}
      </div>
      <div className="grid gap-6">
        {ai}
        <BookingsCard trip={trip} bookings={bookings} today={today} />
        <PackingCard trip={trip} />
        <BudgetCard trip={trip} />
        <PlanCard trip={trip} plan={plan} />
        {trip.note ? (
          <section
            aria-labelledby="trip-note"
            className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1"
          >
            <CardHeader id="trip-note" title="Note" icon={NotebookPen} tone="amber" />
            <p className="text-sm whitespace-pre-line text-muted-foreground">{trip.note}</p>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** The destinations as a vertical route: numbered stops joined by a line. */
function RouteCard({
  trip,
  actions,
  mapStyleUrl,
}: {
  trip: Trip;
  actions: DestinationActions;
  mapStyleUrl: string | null;
}) {
  const { destinations } = trip;
  const mapped = destinations.filter((destination) => destination.location !== null).length;
  return (
    <section
      aria-labelledby="trip-destinations"
      className="space-y-4 rounded-2xl border bg-card p-4 shadow-elevation-1 @3xl/trip:p-5"
    >
      <CardHeader
        id="trip-destinations"
        title="Destinations"
        icon={Route}
        tone="brand"
        action={
          <Button variant="soft" size="sm" onClick={actions.add}>
            <Plus aria-hidden="true" />
            Add destination
          </Button>
        }
      />
      {mapped > 0 ? (
        <WorldMap
          places={destinations}
          styleUrl={mapStyleUrl}
          route
          label={`Map of the route: ${destinations.map((destination) => destination.name).join(", then ")}`}
          className="aspect-[16/9] w-full"
        />
      ) : null}
      {destinations.length === 0 ? (
        <button
          type="button"
          onClick={actions.add}
          className="flex w-full flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground outline-none hover:border-brand/40 hover:bg-brand-subtle/30 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <MapPin className="size-5" aria-hidden="true" />
          Add the places this trip goes to. They come from Places, so they show up on your map.
        </button>
      ) : (
        <ol className="relative">
          {destinations.map((destination, index) => {
            const last = index === destinations.length - 1;
            return (
              <li key={destination.id} className="group relative flex gap-3 pb-4 last:pb-0">
                {/* The line to the next stop. */}
                {last ? null : (
                  <span
                    aria-hidden="true"
                    className="absolute top-8 bottom-0 left-[0.9375rem] w-0.5 bg-linear-to-b from-brand/40 to-brand/10"
                  />
                )}
                <span
                  aria-hidden="true"
                  className="relative z-10 flex size-8 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground tabular-nums shadow-elevation-1"
                >
                  {index + 1}
                </span>
                <div className="flex min-w-0 flex-1 items-center gap-3 rounded-xl border bg-background/60 px-3 py-2.5 transition-colors group-hover:bg-accent/50">
                  <CountryFlag code={destination.country_code} size="lg" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm font-medium">{destination.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[destination.locality, countryName(destination.country_code)]
                        .filter(Boolean)
                        .join(", ")}
                      {" · "}
                      {STATUS_LABELS[destination.status]}
                    </span>
                  </span>
                  <span className="flex shrink-0 items-center">
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${destination.name} earlier`}
                      disabled={index === 0}
                      onClick={() => actions.move(destination, -1)}
                    >
                      <ArrowUp aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Move ${destination.name} later`}
                      disabled={last}
                      onClick={() => actions.move(destination, 1)}
                    >
                      <ArrowDown aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Remove ${destination.name} from this trip`}
                      onClick={() => actions.remove(destination)}
                    >
                      <X aria-hidden="true" />
                    </Button>
                  </span>
                </div>
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

function PackingCard({ trip }: { trip: Trip }) {
  const total = trip.packing_total;
  const packed = trip.packing_packed;
  const done = total > 0 && packed === total;
  return (
    <section
      aria-labelledby="trip-packing-summary"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1"
    >
      <CardHeader
        id="trip-packing-summary"
        title="Packing"
        icon={Luggage}
        tone="violet"
        action={<OpenLink href={tripsHref(trip.id, "packing")} label="Open packing list" />}
      />
      <div className="flex items-center gap-4">
        <ProgressRing value={packedShare(packed, total)} label="Packed" done={done} size="sm">
          <span className="text-sm font-semibold tabular-nums">
            {Math.round(packedShare(packed, total) * 100)}%
          </span>
        </ProgressRing>
        <p className="text-sm text-muted-foreground">
          {total === 0
            ? "No list yet. Start from a starter list in a tap."
            : done
              ? "Everything’s packed."
              : `${packed} of ${total} packed, ${total - packed} to go.`}
        </p>
      </div>
    </section>
  );
}

/** Spent against the budget, from the trip's own totals: in the budget's currency only. */
function BudgetCard({ trip }: { trip: Trip }) {
  const { budget, budget_currency: currency, spent } = trip;
  const share = budget && currency ? Math.max(spent, 0) / budget : 0;
  const over = budget !== null && spent > budget;
  return (
    <section
      aria-labelledby="trip-budget-summary"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1"
    >
      <CardHeader
        id="trip-budget-summary"
        title="Budget"
        icon={Wallet}
        tone="teal"
        action={<OpenLink href={tripsHref(trip.id, "budget")} label="Open the budget" />}
      />
      <div className="flex items-center gap-4">
        <ProgressRing value={share} label="Budget spent" size="sm">
          <span className="text-sm font-semibold tabular-nums">{Math.round(share * 100)}%</span>
        </ProgressRing>
        <p className={cn("text-sm", over ? "text-destructive" : "text-muted-foreground")}>
          {budget === null || currency === null
            ? trip.expense_count > 0
              ? `${trip.expense_count} ${trip.expense_count === 1 ? "expense" : "expenses"}, no budget yet.`
              : "No budget yet. Set one to see what’s left as you spend."
            : over
              ? `${formatMoney(spent - budget, currency)} over a ${formatMoney(budget, currency)} budget.`
              : `${formatMoney(spent, currency)} of ${formatMoney(budget, currency)} spent, ${formatMoney(budget - spent, currency)} left.`}
        </p>
      </div>
    </section>
  );
}

function BookingsCard({
  trip,
  bookings,
  today,
}: {
  trip: Trip;
  bookings: readonly TripBooking[] | null;
  today: string;
}) {
  const next = bookings ? nextBooking(bookings, today) : null;
  return (
    <section
      aria-labelledby="trip-bookings-summary"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1"
    >
      <CardHeader
        id="trip-bookings-summary"
        title="Bookings"
        icon={Ticket}
        tone="blue"
        action={<OpenLink href={tripsHref(trip.id, "bookings")} label="Open bookings" />}
      />
      {bookings === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : bookings.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No bookings yet. Add flights, stays, and tickets to keep their codes at hand.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {bookings.length} {bookings.length === 1 ? "booking" : "bookings"}
            {next ? ", next:" : ", all behind you."}
          </p>
          {next ? <BookingLine booking={next} /> : null}
        </>
      )}
    </section>
  );
}

/** A booking in one line: its kind's icon, day, time, and title. */
function BookingLine({ booking, withDay = true }: { booking: TripBooking; withDay?: boolean }) {
  const look = BOOKING_LOOK[booking.kind];
  return (
    <p className="flex min-w-0 items-center gap-2 text-sm">
      <look.icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className="sr-only">{bookingKind(booking.kind).label}: </span>
      {withDay ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatDayHeading(booking.starts_on)}
        </span>
      ) : null}
      {booking.start_time ? (
        <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
          {formatTime(booking.start_time)}
        </span>
      ) : null}
      <span className="truncate font-medium">{booking.title}</span>
    </p>
  );
}

function PlanCard({ trip, plan }: { trip: Trip; plan: ItineraryPlan | null }) {
  const days = plan?.days ?? [];
  const planned = days.filter((day) => day.items.length > 0).length;
  const upcoming = days.flatMap((day) => day.items).slice(0, 3);
  return (
    <section
      aria-labelledby="trip-plan-summary"
      className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1"
    >
      <CardHeader
        id="trip-plan-summary"
        title="Itinerary"
        icon={CalendarRange}
        tone="teal"
        action={<OpenLink href={tripsHref(trip.id, "itinerary")} label="Open itinerary" />}
      />
      {!trip.start_on ? (
        <p className="text-sm text-muted-foreground">Set dates to plan each day.</p>
      ) : plan === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <>
          {/* One dot per day: filled once something's planned on it. */}
          <div className="flex flex-wrap gap-1" aria-hidden="true">
            {days.map((day) => (
              <span
                key={day.day}
                className={cn(
                  "h-2 w-5 rounded-full",
                  day.items.length > 0 ? "bg-event-teal" : "bg-foreground/10",
                )}
              />
            ))}
          </div>
          <p className="text-sm text-muted-foreground">
            {planned} of {days.length} {days.length === 1 ? "day" : "days"} planned
          </p>
          {upcoming.length > 0 ? (
            <ul className="space-y-1.5 text-sm">
              {upcoming.map((item) => (
                <li key={item.id} className="flex min-w-0 items-center gap-2">
                  <span className="w-16 shrink-0 text-xs text-muted-foreground tabular-nums">
                    {formatDayHeading(item.day).split(",")[0]}
                  </span>
                  <span className="truncate">{item.title}</span>
                </li>
              ))}
            </ul>
          ) : null}
        </>
      )}
    </section>
  );
}

function OpenLink({ href, label }: { href: string; label: string }) {
  return (
    <Link
      href={href}
      aria-label={label}
      className="inline-flex shrink-0 items-center gap-1 rounded-md text-xs font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
    >
      Open
      <ArrowRight className="size-3.5" aria-hidden="true" />
    </Link>
  );
}

// Itinerary

export function ItineraryView({
  trip,
  plan,
  bookings,
  today,
  actions,
  onEditTrip,
}: {
  trip: Trip;
  plan: ItineraryPlan;
  /** The trip's bookings by the day they start; shown on their days, changed in Bookings. */
  bookings: ReadonlyMap<string, readonly TripBooking[]>;
  today: string;
  actions: ItemActions;
  onEditTrip: () => void;
}) {
  if (!trip.start_on) {
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed px-4 py-12 text-center text-sm text-muted-foreground">
        <CalendarDays className="size-6" aria-hidden="true" />
        <p>Set the trip’s dates to plan it day by day.</p>
        <Button variant="soft" size="sm" onClick={onEditTrip}>
          <CalendarDays aria-hidden="true" />
          Set dates
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      {/* Jump to a day; each chip shows whether anything's planned. */}
      <nav aria-label="Days" className="-mx-1 scrollbar-none overflow-x-auto px-1">
        <ol className="flex gap-1.5">
          {plan.days.map((entry) => (
            <li key={entry.day}>
              <a
                href={`#day-${entry.day}`}
                className={cn(
                  "flex w-14 shrink-0 flex-col items-center gap-1 rounded-xl border bg-card py-2 text-xs outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring",
                  entry.day === today && "border-brand/50 bg-brand-subtle text-brand",
                )}
              >
                <span className="font-semibold tabular-nums">D{entry.number}</span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-1.5 rounded-full",
                    entry.items.length > 0 ? "bg-event-teal" : "bg-foreground/15",
                  )}
                />
                <span className="sr-only">
                  {formatDayHeading(entry.day)}, {entry.items.length} planned
                </span>
              </a>
            </li>
          ))}
        </ol>
      </nav>
      <ol className="space-y-4">
        {plan.days.map((entry) => (
          <li key={entry.day} id={`day-${entry.day}`} className="scroll-mt-6">
            <section
              aria-labelledby={`day-heading-${entry.day}`}
              className={cn(
                "overflow-hidden rounded-2xl border bg-card shadow-elevation-1",
                entry.day === today && "border-brand/40 ring-1 ring-brand/20",
              )}
            >
              <div className="flex items-center gap-3 border-b px-4 py-3">
                <span
                  aria-hidden="true"
                  className="flex size-10 shrink-0 flex-col items-center justify-center rounded-xl bg-brand-subtle text-brand"
                >
                  <span className="text-[0.625rem] leading-none font-medium uppercase">Day</span>
                  <span className="text-base leading-tight font-semibold tabular-nums">
                    {entry.number}
                  </span>
                </span>
                <h3
                  id={`day-heading-${entry.day}`}
                  className="min-w-0 flex-1 text-sm font-semibold"
                >
                  <span className="sr-only">Day {entry.number}, </span>
                  {formatDayHeading(entry.day)}
                  {entry.day === today ? (
                    <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-[0.6875rem] font-medium text-brand-foreground">
                      Today
                    </span>
                  ) : null}
                </h3>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Add to day ${entry.number}`}
                  onClick={() => actions.add(entry.day)}
                >
                  <Plus aria-hidden="true" />
                  Details
                </Button>
              </div>
              {bookings.get(entry.day)?.length ? (
                <ul aria-label="Bookings" className="space-y-1 border-b bg-muted/30 px-4 py-2.5">
                  {bookings.get(entry.day)?.map((booking) => (
                    <li key={booking.id}>
                      <BookingLine booking={booking} withDay={false} />
                    </li>
                  ))}
                </ul>
              ) : null}
              {entry.items.length > 0 ? (
                <ItemTimeline items={entry.items} actions={actions} />
              ) : null}
              <QuickAdd
                label={`Quick add to day ${entry.number}`}
                onAdd={(title) => actions.quickAdd(entry.day, title)}
              />
            </section>
          </li>
        ))}
      </ol>
      {plan.outside.length > 0 ? (
        <section
          aria-labelledby="itinerary-outside"
          className="rounded-2xl border border-dashed bg-card/60"
        >
          <div className="border-b px-4 py-2.5">
            <h3 id="itinerary-outside" className="text-sm font-semibold">
              Outside the trip’s dates
            </h3>
            <p className="text-xs text-muted-foreground">
              Planned before the dates changed. Move them to a day, or delete them.
            </p>
          </div>
          <ItemTimeline items={plan.outside} actions={actions} showDay />
        </section>
      ) : null}
    </div>
  );
}

/** A day's plans on a thin vertical line, times on the left. */
function ItemTimeline({
  items,
  actions,
  showDay = false,
}: {
  items: readonly TripItineraryItem[];
  actions: ItemActions;
  showDay?: boolean;
}) {
  return (
    <ul className="relative px-4 py-2">
      <span
        aria-hidden="true"
        className="absolute top-4 bottom-4 left-[7.25rem] w-px bg-border max-sm:hidden"
      />
      {items.map((item) => {
        const time = itemTimeText(item);
        return (
          <li key={item.id} className="group relative flex items-start gap-3 py-2">
            <span className="w-24 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
              {showDay ? formatDayHeading(item.day) : time || "Any time"}
            </span>
            <span
              aria-hidden="true"
              className={cn(
                "relative z-10 mt-1.5 size-2.5 shrink-0 rounded-full ring-4 ring-card max-sm:hidden",
                item.start_time ? "bg-brand" : "bg-foreground/25",
              )}
            />
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-medium">{item.title}</span>
              {item.location ? (
                <span className="mt-0.5 flex items-center gap-1 text-xs text-muted-foreground">
                  <MapPin className="size-3 shrink-0" aria-hidden="true" />
                  <span className="truncate">{item.location}</span>
                </span>
              ) : null}
              {item.note ? (
                <span className="mt-1 block text-xs whitespace-pre-line text-muted-foreground">
                  {item.note}
                </span>
              ) : null}
            </span>
            <Menu
              aria-label={`More for ${item.title}`}
              variant="ghost"
              size="icon"
              chevron={false}
              align="end"
              items={[
                { id: "edit", label: "Edit", icon: Pencil, onSelect: () => actions.edit(item) },
                {
                  id: "delete",
                  label: "Delete",
                  icon: Trash2,
                  destructive: true,
                  onSelect: () => actions.remove(item),
                },
              ]}
            >
              <MoreHorizontal aria-hidden="true" />
            </Menu>
          </li>
        );
      })}
    </ul>
  );
}

/** A one-line add: type and press Enter. The text stays if saving fails. */
export function QuickAdd({
  label,
  placeholder = "Add a plan and press Enter",
  maxLength = TITLE_MAX_LENGTH,
  onAdd,
  className,
}: {
  label: string;
  placeholder?: string;
  maxLength?: number;
  onAdd: (text: string) => Promise<void>;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = text.trim();
    if (!value || busy) return;
    setBusy(true);
    try {
      await onAdd(value);
      setText("");
    } catch {
      // The caller reports the error; keep the text to try again.
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className={cn("px-4 pb-3", className)}>
      <div className="flex items-center gap-2 rounded-xl border border-dashed bg-background/50 px-3 focus-within:border-brand/50 focus-within:bg-card focus-within:ring-2 focus-within:ring-ring/40">
        <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <Input
          aria-label={label}
          value={text}
          maxLength={maxLength}
          disabled={busy}
          placeholder={placeholder}
          onChange={(event) => setText(event.target.value)}
          className="h-9 border-0 bg-transparent px-0 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
      </div>
    </form>
  );
}
