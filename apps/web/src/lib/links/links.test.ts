import type { RelatedRecord } from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import { groupRelated, linkableKinds, relatedFacts, relatedHref, relatedTitle } from "./links";

function record(overrides: Partial<RelatedRecord> & Pick<RelatedRecord, "kind">): RelatedRecord {
  return {
    id: "aaaaaaaa-0000-4000-8000-000000000001",
    title: "Title",
    status: "active",
    active: true,
    details: [],
    linked_at: "2026-12-01T09:00:00Z",
    ...overrides,
  };
}

describe("links", () => {
  it("links people, places, goals, trips, and projects only to tasks, notes, and documents", () => {
    for (const kind of ["person", "place", "savings_goal", "trip", "project"] as const) {
      expect(linkableKinds(kind)).toEqual(["task", "note", "document"]);
    }
    for (const kind of ["task", "note", "document"] as const) {
      expect(linkableKinds(kind)).toEqual(["person", "place", "savings_goal", "trip", "project"]);
    }
  });

  it("groups records by kind in display order, skipping empty kinds", () => {
    const note = record({ kind: "note" });
    const person = record({ kind: "person" });
    const task = record({ kind: "task" });
    expect(groupRelated([note, task, person])).toEqual([
      { kind: "person", records: [person] },
      { kind: "task", records: [task] },
      { kind: "note", records: [note] },
    ]);
  });

  it("opens records where search opens them", () => {
    const id = "aaaaaaaa-0000-4000-8000-000000000001";
    expect(relatedHref(record({ kind: "person", id }))).toBe(`/people?person=${id}`);
    expect(relatedHref(record({ kind: "task", id }))).toBe(`/tasks?task=${id}`);
  });

  it("describes records as search does, without their kind", () => {
    expect(relatedTitle(record({ kind: "note", title: " " }))).toBe("Untitled note");
    expect(
      relatedFacts(
        record({
          kind: "person",
          status: "friend",
          details: [{ key: "relationship", value: "friend" }],
        }),
      ),
    ).toEqual(["Friend"]);
    expect(relatedFacts(record({ kind: "task", status: "completed", active: false }))).toEqual([
      "Completed",
    ]);
  });
});
