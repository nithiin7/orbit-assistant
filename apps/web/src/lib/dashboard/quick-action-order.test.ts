import { describe, expect, it } from "vitest";

import {
  emptyQuickActionUsage,
  orderQuickActions,
  parseQuickActionUsage,
  quickActionIds,
  readQuickActionUsage,
  recordQuickActionUse,
  toggleQuickActionPin,
  writeQuickActionUsage,
} from "./quick-action-order";

describe("orderQuickActions", () => {
  it("keeps the default order with no usage", () => {
    expect(orderQuickActions(emptyQuickActionUsage)).toEqual([...quickActionIds]);
  });

  it("puts pinned actions first in pin order, then the most used, ties in default order", () => {
    const order = orderQuickActions({
      counts: { water: 5, expense: 2, note: 2, task: 9 },
      pinned: ["routine", "task"],
    });

    expect(order).toEqual([
      "routine",
      "task",
      "water",
      "note",
      "expense",
      "event",
      "reminder",
      "workout",
      "document",
      "activity",
    ]);
  });
});

describe("usage changes", () => {
  it("counts uses and toggles pins without changing the input", () => {
    const used = recordQuickActionUse(recordQuickActionUse(emptyQuickActionUsage, "note"), "note");
    expect(used.counts.note).toBe(2);
    expect(emptyQuickActionUsage.counts).toEqual({});

    const pinned = toggleQuickActionPin(used, "water");
    expect(pinned.pinned).toEqual(["water"]);
    expect(toggleQuickActionPin(pinned, "water").pinned).toEqual([]);
  });
});

describe("parseQuickActionUsage", () => {
  it("drops unknown ids, bad counts, and repeated pins", () => {
    const raw = JSON.stringify({
      counts: { task: 3, unknown: 4, note: -1, event: "2", water: 2.7 },
      pinned: ["water", "nope", "water", 3, "task"],
    });

    expect(parseQuickActionUsage(raw)).toEqual({
      counts: { task: 3, water: 2 },
      pinned: ["water", "task"],
    });
  });

  it("falls back to no usage for missing or unreadable values", () => {
    expect(parseQuickActionUsage(null)).toEqual(emptyQuickActionUsage);
    expect(parseQuickActionUsage("{not json")).toEqual(emptyQuickActionUsage);
    expect(parseQuickActionUsage("[1,2]")).toEqual(emptyQuickActionUsage);
  });

  it("stores usage per user", () => {
    writeQuickActionUsage("ada", { counts: { task: 1 }, pinned: ["note"] });

    expect(readQuickActionUsage("ada")).toEqual({ counts: { task: 1 }, pinned: ["note"] });
    expect(readQuickActionUsage("grace")).toEqual(emptyQuickActionUsage);
    localStorage.clear();
  });
});
