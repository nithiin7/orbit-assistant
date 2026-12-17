"use client";

import type { AiMedicationReview, MedicationAdherenceDay } from "@orbit/contracts";
import { ChartColumn, CircleAlert, CircleCheck, Sparkles, X } from "lucide-react";

import { describeApiError } from "@/api/client";
import { Button } from "@/components/ui/button";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useAiReady, useReviewMedications } from "@/hooks/use-ai";
import { useMedicationHistory } from "@/hooks/use-medications";
import { processingLabel } from "@/lib/ai";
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
  const aiReady = useAiReady("health");
  const review = useReviewMedications(workspaceId);
  return (
    <Section
      icon={ChartColumn}
      tone="violet"
      title="Last 30 days"
      description="Scheduled doses only. Skipped doses count against the percentage."
      action={
        aiReady ? (
          <Button
            variant="ghost"
            size="sm"
            disabled={review.isPending}
            onClick={() => review.mutate({ days: HISTORY_DAYS })}
          >
            <Sparkles aria-hidden="true" />
            {review.data ? "Review again" : "Review with AI"}
          </Button>
        ) : null
      }
    >
      {review.isPending ? (
        <div
          aria-busy="true"
          aria-label="Reviewing"
          className="space-y-2 rounded-xl border bg-brand-subtle/30 p-4"
        >
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-2/3 text-sm" />
        </div>
      ) : review.isError ? (
        <p role="alert" className="text-sm font-medium text-destructive">
          {describeApiError(review.error, "Couldn’t write the review. Try again.")}
        </p>
      ) : review.data ? (
        <ReviewCard review={review.data} onDismiss={() => review.reset()} />
      ) : null}
      <Loaded resource={history} reload={() => void reload()} fallback={<HistorySkeleton />}>
        {(data) => <HistoryBody days={data.days} today={today} />}
      </Loaded>
    </Section>
  );
}

/** AI's words on the counts above: a short summary and what's going well or slipping. */
function ReviewCard({ review, onDismiss }: { review: AiMedicationReview; onDismiss: () => void }) {
  return (
    <div
      role="region"
      aria-label="AI review"
      className="relative space-y-3 rounded-xl border border-brand/25 bg-linear-to-br from-brand-subtle/60 to-card p-4"
    >
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 size-7"
        aria-label="Close the review"
        onClick={onDismiss}
      >
        <X aria-hidden="true" />
      </Button>
      <p className="pr-8 text-sm leading-relaxed">{review.summary}</p>
      {review.points.length > 0 ? (
        <ul className="space-y-1.5">
          {review.points.map((point) => {
            const Icon = point.tone === "good" ? CircleCheck : CircleAlert;
            return (
              <li key={point.text} className="flex items-start gap-2 text-sm">
                <Icon
                  aria-hidden="true"
                  className={cn(
                    "mt-0.5 size-4 shrink-0",
                    point.tone === "good" ? "text-success" : "text-warning",
                  )}
                />
                <span>
                  <span className="sr-only">
                    {point.tone === "good" ? "Going well: " : "Worth a look: "}
                  </span>
                  {point.text}
                </span>
              </li>
            );
          })}
        </ul>
      ) : null}
      <p className="text-xs text-muted-foreground">
        By {review.provider_name} · {processingLabel(review.processing)} · From doses Orbit counted,
        not medical advice.
      </p>
    </div>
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
