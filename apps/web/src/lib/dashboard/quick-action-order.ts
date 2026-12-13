/**
 * The order of the dashboard's quick action pills: pinned ones first, in the order they were
 * pinned, then the rest by how often they're used, ties in the default order. Use counts and
 * pins are saved per user in this browser only; they never leave it.
 */
export const quickActionIds = [
  "task",
  "note",
  "event",
  "reminder",
  "expense",
  "workout",
  "document",
  "water",
  "activity",
  "routine",
] as const;

export type QuickActionId = (typeof quickActionIds)[number];

export type QuickActionUsage = {
  counts: Partial<Record<QuickActionId, number>>;
  pinned: QuickActionId[];
};

export const emptyQuickActionUsage: QuickActionUsage = { counts: {}, pinned: [] };

export function quickActionUsageKey(userId: string): string {
  return `orbit:quick-actions:${userId}`;
}

function isQuickActionId(value: unknown): value is QuickActionId {
  return quickActionIds.some((id) => id === value);
}

/** Read stored usage. It comes from browser storage, so anything unexpected is dropped. */
export function parseQuickActionUsage(raw: string | null): QuickActionUsage {
  if (raw === null) return emptyQuickActionUsage;
  let stored: unknown;
  try {
    stored = JSON.parse(raw);
  } catch {
    return emptyQuickActionUsage;
  }
  if (typeof stored !== "object" || stored === null) return emptyQuickActionUsage;
  const counts: QuickActionUsage["counts"] = {};
  if ("counts" in stored && typeof stored.counts === "object" && stored.counts !== null) {
    for (const [id, count] of Object.entries(stored.counts)) {
      if (isQuickActionId(id) && typeof count === "number" && Number.isFinite(count) && count > 0) {
        counts[id] = Math.floor(count);
      }
    }
  }
  const pinned: QuickActionId[] = [];
  if ("pinned" in stored && Array.isArray(stored.pinned)) {
    for (const id of stored.pinned) {
      if (isQuickActionId(id) && !pinned.includes(id)) pinned.push(id);
    }
  }
  return { counts, pinned };
}

export function readQuickActionUsage(userId: string): QuickActionUsage {
  try {
    return parseQuickActionUsage(localStorage.getItem(quickActionUsageKey(userId)));
  } catch {
    return emptyQuickActionUsage;
  }
}

export function writeQuickActionUsage(userId: string, usage: QuickActionUsage): void {
  try {
    localStorage.setItem(quickActionUsageKey(userId), JSON.stringify(usage));
  } catch {
    // Storage can be unavailable (private mode, blocked site data); the order then resets.
  }
}

export function clearQuickActionUsage(userId: string): void {
  try {
    localStorage.removeItem(quickActionUsageKey(userId));
  } catch {
    // Nothing stored to clear.
  }
}

export function recordQuickActionUse(usage: QuickActionUsage, id: QuickActionId): QuickActionUsage {
  return { ...usage, counts: { ...usage.counts, [id]: (usage.counts[id] ?? 0) + 1 } };
}

export function toggleQuickActionPin(usage: QuickActionUsage, id: QuickActionId): QuickActionUsage {
  return {
    ...usage,
    pinned: usage.pinned.includes(id)
      ? usage.pinned.filter((pinned) => pinned !== id)
      : [...usage.pinned, id],
  };
}

export function orderQuickActions(usage: QuickActionUsage): QuickActionId[] {
  const rest = quickActionIds
    .filter((id) => !usage.pinned.includes(id))
    // Array sort is stable, so equal counts keep the default order.
    .sort((a, b) => (usage.counts[b] ?? 0) - (usage.counts[a] ?? 0));
  return [...usage.pinned, ...rest];
}
