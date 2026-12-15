import type {
  PinnedPlan,
  ReviewSummaryRequest,
  WeeklyReview,
  WeekPlan,
  WeekPlanRequest,
} from "@orbit/contracts";

import { request, type Signal, toQueryString, workspacePath } from "../client";

/** The weekly review as of now in `timezone`, read live from each module. */
export function getWeeklyReview(
  token: string,
  workspaceId: string,
  timezone: string,
  { signal }: Signal = {},
): Promise<WeeklyReview> {
  return request<WeeklyReview>(
    `${workspacePath(workspaceId, "/reviews/week")}${toQueryString({ timezone })}`,
    { token, signal },
  );
}

/** The plan whose priorities apply today: this week's, or from the weekend before, the next. */
export function getPinnedPlan(
  token: string,
  workspaceId: string,
  timezone: string,
  { signal }: Signal = {},
): Promise<PinnedPlan> {
  return request<PinnedPlan>(
    `${workspacePath(workspaceId, "/reviews/pinned")}${toQueryString({ timezone })}`,
    { token, signal },
  );
}

/** Replace a week's priorities and say whether the review is finished. */
export function saveWeekPlan(
  token: string,
  workspaceId: string,
  body: WeekPlanRequest,
): Promise<WeekPlan> {
  return request<WeekPlan>(workspacePath(workspaceId, "/reviews/plan"), {
    method: "PUT",
    body,
    token,
  });
}

/** Ask the person's AI provider to summarize the review; kept with the week's plan. */
export function summarizeWeeklyReview(
  token: string,
  workspaceId: string,
  body: ReviewSummaryRequest,
): Promise<WeekPlan> {
  return request<WeekPlan>(workspacePath(workspaceId, "/reviews/summary"), {
    method: "POST",
    body,
    token,
  });
}
