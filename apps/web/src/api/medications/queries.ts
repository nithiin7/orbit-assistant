import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getMedicationDay, getMedicationHistory, listMedications } from "./requests";

/**
 * Cache keys for the signed-in person's medications in a workspace. Every key starts with the
 * workspace ID, so one workspace's results can never be served for another. `null` never
 * fetches.
 */
export const medicationKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "medications"] as const,
  list: (workspaceId: string | null, archived: boolean) =>
    [...medicationKeys.all(workspaceId), "list", archived ? "stopped" : "active"] as const,
  day: (workspaceId: string | null, day: string) =>
    [...medicationKeys.all(workspaceId), "day", day] as const,
  history: (workspaceId: string | null, start: string, end: string) =>
    [...medicationKeys.all(workspaceId), "history", start, end] as const,
};

export function medicationsOptions(
  withToken: WithToken,
  workspaceId: string | null,
  archived = false,
) {
  return queryOptions({
    queryKey: medicationKeys.list(workspaceId, archived),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listMedications(token, workspaceId, { archived, signal })),
  });
}

export function medicationDayOptions(
  withToken: WithToken,
  workspaceId: string | null,
  day: string,
) {
  return queryOptions({
    queryKey: medicationKeys.day(workspaceId, day),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getMedicationDay(token, workspaceId, day, { signal })),
  });
}

export function medicationHistoryOptions(
  withToken: WithToken,
  workspaceId: string | null,
  start: string,
  end: string,
) {
  return queryOptions({
    queryKey: medicationKeys.history(workspaceId, start, end),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getMedicationHistory(token, workspaceId, start, end, { signal })),
  });
}
