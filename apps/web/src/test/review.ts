import type { ReviewTaskItem, WeeklyReview, WeekPlan } from "@orbit/contracts";

/** A Sunday: the review plans the week starting 2030-06-17. */
export const REVIEW_TODAY = "2030-06-16";
export const REVIEW_WEEK = "2030-06-17";

export function reviewTask(id: string, fields: Partial<ReviewTaskItem> = {}): ReviewTaskItem {
  return {
    id,
    title: id,
    priority: "none",
    due_date: null,
    completed_at: null,
    ...fields,
  };
}

export function taskList(...items: ReviewTaskItem[]) {
  return { items, total: items.length };
}

export function weekPlan(overrides: Partial<WeekPlan> = {}): WeekPlan {
  return {
    id: "plan-1",
    week_start: REVIEW_WEEK,
    priorities: [],
    completed_at: null,
    narrative: null,
    updated_at: "2030-06-16T18:00:00Z",
    ...overrides,
  };
}

/** A quiet week: every part loaded, nothing in it. */
export function weeklyReview(overrides: Partial<WeeklyReview> = {}): WeeklyReview {
  return {
    today: REVIEW_TODAY,
    timezone: "UTC",
    week_start: REVIEW_WEEK,
    look_back: {
      start: "2030-06-10",
      end: REVIEW_TODAY,
      completed: taskList(),
      focus: { focused_seconds: 0, sessions: 0 },
      habits: { habits: [], met: 0, missed: 0 },
      activity: {
        days: [],
        steps_target: 10_000,
        sleep_target_s: 28_800,
        steps_days_met: 0,
        sleep_days_met: 0,
      },
      budgets: { items: [], exceeded: 0, approaching: 0 },
    },
    clean_up: { overdue: taskList(), snoozed: taskList() },
    look_ahead: {
      start: "2030-06-17",
      end: "2030-06-23",
      events: [],
      tasks: taskList(),
      reminders: { items: [], represented_elsewhere: 0 },
      payments: { items: [], overdue: 0, due_today: 0, upcoming: 0 },
      investments: { sips: [], deposits: [] },
      people: { items: [], today: 0, total: 0 },
    },
    plan: null,
    unavailable: [],
    ...overrides,
  };
}
