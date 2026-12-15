"use client";

import type { TripDestination, TripItineraryItem } from "@orbit/contracts";
import { ArrowLeft, MapPinPlus, MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { useConfirm } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { PlaceDialog } from "@/components/places/place-dialog";
import { Button } from "@/components/ui/button";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { HeroSkeleton, Skeleton } from "@/components/ui/skeleton";
import { usePlaceMutations, usePlaces, usePlaceSettings } from "@/hooks/use-places";
import { useItinerary, useTrip, useTripMutations } from "@/hooks/use-trips";
import { createRequestOf, newPlaceValues, type PlaceValues } from "@/lib/places";
import {
  defaultItemDay,
  formatDayHeading,
  formatTripDates,
  itemRequestOf,
  type ItemValues,
  itemValues,
  newItemValues,
  parseTripView,
  planDays,
  TRIP_VIEWS,
  tripRequestOf,
  tripsHref,
  type TripValues,
  tripValues,
  type TripView,
} from "@/lib/trips";
import { useWorkspaces } from "@/providers/workspace";
import { localDateString } from "@/utils/dates";

import { DestinationDialog, ItineraryItemDialog, TripDialog } from "./trip-dialogs";
import { TripNav, VIEW_ICONS } from "./trip-nav";
import { LoadError } from "./trip-parts";
import {
  type DestinationActions,
  type ItemActions,
  ItineraryView,
  OverviewView,
} from "./trip-sections";

/** One trip's page for the active workspace. */
export function TripPanel({ tripId }: { tripId: string }) {
  const { state, refresh } = useWorkspaces();
  const view = parseTripView(useSearchParams());
  if (state.status === "error") {
    return (
      <Shell title="Trips" tripId={tripId} view={view}>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") return <TripSkeleton tripId={tripId} view={view} />;
  return (
    <TripPage key={state.active.id} workspaceId={state.active.id} tripId={tripId} view={view} />
  );
}

type Dialog =
  | { kind: "trip" }
  | { kind: "destination" }
  | { kind: "place" }
  | { kind: "item"; initial: ItemValues; editing: TripItineraryItem | null };

function TripPage({
  workspaceId,
  tripId,
  view,
}: {
  workspaceId: string;
  tripId: string;
  view: TripView;
}) {
  const router = useRouter();
  const { trip: tripResource, reload } = useTrip(workspaceId, tripId);
  const { items } = useItinerary(workspaceId, tripId);
  const { places } = usePlaces(workspaceId);
  const { settings } = usePlaceSettings(workspaceId);
  const placeMutations = usePlaceMutations(workspaceId);
  const mutations = useTripMutations(workspaceId);
  const { confirm, confirmDialog } = useConfirm();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const today = localDateString();

  if (tripResource.status === "loading") return <TripSkeleton tripId={tripId} view={view} />;
  if (tripResource.status === "error") {
    return (
      <Shell title="Trips" tripId={tripId} view={view}>
        <LoadError message={tripResource.message} onRetry={() => void reload()} />
      </Shell>
    );
  }

  const trip = tripResource.data;
  const itinerary = items.status === "success" ? items.data : [];
  const plan = planDays(trip, itinerary);
  const dayOptions = plan.days.map((entry) => ({
    value: entry.day,
    label: `Day ${entry.number} · ${formatDayHeading(entry.day)}`,
  }));
  const onTrip = new Set(trip.destinations.map((destination) => destination.place_id));
  const availablePlaces =
    places.status === "success" ? places.data.filter((place) => !onTrip.has(place.id)) : [];

  function report(reason: unknown, fallback: string) {
    setError(describeApiError(reason, fallback));
  }

  async function saveTrip(values: TripValues) {
    await mutations.update.mutateAsync({ tripId, changes: tripRequestOf(values) });
    setAnnouncement(`Saved ${values.name.trim()}.`);
  }

  async function addDestination(placeId: string) {
    await mutations.addDestination.mutateAsync({ tripId, placeId });
    setAnnouncement("Destination added.");
  }

  async function addNewPlace(values: PlaceValues) {
    const place = await placeMutations.add.mutateAsync(createRequestOf(values));
    await addDestination(place.id);
  }

  function addItem(day?: string) {
    setDialog({
      kind: "item",
      initial: newItemValues(day ?? defaultItemDay(trip, today)),
      editing: null,
    });
  }

  async function saveItem(values: ItemValues, editing: TripItineraryItem | null) {
    const body = itemRequestOf(values);
    if (editing) {
      await mutations.updateItem.mutateAsync({ tripId, itemId: editing.id, changes: body });
    } else {
      await mutations.addItem.mutateAsync({ tripId, body });
    }
    setAnnouncement(`Saved ${body.title}.`);
  }

  const destinationActions: DestinationActions = {
    add: () => setDialog({ kind: "destination" }),
    move: (destination: TripDestination, offset: -1 | 1) => {
      const ids = trip.destinations.map((entry) => entry.id);
      const from = ids.indexOf(destination.id);
      const to = from + offset;
      if (from < 0 || to < 0 || to >= ids.length) return;
      [ids[from], ids[to]] = [ids[to] ?? destination.id, destination.id];
      setError(null);
      mutations.reorderDestinations
        .mutateAsync({ tripId, destinationIds: ids })
        .then(() => setAnnouncement(`Moved ${destination.name} to stop ${to + 1}.`))
        .catch((reason: unknown) => report(reason, "Couldn’t reorder the destinations."));
    },
    remove: (destination: TripDestination) => {
      setError(null);
      mutations.removeDestination
        .mutateAsync({ tripId, destinationId: destination.id })
        .then(() => setAnnouncement(`Removed ${destination.name} from this trip.`))
        .catch((reason: unknown) => report(reason, "Couldn’t remove that destination."));
    },
  };

  const itemActions: ItemActions = {
    add: addItem,
    edit: (item) => setDialog({ kind: "item", initial: itemValues(item), editing: item }),
    remove: (item) => {
      void confirm({
        title: `Delete ${item.title}?`,
        description: "It’s removed from the itinerary.",
        confirmLabel: "Delete",
        destructive: true,
      }).then(async (ok) => {
        if (!ok) return;
        setError(null);
        try {
          await mutations.removeItem.mutateAsync({ tripId, itemId: item.id });
          setAnnouncement(`Deleted ${item.title}.`);
        } catch (reason) {
          report(reason, "Couldn’t delete that. Try again.");
        }
      });
    },
  };

  function remove() {
    void confirm({
      title: `Delete ${trip.name}?`,
      description: "Its itinerary is deleted too. The places stay in Places.",
      confirmLabel: "Delete",
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      try {
        await mutations.remove.mutateAsync(tripId);
        router.push(tripsHref());
      } catch (reason) {
        report(reason, "Couldn’t delete this trip. Try again.");
      }
    });
  }

  // One primary action per view.
  const primary: Record<TripView, ReactNode> = {
    overview: (
      <Button onClick={() => setDialog({ kind: "destination" })}>
        <MapPinPlus aria-hidden="true" />
        Add destination
      </Button>
    ),
    itinerary: trip.start_on ? (
      <Button onClick={() => addItem()}>
        <Plus aria-hidden="true" />
        Add to itinerary
      </Button>
    ) : null,
  };
  const more: MenuItem[] = [
    { id: "edit", label: "Edit trip", icon: Pencil, onSelect: () => setDialog({ kind: "trip" }) },
    { id: "delete", label: "Delete", icon: Trash2, destructive: true, onSelect: remove },
  ];

  let content: ReactNode;
  if (view === "itinerary") {
    content =
      items.status === "error" ? (
        <LoadError message={items.message} onRetry={() => void reload()} />
      ) : items.status === "loading" ? (
        <ItinerarySkeleton />
      ) : (
        <ItineraryView
          trip={trip}
          plan={plan}
          today={today}
          actions={itemActions}
          onEditTrip={() => setDialog({ kind: "trip" })}
        />
      );
  } else {
    content = (
      <OverviewView
        trip={trip}
        today={today}
        planned={items.status === "success" ? items.data.length : null}
        actions={destinationActions}
      />
    );
  }

  return (
    <Shell
      title={trip.name}
      description={formatTripDates(trip)}
      tripId={tripId}
      view={view}
      counts={{
        overview: trip.destinations.length,
        itinerary: items.status === "success" ? items.data.length : 0,
      }}
      actions={
        <>
          {primary[view]}
          <Menu
            aria-label={`More for ${trip.name}`}
            variant="ghost"
            size="icon"
            chevron={false}
            align="end"
            items={more}
          >
            <MoreHorizontal aria-hidden="true" />
          </Menu>
        </>
      }
    >
      <FormAlert message={error} />
      {content}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {dialog?.kind === "trip" ? (
        <TripDialog
          title={`Edit ${trip.name}`}
          initial={tripValues(trip)}
          onSave={saveTrip}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "destination" ? (
        <DestinationDialog
          places={availablePlaces}
          onSave={addDestination}
          onNewPlace={() => setDialog({ kind: "place" })}
          onClose={() => setDialog((open) => (open?.kind === "destination" ? null : open))}
        />
      ) : null}
      {dialog?.kind === "place" ? (
        <PlaceDialog
          mode="add"
          initial={newPlaceValues("want_to_visit")}
          onSearch={
            settings?.online_maps ? (query) => placeMutations.search.mutateAsync(query) : undefined
          }
          onSave={addNewPlace}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "item" ? (
        <ItineraryItemDialog
          title={dialog.editing ? "Edit itinerary item" : "Add to the itinerary"}
          initial={dialog.initial}
          days={dayOptions}
          onSave={(values) => saveItem(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {confirmDialog}
    </Shell>
  );
}

// Layout

function Shell({
  title,
  description,
  tripId,
  view,
  counts = null,
  actions,
  children,
}: {
  title: string;
  description?: string;
  tripId: string;
  view: TripView;
  counts?: Partial<Record<TripView, number>> | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  const viewTitle = TRIP_VIEWS.find((option) => option.value === view)?.label ?? "";
  return (
    <div className="space-y-6">
      <Link
        href={tripsHref()}
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Trips
      </Link>
      <PageHeader title={title} description={description} actions={actions} />
      {/* Layout follows the space the page gets (which depends on the app sidebar), not the screen. */}
      <div className="@container/trip">
        <div className="grid gap-6 @5xl/trip:grid-cols-[13rem_minmax(0,1fr)] @5xl/trip:gap-8">
          <aside className="min-w-0 @5xl/trip:sticky @5xl/trip:top-6 @5xl/trip:self-start">
            <TripNav tripId={tripId} view={view} counts={counts} />
          </aside>
          <div key={view} className="min-w-0 animate-page-in space-y-6">
            <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{viewTitle}</span>
            </h2>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function ItinerarySkeleton() {
  return (
    <div className="space-y-4">
      <span className="sr-only">Loading the itinerary…</span>
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className="h-28 rounded-2xl" />
      ))}
    </div>
  );
}

function TripSkeleton({ tripId, view }: { tripId: string; view: TripView }) {
  return (
    <Shell
      title="Trips"
      tripId={tripId}
      view={view}
      actions={<Skeleton aria-hidden="true" className="h-9 w-36" />}
    >
      <span className="sr-only">Loading this trip…</span>
      {view === "itinerary" ? (
        <ItinerarySkeleton />
      ) : (
        <div className="space-y-6">
          <HeroSkeleton />
          <div className="flex items-center justify-between gap-2">
            <Skeleton className="h-5 w-28" />
            <Skeleton className="h-8 w-36" />
          </div>
          <Skeleton className="h-40 rounded-2xl" />
        </div>
      )}
    </Shell>
  );
}
