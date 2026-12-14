import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getVehicle, listVehicles } from "./requests";

/**
 * Cache keys for the signed-in person's garage in a workspace. Every key starts with the
 * workspace ID, so one workspace's results can never be served for another. `null` never
 * fetches.
 */
export const garageKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "garage"] as const,
  list: (workspaceId: string | null, archived: boolean) =>
    [...garageKeys.all(workspaceId), "list", archived ? "archived" : "active"] as const,
  vehicle: (workspaceId: string | null, vehicleId: string) =>
    [...garageKeys.all(workspaceId), "vehicle", vehicleId] as const,
};

/** Your vehicles: archived ones only when `archived`, otherwise the others. */
export function garageOptions(withToken: WithToken, workspaceId: string | null, archived = false) {
  return queryOptions({
    queryKey: garageKeys.list(workspaceId, archived),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listVehicles(token, workspaceId, { archived, signal })),
  });
}

/** One vehicle with every paper, service, and fuel entry. */
export function vehicleOptions(
  withToken: WithToken,
  workspaceId: string | null,
  vehicleId: string,
) {
  return queryOptions({
    queryKey: garageKeys.vehicle(workspaceId, vehicleId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getVehicle(token, workspaceId, vehicleId, { signal })),
  });
}
