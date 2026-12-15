"use client";

import type { MedicationAdherenceDay } from "@orbit/contracts";
import { ChartColumn } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { useMedicationHistory } from "@/hooks/use-medications";
import { type AdherenceDayState, adherenceDayState, adherenceSummary } from "@/lib/medications";
import { cn } from "@/utils/common";
import { addDays, formatCalendarDate } from "@/utils/dates";

import { Loaded, Section } from "../fitness/shared";

export const HISTORY_DAYS = 30;

const STATE_STYLES: Record<AdherenceDayState, string> = {
  none: "bg-muted",
  all: "bg-success",
  partial: "bg-warning",
  missed: "bg-destructive",
  pending: "border-2 border-dashed border-muted-foreground/40 bg-transparent",
};

const STATE_LABELS: Record<AdherenceDayState, string> = {
  none: "Nothing scheduled",
  all: "All taken",
  partial: "Some skipped",
  missed: "Missed a dose",
  pending: "Doses still to come",
};

const LEGEND: readonly AdherenceDayState[] = ["all", "partial", "missed", "none"];

/** The last 30 days of scheduled doses: how many were taken, and each day at a glance. */
export function MedicationHistory({ workspaceId, today }: { workspaceId: string; today: string }) {
  const start = addDays(today, -(HISTORY_DAYS - 1));
  const { history, reload } = useMedicationHistory(workspaceId, start, today);
  return (
    <Section
      icon={ChartColumn}
      tone="violet"
      title="Last 30 days"
      description="Scheduled doses only. Skipped doses count against the percentage."
    >
      <Loaded resource={history} reload={() => void reload()} fallback={<HistorySkeleton />}>
        {(data) => <HistoryBody days={data.days} today={today} />}
      </Loaded>
    </Section>
  );
}

function HistoryBody({ days, today }: { days: MedicationAdherenceDay[]; today: string }) {
  const summary = adherenceSummary(days, today);
  if (days.every((day) => day.scheduled === 0)) {
    return (
      <p className="text-sm text-muted-foreground">
        No scheduled doses in the last 30 days. As-needed doses aren’t counted here.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <dl className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
        <Stat label="Taken" value={summary.percent === null ? "–" : `${summary.percent}%`} />
        <Stat label="Days in a row" value={String(summary.streak)} hint="Every dose taken" />
        <Stat label="Missed" value={String(summary.missed)} />
        <Stat label="Skipped" value={String(summary.skipped)} />
      </dl>
      <ol className="grid grid-cols-10 gap-1.5 @xl:grid-cols-15" aria-label="Doses per day">
        {days.map((day) => {
          const state = adherenceDayState(day, today);
          const label = `${formatCalendarDate(day.date)}: ${STATE_LABELS[state]}${
            day.scheduled > 0 ? `, ${day.taken} of ${day.scheduled} taken` : ""
          }`;
          return (
            <li
              key={day.date}
              title={label}
              className={cn("aspect-square rounded-md", STATE_STYLES[state])}
            >
              <span className="sr-only">{label}</span>
            </li>
          );
        })}
      </ol>
      <ul
        className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground"
        aria-hidden="true"
      >
        {LEGEND.map((state) => (
          <li key={state} className="flex items-center gap-1.5">
            <span className={cn("size-2.5 rounded-sm", STATE_STYLES[state])} />
            {STATE_LABELS[state]}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="rounded-xl border p-3">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-2xl font-semibold tracking-tight tabular-nums">{value}</dd>
      {hint ? <dd className="text-xs text-muted-foreground">{hint}</dd> : null}
    </div>
  );
}

function HistorySkeleton() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 @xl:grid-cols-4">
        {[0, 1, 2, 3].map((stat) => (
          <Skeleton key={stat} className="h-18 rounded-xl" />
        ))}
      </div>
      <div className="grid grid-cols-10 gap-1.5 @xl:grid-cols-15">
        {Array.from({ length: HISTORY_DAYS }, (_, index) => (
          <Skeleton key={index} className="aspect-square rounded-md" />
        ))}
      </div>
    </div>
  );
}
