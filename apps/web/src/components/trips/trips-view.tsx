"use client";

import type { Trip } from "@orbit/contracts";
import { Plane, Plus } from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { HeroSkeleton, Skeleton } from "@/components/ui/skeleton";
import { useTripMutations, useTrips } from "@/hooks/use-trips";
import {
  countdownText,
  formatTripDates,
  groupTrips,
  newTripValues,
  nextTrip,
  tripRequestOf,
  tripsHref,
  type TripValues,
} from "@/lib/trips";
import { useWorkspaces } from "@/providers/workspace";
import { localDateString } from "@/utils/dates";

import { TripCard } from "./trip-card";
import { TripDialog } from "./trip-dialogs";
import { LoadError } from "./trip-parts";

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
        description="Give it a name and, when you know them, dates. Add destinations from your places and plan each day."
      >
        {addAction}
      </EmptyState>
    );
  } else {
    const groups = groupTrips(trips.data, today);
    content = (
      <div className="space-y-8">
        <TripsHero trip={nextTrip(trips.data, today)} today={today} count={trips.data.length} />
        <TripSection id="trips-ahead" title="Coming up" trips={groups.ahead} today={today} />
        <TripSection id="trips-ideas" title="Ideas" trips={groups.ideas} today={today} />
        <TripSection id="trips-past" title="Past trips" trips={groups.past} today={today} />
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

function TripsHero({ trip, today, count }: { trip: Trip | null; today: string; count: number }) {
  const total = `${count} ${count === 1 ? "trip" : "trips"}`;
  return (
    <section
      aria-label="Trips summary"
      className="relative overflow-hidden rounded-2xl border bg-linear-to-br from-brand-subtle/80 via-card to-card p-5 shadow-elevation-1 @3xl/trips:p-6"
    >
      <Plane
        aria-hidden="true"
        className="absolute -top-6 -right-6 size-40 -rotate-12 opacity-[0.06]"
      />
      <p className="text-xs font-semibold tracking-wider text-brand uppercase">
        {trip ? "Next up" : "Trips"}
      </p>
      <p className="mt-1 text-xl font-semibold tracking-tight @3xl/trips:text-2xl">
        {trip ? trip.name : "Nothing booked yet"}
      </p>
      <p className="mt-1 text-sm text-muted-foreground">
        {trip ? `${formatTripDates(trip)} · ${countdownText(trip, today)}` : total}
      </p>
    </section>
  );
}

function TripSection({
  id,
  title,
  trips,
  today,
}: {
  id: string;
  title: string;
  trips: readonly Trip[];
  today: string;
}) {
  if (trips.length === 0) return null;
  return (
    <section aria-labelledby={id} className="space-y-3">
      <h2 id={id} className="text-lg font-semibold tracking-tight">
        {title}
      </h2>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
        {trips.map((trip) => (
          <li key={trip.id} className="flex">
            <TripCard trip={trip} today={today} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function TripsSkeleton() {
  return (
    <div className="space-y-8">
      <span className="sr-only">Loading your trips…</span>
      <HeroSkeleton />
      <div className="space-y-3">
        <Skeleton className="h-6 w-28" />
        <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
          {[0, 1].map((key) => (
            <Skeleton key={key} className="h-28 rounded-2xl" />
          ))}
        </div>
      </div>
    </div>
  );
}
