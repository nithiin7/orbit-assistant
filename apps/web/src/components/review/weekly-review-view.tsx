"use client";

import type { WeeklyReview } from "@orbit/contracts";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { type ReactNode, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useWeeklyReview } from "@/hooks/use-weekly-review";
import { REVIEW_STEPS, type ReviewStep, shortDay } from "@/lib/review";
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
    detail: "Your priorities are pinned here and to your daily briefing.",
  },
};

/**
 * The weekly review, inside the dashboard greeting: a guided flow through four steps, then a
 * finished screen (where a finished review reopens). `onClose` folds it away again.
 */
export function WeeklyReviewPanel({ onClose }: { onClose: () => void }) {
  const [chosen, setStep] = useState<ReviewStep | null>(null);
  const { resource, reload, timeZone } = useWeeklyReview();

  let body: ReactNode;
  if (resource.status === "loading") body = <ReviewSkeleton />;
  else if (resource.status === "error") {
    body = <LoadError message={resource.message} onRetry={reload} />;
  } else {
    const review = resource.data;
    // A finished review reopens on its finished screen; otherwise it starts at the beginning.
    const step = chosen ?? (review.plan?.completed_at ? "done" : "back");
    const index = REVIEW_STEPS.findIndex((s) => s.id === step);
    const previous = index > 0 ? REVIEW_STEPS[index - 1] : undefined;
    const next = index >= 0 ? REVIEW_STEPS[index + 1] : undefined;
    body = (
      <>
        <ReviewHeading review={review} step={step} onStep={setStep} />
        {review.unavailable.length > 0 ? (
          <p role="status" className="text-sm text-muted-foreground">
            Some parts couldn’t be read right now: {review.unavailable.join(", ")}.
          </p>
        ) : null}

        <div key={step} className="animate-page-in">
          {step === "back" ? <LookBackStep review={review} /> : null}
          {step === "clean" ? <CleanUpStep review={review} timeZone={timeZone} /> : null}
          {step === "ahead" ? <LookAheadStep review={review} timeZone={timeZone} /> : null}
          {step === "plan" ? <PlanStep review={review} onFinished={() => setStep("done")} /> : null}
          {step === "done" ? (
            <ReviewDone review={review} onEdit={() => setStep("plan")} onClose={onClose} />
          ) : null}
        </div>

        {step !== "done" ? (
          <div className="flex items-center justify-between gap-3 border-t pt-4">
            {previous ? (
              <Button variant="ghost" onClick={() => setStep(previous.id)}>
                <ArrowLeft aria-hidden="true" />
                {previous.label}
              </Button>
            ) : (
              <span />
            )}
            {next ? (
              <Button onClick={() => setStep(next.id)}>
                Next: {next.label}
                <ArrowRight aria-hidden="true" />
              </Button>
            ) : null}
          </div>
        ) : null}
      </>
    );
  }

  return (
    <section
      aria-label="Weekly review"
      className="@container/review relative mt-5 animate-page-in space-y-5 rounded-2xl border bg-card/90 p-4 shadow-elevation-1 backdrop-blur-sm @3xl/review:p-5"
    >
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-3 right-3 size-8"
        aria-label="Close the weekly review"
        onClick={onClose}
      >
        <X aria-hidden="true" />
      </Button>
      {body}
    </section>
  );
}

function ReviewHeading({
  review,
  step,
  onStep,
}: {
  review: WeeklyReview;
  step: ReviewStep;
  onStep: (step: ReviewStep) => void;
}) {
  const text = STEP_TEXT[step];
  const current = REVIEW_STEPS.findIndex((s) => s.id === step);
  return (
    <div className="pr-10">
      <p className="text-xs font-semibold tracking-wider text-brand uppercase">
        Weekly review · the week of {shortDay(review.week_start)}
      </p>
      <h3 className="mt-1.5 text-lg font-semibold tracking-tight @3xl/review:text-xl">
        {text.title}
      </h3>
      <p className="mt-1 text-sm text-muted-foreground">{text.detail}</p>
      <nav aria-label="Review steps" className="mt-4">
        <ol className="flex flex-wrap gap-2">
          {REVIEW_STEPS.map((s, i) => (
            <li key={s.id}>
              <StepButton
                label={s.label}
                number={i + 1}
                active={s.id === step}
                passed={step === "done" || i < current}
                onClick={() => onStep(s.id)}
              />
            </li>
          ))}
        </ol>
      </nav>
    </div>
  );
}

function StepButton({
  label,
  number,
  active,
  passed,
  onClick,
}: {
  label: string;
  number: number;
  active: boolean;
  passed: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-current={active ? "step" : undefined}
      onClick={onClick}
      className={cn(
        "inline-flex items-center gap-2 rounded-full border bg-card/80 py-1 pr-3 pl-1 text-sm font-medium transition-colors hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none",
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
    </button>
  );
}

/** Mirrors the loaded panel: the heading with its steps, two rows of cards, and the step buttons. */
function ReviewSkeleton() {
  return (
    <div className="space-y-5" aria-busy="true">
      <span className="sr-only">Loading your weekly review…</span>
      <div className="space-y-3 pr-10">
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
