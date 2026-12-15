"use client";

import type { TodayOverview, TodayOverviewSection } from "@orbit/contracts";
import {
  AlarmClock,
  CalendarDays,
  CheckSquare,
  Clock,
  type LucideIcon,
  Moon,
  RefreshCw,
  Sparkles,
  Sun,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useState } from "react";

import { WeekPriorities } from "@/components/review/week-priorities";
import { WeeklyReviewPanel } from "@/components/review/weekly-review-view";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useBriefingSettings, useDailySummary } from "@/hooks/use-briefing";
import { useSnooze } from "@/hooks/use-snooze";
import { useTodayOverview } from "@/hooks/use-today-overview";
import { calendarHref } from "@/lib/calendar";
import { firstName, formatDayHeading, greeting, hourIn } from "@/lib/dashboard";
import { useCurrentUser } from "@/providers/auth";
import { cn } from "@/utils/common";
import { localParts } from "@/utils/time-zones";

import { BriefingSettingsDialog } from "./briefing-settings-dialog";
import { DaySummary, SummaryFailed, SummaryWriting } from "./day-summary";

/**
 * The top of the dashboard: a greeting, today's date in the user's time zone, and what today
 * holds across modules, each linking to where to act on it. With AI on, today's briefing is
 * summarized above the details: a message while it's written, then the summary itself.
 */
export function TodayWidget() {
  const user = useCurrentUser();
  const { resource, reload, refreshing, timeZone } = useTodayOverview();
  const daily = useDailySummary();
  const snooze = useSnooze();
  const [settingsOpen, setSettingsOpen] = useState(false);
  // The weekly review opens in the greeting, in place of the day's summary and details.
  const [reviewing, setReviewing] = useState(false);
  // After the review folds away, the greeting's details ease back in rather than snapping.
  const [returned, setReturned] = useState(false);
  const name = firstName(user.display_name);
  const hour = hourIn(timeZone);
  const hello = `${greeting(hour)}${name ? `, ${name}` : ""}`;
  // A faint sun by day and moon by night, behind the greeting.
  const Mark = hour >= 6 && hour < 18 ? Sun : Moon;

  return (
    <section aria-labelledby="today-heading" className="h-full">
      <Card
        className="@container/today relative h-full overflow-hidden rounded-2xl bg-linear-to-br from-brand-subtle/80 via-card to-card p-5 shadow-elevation-1 sm:p-6 @3xl/today:p-7"
        aria-busy={resource.status === "loading"}
      >
        <Mark
          aria-hidden="true"
          className="pointer-events-none absolute -top-8 -right-8 size-48 -rotate-12 text-brand opacity-[0.06]"
        />
        <div className="relative flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold tracking-wider text-brand uppercase">
              {resource.status === "success"
                ? formatDayHeading(resource.data.date)
                : "Here’s your day"}
            </p>
            <h2
              id="today-heading"
              className="text-2xl font-semibold tracking-tight text-balance @3xl/today:text-3xl"
            >
              {hello}
            </h2>
          </div>
          <Button
            variant="ghost"
            size="icon"
            className="size-8"
            aria-label="Refresh today’s overview"
            disabled={refreshing || resource.status === "loading"}
            onClick={reload}
          >
            <RefreshCw className={cn(refreshing && "animate-spin")} aria-hidden="true" />
          </Button>
        </div>

        {reviewing ? (
          <WeeklyReviewPanel
            onClose={() => {
              setReviewing(false);
              setReturned(true);
            }}
          />
        ) : (
          <div className={cn(returned && "animate-page-in")}>
            {daily.summary.status === "writing" ? <SummaryWriting /> : null}
            {daily.summary.status === "ready" ? (
              <DaySummary
                briefing={daily.summary.briefing}
                timeZone={timeZone}
                onRefresh={daily.refresh}
                onSettings={() => setSettingsOpen(true)}
                onSnooze={snooze.briefingItem}
              />
            ) : null}
            {daily.summary.status === "failed" ? (
              <SummaryFailed message={daily.summary.message} onRetry={daily.retry} />
            ) : null}
            <WeekPriorities
              today={localParts(new Date(), timeZone).date}
              onReview={() => setReviewing(true)}
            />

            {resource.status === "loading" ? (
              <div className="relative mt-5 grid grid-cols-2 gap-3 @2xl/today:grid-cols-4">
                <span className="sr-only">Loading today’s overview…</span>
                {[0, 1, 2, 3].map((item) => (
                  <Skeleton key={item} className="h-[5.5rem] rounded-xl" />
                ))}
              </div>
            ) : resource.status === "error" ? (
              <div role="alert" className="mt-5 flex flex-wrap items-center gap-3">
                <p className="text-sm text-muted-foreground">{resource.message}</p>
                <Button variant="outline" size="sm" onClick={reload}>
                  Try again
                </Button>
              </div>
            ) : (
              <TodayContent overview={resource.data} timeZone={timeZone} />
            )}
          </div>
        )}
      </Card>
      {settingsOpen ? (
        <BriefingSettings timeZone={timeZone} onClose={() => setSettingsOpen(false)} />
      ) : null}
    </section>
  );
}

/** The briefing's settings, once they've loaded. */
function BriefingSettings({ timeZone, onClose }: { timeZone: string; onClose: () => void }) {
  const { resource, save } = useBriefingSettings();
  if (resource.status === "error") {
    return (
      <p role="alert" className="mt-2 text-sm text-destructive">
        {resource.message}
      </p>
    );
  }
  if (resource.status !== "success") return null;
  return (
    <BriefingSettingsDialog
      settings={resource.data}
      timeZone={timeZone}
      onSave={save}
      onClose={onClose}
    />
  );
}

function TodayContent({ overview, timeZone }: { overview: TodayOverview; timeZone: string }) {
  const { tasks, events, reminders, habits } = overview;
  const missing = (section: TodayOverviewSection) => overview.unavailable.includes(section);
  const allDay = events?.today.filter((event) => event.all_day).length ?? 0;
  const next = events?.next;

  return (
    <div className="relative mt-5 space-y-4">
      <ul className="grid grid-cols-2 gap-3 @2xl/today:grid-cols-4">
        <Stat
          icon={CalendarDays}
          tone="blue"
          label="Events today"
          href={calendarHref({ view: "day", date: overview.date })}
          unavailable={missing("events")}
          value={events?.today.length}
          detail={allDay > 0 ? `${allDay} all day` : undefined}
        />
        <Stat
          icon={CheckSquare}
          tone="green"
          label="Tasks due"
          href="/tasks"
          unavailable={missing("tasks")}
          value={tasks?.due_today}
          detail={tasks && tasks.overdue > 0 ? `${tasks.overdue} overdue` : undefined}
          urgent={tasks !== null && tasks.overdue > 0}
        />
        <Stat
          icon={Sparkles}
          tone="violet"
          label="Habits done"
          href="/habits"
          unavailable={missing("habits")}
          value={habits ? `${habits.done}/${habits.total}` : undefined}
          detail={
            habits && habits.total > 0
              ? habits.remaining === 0
                ? "All done"
                : `${habits.remaining} to go`
              : undefined
          }
        />
        <Stat
          icon={AlarmClock}
          tone="amber"
          label="Reminders today"
          href="/reminders"
          unavailable={missing("reminders")}
          value={reminders?.pending}
        />
      </ul>
      {next ? (
        <p className="flex items-center gap-2 text-sm">
          <Clock className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="text-muted-foreground">Next:</span>
          <Link
            href={calendarHref({ view: "day", date: next.start.slice(0, 10) })}
            className="min-w-0 truncate rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {next.title}
          </Link>
          <span className="shrink-0 text-muted-foreground tabular-nums">
            {describeStart(next.start_at, overview.generated_at, timeZone)}
          </span>
        </p>
      ) : null}
      {overview.unavailable.length > 0 ? (
        <p className="text-xs text-muted-foreground">
          Some of today couldn’t load just now. The rest is up to date.
        </p>
      ) : null}
    </div>
  );
}

/** "at 15:00, in 2 h" today; a weekday and time later in the week. */
function describeStart(startAt: string, now: string, timeZone: string): string {
  const start = new Date(startAt);
  const minutes = Math.round((start.getTime() - Date.parse(now)) / 60_000);
  const sameDay =
    start.toLocaleDateString("en-CA", { timeZone }) ===
    new Date(now).toLocaleDateString("en-CA", { timeZone });
  const time = start.toLocaleTimeString([], { timeStyle: "short", timeZone });
  if (!sameDay) {
    return start.toLocaleString([], {
      weekday: "short",
      hour: "numeric",
      minute: "2-digit",
      timeZone,
    });
  }
  if (minutes < 60) return `at ${time}, in ${Math.max(minutes, 1)} min`;
  return `at ${time}, in ${Math.round(minutes / 60)} h`;
}

function Stat({
  icon,
  tone,
  label,
  href,
  value,
  detail,
  unavailable,
  urgent = false,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  label: string;
  href: string;
  value: ReactNode;
  detail?: string;
  unavailable: boolean;
  urgent?: boolean;
}) {
  return (
    <li>
      <Link
        href={href}
        className="relative block h-full rounded-xl border bg-card/80 p-4 backdrop-blur-sm transition-[transform,border-color,box-shadow] duration-150 outline-none hover:-translate-y-0.5 hover:border-foreground/15 hover:shadow-elevation-1 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
      >
        <IconChip icon={icon} tone={tone} className="absolute top-3 right-3 size-7 rounded-lg" />
        <span className="block pr-8 text-xs text-muted-foreground">{label}</span>
        <span className="mt-1 block text-2xl font-semibold tracking-tight tabular-nums">
          {unavailable ? (
            <>
              <span aria-hidden="true">—</span>
              <span className="sr-only">Couldn’t load</span>
            </>
          ) : (
            (value ?? 0)
          )}
        </span>
        {detail ? (
          <span
            className={cn("block text-xs", urgent ? "text-destructive" : "text-muted-foreground")}
          >
            {detail}
          </span>
        ) : null}
      </Link>
    </li>
  );
}
