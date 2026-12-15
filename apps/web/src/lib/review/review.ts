import type { ReviewTaskItem, WeeklyReview, WeekPlan } from "@orbit/contracts";
import { object, string } from "yup";

import { addDays, dayOfWeek } from "@/utils/dates";

/** At most this many priorities a week, as the API allows. */
export const MAX_PRIORITIES = 3;
/** Each priority's title, as the API allows. */
export const MAX_PRIORITY_TITLE = 200;

/** The review's steps, in order. `done` is the finished screen after the last. */
export const REVIEW_STEPS = [
  { id: "back", label: "Look back" },
  { id: "clean", label: "Clean up" },
  { id: "ahead", label: "Look ahead" },
  { id: "plan", label: "Plan" },
] as const;

export type ReviewStepId = (typeof REVIEW_STEPS)[number]["id"];
export type ReviewStep = ReviewStepId | "done";

/** The step named in `?step=`, else the first. */
export function parseStep(value: string | null): ReviewStep {
  if (value === "done") return "done";
  return REVIEW_STEPS.find((step) => step.id === value)?.id ?? "back";
}

/** The Monday of the week `day` (`YYYY-MM-DD`) is in. */
export function weekStartOf(day: string): string {
  return addDays(day, -((dayOfWeek(day) + 6) % 7));
}

/** The week a review on `today` plans: the coming one at the weekend, else this one. */
export function planningWeek(today: string): string {
  const monday = weekStartOf(today);
  const weekday = dayOfWeek(today);
  return weekday === 0 || weekday === 6 ? addDays(monday, 7) : monday;
}

/**
 * A nudge to review, for the dashboard: at the weekend until the coming week is planned, and on
 * weekdays while this week has no priorities. `plan` is the plan pinned today, if any.
 */
export function reviewPrompt(today: string, plan: WeekPlan | null): string | null {
  const week = planningWeek(today);
  if (plan?.week_start === week) return null;
  return week === weekStartOf(today) ? "Pick this week’s priorities" : "Plan next week";
}

/** `YYYY-MM-DD` as a short day, such as `Mon, Dec 16`. */
export function shortDay(day: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

/** A share as a whole percentage, or `null` with nothing to count. */
export function percent(part: number, whole: number): number | null {
  return whole === 0 ? null : Math.round((part / whole) * 100);
}

const PRIORITY_RANK: Record<ReviewTaskItem["priority"], number> = {
  high: 0,
  medium: 1,
  low: 2,
  none: 3,
};

/**
 * Tasks worth making a priority: what's overdue, snoozed, or due in the coming week, highest
 * priority and soonest first, without ones already chosen.
 */
export function prioritySuggestions(
  review: WeeklyReview,
  chosen: ReadonlySet<string>,
  limit = 6,
): ReviewTaskItem[] {
  const seen = new Set(chosen);
  const tasks: ReviewTaskItem[] = [];
  for (const list of [review.clean_up.overdue, review.clean_up.snoozed, review.look_ahead.tasks]) {
    for (const task of list?.items ?? []) {
      if (seen.has(task.id)) continue;
      seen.add(task.id);
      tasks.push(task);
    }
  }
  return tasks
    .sort(
      (a, b) =>
        PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] ||
        (a.due_date ?? "9999-12-31").localeCompare(b.due_date ?? "9999-12-31"),
    )
    .slice(0, limit);
}

/** A priority typed in rather than picked from tasks. */
export const ownPrioritySchema = object({
  title: string()
    .trim()
    .required("Name the priority.")
    .max(MAX_PRIORITY_TITLE, `Keep it to ${MAX_PRIORITY_TITLE} characters or fewer.`),
});
