import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import {
  getSpending,
  getTrip,
  listAllBookings,
  listBookings,
  listExpenseSuggestions,
  listItinerary,
  listPacking,
  listTrips,
} from "./requests";

/**
 * Cache keys for a workspace's trips. Every key starts with the workspace ID, so one
 * workspace's results can never be served for another. `null` never fetches.
 */
export const tripKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "trips"] as const,
  list: (workspaceId: string | null) => [...tripKeys.all(workspaceId), "list"] as const,
  trip: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.all(workspaceId), "trip", tripId] as const,
  itinerary: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.trip(workspaceId, tripId), "itinerary"] as const,
  packing: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.trip(workspaceId, tripId), "packing"] as const,
  bookings: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.trip(workspaceId, tripId), "bookings"] as const,
  spending: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.trip(workspaceId, tripId), "spending"] as const,
  expenseSuggestions: (workspaceId: string | null, tripId: string) =>
    [...tripKeys.trip(workspaceId, tripId), "expense-suggestions"] as const,
  /** Every trip's bookings, for the calendar. */
  allBookings: (workspaceId: string | null) =>
    [...tripKeys.all(workspaceId), "all-bookings"] as const,
};

export function tripsOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: tripKeys.list(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listTrips(token, workspaceId, { signal })),
  });
}

/** One trip with its destinations. */
export function tripOptions(withToken: WithToken, workspaceId: string | null, tripId: string) {
  return queryOptions({
    queryKey: tripKeys.trip(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => getTrip(token, workspaceId, tripId, { signal })),
  });
}

/** A trip's itinerary, by day. */
export function itineraryOptions(withToken: WithToken, workspaceId: string | null, tripId: string) {
  return queryOptions({
    queryKey: tripKeys.itinerary(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listItinerary(token, workspaceId, tripId, { signal })),
  });
}

/** A trip's packing list. */
export function packingOptions(withToken: WithToken, workspaceId: string | null, tripId: string) {
  return queryOptions({
    queryKey: tripKeys.packing(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listPacking(token, workspaceId, tripId, { signal })),
  });
}

/** A trip's bookings. */
export function bookingsOptions(withToken: WithToken, workspaceId: string | null, tripId: string) {
  return queryOptions({
    queryKey: tripKeys.bookings(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listBookings(token, workspaceId, tripId, { signal })),
  });
}

/** Every trip's bookings, for the calendar. */
export function allBookingsOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: tripKeys.allBookings(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listAllBookings(token, workspaceId, { signal })),
  });
}

/** A trip's budget and what counts towards it. */
export function spendingOptions(withToken: WithToken, workspaceId: string | null, tripId: string) {
  return queryOptions({
    queryKey: tripKeys.spending(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => getSpending(token, workspaceId, tripId, { signal })),
  });
}

/** Finance expenses from around the trip's dates that could count towards it. */
export function expenseSuggestionsOptions(
  withToken: WithToken,
  workspaceId: string | null,
  tripId: string,
) {
  return queryOptions({
    queryKey: tripKeys.expenseSuggestions(workspaceId, tripId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listExpenseSuggestions(token, workspaceId, tripId, { signal })),
  });
}
