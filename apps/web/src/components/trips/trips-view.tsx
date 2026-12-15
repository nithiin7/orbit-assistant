"use client";

import type { Trip } from "@orbit/contracts";
import {
  ArrowRight,
  CalendarDays,
  ChevronRight,
  Earth,
  Lightbulb,
  Plane,
  Plus,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button, buttonVariants } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useTripMutations, useTrips } from "@/hooks/use-trips";
import {
  countdownText,
  formatTripDates,
  groupTrips,
  newTripValues,
  nextTrip,
  travelStats,
  tripLength,
  tripPhase,
  tripRequestOf,
  tripsHref,
  tripTone,
  type TripValues,
} from "@/lib/trips";
import { useWorkspaces } from "@/providers/workspace";
import { cn } from "@/utils/common";
import { daysBetween, localDateString } from "@/utils/dates";

import { TripCard } from "./trip-card";
import { TripDialog } from "./trip-dialogs";
import { LoadError, Meter, RouteStrip, TONE_STYLES } from "./trip-parts";

const DESCRIPTION = "Plan where you’re going, day by day.";

/** The Trips page for the active workspace. Remounts (and resets) when the workspace changes. */
export function TripsPanel() {
  const { state, refresh } = useWorkspaces();
  if (state.status === "error") {
    return (
      <Shell>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") {
    return (
      <Shell actions={<Skeleton aria-hidden="true" className="h-9 w-28" />}>
        <TripsSkeleton />
      </Shell>
    );
  }
  return <TripsPage key={state.active.id} workspaceId={state.active.id} />;
}

function TripsPage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const { trips, reload } = useTrips(workspaceId);
  const mutations = useTripMutations(workspaceId);
  const [adding, setAdding] = useState(false);
  const today = localDateString();

  async function add(values: TripValues) {
    const trip = await mutations.add.mutateAsync(tripRequestOf(values));
    router.push(tripsHref(trip.id));
  }

  const addAction = (
    <Button onClick={() => setAdding(true)}>
      <Plus aria-hidden="true" />
      Plan a trip
    </Button>
  );

  let content: ReactNode;
  if (trips.status === "loading") content = <TripsSkeleton />;
  else if (trips.status === "error") {
    content = <LoadError message={trips.message} onRetry={() => void reload()} />;
  } else if (trips.data.length === 0) {
    content = (
      <EmptyState
        icon={Plane}
        title="Plan your first trip"
        description="Give it a name and, when you know them, dates. Add destinations from your places, plan each day, and pack."
      >
        {addAction}
      </EmptyState>
    );
  } else {
    const groups = groupTrips(trips.data, today);
    const spotlight = nextTrip(trips.data, today);
    const comingUp = groups.ahead.filter((trip) => trip.id !== spotlight?.id);
    content = (
      // On wide pages, ideas, past trips, and stats sit in a column beside the main list.
      <div className="grid items-start gap-8 @5xl/trips:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="min-w-0 space-y-8">
          {spotlight ? (
            <Spotlight trip={spotlight} today={today} />
          ) : (
            <NothingAhead onPlan={() => setAdding(true)} />
          )}
          {comingUp.length > 0 ? (
            <section aria-labelledby="trips-ahead" className="space-y-3">
              <h2 id="trips-ahead" className="text-lg font-semibold tracking-tight">
                Coming up
              </h2>
              <ul className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
                {comingUp.map((trip) => (
                  <li key={trip.id} className="flex">
                    <TripCard trip={trip} today={today} />
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
        </div>
        <aside className="min-w-0 space-y-6 @5xl/trips:sticky @5xl/trips:top-6">
          <StatsCard trips={trips.data} today={today} />
          <CompactList
            id="trips-ideas"
            title="Ideas"
            icon={Lightbulb}
            trips={groups.ideas}
            today={today}
            empty="Trips without dates wait here until you pick them."
          />
          <CompactList
            id="trips-past"
            title="Past trips"
            icon={CalendarDays}
            trips={groups.past}
            today={today}
          />
        </aside>
      </div>
    );
  }

  return (
    <Shell actions={addAction}>
      {content}
      {adding ? (
        <TripDialog
          title="Plan a trip"
          initial={newTripValues()}
          onSave={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </Shell>
  );
}

function Shell({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Trips" description={DESCRIPTION} actions={actions} />
      <div className="@container/trips animate-page-in">{children}</div>
    </div>
  );
}

/** The trip happening now or next, large: countdown, route, and how ready it is. */
function Spotlight({ trip, today }: { trip: Trip; today: string }) {
  const tone = TONE_STYLES[tripTone(trip.id)];
  const phase = tripPhase(trip, today);
  const length = tripLength(trip) ?? 0;
  const daysAway = trip.start_on ? daysBetween(today, trip.start_on) : 0;
  return (
    <section
      aria-label="Next trip"
      className={cn(
        "relative overflow-hidden rounded-3xl border bg-linear-to-br p-6 shadow-elevation-2 @3xl/trips:p-8",
        tone.cover,
      )}
    >
      <Plane
        aria-hidden="true"
        className={cn("absolute -top-8 -right-8 size-56 -rotate-12 opacity-[0.08]", tone.accent)}
      />
      <div className="relative grid gap-6 @3xl/trips:grid-cols-[minmax(0,1fr)_auto] @3xl/trips:items-end">
        <div className="min-w-0 space-y-3">
          <p className="text-xs font-semibold tracking-wider text-brand uppercase">
            {phase === "ongoing" ? "You’re travelling" : "Next up"}
          </p>
          <h2 className="text-2xl font-semibold tracking-tight text-balance @3xl/trips:text-4xl">
            {trip.name}
          </h2>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
            {formatTripDates(trip)}
            {length > 0 ? ` · ${length} ${length === 1 ? "day" : "days"}` : ""}
          </p>
          <RouteStrip destinations={trip.destinations} />
        </div>
        {/* The big number: days to go, or which day of the trip it is. */}
        <div className="flex items-baseline gap-2 @3xl/trips:flex-col @3xl/trips:items-end @3xl/trips:gap-0">
          <span className="text-5xl leading-none font-semibold tracking-tight tabular-nums @3xl/trips:text-7xl">
            {phase === "ongoing" ? daysBetween(trip.start_on ?? today, today) + 1 : daysAway}
          </span>
          <span className="text-sm text-muted-foreground">
            {phase === "ongoing" ? `day of ${length}` : daysAway === 1 ? "day to go" : "days to go"}
          </span>
        </div>
      </div>
      <div className="relative mt-6 grid gap-4 rounded-2xl border bg-card/80 p-4 backdrop-blur-sm @2xl/trips:grid-cols-3">
        <Meter
          label="Itinerary"
          value={trip.itinerary_count}
          total={Math.max(trip.itinerary_count, length)}
          text={`${trip.itinerary_count} ${trip.itinerary_count === 1 ? "plan" : "plans"}`}
        />
        <Meter
          label="Packed"
          value={trip.packing_packed}
          total={trip.packing_total}
          text={
            trip.packing_total === 0
              ? "No list yet"
              : `${trip.packing_packed} of ${trip.packing_total}`
          }
        />
        <div className="flex items-end justify-end">
          <Link href={tripsHref(trip.id)} className={buttonVariants({ size: "sm" })}>
            Open trip
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
      </div>
    </section>
  );
}

function NothingAhead({ onPlan }: { onPlan: () => void }) {
  return (
    <section
      aria-label="Next trip"
      className="relative overflow-hidden rounded-3xl border bg-linear-to-br from-brand-subtle/80 via-card to-card p-6 shadow-elevation-1"
    >
      <Sun aria-hidden="true" className="absolute -top-6 -right-6 size-40 opacity-[0.06]" />
      <p className="text-xs font-semibold tracking-wider text-brand uppercase">Next up</p>
      <p className="mt-1 text-xl font-semibold tracking-tight">Nothing booked yet</p>
      <p className="mt-1 text-sm text-muted-foreground">
        Pick dates for one of your ideas, or plan something new.
      </p>
      <Button variant="soft" size="sm" className="mt-4" onClick={onPlan}>
        <Plus aria-hidden="true" />
        Plan a trip
      </Button>
    </section>
  );
}

function StatsCard({ trips, today }: { trips: readonly Trip[]; today: string }) {
  const stats = travelStats(trips, today);
  const tiles = [
    { label: "Coming up", value: stats.ahead },
    { label: "Countries", value: stats.countries },
    { label: `Days away in ${today.slice(0, 4)}`, value: stats.daysThisYear },
  ];
  return (
    <section
      aria-labelledby="trips-stats"
      className="rounded-2xl border bg-card p-4 shadow-elevation-1"
    >
      <div className="flex items-center gap-2.5">
        <IconChip icon={Earth} tone="teal" />
        <h2 id="trips-stats" className="font-semibold tracking-tight">
          Your travels
        </h2>
      </div>
      <dl className="mt-4 grid grid-cols-3 gap-2">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-xl bg-muted/60 px-2 py-3 text-center">
            <dd className="text-xl font-semibold tabular-nums">{tile.value}</dd>
            <dt className="mt-0.5 text-[0.6875rem] leading-tight text-muted-foreground">
              {tile.label}
            </dt>
          </div>
        ))}
      </dl>
    </section>
  );
}

function CompactList({
  id,
  title,
  icon,
  trips,
  today,
  empty,
}: {
  id: string;
  title: string;
  icon: typeof Lightbulb;
  trips: readonly Trip[];
  today: string;
  empty?: string;
}) {
  if (trips.length === 0 && !empty) return null;
  return (
    <section aria-labelledby={id} className="space-y-2">
      <div className="flex items-center gap-2.5">
        <IconChip icon={icon} tone={id === "trips-ideas" ? "amber" : "slate"} />
        <h2 id={id} className="font-semibold tracking-tight">
          {title}
        </h2>
        <span className="text-xs text-muted-foreground tabular-nums">{trips.length || ""}</span>
      </div>
      {trips.length === 0 ? (
        <p className="rounded-xl border border-dashed px-3 py-4 text-center text-xs text-muted-foreground">
          {empty}
        </p>
      ) : (
        <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-elevation-1">
          {trips.map((trip) => (
            <li key={trip.id}>
              <Link
                href={tripsHref(trip.id)}
                className="flex items-center gap-3 px-3 py-2.5 text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 shrink-0 rounded-full",
                    TONE_STYLES[tripTone(trip.id)].solid,
                  )}
                />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{trip.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {tripPhase(trip, today) === "idea"
                      ? trip.destinations.map((d) => d.name).join(", ") || "Still an idea"
                      : formatTripDates(trip)}
                  </span>
                </span>
                <span className="sr-only">{countdownText(trip, today)}</span>
                <ChevronRight
                  className="size-4 shrink-0 text-muted-foreground"
                  aria-hidden="true"
                />
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function TripsSkeleton() {
  return (
    <div className="grid items-start gap-8 @5xl/trips:grid-cols-[minmax(0,1fr)_20rem]">
      <span className="sr-only">Loading your trips…</span>
      <div className="space-y-8">
        <Skeleton className="h-64 rounded-3xl" />
        <div className="space-y-3">
          <Skeleton className="h-6 w-28" />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(17rem,1fr))] gap-4">
            {[0, 1].map((key) => (
              <Skeleton key={key} className="h-52 rounded-2xl" />
            ))}
          </div>
        </div>
      </div>
      <div className="space-y-6">
        <Skeleton className="h-36 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    </div>
  );
}
