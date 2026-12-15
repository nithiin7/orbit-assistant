import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { listRelatedRecords, type RecordRef } from "./requests";

/**
 * Cache keys for links between modules. Every key starts with the workspace ID, so one
 * workspace's links can never be served for another. As summaries of other modules' records,
 * they are marked stale after any mutation (`isSummaryQueryKey`). `null` never fetches.
 */
export const linkKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "links"] as const,
  related: (workspaceId: string | null, record: RecordRef) =>
    [...linkKeys.all(workspaceId), record.kind, record.id] as const,
};

/** The records linked to `record`. */
export function relatedRecordsOptions(
  withToken: WithToken,
  workspaceId: string | null,
  record: RecordRef,
) {
  return queryOptions({
    queryKey: linkKeys.related(workspaceId, record),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listRelatedRecords(token, workspaceId, record, { signal })),
  });
}
