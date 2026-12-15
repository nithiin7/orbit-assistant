"use client";

import type {
  CreateTripItineraryItemRequest,
  CreateTripRequest,
  Trip,
  TripItinerary,
  UpdateTripItineraryItemRequest,
  UpdateTripRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  addTripDestination,
  createItineraryItem,
  createTrip,
  deleteItineraryItem,
  deleteTrip,
  itineraryOptions,
  removeTripDestination,
  reorderTripDestinations,
  tripKeys,
  tripOptions,
  tripsOptions,
  updateItineraryItem,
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
  const refreshList = () =>
    void queryClient.invalidateQueries({ queryKey: tripKeys.list(workspaceId) });
  const storeTrip = (trip: Trip) => {
    queryClient.setQueryData(tripKeys.trip(workspaceId, trip.id), trip);
    refreshList();
  };
  const refreshItinerary = (tripId: string) =>
    void queryClient.invalidateQueries({ queryKey: tripKeys.itinerary(workspaceId, tripId) });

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
