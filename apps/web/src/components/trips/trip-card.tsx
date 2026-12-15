import type { Trip } from "@orbit/contracts";
import { CalendarDays, Luggage, MapPin, Plane } from "lucide-react";
import Link from "next/link";

import { CountryFlag } from "@/components/places/country-flag";
import {
  countdownText,
  formatTripDates,
  tripCountries,
  tripPhase,
  tripsHref,
  tripTone,
} from "@/lib/trips";
import { cn } from "@/utils/common";

import { TONE_STYLES } from "./trip-parts";

/** A trip in the list: a coloured cover with its flags and countdown, then the details. */
export function TripCard({ trip, today }: { trip: Trip; today: string }) {
  const phase = tripPhase(trip, today);
  const tone = TONE_STYLES[tripTone(trip.id)];
  const countries = tripCountries(trip);
  const stops = trip.destinations.map((destination) => destination.name).join(" → ");
  return (
    <Link
      href={tripsHref(trip.id)}
      className={cn(
        "group flex w-full flex-col overflow-hidden rounded-2xl border bg-card shadow-elevation-1 transition-[transform,box-shadow] duration-200 outline-none hover:-translate-y-0.5 hover:shadow-elevation-2 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0",
        phase === "past" && "opacity-85",
      )}
    >
      <div className={cn("relative h-24 overflow-hidden bg-linear-to-br", tone.cover)}>
        <Plane
          aria-hidden="true"
          className={cn(
            "absolute -right-3 -bottom-5 size-28 -rotate-12 opacity-15 transition-transform duration-500 group-hover:translate-x-1 group-hover:-translate-y-1 motion-reduce:transition-none",
            tone.accent,
          )}
        />
        <div className="absolute top-3 left-4 flex gap-1.5" aria-hidden="true">
          {countries.slice(0, 4).map((code) => (
            <CountryFlag key={code} code={code} size="lg" className="shadow-elevation-1" />
          ))}
        </div>
        <span
          className={cn(
            "absolute top-3 right-3 rounded-full px-2.5 py-1 text-xs font-semibold shadow-elevation-1 backdrop-blur-sm",
            phase === "ongoing" ? "bg-success text-white" : "bg-card/85 text-foreground",
          )}
        >
          {countdownText(trip, today)}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-2 p-4">
        <p className="truncate text-base font-semibold tracking-tight">{trip.name}</p>
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
          {formatTripDates(trip)}
        </p>
        <p className="flex min-w-0 items-center gap-1.5 text-sm text-muted-foreground">
          <MapPin className="size-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{stops || "No destinations yet"}</span>
        </p>
        {trip.packing_total > 0 ? (
          <p className="mt-auto flex items-center gap-1.5 pt-1 text-xs text-muted-foreground">
            <Luggage className="size-3.5 shrink-0" aria-hidden="true" />
            {trip.packing_packed} of {trip.packing_total} packed
          </p>
        ) : null}
      </div>
    </Link>
  );
}
