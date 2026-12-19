"use client";

import type {
  RecordTripExpenseRequest,
  TripBooking,
  TripBookingKind,
  TripDestination,
  TripExpense,
  TripItineraryItem,
  TripPackingItem,
} from "@orbit/contracts";
import {
  ArrowLeft,
  CalendarDays,
  MapPinPlus,
  MoreHorizontal,
  Pencil,
  Plane,
  Plus,
  Sparkles,
  Trash2,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { useConfirm } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { RelatedRecords } from "@/components/links/related-records";
import { PlaceDialog } from "@/components/places/place-dialog";
import { Button } from "@/components/ui/button";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useAiReady,
  useDraftBooking,
  useSuggestItinerary,
  useSuggestPacking,
  useTripBrief,
  useTripRecap,
} from "@/hooks/use-ai";
import { useNoteMutations } from "@/hooks/use-notes";
import { usePlaceMutations, usePlaces, usePlaceSettings } from "@/hooks/use-places";
import {
  useBookingMutations,
  useBookings,
  useExpenseMutations,
  useItinerary,
  usePacking,
  usePackingMutations,
  useSpending,
  useTrip,
  useTripMutations,
  useTrips,
} from "@/hooks/use-trips";
import { markdownToDocument } from "@/lib/note-content";
import { noteHref } from "@/lib/note-links";
import { createRequestOf, newPlaceValues, type PlaceValues } from "@/lib/places";
import {
  bookingRequestOf,
  bookingsOnDays,
  type BookingValues,
  bookingValues,
  countdownText,
  defaultItemDay,
  formatDayHeading,
  formatTripDates,
  itemRequestOf,
  type ItemValues,
  itemValues,
  newBookingValues,
  newExpenseValues,
  newItemValues,
  type PackingValues,
  packingValues,
  parseQuickAdd,
  parseTripView,
  planDays,
  TRIP_VIEWS,
  tripLength,
  tripPhase,
  tripRequestOf,
  tripsHref,
  tripTone,
  type TripValues,
  tripValues,
  type TripView,
} from "@/lib/trips";
import { useToast } from "@/providers/toast";
import { useWorkspaces } from "@/providers/workspace";
import { cn } from "@/utils/common";
import { localDateString } from "@/utils/dates";

import { TripBriefCard, TripRecapDialog } from "./trip-ai";
import { type BookingActions, BookingsView } from "./trip-bookings";
import { type BudgetActions, BudgetView } from "./trip-budget";
import {
  BookingDialog,
  DestinationDialog,
  ItineraryItemDialog,
  PackingItemDialog,
  TripDialog,
} from "./trip-dialogs";
import { AddExpensesDialog, ExpenseDialog } from "./trip-expense-dialogs";
import { ItineraryIdeasDialog } from "./trip-itinerary-ideas";
import { TripNav, VIEW_ICONS } from "./trip-nav";
import { type PackingActions, PackingView } from "./trip-packing";
import { PackingIdeasDialog } from "./trip-packing-ideas";
import { LoadError, RouteStrip, TONE_STYLES } from "./trip-parts";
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
      <Shell tripId={tripId} view={view} cover={<PlainCover title="Trips" />}>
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
  | { kind: "item"; initial: ItemValues; editing: TripItineraryItem | null }
  | { kind: "packing"; item: TripPackingItem }
  | { kind: "booking"; initial: BookingValues; editing: TripBooking | null }
  | { kind: "expense" }
  | { kind: "packing-ideas" }
  | { kind: "itinerary-ideas" }
  | { kind: "recap" }
  | { kind: "add-expenses" };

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
  const { items, reload: reloadItems } = useItinerary(workspaceId, tripId);
  const { items: packing, reload: reloadPacking } = usePacking(workspaceId, tripId);
  const { bookings, reload: reloadBookings } = useBookings(workspaceId, tripId);
  const bookingMutations = useBookingMutations(workspaceId, tripId);
  const { spending, reload: reloadSpending } = useSpending(workspaceId, tripId);
  const expenseMutations = useExpenseMutations(workspaceId, tripId);
  const { trips } = useTrips(workspaceId);
  const { places } = usePlaces(workspaceId);
  const { settings } = usePlaceSettings(workspaceId);
  const placeMutations = usePlaceMutations(workspaceId);
  const mutations = useTripMutations(workspaceId);
  const packingMutations = usePackingMutations(workspaceId, tripId);
  const aiReady = useAiReady("trips");
  const packingIdeas = useSuggestPacking(workspaceId, tripId);
  const itineraryIdeas = useSuggestItinerary(workspaceId, tripId);
  const brief = useTripBrief(workspaceId, tripId);
  const recap = useTripRecap(workspaceId, tripId);
  const bookingDraft = useDraftBooking(workspaceId, tripId);
  const notes = useNoteMutations(workspaceId);
  const toast = useToast();
  const { confirm, confirmDialog } = useConfirm();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");
  const today = localDateString();

  if (tripResource.status === "loading") return <TripSkeleton tripId={tripId} view={view} />;
  if (tripResource.status === "error") {
    return (
      <Shell tripId={tripId} view={view} cover={<PlainCover title="Trips" />}>
        <LoadError message={tripResource.message} onRetry={() => void reload()} />
      </Shell>
    );
  }

  const trip = tripResource.data;
  const itinerary = items.status === "success" ? items.data : null;
  const plan = itinerary ? planDays(trip, itinerary) : null;
  const bookingList = bookings.status === "success" ? bookings.data : null;
  const dayOptions = (plan?.days ?? planDays(trip, []).days).map((entry) => ({
    value: entry.day,
    label: `Day ${entry.number} · ${formatDayHeading(entry.day)}`,
  }));
  const onTrip = new Set(trip.destinations.map((destination) => destination.place_id));
  const availablePlaces =
    places.status === "success" ? places.data.filter((place) => !onTrip.has(place.id)) : [];
  const otherTrips =
    trips.status === "success"
      ? trips.data.filter((other) => other.id !== tripId && other.packing_total > 0)
      : [];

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
    quickAdd: async (day, title) => {
      setError(null);
      try {
        await mutations.addItem.mutateAsync({
          tripId,
          body: itemRequestOf({ ...newItemValues(day), title }),
        });
        setAnnouncement(`Added ${title}.`);
      } catch (reason) {
        report(reason, "Couldn’t add that. Try again.");
        throw reason;
      }
    },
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

  const packingActions: PackingActions = {
    quickAdd: async (category, text) => {
      setError(null);
      const { label, quantity } = parseQuickAdd(text);
      try {
        await packingMutations.add.mutateAsync({ label, category, quantity });
        setAnnouncement(`Added ${label}.`);
      } catch (reason) {
        report(reason, "Couldn’t add that. Try again.");
        throw reason;
      }
    },
    toggle: (item, packed) => {
      setError(null);
      packingMutations.toggle
        .mutateAsync({ item, packed })
        .then(() => setAnnouncement(packed ? `Packed ${item.label}.` : `Unpacked ${item.label}.`))
        .catch((reason: unknown) => report(reason, "Couldn’t update that. Try again."));
    },
    edit: (item) => setDialog({ kind: "packing", item }),
    remove: (item) => {
      setError(null);
      packingMutations.remove
        .mutateAsync(item.id)
        .then(() => setAnnouncement(`Removed ${item.label}.`))
        .catch((reason: unknown) => report(reason, "Couldn’t remove that. Try again."));
    },
    useTemplate: (template) => {
      setError(null);
      packingMutations.addMany
        .mutateAsync([...template.items])
        .then(() => setAnnouncement(`Added the ${template.name} list.`))
        .catch((reason: unknown) => report(reason, "Couldn’t add that list. Try again."));
    },
    copyFrom: (source) => {
      setError(null);
      packingMutations.copyFrom
        .mutateAsync(source.id)
        .then(() => setAnnouncement(`Copied the list from ${source.name}.`))
        .catch((reason: unknown) => report(reason, "Couldn’t copy that list. Try again."));
    },
    suggest: aiReady
      ? () => {
          packingIdeas.mutate();
          setDialog({ kind: "packing-ideas" });
        }
      : undefined,
    setAll: (packed) => {
      setError(null);
      packingMutations.setAll
        .mutateAsync(packed)
        .then(() => setAnnouncement(packed ? "Everything’s packed." : "Every tick cleared."))
        .catch((reason: unknown) => report(reason, "Couldn’t update the list. Try again."));
    },
  };

  function addBooking(kind: TripBookingKind, day?: string) {
    setDialog({
      kind: "booking",
      initial: newBookingValues(kind, day ?? trip.start_on ?? today),
      editing: null,
    });
  }

  async function saveBooking(values: BookingValues, editing: TripBooking | null) {
    const body = bookingRequestOf(values);
    if (editing) {
      await bookingMutations.update.mutateAsync({ bookingId: editing.id, changes: body });
    } else {
      await bookingMutations.add.mutateAsync(body);
    }
    setAnnouncement(`Saved ${body.title}.`);
  }

  const bookingActions: BookingActions = {
    add: addBooking,
    edit: (booking) =>
      setDialog({ kind: "booking", initial: bookingValues(booking), editing: booking }),
    remove: (booking) => {
      void confirm({
        title: `Delete ${booking.title}?`,
        description: "It’s removed from this trip. A ticket kept in Documents stays there.",
        confirmLabel: "Delete",
        destructive: true,
      }).then(async (ok) => {
        if (!ok) return;
        setError(null);
        try {
          await bookingMutations.remove.mutateAsync(booking.id);
          setAnnouncement(`Deleted ${booking.title}.`);
        } catch (reason) {
          report(reason, "Couldn’t delete that booking. Try again.");
        }
      });
    },
  };

  async function recordExpense(body: RecordTripExpenseRequest) {
    await expenseMutations.record.mutateAsync(body);
    setAnnouncement(`Recorded ${body.description}.`);
  }

  async function addExpenses(transactionIds: string[]) {
    await expenseMutations.add.mutateAsync(transactionIds);
    const count = transactionIds.length;
    setAnnouncement(`Added ${count} ${count === 1 ? "expense" : "expenses"}.`);
  }

  const budgetActions: BudgetActions = {
    record: () => setDialog({ kind: "expense" }),
    addFromFinance: () => setDialog({ kind: "add-expenses" }),
    editBudget: () => setDialog({ kind: "trip" }),
    remove: (expense: TripExpense) => {
      setError(null);
      expenseMutations.remove
        .mutateAsync(expense.transaction_id)
        .then(() => setAnnouncement(`Removed ${expense.description} from the trip.`))
        .catch((reason: unknown) => report(reason, "Couldn’t remove that expense. Try again."));
    },
  };

  async function savePacking(values: PackingValues, item: TripPackingItem) {
    await packingMutations.update.mutateAsync({
      itemId: item.id,
      changes: {
        label: values.label.trim(),
        category: values.category,
        quantity: values.quantity,
      },
    });
    setAnnouncement(`Saved ${values.label.trim()}.`);
  }

  function remove() {
    void confirm({
      title: `Delete ${trip.name}?`,
      description:
        "Its itinerary, bookings, and packing list are deleted too. The places stay in Places, tickets in Documents, and expenses in Finance.",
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
    bookings: (
      <Button onClick={() => addBooking("flight")}>
        <Plus aria-hidden="true" />
        Add booking
      </Button>
    ),
    budget: (
      <Button onClick={() => setDialog({ kind: "expense" })}>
        <Plus aria-hidden="true" />
        Record expense
      </Button>
    ),
    packing: null,
  };
  const canPlan = aiReady && trip.start_on !== null && tripPhase(trip, today) !== "past";
  const more: MenuItem[] = [
    ...(canPlan
      ? [
          {
            id: "plan-ai",
            label: "Plan with AI",
            icon: Sparkles,
            onSelect: () => setDialog({ kind: "itinerary-ideas" }),
          },
        ]
      : []),
    { id: "edit", label: "Edit trip", icon: Pencil, onSelect: () => setDialog({ kind: "trip" }) },
    { id: "delete", label: "Delete", icon: Trash2, destructive: true, onSelect: remove },
  ];

  let content: ReactNode;
  if (view === "itinerary") {
    content =
      items.status === "error" ? (
        <LoadError message={items.message} onRetry={() => void reloadItems()} />
      ) : plan === null ? (
        <ListSkeleton label="Loading the itinerary…" />
      ) : (
        <ItineraryView
          trip={trip}
          plan={plan}
          bookings={bookingsOnDays(bookingList ?? [])}
          today={today}
          actions={itemActions}
          onEditTrip={() => setDialog({ kind: "trip" })}
        />
      );
  } else if (view === "bookings") {
    content =
      bookings.status === "error" ? (
        <LoadError message={bookings.message} onRetry={() => void reloadBookings()} />
      ) : bookings.status === "loading" ? (
        <ListSkeleton label="Loading the bookings…" />
      ) : (
        <BookingsView trip={trip} bookings={bookings.data} actions={bookingActions} />
      );
  } else if (view === "budget") {
    content =
      spending.status === "error" ? (
        <LoadError message={spending.message} onRetry={() => void reloadSpending()} />
      ) : spending.status === "loading" ? (
        <BudgetSkeleton />
      ) : (
        <BudgetView spending={spending.data} actions={budgetActions} />
      );
  } else if (view === "packing") {
    content =
      packing.status === "error" ? (
        <LoadError message={packing.message} onRetry={() => void reloadPacking()} />
      ) : packing.status === "loading" ? (
        <ListSkeleton label="Loading the packing list…" />
      ) : (
        <PackingView items={packing.data} otherTrips={otherTrips} actions={packingActions} />
      );
  } else {
    content = (
      <OverviewView
        trip={trip}
        plan={plan}
        bookings={bookingList}
        today={today}
        actions={destinationActions}
        ai={
          aiReady ? (
            <TripBriefCard
              brief={{
                status: brief.status,
                data: brief.data,
                error: brief.error,
                run: () => brief.mutate(),
              }}
              past={tripPhase(trip, today) === "past"}
              onRecap={() => setDialog({ kind: "recap" })}
            />
          ) : null
        }
        mapStyleUrl={settings?.online_maps ? (settings.map_style_url ?? null) : null}
        related={
          <section className="rounded-2xl border bg-card p-4 shadow-elevation-1">
            <RelatedRecords
              workspaceId={workspaceId}
              kind="trip"
              recordId={trip.id}
              heading="Related"
            />
          </section>
        }
      />
    );
  }

  return (
    <Shell
      tripId={tripId}
      view={view}
      counts={{
        overview: trip.destinations.length,
        itinerary: trip.itinerary_count,
        bookings: trip.booking_count,
        budget: trip.expense_count,
        packing: trip.packing_total,
      }}
      cover={
        <TripCover
          trip={trip}
          today={today}
          actions={
            <>
              {primary[view]}
              <Menu
                aria-label={`More for ${trip.name}`}
                variant="outline"
                size="icon"
                chevron={false}
                align="end"
                items={more}
              >
                <MoreHorizontal aria-hidden="true" />
              </Menu>
            </>
          }
        />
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
      {dialog?.kind === "booking" ? (
        <BookingDialog
          title={dialog.editing ? `Edit ${dialog.editing.title}` : "Add a booking"}
          workspaceId={workspaceId}
          initial={dialog.initial}
          onSave={(values) => saveBooking(values, dialog.editing)}
          onDraft={
            aiReady && !dialog.editing ? (text) => bookingDraft.mutateAsync({ text }) : undefined
          }
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "expense" ? (
        <ExpenseDialog
          workspaceId={workspaceId}
          initial={newExpenseValues(trip, today)}
          onSave={recordExpense}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "add-expenses" ? (
        <AddExpensesDialog
          workspaceId={workspaceId}
          tripId={tripId}
          onSave={addExpenses}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "packing-ideas" ? (
        <PackingIdeasDialog
          suggest={{
            status: packingIdeas.status,
            data: packingIdeas.data,
            error: packingIdeas.error,
            retry: () => packingIdeas.mutate(),
          }}
          onAdd={async (items) => {
            await packingMutations.addMany.mutateAsync(items);
            setAnnouncement(`Added ${items.length} to the list.`);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "itinerary-ideas" ? (
        <ItineraryIdeasDialog
          onSuggest={(body) => itineraryIdeas.mutateAsync(body)}
          onAdd={async (picked) => {
            for (const body of picked) await mutations.addItem.mutateAsync({ tripId, body });
            setAnnouncement(`Added ${picked.length} to the itinerary.`);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "recap" ? (
        <TripRecapDialog
          onWrite={() => recap.mutateAsync()}
          onSave={async (written) => {
            const note = await notes.create.mutateAsync({
              title: written.title,
              content: markdownToDocument(written.markdown),
              note_type: "note",
            });
            toast.show({
              message: "Saved to Notes.",
              action: { label: "Open", onAction: () => router.push(noteHref(note.id)) },
            });
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "packing" ? (
        <PackingItemDialog
          title={`Edit ${dialog.item.label}`}
          initial={packingValues(dialog.item)}
          onSave={(values) => savePacking(values, dialog.item)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {confirmDialog}
    </Shell>
  );
}

// Layout

/** The trip's cover: its colour, name, dates, countdown, and route, with the page actions. */
function TripCover({
  trip,
  today,
  actions,
}: {
  trip: { id: string; name: string } & Parameters<typeof formatTripDates>[0] & {
      destinations: readonly TripDestination[];
    };
  today: string;
  actions: ReactNode;
}) {
  const tone = TONE_STYLES[tripTone(trip.id)];
  const length = tripLength(trip);
  const phase = tripPhase(trip, today);
  return (
    <header
      className={cn(
        "relative overflow-hidden rounded-3xl border bg-linear-to-br p-5 shadow-elevation-1 @3xl/trip:p-7",
        tone.cover,
      )}
    >
      <Plane
        aria-hidden="true"
        className={cn("absolute -top-10 -right-6 size-60 -rotate-12 opacity-[0.08]", tone.accent)}
      />
      <div className="relative flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 space-y-2">
          <span
            className={cn(
              "inline-flex rounded-full px-2.5 py-1 text-xs font-semibold shadow-elevation-1",
              phase === "ongoing" ? "bg-success text-white" : "bg-card/85 backdrop-blur-sm",
            )}
          >
            {countdownText(trip, today)}
          </span>
          <h1 className="text-2xl font-semibold tracking-tight text-balance @3xl/trip:text-4xl">
            {trip.name}
          </h1>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            <CalendarDays className="size-4 shrink-0" aria-hidden="true" />
            {formatTripDates(trip)}
            {length ? ` · ${length} ${length === 1 ? "day" : "days"}` : ""}
          </p>
          <RouteStrip destinations={trip.destinations} max={8} className="pt-1" />
        </div>
        <div className="flex shrink-0 items-center gap-2">{actions}</div>
      </div>
    </header>
  );
}

function PlainCover({ title }: { title: string }) {
  return (
    <header className="rounded-3xl border bg-card p-5 shadow-elevation-1">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
    </header>
  );
}

function Shell({
  tripId,
  view,
  counts = null,
  cover,
  children,
}: {
  tripId: string;
  view: TripView;
  counts?: Partial<Record<TripView, number>> | null;
  cover: ReactNode;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  const viewTitle = TRIP_VIEWS.find((option) => option.value === view)?.label ?? "";
  return (
    // Layout follows the space the page gets (which depends on the app sidebar), not the screen.
    <div className="@container/trip space-y-6">
      <Link
        href={tripsHref()}
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Trips
      </Link>
      {cover}
      <div className="grid gap-6 @5xl/trip:grid-cols-[12rem_minmax(0,1fr)] @5xl/trip:gap-8">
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
  );
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-4">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((key) => (
        <Skeleton key={key} className="h-28 rounded-2xl" />
      ))}
    </div>
  );
}

/** Mirrors the Budget view: the summary card, then expenses beside the category bars. */
function BudgetSkeleton({ label = "Loading the budget…" }: { label?: string }) {
  return (
    <div className="space-y-6">
      {label ? <span className="sr-only">{label}</span> : null}
      <Skeleton className="h-36 rounded-2xl" />
      <div className="grid gap-6 @4xl/trip:grid-cols-[minmax(0,1fr)_18rem]">
        <Skeleton className="h-64 rounded-2xl" />
        <Skeleton className="h-40 rounded-2xl" />
      </div>
    </div>
  );
}

function TripSkeleton({ tripId, view }: { tripId: string; view: TripView }) {
  return (
    <Shell
      tripId={tripId}
      view={view}
      cover={<Skeleton aria-hidden="true" className="h-44 rounded-3xl" />}
    >
      <span className="sr-only">Loading this trip…</span>
      {view === "overview" ? (
        <div className="grid items-start gap-6 @4xl/trip:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="grid gap-6">
            <Skeleton className="h-72 rounded-2xl" />
            <Skeleton className="h-28 rounded-2xl" />
          </div>
          <div className="grid gap-6">
            <Skeleton className="h-28 rounded-2xl" />
            <Skeleton className="h-32 rounded-2xl" />
            <Skeleton className="h-32 rounded-2xl" />
            <Skeleton className="h-36 rounded-2xl" />
          </div>
        </div>
      ) : view === "budget" ? (
        <BudgetSkeleton label="" />
      ) : (
        <ListSkeleton label="" />
      )}
    </Shell>
  );
}
