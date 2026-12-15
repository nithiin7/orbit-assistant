import type { WeeklyReview } from "@orbit/contracts";
import {
  CheckSquare,
  Footprints,
  type LucideIcon,
  Moon,
  PiggyBank,
  Repeat2,
  Timer,
} from "lucide-react";

import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { formatMoney } from "@/lib/finance";
import { formatFocusTime } from "@/lib/focus";
import { percent, shortDay } from "@/lib/review";
import { cn } from "@/utils/common";

import { EmptyBox, More, ReviewCard, Unavailable } from "./review-parts";

const SHOWN = 8;

/** Step one: what the last seven days held. */
export function LookBackStep({ review }: { review: WeeklyReview }) {
  const { completed, focus, habits, activity, budgets } = review.look_back;
  const habitRate = habits ? percent(habits.met, habits.met + habits.missed) : null;
  const days = activity?.days.length ?? 7;

  return (
    <div className="space-y-4">
      <ul
        aria-label="Your week in numbers"
        className="grid grid-cols-2 gap-3 @3xl/review:grid-cols-5"
      >
        <Tile icon={CheckSquare} tone="green" label="Tasks finished" value={completed?.total} />
        <Tile
          icon={Timer}
          tone="brand"
          label="Focus time"
          value={focus ? formatFocusTime(focus.focused_seconds) : undefined}
          detail={focus ? `${focus.sessions} sessions` : undefined}
        />
        <Tile
          icon={Repeat2}
          tone="violet"
          label="Habits kept"
          value={habits ? (habitRate === null ? "—" : `${habitRate}%`) : undefined}
          detail={
            habits && habitRate !== null
              ? `${habits.met} of ${habits.met + habits.missed}`
              : undefined
          }
        />
        <Tile
          icon={Footprints}
          tone="teal"
          label="Steps target met"
          value={activity ? `${activity.steps_days_met}/${days}` : undefined}
          detail="days"
        />
        <Tile
          icon={Moon}
          tone="blue"
          label="Sleep target met"
          value={activity ? `${activity.sleep_days_met}/${days}` : undefined}
          detail="days"
        />
      </ul>

      <div className="grid gap-4 @3xl/review:grid-cols-2">
        <ReviewCard icon={CheckSquare} tone="green" title="Finished" count={completed?.total}>
          {completed === null ? (
            <Unavailable what="your tasks" />
          ) : completed.items.length === 0 ? (
            <EmptyBox>Nothing finished this week. A fresh start is fine too.</EmptyBox>
          ) : (
            <>
              <ul className="space-y-1.5 text-sm">
                {completed.items.slice(0, SHOWN).map((task) => (
                  <li key={task.id} className="flex items-center gap-2">
                    <CheckSquare className="size-4 shrink-0 text-success" aria-hidden="true" />
                    <span className="truncate">{task.title}</span>
                  </li>
                ))}
              </ul>
              <More shown={Math.min(SHOWN, completed.items.length)} total={completed.total} />
            </>
          )}
        </ReviewCard>

        <ReviewCard icon={Repeat2} tone="violet" title="Habits">
          {habits === null ? (
            <Unavailable what="your habits" />
          ) : habits.habits.length === 0 ? (
            <EmptyBox>No habits were due this week.</EmptyBox>
          ) : (
            <ul className="space-y-3">
              {habits.habits.map((habit) => {
                const due = habit.met + habit.missed;
                return (
                  <li key={habit.id} className="space-y-1">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <span className="truncate">{habit.name}</span>
                      <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                        {habit.met} of {due}
                      </span>
                    </div>
                    <Bar part={habit.met} whole={due} className="bg-event-violet" />
                  </li>
                );
              })}
            </ul>
          )}
        </ReviewCard>

        <ReviewCard icon={Footprints} tone="teal" title="Steps and sleep">
          {activity === null ? (
            <Unavailable what="your activity" />
          ) : (
            <ul className="grid grid-cols-7 gap-2 text-center text-xs">
              {activity.days.map((day) => (
                <li key={day.day} className="space-y-1.5">
                  <DayBars
                    steps={day.steps / activity.steps_target}
                    sleep={day.sleep_s / activity.sleep_target_s}
                  />
                  <span className="block text-muted-foreground">
                    {shortDay(day.day).split(",")[0]}
                  </span>
                  <span className="sr-only">
                    {`${shortDay(day.day)}: ${day.steps.toLocaleString()} steps, ${(day.sleep_s / 3600).toFixed(1)} hours of sleep`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ReviewCard>

        <ReviewCard icon={PiggyBank} tone="amber" title="Spending against budgets">
          {budgets === null ? (
            <Unavailable what="your budgets" />
          ) : budgets.items.length === 0 ? (
            <EmptyBox>No budgets yet. Add one in Finance to see it here.</EmptyBox>
          ) : (
            <ul className="space-y-3">
              {budgets.items.map((budget) => (
                <li key={budget.ref.key} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-2 text-sm">
                    <span className="truncate">{budget.name}</span>
                    <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {formatMoney(budget.spent, budget.currency)} of{" "}
                      {formatMoney(budget.available, budget.currency)}
                    </span>
                  </div>
                  <Bar
                    part={budget.spent}
                    whole={budget.available}
                    className={cn(
                      budget.status === "exceeded"
                        ? "bg-destructive"
                        : budget.status === "near"
                          ? "bg-warning"
                          : "bg-success",
                    )}
                  />
                </li>
              ))}
            </ul>
          )}
        </ReviewCard>
      </div>
    </div>
  );
}

function Tile({
  icon,
  tone,
  label,
  value,
  detail,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  label: string;
  /** `undefined` when the part couldn't be read. */
  value: number | string | undefined;
  detail?: string;
}) {
  return (
    <li className="relative min-w-0 rounded-xl border bg-card p-4 shadow-elevation-1">
      <IconChip icon={icon} tone={tone} className="absolute top-3 right-3" />
      <p className="pr-9 text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value ?? "—"}</p>
      {value === undefined ? (
        <p className="text-xs text-muted-foreground">Couldn’t load</p>
      ) : detail ? (
        <p className="text-xs text-muted-foreground">{detail}</p>
      ) : null}
    </li>
  );
}

function Bar({ part, whole, className }: { part: number; whole: number; className: string }) {
  const share = whole <= 0 ? 0 : Math.min(1, part / whole);
  return (
    <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
      <div className={cn("h-full rounded-full", className)} style={{ width: `${share * 100}%` }} />
    </div>
  );
}

/** Two short bars for a day: steps and sleep as shares of their targets. */
function DayBars({ steps, sleep }: { steps: number; sleep: number }) {
  return (
    <div aria-hidden="true" className="flex h-16 items-end justify-center gap-1">
      {[
        { share: steps, className: steps >= 1 ? "bg-event-teal" : "bg-event-teal/40" },
        { share: sleep, className: sleep >= 1 ? "bg-event-blue" : "bg-event-blue/40" },
      ].map((bar, index) => (
        <div key={index} className="flex h-full w-2.5 items-end rounded-full bg-muted">
          <div
            className={cn("w-full rounded-full", bar.className)}
            style={{ height: `${Math.min(1, bar.share) * 100}%` }}
          />
        </div>
      ))}
    </div>
  );
}
