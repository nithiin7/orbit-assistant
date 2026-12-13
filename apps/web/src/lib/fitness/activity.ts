import type { Activity, ActivityKind, FitnessProfile } from "@orbit/contracts";

import { addDays } from "@/utils/dates";

/** The three daily rings, outermost first. */
export type RingKey = "active" | "steps" | "sleep";

export const RING_KEYS: readonly RingKey[] = ["active", "steps", "sleep"];

export type ActivityGoals = { steps: number; active_s: number; sleep_s: number };

/** Used for any ring the person hasn't set a goal for. */
export const DEFAULT_ACTIVITY_GOALS: ActivityGoals = {
  steps: 10_000,
  active_s: 30 * 60,
  sleep_s: 8 * 60 * 60,
};

/** Kinds that count as active time for the Active ring. */
export const ACTIVE_KINDS: readonly ActivityKind[] = ["walk", "run", "cycle", "swim", "cardio"];

export function activityGoals(
  targets: FitnessProfile["targets"] | null | undefined,
): ActivityGoals {
  return {
    steps: targets?.steps ?? DEFAULT_ACTIVITY_GOALS.steps,
    active_s: targets?.active_s ?? DEFAULT_ACTIVITY_GOALS.active_s,
    sleep_s: targets?.sleep_s ?? DEFAULT_ACTIVITY_GOALS.sleep_s,
  };
}

type Entry = Pick<Activity, "day" | "kind" | "steps" | "distance_m" | "duration_s">;

export type DayTotals = {
  steps: number;
  active_s: number;
  sleep_s: number;
  distance_m: number;
  rest: boolean;
  entries: number;
};

const EMPTY_DAY: DayTotals = {
  steps: 0,
  active_s: 0,
  sleep_s: 0,
  distance_m: 0,
  rest: false,
  entries: 0,
};

function addEntry(totals: DayTotals, entry: Entry): DayTotals {
  const active = ACTIVE_KINDS.includes(entry.kind);
  return {
    steps: totals.steps + (entry.kind === "steps" ? (entry.steps ?? 0) : 0),
    active_s: totals.active_s + (active ? (entry.duration_s ?? 0) : 0),
    sleep_s: totals.sleep_s + (entry.kind === "sleep" ? (entry.duration_s ?? 0) : 0),
    distance_m: totals.distance_m + (active ? (entry.distance_m ?? 0) : 0),
    rest: totals.rest || entry.kind === "rest_day",
    entries: totals.entries + 1,
  };
}

/** Each day's totals, by `YYYY-MM-DD`. Days with nothing logged are absent. */
export function totalsByDay(entries: readonly Entry[]): Map<string, DayTotals> {
  const days = new Map<string, DayTotals>();
  for (const entry of entries) {
    days.set(entry.day, addEntry(days.get(entry.day) ?? EMPTY_DAY, entry));
  }
  return days;
}

export function dayTotals(days: Map<string, DayTotals>, day: string): DayTotals {
  return days.get(day) ?? EMPTY_DAY;
}

/** Each ring's share of its goal. Above 1 when the goal is passed. */
export type RingProgress = Record<RingKey, number>;

export function ringProgress(totals: DayTotals, goals: ActivityGoals): RingProgress {
  return {
    active: totals.active_s / goals.active_s,
    steps: totals.steps / goals.steps,
    sleep: totals.sleep_s / goals.sleep_s,
  };
}

export function closedRings(progress: RingProgress): RingKey[] {
  return RING_KEYS.filter((key) => progress[key] >= 1);
}

/** The `count` days ending on `today`, oldest first. */
export function recentDays(today: string, count = 7): string[] {
  return Array.from({ length: count }, (_, index) => addDays(today, index - count + 1));
}

/**
 * Days in a row with at least one ring closed, ending today. Today only counts once it has a
 * closed ring, so the streak doesn't look broken in the morning. Rest days keep a streak going
 * without adding to it.
 */
export function ringStreak(days: Map<string, DayTotals>, goals: ActivityGoals, today: string) {
  let streak = 0;
  for (let offset = 0; offset < 366; offset += 1) {
    const day = addDays(today, -offset);
    const totals = dayTotals(days, day);
    if (closedRings(ringProgress(totals, goals)).length > 0) streak += 1;
    else if (totals.rest) continue;
    else if (offset > 0) break;
  }
  return streak;
}

export type PeriodSummary = {
  steps: number;
  active_s: number;
  distance_m: number;
  /** Average over the nights with sleep logged, or `null` with none. */
  averageSleep_s: number | null;
  /** Days with every ring closed. */
  perfectDays: number;
};

export function summarizeDays(
  days: Map<string, DayTotals>,
  goals: ActivityGoals,
  range: readonly string[],
): PeriodSummary {
  let steps = 0;
  let active = 0;
  let distance = 0;
  let sleep = 0;
  let nights = 0;
  let perfect = 0;
  for (const day of range) {
    const totals = dayTotals(days, day);
    steps += totals.steps;
    active += totals.active_s;
    distance += totals.distance_m;
    if (totals.sleep_s > 0) {
      sleep += totals.sleep_s;
      nights += 1;
    }
    if (closedRings(ringProgress(totals, goals)).length === RING_KEYS.length) perfect += 1;
  }
  return {
    steps,
    active_s: active,
    distance_m: distance,
    averageSleep_s: nights > 0 ? Math.round(sleep / nights) : null,
    perfectDays: perfect,
  };
}

/**
 * The rings a save newly closes on its day, comparing the day before and after replacing the
 * edited entry (if any) with the saved one, and whether every ring is closed after it.
 */
export function ringsClosedBySave(
  entries: readonly (Entry & { id: string })[],
  saved: Entry & { id: string },
  goals: ActivityGoals,
): { closed: RingKey[]; allClosed: boolean } {
  const before = entries.filter((entry) => entry.day === saved.day);
  const after = [...before.filter((entry) => entry.id !== saved.id), saved];
  const was = closedRings(ringProgress(dayTotals(totalsByDay(before), saved.day), goals));
  const now = closedRings(ringProgress(dayTotals(totalsByDay(after), saved.day), goals));
  return {
    closed: now.filter((key) => !was.includes(key)),
    allClosed: now.length === RING_KEYS.length,
  };
}

/** A ring whose day total people read off another device and type in: steps or sleep. */
export type TotalRing = "steps" | "sleep";

type Logged = Entry & { id: string };

/**
 * How to make a day's steps or sleep total `target` (steps, or seconds of sleep): add an entry
 * when there is none, otherwise change the most recent one by the difference. `entries` are
 * newest first, as the API lists them. `too_low` means older entries already add up to more than
 * the target, so only editing them by hand can bring it down.
 */
export type TotalChange =
  | { action: "none" }
  | { action: "create"; amount: number }
  | { action: "update"; id: string; amount: number }
  | { action: "too_low"; others: number };

export function changeForTotal(
  entries: readonly Logged[],
  day: string,
  ring: TotalRing,
  target: number,
): TotalChange {
  const amountOf = (entry: Logged) => (ring === "steps" ? entry.steps : entry.duration_s) ?? 0;
  const same = entries.filter((entry) => entry.day === day && entry.kind === ring);
  const total = same.reduce((sum, entry) => sum + amountOf(entry), 0);
  if (total === target) return { action: "none" };
  const [latest] = same;
  if (!latest) return { action: "create", amount: target };
  const others = total - amountOf(latest);
  if (target <= others) return { action: "too_low", others };
  return { action: "update", id: latest.id, amount: target - others };
}

/** A gentle prompt to log what's most likely missing, or `null` when nothing needs one. */
export type ActivityNudge = { ring: RingKey | null; message: string };

/**
 * What to ask for at this hour of the person's day: last night's sleep in the morning, the
 * day's steps from the evening, or anything at all while nothing is logged.
 */
export function activityNudge(totals: DayTotals, hour: number): ActivityNudge | null {
  if (hour >= 4 && hour < 12 && totals.sleep_s === 0) {
    return { ring: "sleep", message: "How did you sleep? Add last night’s hours." };
  }
  if (hour >= 18 && totals.steps === 0 && !totals.rest) {
    return { ring: "steps", message: "Add today’s steps from your phone or watch." };
  }
  if (totals.entries === 0) {
    return { ring: null, message: "Nothing logged yet today. One tap below is enough." };
  }
  return null;
}
