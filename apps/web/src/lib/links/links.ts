import type { RecordLinkKind, RelatedRecord } from "@orbit/contracts";

import { describeHit, hitTitle, searchResultHref } from "@/lib/search";

/** Who, where, or what for: the records tasks, notes, and documents relate to. */
export const SUBJECT_KINDS = [
  "person",
  "place",
  "savings_goal",
  "trip",
  "project",
] as const satisfies readonly RecordLinkKind[];

/** The records that relate to people, places, goals, trips, and projects. */
export const ITEM_KINDS = ["task", "note", "document"] as const satisfies readonly RecordLinkKind[];

/** Display order: people, places, goals, trips, and projects first, then tasks, notes, documents. */
export const LINK_KIND_ORDER: readonly RecordLinkKind[] = [...SUBJECT_KINDS, ...ITEM_KINDS];

export const LINK_KIND_LABELS: Record<RecordLinkKind, { one: string; many: string }> = {
  person: { one: "Person", many: "People" },
  place: { one: "Place", many: "Places" },
  savings_goal: { one: "Savings goal", many: "Savings goals" },
  trip: { one: "Trip", many: "Trips" },
  project: { one: "Project", many: "Projects" },
  task: { one: "Task", many: "Tasks" },
  note: { one: "Note", many: "Notes" },
  document: { one: "Document", many: "Documents" },
};

/** The kinds a record of `kind` can be linked to: the other side of a link. */
export function linkableKinds(kind: RecordLinkKind): readonly RecordLinkKind[] {
  return (SUBJECT_KINDS as readonly RecordLinkKind[]).includes(kind) ? ITEM_KINDS : SUBJECT_KINDS;
}

export function isLinkKind(value: string): value is RecordLinkKind {
  return (LINK_KIND_ORDER as readonly string[]).includes(value);
}

/** Where a related record opens: the same page a search result for it opens. */
export function relatedHref(record: Pick<RelatedRecord, "kind" | "id" | "status">): string {
  return searchResultHref({
    entity_type: record.kind,
    id: record.id,
    status: record.status,
    day: null,
  });
}

/** A record's title, or a stand-in for an untitled note. */
export function relatedTitle(record: Pick<RelatedRecord, "kind" | "title">): string {
  return hitTitle({ entity_type: record.kind, title: record.title });
}

/** Short facts about a record, as search shows them, without its kind (lists group by it). */
export function relatedFacts(
  record: Pick<RelatedRecord, "kind" | "status" | "active" | "details">,
): string[] {
  return describeHit({
    entity_type: record.kind,
    status: record.status,
    active: record.active,
    day: null,
    details: record.details,
  }).slice(1);
}

/** Records grouped by kind, in display order, skipping empty groups. */
export function groupRelated(
  records: readonly RelatedRecord[],
): { kind: RecordLinkKind; records: RelatedRecord[] }[] {
  return LINK_KIND_ORDER.map((kind) => ({
    kind,
    records: records.filter((record) => record.kind === kind),
  })).filter((group) => group.records.length > 0);
}
