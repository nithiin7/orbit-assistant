import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getTrip, listItinerary, listPacking, listTrips } from "./requests";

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
