"use client";

import { ArrowRight, CalendarCheck2 } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { describeApiError } from "@/api/client";
import { Checkbox } from "@/components/ui/checkbox";
import { usePinnedPlan } from "@/hooks/use-weekly-review";
import { reviewPrompt } from "@/lib/review";
import { useToast } from "@/providers/toast";
import { cn } from "@/utils/common";

/**
 * The week's priorities in the dashboard greeting, each ticked off in place, and a nudge to
 * review when the week being planned has no plan yet. Says nothing while loading or if the
 * priorities can't be read: the greeting carries on without them.
 */
export function WeekPriorities({ today }: { today: string }) {
  const id = useId();
  const toast = useToast();
  const { resource, toggle } = usePinnedPlan();
  if (resource.status !== "success") return null;
  const plan = resource.data.plan;
  const prompt = reviewPrompt(today, plan);

  return (
    <div className="relative mt-5 space-y-2">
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
            <Link
              href="/review"
              className="rounded text-xs font-medium text-brand hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              Weekly review
            </Link>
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
        <Link
          href="/review"
          className="inline-flex items-center gap-2 rounded-full border bg-card/80 px-3 py-1.5 text-sm font-medium text-brand backdrop-blur-sm transition-colors hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        >
          <CalendarCheck2 className="size-4" aria-hidden="true" />
          {prompt}
          <ArrowRight className="size-3.5" aria-hidden="true" />
        </Link>
      ) : null}
    </div>
  );
}
