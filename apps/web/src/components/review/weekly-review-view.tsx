"use client";

import type { WeeklyReview } from "@orbit/contracts";
import { ArrowLeft, ArrowRight, CalendarCheck2, Check } from "lucide-react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";

import { buttonVariants } from "@/components/ui/button";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useWeeklyReview } from "@/hooks/use-weekly-review";
import {
  parseStep,
  REVIEW_STEPS,
  type ReviewStep,
  type ReviewStepId,
  shortDay,
} from "@/lib/review";
import { cn } from "@/utils/common";

import { CleanUpStep } from "./clean-up-step";
import { LookAheadStep } from "./look-ahead-step";
import { LookBackStep } from "./look-back-step";
import { PlanStep, ReviewDone } from "./plan-step";
import { LoadError } from "./review-parts";

const STEP_TEXT: Record<ReviewStep, { title: string; detail: string }> = {
  back: {
    title: "Look back on your week",
    detail: "What you finished, how your habits went, and how the days added up.",
  },
  clean: {
    title: "Clean up what slipped",
    detail: "Each overdue or snoozed task gets one choice: do it, move it, snooze it, or drop it.",
  },
  ahead: {
    title: "See what’s coming",
    detail: "Your calendar, people’s dates, bills, SIPs, and reminders for the next seven days.",
  },
  plan: {
    title: "Pick your priorities",
    detail: "Up to three things that would make the week a good one.",
  },
  done: {
    title: "Your week is planned",
    detail: "Your priorities are pinned to the dashboard and your daily briefing.",
  },
};

export function stepHref(step: ReviewStep): string {
  return `/review?step=${step}`;
}

/** The weekly review: a guided flow through four steps, with the step in `?step=`. */
export function WeeklyReviewView() {
  return (
    <Suspense fallback={<ReviewSkeleton />}>
      <ReviewFlow />
    </Suspense>
  );
}

function ReviewFlow() {
  const params = useSearchParams();
  const step = parseStep(params.get("step"));
  const { resource, reload, timeZone } = useWeeklyReview();

  if (resource.status === "loading") return <ReviewSkeleton />;
  if (resource.status === "error") {
    return <LoadError message={resource.message} onRetry={reload} />;
  }
  const review = resource.data;
  const index = REVIEW_STEPS.findIndex((s) => s.id === step);
  const previous = index > 0 ? REVIEW_STEPS[index - 1] : undefined;
  const next = index >= 0 ? REVIEW_STEPS[index + 1] : undefined;

  return (
    <div className="@container/review space-y-6">
      <ReviewHero review={review} step={step} />
      {review.unavailable.length > 0 ? (
        <p role="status" className="text-sm text-muted-foreground">
          Some parts couldn’t be read right now: {review.unavailable.join(", ")}.
        </p>
      ) : null}

      <div key={step}>
        {step === "back" ? <LookBackStep review={review} /> : null}
        {step === "clean" ? <CleanUpStep review={review} timeZone={timeZone} /> : null}
        {step === "ahead" ? <LookAheadStep review={review} timeZone={timeZone} /> : null}
        {step === "plan" ? <PlanStep review={review} /> : null}
        {step === "done" ? <ReviewDone review={review} /> : null}
      </div>

      {step !== "done" ? (
        <div className="flex items-center justify-between gap-3 border-t pt-4">
          {previous ? (
            <Link href={stepHref(previous.id)} className={buttonVariants({ variant: "ghost" })}>
              <ArrowLeft aria-hidden="true" />
              {previous.label}
            </Link>
          ) : (
            <span />
          )}
          {next ? (
            <Link href={stepHref(next.id)} className={buttonVariants()}>
              Next: {next.label}
              <ArrowRight aria-hidden="true" />
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function ReviewHero({ review, step }: { review: WeeklyReview; step: ReviewStep }) {
  const text = STEP_TEXT[step];
  const current = REVIEW_STEPS.findIndex((s) => s.id === step);
  return (
    <section
      aria-labelledby="review-step-heading"
      className="relative overflow-hidden rounded-2xl border bg-linear-to-br from-brand-subtle/80 via-card to-card p-5 shadow-elevation-1 @3xl/review:p-6"
    >
      <CalendarCheck2
        aria-hidden="true"
        className="pointer-events-none absolute -top-6 -right-6 size-40 -rotate-12 text-brand opacity-[0.06]"
      />
      <p className="text-xs font-semibold tracking-wider text-brand uppercase">
        Planning the week of {shortDay(review.week_start)}
      </p>
      <h2
        id="review-step-heading"
        className="mt-1.5 text-xl font-semibold tracking-tight @3xl/review:text-2xl"
      >
        {text.title}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">{text.detail}</p>
      <nav aria-label="Review steps" className="relative mt-5">
        <ol className="flex flex-wrap gap-2">
          {REVIEW_STEPS.map((s, i) => (
            <li key={s.id}>
              <StepLink
                id={s.id}
                label={s.label}
                number={i + 1}
                active={s.id === step}
                passed={step === "done" || i < current}
              />
            </li>
          ))}
        </ol>
      </nav>
    </section>
  );
}

function StepLink({
  id,
  label,
  number,
  active,
  passed,
}: {
  id: ReviewStepId;
  label: string;
  number: number;
  active: boolean;
  passed: boolean;
}) {
  return (
    <Link
      href={stepHref(id)}
      aria-current={active ? "step" : undefined}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border bg-card/80 py-1 pr-3 pl-1 text-sm font-medium backdrop-blur-sm transition-colors hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
        active && "border-brand bg-brand-subtle text-brand",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "flex size-6 items-center justify-center rounded-full bg-muted text-xs tabular-nums",
          active && "bg-brand text-brand-foreground",
          passed && !active && "bg-success/15 text-success",
        )}
      >
        {passed && !active ? <Check className="size-3.5" /> : number}
      </span>
      {label}
    </Link>
  );
}

/** Mirrors the loaded page: the hero with its steps, two rows of cards, and the step buttons. */
export function ReviewSkeleton() {
  return (
    <div className="@container/review space-y-6" aria-busy="true">
      <span className="sr-only">Loading your weekly review…</span>
      <div className="space-y-3 rounded-2xl border p-5 @3xl/review:p-6">
        <SkeletonText className="w-48 text-xs" />
        <SkeletonText className="w-64 text-xl font-semibold" />
        <SkeletonText className="w-80 max-w-full text-sm" />
        <div className="flex flex-wrap gap-2 pt-2">
          {REVIEW_STEPS.map((s) => (
            <Skeleton key={s.id} className="h-8 w-28 rounded-full" />
          ))}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 @3xl/review:grid-cols-5">
        {[0, 1, 2, 3, 4].map((i) => (
          <Skeleton key={i} className="h-[5.5rem] rounded-xl" />
        ))}
      </div>
      <div className="grid gap-4 @3xl/review:grid-cols-2">
        {[0, 1].map((i) => (
          <Skeleton key={i} className="h-48 rounded-2xl" />
        ))}
      </div>
      <div className="flex justify-between border-t pt-4">
        <span />
        <Skeleton className="h-9 w-40" />
      </div>
    </div>
  );
}
