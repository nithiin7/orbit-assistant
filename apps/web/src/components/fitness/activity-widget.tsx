"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { Activity, ActivityRequest } from "@orbit/contracts";
import { BellRing, Flame, Plus, Trophy } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { saveActivity } from "@/api/fitness";
import { WidgetBody, WidgetCard } from "@/components/dashboard/widget-card";
import { FormAlert, FormField } from "@/components/form-field";
import { useCelebration } from "@/components/habits/celebration";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspaceId, useViewerTimeZone } from "@/hooks/use-calendar";
import { useActivities, useFitnessAction, useFitnessProfile, useUnits } from "@/hooks/use-fitness";
import { todayIn } from "@/lib/calendar";
import { hourIn } from "@/lib/dashboard";
import {
  type ActivityGoals,
  activityGoals,
  activityNudge,
  changeForTotal,
  closedRings,
  type DayTotals,
  dayTotals,
  fitnessHref,
  formatNumber,
  parseRingTotal,
  RING_KEYS,
  type RingKey,
  ringProgress,
  ringsClosedBySave,
  ringStreak,
  ringTotalSchema,
  type RingTotalValues,
  type TotalRing,
  totalsByDay,
} from "@/lib/fitness";
import { cn } from "@/utils/common";

import { ActivityDialog } from "./activity";
import { ActivityRings, describeRings, ringCheer, RINGS } from "./activity-rings";

/** Active minutes one tap adds, recorded as a walk. */
const QUICK_MINUTES = [15, 30] as const;

/**
 * Today's activity rings on the dashboard, with the quickest ways to fill them: type the steps
 * or sleep a phone or watch shows, or add a walk in one tap. Only the signed-in person's own
 * entries, like everything in Health.
 */
export function ActivityRingsWidget() {
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();
  const today = todayIn(timeZone);
  const activities = useActivities(workspaceId);
  const profile = useFitnessProfile(workspaceId);
  const goals = activityGoals(
    profile.state.status === "success" ? profile.state.data.targets : null,
  );

  return (
    <WidgetCard
      tone="rose"
      title="Activity"
      icon={Flame}
      href={fitnessHref({ kind: "view", view: "activity" })}
      linkLabel="Open activity"
      busy={activities.state.status === "loading"}
    >
      {activities.state.status === "loading" ? (
        <RingsSkeleton />
      ) : (
        <WidgetBody resource={activities.state} reload={activities.reload} label="your activity">
          {({ activities: list }) =>
            workspaceId ? (
              <RingsBody
                workspaceId={workspaceId}
                list={list}
                goals={goals}
                today={today}
                hour={hourIn(timeZone)}
              />
            ) : null
          }
        </WidgetBody>
      )}
    </WidgetCard>
  );
}

/** The rings and three tiles, in place while today's entries load. */
function RingsSkeleton() {
  return (
    <div className="widget-body @container/rings p-5">
      <span className="sr-only">Loading your activity…</span>
      <div
        aria-hidden="true"
        className="grid items-center gap-5 @2xl/rings:grid-cols-[auto_1fr] @2xl/rings:gap-8"
      >
        <Skeleton className="mx-auto size-40 rounded-full @2xl/rings:size-48" />
        <div className="grid gap-3 @lg/rings:grid-cols-3 @2xl/rings:grid-cols-1 @5xl/rings:grid-cols-3">
          {RING_KEYS.map((ring) => (
            <Skeleton key={ring} className="h-28 rounded-xl" />
          ))}
        </div>
      </div>
    </div>
  );
}

function RingsBody({
  workspaceId,
  list,
  goals,
  today,
  hour,
}: {
  workspaceId: string;
  list: Activity[];
  goals: ActivityGoals;
  today: string;
  hour: number;
}) {
  const units = useUnits(workspaceId);
  const run = useFitnessAction(workspaceId);
  const { celebrate, celebration } = useCelebration();
  const [editing, setEditing] = useState<TotalRing | null>(null);
  const [logging, setLogging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState<string | null>(null);

  const byDay = totalsByDay(list);
  const totals = dayTotals(byDay, today);
  const progress = ringProgress(totals, goals);
  const closed = closedRings(progress);
  const allClosed = closed.length === RING_KEYS.length;
  const streak = ringStreak(byDay, goals, today);
  const nudge = activityNudge(totals, hour);

  function cheer(saved: Activity) {
    const next = ringCheer(ringsClosedBySave(list, saved, goals));
    if (next) celebrate(next);
  }

  async function save(id: string | null, body: ActivityRequest, message: string) {
    const saved = await run((token) => saveActivity(token, workspaceId, id, body), {
      touches: ["habits"],
    });
    cheer(saved);
    setStatus(message);
  }

  /**
   * Makes today's steps or sleep add up to `target`. Resolves to a message for the form when it
   * can't, and to `null` when it's saved (or nothing changed).
   */
  async function setTotal(ring: TotalRing, target: number): Promise<string | null> {
    const change = changeForTotal(list, today, ring, target);
    const amounts = (amount: number) =>
      ring === "steps" ? { steps: amount, duration_s: null } : { steps: null, duration_s: amount };
    const message = `Saved. ${describeTotal(ring, target)} today.`;
    switch (change.action) {
      case "none":
        return null;
      case "too_low":
        return (
          `Earlier entries today already add up to ${describeTotal(ring, change.others)}. ` +
          "Correct them in Health → Activity."
        );
      case "create":
        await save(
          null,
          { day: today, kind: ring, distance_m: null, note: "", ...amounts(change.amount) },
          message,
        );
        return null;
      case "update": {
        const entry = list.find((item) => item.id === change.id);
        if (!entry) return null;
        await save(
          entry.id,
          {
            day: entry.day,
            kind: entry.kind,
            distance_m: entry.distance_m,
            note: entry.note,
            ...amounts(change.amount),
          },
          message,
        );
        return null;
      }
    }
  }

  function addMinutes(minutes: number) {
    setError(null);
    setBusy(true);
    save(
      null,
      {
        day: today,
        kind: "walk",
        steps: null,
        distance_m: null,
        duration_s: minutes * 60,
        note: "",
      },
      `Added a ${minutes} minute walk.`,
    )
      .catch((reason: unknown) => setError(describeApiError(reason, "Couldn’t add it.")))
      .finally(() => setBusy(false));
  }

  return (
    <div className="widget-body @container/rings space-y-4 p-5">
      <p role="status" className="sr-only">
        {status}
      </p>
      {nudge && !allClosed ? (
        <p className="flex items-center gap-2 rounded-xl bg-event-rose/8 px-3 py-2 text-sm text-foreground/85">
          <BellRing className="size-4 shrink-0 text-event-rose" aria-hidden="true" />
          {nudge.message}
        </p>
      ) : null}

      <div className="grid items-center gap-5 @2xl/rings:grid-cols-[auto_1fr] @2xl/rings:gap-8">
        <div className="relative mx-auto">
          <ActivityRings
            key={today}
            progress={progress}
            label={describeRings(progress)}
            className="size-40 @2xl/rings:size-48"
          />
          <span
            aria-hidden="true"
            className="absolute inset-0 grid place-items-center text-sm font-semibold tabular-nums"
          >
            {allClosed ? (
              <Trophy className="size-6 animate-check-pop text-success" />
            ) : (
              `${closed.length}/${RING_KEYS.length}`
            )}
          </span>
        </div>

        <ul className="grid gap-3 @lg/rings:grid-cols-3 @2xl/rings:grid-cols-1 @5xl/rings:grid-cols-3">
          {RING_KEYS.map((ring) => (
            <RingTile key={ring} ring={ring} totals={totals} goals={goals} share={progress[ring]}>
              {ring === "active" ? (
                <div role="group" aria-label="Add active minutes" className="flex gap-1.5">
                  {QUICK_MINUTES.map((minutes) => (
                    <Button
                      key={minutes}
                      variant="soft"
                      size="sm"
                      className="h-7 flex-1 px-2 text-xs"
                      disabled={busy}
                      aria-label={`Add a ${minutes} minute walk`}
                      onClick={() => addMinutes(minutes)}
                    >
                      +{minutes} min
                    </Button>
                  ))}
                </div>
              ) : editing === ring ? (
                <TotalForm
                  ring={ring}
                  current={ring === "steps" ? totals.steps : totals.sleep_s}
                  onSave={async (target) => {
                    const problem = await setTotal(ring, target);
                    if (problem === null) setEditing(null);
                    return problem;
                  }}
                  onCancel={() => setEditing(null)}
                />
              ) : (
                <Button
                  variant="soft"
                  size="sm"
                  className="h-7 w-full text-xs"
                  onClick={() => {
                    setError(null);
                    setEditing(ring);
                  }}
                >
                  {ring === "steps" ? "Update steps" : "Update sleep"}
                </Button>
              )}
            </RingTile>
          ))}
        </ul>
      </div>

      <FormAlert message={error} />

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Flame
            className={cn("size-3.5", streak > 0 ? "text-event-orange" : "")}
            aria-hidden="true"
          />
          {streak > 0
            ? `${streak}-day streak of closing a ring`
            : "Close any ring to start a streak"}
        </p>
        <Button variant="ghost" size="sm" onClick={() => setLogging(true)}>
          <Plus aria-hidden="true" />
          Log a run, ride, or swim
        </Button>
      </div>

      {logging ? (
        <ActivityDialog
          workspaceId={workspaceId}
          editing={null}
          initial={{ kind: "run", day: today }}
          today={today}
          units={units}
          onClose={() => setLogging(false)}
          onSaved={cheer}
        />
      ) : null}
      {celebration}
    </div>
  );
}

/** "6,512 steps", "7.5 h of sleep". */
function describeTotal(ring: TotalRing, amount: number): string {
  return ring === "steps"
    ? `${formatNumber(amount)} steps`
    : `${formatNumber(amount / 3600, 1)} h of sleep`;
}

/** "18 / 30 min", "4,200 / 10,000", "6.5 / 8 h". */
function ringNumbers(ring: RingKey, totals: DayTotals, goals: ActivityGoals) {
  if (ring === "active") {
    return {
      value: formatNumber(totals.active_s / 60),
      goal: `/ ${formatNumber(goals.active_s / 60)} min`,
    };
  }
  if (ring === "steps") {
    return { value: formatNumber(totals.steps), goal: `/ ${formatNumber(goals.steps)}` };
  }
  return {
    value: formatNumber(totals.sleep_s / 3600, 1),
    goal: `/ ${formatNumber(goals.sleep_s / 3600, 1)} h`,
  };
}

function RingTile({
  ring,
  totals,
  goals,
  share,
  children,
}: {
  ring: RingKey;
  totals: DayTotals;
  goals: ActivityGoals;
  share: number;
  children: ReactNode;
}) {
  const style = RINGS[ring];
  const Icon = style.icon;
  const { value, goal } = ringNumbers(ring, totals, goals);
  const done = share >= 1;
  return (
    <li className="space-y-2 rounded-xl border bg-card/80 p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-2 text-sm font-medium">
          <span
            aria-hidden="true"
            className={cn("grid size-6 place-items-center rounded-lg", style.chip)}
          >
            <Icon className="size-3.5" />
          </span>
          {style.label}
        </span>
        <span
          className={cn(
            "text-xs tabular-nums",
            done ? "font-medium text-success" : "text-muted-foreground",
          )}
        >
          {done ? "Closed" : `${Math.round(share * 100)}%`}
        </span>
      </div>
      <p className="tabular-nums">
        <span className="text-lg font-semibold">{value}</span>{" "}
        <span className="text-xs text-muted-foreground">{goal}</span>
      </p>
      <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
        <div
          className={cn("h-full rounded-full transition-[width] duration-500", style.bar)}
          style={{ width: `${Math.min(100, Math.round(share * 100))}%` }}
        />
      </div>
      {children}
    </li>
  );
}

/** A one-field form for today's steps or hours of sleep, as a phone or watch shows them. */
function TotalForm({
  ring,
  current,
  onSave,
  onCancel,
}: {
  ring: TotalRing;
  /** Today's total so far: steps, or seconds of sleep. */
  current: number;
  /** Resolves to a message to show when it couldn't be saved, else `null`. */
  onSave: (target: number) => Promise<string | null>;
  onCancel: () => void;
}) {
  const id = useId();
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<RingTotalValues>({
    resolver: yupResolver(ringTotalSchema(ring)),
    defaultValues: {
      value: current > 0 ? (ring === "steps" ? String(current) : String(current / 3600)) : "",
    },
  });

  async function submit(values: RingTotalValues) {
    try {
      const problem = await onSave(parseRingTotal(ring, values));
      if (problem) setError("root.server", { message: problem });
    } catch (reason) {
      setError("root.server", { message: describeApiError(reason, "Couldn’t save it.") });
    }
  }

  return (
    <form
      aria-labelledby={`${id}-label`}
      className="space-y-2"
      onSubmit={(event) => void handleSubmit(submit)(event)}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation();
          onCancel();
        }
      }}
    >
      <span id={`${id}-label`} className="sr-only">
        {ring === "steps" ? "Today’s steps" : "Last night’s sleep"}
      </span>
      <FormField
        label={ring === "steps" ? "Steps today" : "Hours slept"}
        inputMode={ring === "steps" ? "numeric" : "decimal"}
        autoComplete="off"
        autoFocus
        className="h-8"
        {...register("value")}
        error={errors.value?.message}
      />
      <FormAlert message={errors.root?.server?.message ?? null} />
      <div className="flex gap-1.5">
        <Button type="submit" size="sm" className="h-7 flex-1 text-xs" disabled={isSubmitting}>
          Save
        </Button>
        <Button type="button" variant="ghost" size="sm" className="h-7 text-xs" onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
