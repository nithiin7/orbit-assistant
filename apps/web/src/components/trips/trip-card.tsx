import type { Trip } from "@orbit/contracts";
import { CalendarDays, ChevronRight, MapPin } from "lucide-react";
import Link from "next/link";

import { CountryFlag } from "@/components/places/country-flag";
import { countdownText, formatTripDates, tripCountries, tripPhase, tripsHref } from "@/lib/trips";
import { cn } from "@/utils/common";

/** A trip in the list: name, dates, how far away it is, and the flags of where it goes. */
export function TripCard({ trip, today }: { trip: Trip; today: string }) {
  const phase = tripPhase(trip, today);
  const countries = tripCountries(trip);
  const stops = trip.destinations.map((destination) => destination.name).join(" → ");
  return (
    <Link
      href={tripsHref(trip.id)}
      className={cn(
        "group flex w-full flex-col gap-3 rounded-2xl border bg-card p-4 shadow-elevation-1 transition-colors outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring",
        phase === "past" && "opacity-80",
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-semibold tracking-tight">{trip.name}</p>
          <p className="mt-0.5 flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
            {formatTripDates(trip)}
          </p>
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full px-2.5 py-1 text-xs font-medium",
            phase === "ongoing" && "bg-success/10 text-success",
            phase === "upcoming" && "bg-brand-subtle text-brand",
            (phase === "idea" || phase === "past") && "bg-muted text-muted-foreground",
          )}
        >
          {countdownText(trip, today)}
        </span>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        {countries.length > 0 ? (
          <span className="flex shrink-0 gap-1" aria-hidden="true">
            {countries.slice(0, 4).map((code) => (
              <CountryFlag key={code} code={code} size="sm" />
            ))}
          </span>
        ) : (
          <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
        )}
        <span className="min-w-0 flex-1 truncate">{stops || "No destinations yet"}</span>
        <ChevronRight
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
          aria-hidden="true"
        />
      </div>
    </Link>
  );
}
