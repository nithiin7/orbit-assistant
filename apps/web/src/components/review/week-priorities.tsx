"use client";

import { ArrowRight, CalendarCheck2 } from "lucide-react";
import { useId } from "react";

import { describeApiError } from "@/api/client";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { usePinnedPlan } from "@/hooks/use-weekly-review";
import { reviewPrompt } from "@/lib/review";
import { useToast } from "@/providers/toast";
import { cn } from "@/utils/common";

/**
 * The week's priorities in the dashboard greeting, each ticked off in place, and the way into
 * the weekly review: a nudge while the week being planned has no plan yet, else a quieter
 * link. Holds its place with a skeleton while loading, and says nothing if the priorities can't
 * be read: the greeting carries on without them.
 */
export function WeekPriorities({ today, onReview }: { today: string; onReview: () => void }) {
  const id = useId();
  const toast = useToast();
  const { resource, toggle } = usePinnedPlan();
  if (resource.status === "loading") return <PrioritiesSkeleton />;
  if (resource.status !== "success") return null;
  const plan = resource.data.plan;
  const prompt = reviewPrompt(today, plan);

  return (
    <div className="relative mt-5 animate-page-in space-y-2">
      {plan && plan.priorities.length > 0 ? (
        <section
          aria-labelledby={`${id}-heading`}
          className="rounded-xl border bg-card/80 p-3 backdrop-blur-sm"
        >
          <div className="mb-2 flex items-center justify-between gap-2">
            <h3
              id={`${id}-heading`}
              className="text-xs font-semibold tracking-wider text-muted-foreground uppercase"
            >
              This week’s priorities
            </h3>
            <button
              type="button"
              onClick={onReview}
              className="rounded text-xs font-medium text-brand hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Open weekly review
            </button>
          </div>
          <ul className="space-y-1.5">
            {plan.priorities.map((priority, index) => (
              <li key={`${index}-${priority.title}`}>
                <label className="flex cursor-pointer items-center gap-2.5 text-sm">
                  <Checkbox
                    shape="round"
                    checked={priority.done}
                    onChange={() => {
                      toggle(index).catch((reason: unknown) => {
                        toast.show({
                          message: describeApiError(reason, "Couldn’t update the priority."),
                          tone: "error",
                        });
                      });
                    }}
                  />
                  <span className={cn(priority.done && "text-muted-foreground line-through")}>
                    {priority.title}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      {prompt ? (
        <button
          type="button"
          onClick={onReview}
          className="inline-flex items-center gap-2 rounded-full border bg-card/80 px-3 py-1.5 text-sm font-medium text-brand backdrop-blur-sm transition-colors hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CalendarCheck2 className="size-4" aria-hidden="true" />
          {prompt}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}

/** The priorities card's shape: a heading row and a few ticked lines. */
function PrioritiesSkeleton() {
  return (
    <div className="relative mt-5 space-y-2.5 rounded-xl border bg-card/80 p-3" aria-busy="true">
      <span className="sr-only">Loading this week’s priorities…</span>
      <div className="flex items-center justify-between gap-2">
        <SkeletonText className="w-36 text-xs" />
        <SkeletonText className="w-28 text-xs" />
      </div>
      {["w-56", "w-44", "w-48"].map((width) => (
        <div key={width} className="flex items-center gap-2.5">
          <Skeleton className="size-4 rounded-full" />
          <SkeletonText className={cn(width, "text-sm")} />
        </div>
      ))}
    </div>
  );
}
