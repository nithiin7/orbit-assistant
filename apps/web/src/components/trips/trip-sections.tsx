"use client";

import type { Trip, TripDestination, TripItineraryItem } from "@orbit/contracts";
import {
  ArrowDown,
  ArrowUp,
  CalendarDays,
  Clock,
  MapPin,
  MoreHorizontal,
  Pencil,
  Plus,
  Trash2,
  X,
} from "lucide-react";

import { CountryFlag } from "@/components/places/country-flag";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { countryName, STATUS_LABELS } from "@/lib/places";
import {
  countdownText,
  formatDayHeading,
  formatTripDates,
  itemTimeText,
  type ItineraryPlan,
  tripLength,
} from "@/lib/trips";
import { cn } from "@/utils/common";

export type DestinationActions = {
  add: () => void;
  move: (destination: TripDestination, offset: -1 | 1) => void;
  remove: (destination: TripDestination) => void;
};

export type ItemActions = {
  add: (day: string) => void;
  edit: (item: TripItineraryItem) => void;
  remove: (item: TripItineraryItem) => void;
};

// Overview

export function OverviewView({
  trip,
  today,
  planned,
  actions,
}: {
  trip: Trip;
  today: string;
  /** How many itinerary items there are, or `null` while loading. */
  planned: number | null;
  actions: DestinationActions;
}) {
  const length = tripLength(trip);
  const stats = [
    { label: "When", value: formatTripDates(trip), icon: CalendarDays },
    {
      label: "Length",
      value: length === null ? "—" : `${length} ${length === 1 ? "day" : "days"}`,
      icon: Clock,
    },
    {
      label: "Planned",
      value: planned === null ? "…" : `${planned} ${planned === 1 ? "item" : "items"}`,
      icon: MapPin,
    },
  ];
  return (
    <div className="space-y-6">
      <section
        aria-label="Trip summary"
        className="rounded-2xl border bg-linear-to-br from-brand-subtle/80 via-card to-card p-5 shadow-elevation-1"
      >
        <p className="text-xs font-semibold tracking-wider text-brand uppercase">
          {countdownText(trip, today)}
        </p>
        <dl className="mt-3 grid gap-4 @3xl/trip:grid-cols-3">
          {stats.map(({ label, value, icon: Icon }) => (
            <div key={label} className="flex items-start gap-2.5">
              <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <div className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="truncate text-sm font-medium">{value}</dd>
              </div>
            </div>
          ))}
        </dl>
        {trip.note ? (
          <p className="mt-4 text-sm whitespace-pre-line text-muted-foreground">{trip.note}</p>
        ) : null}
      </section>
      <DestinationList trip={trip} actions={actions} />
    </div>
  );
}

function DestinationList({ trip, actions }: { trip: Trip; actions: DestinationActions }) {
  const { destinations } = trip;
  return (
    <section aria-labelledby="trip-destinations" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 id="trip-destinations" className="font-semibold tracking-tight">
          Destinations
        </h3>
        <Button variant="soft" size="sm" onClick={actions.add}>
          <Plus aria-hidden="true" />
          Add destination
        </Button>
      </div>
      {destinations.length === 0 ? (
        <p className="rounded-2xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Add the places this trip goes to. They come from Places, so they show up on your map.
        </p>
      ) : (
        <ol className="divide-y overflow-hidden rounded-2xl border bg-card shadow-elevation-1">
          {destinations.map((destination, index) => (
            <li key={destination.id} className="flex items-center gap-3 px-4 py-3">
              <span
                aria-hidden="true"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-brand-subtle text-xs font-semibold text-brand tabular-nums"
              >
                {index + 1}
              </span>
              <CountryFlag code={destination.country_code} />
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
                  disabled={index === destinations.length - 1}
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
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

// Itinerary

export function ItineraryView({
  trip,
  plan,
  today,
  actions,
  onEditTrip,
}: {
  trip: Trip;
  plan: ItineraryPlan;
  today: string;
  actions: ItemActions;
  onEditTrip: () => void;
}) {
  if (!trip.start_on) {
    return (
      <div className="space-y-3 rounded-2xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
        <p>Set the trip’s dates to plan it day by day.</p>
        <Button variant="soft" size="sm" onClick={onEditTrip}>
          <CalendarDays aria-hidden="true" />
          Set dates
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ol className="space-y-4">
        {plan.days.map((entry) => (
          <li key={entry.day}>
            <section
              aria-labelledby={`day-${entry.day}`}
              className={cn(
                "rounded-2xl border bg-card shadow-elevation-1",
                entry.day === today && "border-brand/40",
              )}
            >
              <div className="flex items-center justify-between gap-2 border-b px-4 py-2.5">
                <h3 id={`day-${entry.day}`} className="text-sm font-semibold">
                  <span className="text-brand">Day {entry.number}</span>
                  <span className="font-normal text-muted-foreground">
                    {" · "}
                    {formatDayHeading(entry.day)}
                    {entry.day === today ? " · Today" : ""}
                  </span>
                </h3>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={`Add to day ${entry.number}`}
                  onClick={() => actions.add(entry.day)}
                >
                  <Plus aria-hidden="true" />
                  Add
                </Button>
              </div>
              {entry.items.length === 0 ? (
                <p className="px-4 py-3 text-sm text-muted-foreground">Nothing planned yet.</p>
              ) : (
                <ItemList items={entry.items} actions={actions} />
              )}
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
          <ItemList items={plan.outside} actions={actions} showDay />
        </section>
      ) : null}
    </div>
  );
}

function ItemList({
  items,
  actions,
  showDay = false,
}: {
  items: readonly TripItineraryItem[];
  actions: ItemActions;
  showDay?: boolean;
}) {
  return (
    <ul className="divide-y">
      {items.map((item) => {
        const time = itemTimeText(item);
        return (
          <li key={item.id} className="flex items-start gap-3 px-4 py-3">
            <span className="w-28 shrink-0 pt-0.5 text-xs text-muted-foreground tabular-nums">
              {showDay ? formatDayHeading(item.day) : time || "Any time"}
            </span>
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
