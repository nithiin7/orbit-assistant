"use client";

import type {
  CreateTripBookingRequest,
  CreateTripItineraryItemRequest,
  CreateTripPackingItemRequest,
  CreateTripRequest,
  RecordTripExpenseRequest,
  Trip,
  TripBookings,
  TripCalendarBookings,
  TripExpenseSuggestions,
  TripItinerary,
  TripPacking,
  TripPackingItem,
  TripSpending,
  UpdateTripBookingRequest,
  UpdateTripItineraryItemRequest,
  UpdateTripPackingItemRequest,
  UpdateTripRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { financeKeys } from "@/api/finance";
import { reminderKeys } from "@/api/reminders";
import {
  addExpenses,
  addPackingItems,
  addTripDestination,
  allBookingsOptions,
  bookingsOptions,
  createBooking,
  createItineraryItem,
  createPackingItem,
  createTrip,
  deleteBooking,
  deleteItineraryItem,
  deletePackingItem,
  deleteTrip,
  expenseSuggestionsOptions,
  itineraryOptions,
  listPacking,
  packingOptions,
  recordExpense,
  removeExpense,
  removeTripDestination,
  reorderTripDestinations,
  setAllPacked,
  spendingOptions,
  tripKeys,
  tripOptions,
  tripsOptions,
  updateBooking,
  updateItineraryItem,
  updatePackingItem,
  updateTrip,
} from "@/api/trips";
import { queryResource } from "@/hooks/query-resource";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

const selectTrips = (data: { trips: Trip[] }) => data.trips;
const selectItems = (data: TripItinerary) => data.items;

/** The workspace's trips. */
export function useTrips(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery({ ...tripsOptions(withToken, workspaceId), select: selectTrips });
  useWorkspaceNotFound(query.error);
  return { trips: queryResource(query, "Couldn’t load your trips."), reload: query.refetch };
}

/** One trip with its destinations. */
export function useTrip(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const query = useQuery(tripOptions(withToken, workspaceId, tripId));
  useWorkspaceNotFound(query.error);
  return { trip: queryResource(query, "Couldn’t load this trip."), reload: query.refetch };
}

/** A trip's itinerary, by day. */
export function useItinerary(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...itineraryOptions(withToken, workspaceId, tripId),
    select: selectItems,
  });
  return {
    items: queryResource(query, "Couldn’t load the itinerary."),
    reload: query.refetch,
  };
}

/**
 * Adding, changing, and removing trips, their destinations, and their itinerary. A changed trip
 * goes straight into its cache entry; the list is refreshed behind it.
 */
export function useTripMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  // A trip's name and dates show in the list and the calendar, and its reminder follows them.
  const refreshList = () => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.allBookings(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: reminderKeys.all(workspaceId) });
  };
  const storeTrip = (trip: Trip) => {
    queryClient.setQueryData(tripKeys.trip(workspaceId, trip.id), trip);
    // The spending summary carries the budget.
    void queryClient.invalidateQueries({ queryKey: tripKeys.spending(workspaceId, trip.id) });
    refreshList();
  };
  // The trip's key covers its itinerary and packing list, and the trip holds their counts.
  const refreshItinerary = (tripId: string) => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.trip(workspaceId, tripId) });
    refreshList();
  };

  const add = useMutation({
    mutationFn: (body: CreateTripRequest) =>
      withToken((token) => createTrip(token, workspaceId, body)),
    onSuccess: storeTrip,
  });
  const update = useMutation({
    mutationFn: ({ tripId, changes }: { tripId: string; changes: UpdateTripRequest }) =>
      withToken((token) => updateTrip(token, workspaceId, tripId, changes)),
    onSuccess: storeTrip,
  });
  const remove = useMutation({
    mutationFn: (tripId: string) => withToken((token) => deleteTrip(token, workspaceId, tripId)),
    onSuccess: (_result, tripId) => {
      queryClient.removeQueries({ queryKey: tripKeys.trip(workspaceId, tripId) });
      refreshList();
    },
  });

  const addDestination = useMutation({
    mutationFn: ({ tripId, placeId }: { tripId: string; placeId: string }) =>
      withToken((token) => addTripDestination(token, workspaceId, tripId, placeId)),
    onSuccess: storeTrip,
  });
  const reorderDestinations = useMutation({
    mutationFn: ({ tripId, destinationIds }: { tripId: string; destinationIds: string[] }) =>
      withToken((token) => reorderTripDestinations(token, workspaceId, tripId, destinationIds)),
    onSuccess: storeTrip,
  });
  const removeDestination = useMutation({
    mutationFn: ({ tripId, destinationId }: { tripId: string; destinationId: string }) =>
      withToken((token) => removeTripDestination(token, workspaceId, tripId, destinationId)),
    onSuccess: storeTrip,
  });

  const addItem = useMutation({
    mutationFn: ({ tripId, body }: { tripId: string; body: CreateTripItineraryItemRequest }) =>
      withToken((token) => createItineraryItem(token, workspaceId, tripId, body)),
    onSuccess: (item) => refreshItinerary(item.trip_id),
  });
  const updateItem = useMutation({
    mutationFn: ({
      tripId,
      itemId,
      changes,
    }: {
      tripId: string;
      itemId: string;
      changes: UpdateTripItineraryItemRequest;
    }) => withToken((token) => updateItineraryItem(token, workspaceId, tripId, itemId, changes)),
    onSuccess: (item) => refreshItinerary(item.trip_id),
  });
  const removeItem = useMutation({
    mutationFn: ({ tripId, itemId }: { tripId: string; itemId: string }) =>
      withToken((token) => deleteItineraryItem(token, workspaceId, tripId, itemId)),
    onSuccess: (_result, { tripId }) => refreshItinerary(tripId),
  });

  return {
    add,
    update,
    remove,
    addDestination,
    reorderDestinations,
    removeDestination,
    addItem,
    updateItem,
    removeItem,
  };
}

const selectPacking = (data: TripPacking) => data.items;

/** A trip's packing list. */
export function usePacking(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...packingOptions(withToken, workspaceId, tripId),
    select: selectPacking,
  });
  return {
    items: queryResource(query, "Couldn’t load the packing list."),
    reload: query.refetch,
  };
}

/**
 * Changes to one trip's packing list. Ticking an item off shows at once and rolls back if the
 * server refuses; every change then refreshes the trip, whose counts drive progress elsewhere.
 */
export function usePackingMutations(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const key = tripKeys.packing(workspaceId, tripId);
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.trip(workspaceId, tripId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(workspaceId) });
  };
  const storeList = (packing: TripPacking) => {
    queryClient.setQueryData(key, packing);
    refresh();
  };
  const changeCached = (change: (items: TripPackingItem[]) => TripPackingItem[]) =>
    queryClient.setQueryData<TripPacking>(key, (data) =>
      data ? { items: change(data.items) } : data,
    );

  const add = useMutation({
    mutationFn: (body: CreateTripPackingItemRequest) =>
      withToken((token) => createPackingItem(token, workspaceId, tripId, body)),
    onSuccess: (item) => {
      changeCached((items) => [...items, item]);
      refresh();
    },
  });
  const addMany = useMutation({
    mutationFn: (items: CreateTripPackingItemRequest[]) =>
      withToken((token) => addPackingItems(token, workspaceId, tripId, items)),
    onSuccess: storeList,
  });
  /** Copy another trip's list, unticked. */
  const copyFrom = useMutation({
    mutationFn: (sourceTripId: string) =>
      withToken(async (token) => {
        const source = await listPacking(token, workspaceId, sourceTripId);
        const items = source.items.map(({ label, category, quantity }) => ({
          label,
          category,
          quantity,
        }));
        return addPackingItems(token, workspaceId, tripId, items);
      }),
    onSuccess: storeList,
  });
  const toggle = useMutation({
    mutationFn: ({ item, packed }: { item: TripPackingItem; packed: boolean }) =>
      withToken((token) => updatePackingItem(token, workspaceId, tripId, item.id, { packed })),
    onMutate: async ({ item, packed }) => {
      await queryClient.cancelQueries({ queryKey: key });
      const previous = queryClient.getQueryData<TripPacking>(key);
      changeCached((items) =>
        items.map((entry) => (entry.id === item.id ? { ...entry, packed } : entry)),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      if (context?.previous) queryClient.setQueryData(key, context.previous);
    },
    onSettled: refresh,
  });
  const update = useMutation({
    mutationFn: ({ itemId, changes }: { itemId: string; changes: UpdateTripPackingItemRequest }) =>
      withToken((token) => updatePackingItem(token, workspaceId, tripId, itemId, changes)),
    onSuccess: (item) => {
      changeCached((items) => items.map((entry) => (entry.id === item.id ? item : entry)));
      refresh();
    },
  });
  const remove = useMutation({
    mutationFn: (itemId: string) =>
      withToken((token) => deletePackingItem(token, workspaceId, tripId, itemId)),
    onSuccess: (_result, itemId) => {
      changeCached((items) => items.filter((entry) => entry.id !== itemId));
      refresh();
    },
  });
  const setAll = useMutation({
    mutationFn: (packed: boolean) =>
      withToken((token) => setAllPacked(token, workspaceId, tripId, packed)),
    onSuccess: storeList,
  });

  return { add, addMany, copyFrom, toggle, update, remove, setAll };
}

const selectBookings = (data: TripBookings) => data.bookings;

/** A trip's bookings. */
export function useBookings(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...bookingsOptions(withToken, workspaceId, tripId),
    select: selectBookings,
  });
  return {
    bookings: queryResource(query, "Couldn’t load the bookings."),
    reload: query.refetch,
  };
}

/**
 * Add, change, and delete a trip's bookings. Each change also moves the trip's managed
 * reminder and the calendar, so those are refreshed too.
 */
export function useBookingMutations(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: tripKeys.trip(workspaceId, tripId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: tripKeys.allBookings(workspaceId) });
    void queryClient.invalidateQueries({ queryKey: reminderKeys.all(workspaceId) });
  };

  const add = useMutation({
    mutationFn: (body: CreateTripBookingRequest) =>
      withToken((token) => createBooking(token, workspaceId, tripId, body)),
    onSuccess: refresh,
  });
  const update = useMutation({
    mutationFn: ({
      bookingId,
      changes,
    }: {
      bookingId: string;
      changes: UpdateTripBookingRequest;
    }) => withToken((token) => updateBooking(token, workspaceId, tripId, bookingId, changes)),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (bookingId: string) =>
      withToken((token) => deleteBooking(token, workspaceId, tripId, bookingId)),
    onSuccess: refresh,
  });
  return { add, update, remove };
}

const selectAllBookings = (data: TripCalendarBookings) => data.bookings;

/** Every trip's bookings with the trip's name, for the calendar. Empty until loaded. */
export function useAllBookings(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...allBookingsOptions(withToken, workspaceId),
    select: selectAllBookings,
  });
  return query.data ?? [];
}

/** A trip's budget, what counts towards it per currency and category, and its expenses. */
export function useSpending(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const query = useQuery(spendingOptions(withToken, workspaceId, tripId));
  return {
    spending: queryResource(query, "Couldn’t load the trip’s spending."),
    reload: query.refetch,
  };
}

const selectSuggestions = (data: TripExpenseSuggestions) => data.expenses;

/** Finance expenses from around the trip's dates, for "Add from Finance". Only while `enabled`. */
export function useExpenseSuggestions(workspaceId: string, tripId: string, enabled: boolean) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...expenseSuggestionsOptions(withToken, workspaceId, tripId),
    select: selectSuggestions,
    enabled,
  });
  return {
    suggestions: queryResource(query, "Couldn’t load expenses from Finance."),
    reload: query.refetch,
  };
}

/**
 * Record, add, and remove a trip's expenses. The answer is the new spending summary; the trip
 * (its spent total), the list, and Finance (a recorded expense) are refreshed behind it.
 */
export function useExpenseMutations(workspaceId: string, tripId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const store = (spending: TripSpending) => {
    queryClient.setQueryData(tripKeys.spending(workspaceId, tripId), spending);
    void queryClient.invalidateQueries({
      queryKey: tripKeys.trip(workspaceId, tripId),
      predicate: (query) => query.queryKey.at(-1) !== "spending",
    });
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(workspaceId) });
  };

  const record = useMutation({
    mutationFn: (body: RecordTripExpenseRequest) =>
      withToken((token) => recordExpense(token, workspaceId, tripId, body)),
    onSuccess: (spending) => {
      store(spending);
      void queryClient.invalidateQueries({ queryKey: financeKeys.all(workspaceId) });
    },
  });
  const add = useMutation({
    mutationFn: (transactionIds: string[]) =>
      withToken((token) =>
        addExpenses(token, workspaceId, tripId, { transaction_ids: transactionIds }),
      ),
    onSuccess: store,
  });
  const remove = useMutation({
    mutationFn: (transactionId: string) =>
      withToken((token) => removeExpense(token, workspaceId, tripId, transactionId)),
    onSuccess: store,
  });
  return { record, add, remove };
}
