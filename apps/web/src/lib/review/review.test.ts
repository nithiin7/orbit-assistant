import { describe, expect, it } from "vitest";

import { reviewTask as task, taskList, weeklyReview, weekPlan } from "@/test/review";

import {
  parseStep,
  percent,
  planningWeek,
  prioritySuggestions,
  reviewPrompt,
  weekStartOf,
} from "./review";

// 2030-06-10 is a Monday.
const MONDAY = "2030-06-10";

function plan(week_start: string) {
  return weekPlan({ week_start, priorities: [{ title: "Rest", task_id: null, done: false }] });
}

describe("weeks", () => {
  it("starts weeks on Monday", () => {
    expect(weekStartOf("2030-06-16")).toBe(MONDAY); // Sunday
    expect(weekStartOf("2030-06-12")).toBe(MONDAY);
    expect(weekStartOf(MONDAY)).toBe(MONDAY);
  });

  it("plans the coming week at the weekend", () => {
    expect(planningWeek("2030-06-14")).toBe(MONDAY); // Friday
    expect(planningWeek("2030-06-15")).toBe("2030-06-17");
    expect(planningWeek("2030-06-16")).toBe("2030-06-17");
  });

  it("nudges until the week being planned has a plan", () => {
    expect(reviewPrompt("2030-06-12", null)).toBe("Pick this week’s priorities");
    expect(reviewPrompt("2030-06-12", plan(MONDAY))).toBeNull();
    expect(reviewPrompt("2030-06-16", plan(MONDAY))).toBe("Plan next week");
    expect(reviewPrompt("2030-06-16", plan("2030-06-17"))).toBeNull();
  });
});

describe("parseStep", () => {
  it("falls back to the first step", () => {
    expect(parseStep(null)).toBe("back");
    expect(parseStep("nope")).toBe("back");
    expect(parseStep("plan")).toBe("plan");
    expect(parseStep("done")).toBe("done");
  });
});

describe("percent", () => {
  it("is null with nothing to count", () => {
    expect(percent(0, 0)).toBeNull();
    expect(percent(2, 3)).toBe(67);
  });
});

describe("prioritySuggestions", () => {
  it("ranks by priority then due date, without duplicates or chosen tasks", () => {
    const base = weeklyReview();
    const review = weeklyReview({
      clean_up: {
        overdue: taskList(task("late", { due_date: "2030-06-01" })),
        snoozed: taskList(task("urgent", { priority: "high" }), task("chosen")),
      },
      look_ahead: {
        ...base.look_ahead,
        tasks: taskList(task("soon", { due_date: "2030-06-12" }), task("late")),
      },
    });

    expect(prioritySuggestions(review, new Set(["chosen"])).map((t) => t.id)).toEqual([
      "urgent",
      "late",
      "soon",
    ]);
  });
});
