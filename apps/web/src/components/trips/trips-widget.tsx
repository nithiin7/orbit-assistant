"use client";

import type { Trip } from "@orbit/contracts";
import { ArrowRight, CalendarDays, Plane, Plus } from "lucide-react";
import Link from "next/link";

import { WIDGET_CARD_CLASS } from "@/components/dashboard/widget-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspaceId } from "@/hooks/use-calendar";
import { useTrips } from "@/hooks/use-trips";
import {
  countdownText,
  formatTripDates,
  groupTrips,
  tripPhase,
  tripsHref,
  tripTone,
} from "@/lib/trips";
import { cn } from "@/utils/common";
import { localDateString } from "@/utils/dates";

import { Meter, RouteStrip, TONE_STYLES } from "./trip-parts";

/** The dashboard's trips: the one under way or next, with its countdown and packing, and the
 * ones after it. */
export function TripsWidget() {
  const workspaceId = useActiveWorkspaceId();
  return (
    <section aria-labelledby="trips-widget-heading" className="h-full">
      <Card className={cn("h-full", WIDGET_CARD_CLASS)}>
        <div className="flex items-center justify-between gap-3 px-5 pt-4">
          <h2
            id="trips-widget-heading"
            className="flex items-center gap-2.5 text-base font-semibold"
          >
            <IconChip icon={Plane} tone="blue" />
            Trips
          </h2>
          <Link href={tripsHref()} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Open trips
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        {workspaceId === null ? (
          <WidgetSkeleton />
        ) : (
          <WidgetBody key={workspaceId} workspaceId={workspaceId} />
        )}
      </Card>
    </section>
  );
}

function WidgetBody({ workspaceId }: { workspaceId: string }) {
  const { trips, reload } = useTrips(workspaceId);
  const today = localDateString();

  if (trips.status === "loading") return <WidgetSkeleton />;
  if (trips.status === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm text-muted-foreground">{trips.message}</p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  }
  const [next, ...after] = groupTrips(trips.data, today).ahead;
  if (!next) {
    return (
      <div className="flex flex-col items-start gap-3 p-5">
        <p className="text-sm text-muted-foreground">
          Nothing planned yet. Give one of your ideas some dates, or plan something new.
        </p>
        <Link href={tripsHref()} className={buttonVariants({ variant: "soft", size: "sm" })}>
          <Plus aria-hidden="true" />
          Plan a trip
        </Link>
      </div>
    );
  }
  return (
    <div className="space-y-4 p-5">
      <NextTrip trip={next} today={today} />
      {after.length > 0 ? (
        <ul aria-label="After that" className="space-y-1.5">
          {after.slice(0, 2).map((trip) => (
            <li key={trip.id}>
              <Link
                href={tripsHref(trip.id)}
                className="flex items-center gap-3 rounded-lg px-2 py-1.5 text-sm outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    TONE_STYLES[tripTone(trip.id)].solid,
                  )}
                />
                <span className="min-w-0 flex-1 truncate font-medium">{trip.name}</span>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {countdownText(trip, today)}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function NextTrip({ trip, today }: { trip: Trip; today: string }) {
  const tone = TONE_STYLES[tripTone(trip.id)];
  return (
    <Link
      href={tripsHref(trip.id)}
      className={cn(
        "block space-y-3 rounded-2xl border bg-linear-to-br p-4 outline-none hover:border-foreground/15 focus-visible:ring-2 focus-visible:ring-ring",
        tone.cover,
      )}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <p className="text-xs font-semibold tracking-wider text-brand uppercase">
            {tripPhase(trip, today) === "ongoing" ? "You’re travelling" : "Next up"}
          </p>
          <p className="truncate text-lg font-semibold tracking-tight">{trip.name}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <CalendarDays className="size-3.5 shrink-0" aria-hidden="true" />
            {formatTripDates(trip)}
          </p>
        </div>
        <span className="shrink-0 rounded-full bg-card/80 px-2.5 py-1 text-xs font-medium tabular-nums">
          {countdownText(trip, today)}
        </span>
      </div>
      <RouteStrip destinations={trip.destinations} max={3} />
      {trip.packing_total > 0 ? (
        <Meter
          label="Packed"
          value={trip.packing_packed}
          total={trip.packing_total}
          text={`${trip.packing_packed} of ${trip.packing_total}`}
        />
      ) : null}
    </Link>
  );
}

function WidgetSkeleton() {
  return (
    <div className="space-y-4 p-5">
      <span className="sr-only">Loading your trips…</span>
      <Skeleton className="h-32 rounded-2xl" />
      <Skeleton className="h-4 w-2/3" />
    </div>
  );
}
