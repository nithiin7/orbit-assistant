import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getPinnedPlan, getWeeklyReview } from "./requests";

export const reviewKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "reviews"] as const,
  week: (workspaceId: string | null, timezone: string) =>
    ["workspaces", workspaceId, "reviews", "week", timezone] as const,
  pinned: (workspaceId: string | null, timezone: string) =>
    ["workspaces", workspaceId, "reviews", "pinned", timezone] as const,
};

export function weeklyReviewOptions(
  withToken: WithToken,
  workspaceId: string | null,
  timezone: string,
) {
  return queryOptions({
    queryKey: reviewKeys.week(workspaceId, timezone),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getWeeklyReview(token, workspaceId, timezone, { signal })),
  });
}

export function pinnedPlanOptions(
  withToken: WithToken,
  workspaceId: string | null,
  timezone: string,
) {
  return queryOptions({
    queryKey: reviewKeys.pinned(workspaceId, timezone),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getPinnedPlan(token, workspaceId, timezone, { signal })),
  });
}
