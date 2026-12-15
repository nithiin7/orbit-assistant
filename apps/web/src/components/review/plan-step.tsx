"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { WeeklyReview, WeekPlan, WeekPriority } from "@orbit/contracts";
import { CheckCircle2, LayoutDashboard, Pencil, Plus, Sparkles, Target, X } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAiReady } from "@/hooks/use-ai";
import { priorityInputs, useWeekPlanMutations } from "@/hooks/use-weekly-review";
import { MAX_PRIORITIES, ownPrioritySchema, prioritySuggestions, shortDay } from "@/lib/review";
import { cn } from "@/utils/common";

import { EmptyBox, ReviewCard } from "./review-parts";

/** Step four: choose up to three priorities, then finish the review. */
export function PlanStep({ review }: { review: WeeklyReview }) {
  const router = useRouter();
  const { save } = useWeekPlanMutations();
  const [priorities, setPriorities] = useState<WeekPriority[]>(review.plan?.priorities ?? []);
  const [error, setError] = useState<string | null>(null);
  const chosen = new Set(priorities.flatMap((p) => (p.task_id ? [p.task_id] : [])));
  const suggestions = prioritySuggestions(review, chosen);
  const full = priorities.length >= MAX_PRIORITIES;

  function add(priority: WeekPriority) {
    setPriorities((current) =>
      current.length >= MAX_PRIORITIES ? current : [...current, priority],
    );
  }

  async function finish() {
    setError(null);
    try {
      await save.mutateAsync({
        weekStart: review.week_start,
        priorities: priorityInputs(priorities),
        completed: true,
      });
      router.push("/review?step=done");
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t save your plan. Try again."));
    }
  }

  return (
    <div className="grid gap-4 @3xl/review:grid-cols-2">
      <ReviewCard icon={Target} tone="brand" title="Your priorities" count={priorities.length}>
        {priorities.length === 0 ? (
          <EmptyBox>Pick from your tasks or add your own, up to three.</EmptyBox>
        ) : (
          <ol className="space-y-2">
            {priorities.map((priority, index) => (
              <li
                key={priority.task_id ?? `own-${index}-${priority.title}`}
                className="flex items-center gap-3 rounded-xl border bg-brand-subtle/40 px-3 py-2"
              >
                <span
                  aria-hidden="true"
                  className="flex size-6 shrink-0 items-center justify-center rounded-full bg-brand text-xs font-semibold text-brand-foreground"
                >
                  {index + 1}
                </span>
                <span className="min-w-0 flex-1 truncate text-sm font-medium">
                  {priority.title}
                </span>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={`Remove “${priority.title}”`}
                  onClick={() => setPriorities((current) => current.filter((_, i) => i !== index))}
                >
                  <X aria-hidden="true" />
                </Button>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 space-y-3 border-t pt-4">
          <FormAlert message={error} />
          <Button className="w-full" disabled={save.isPending} onClick={() => void finish()}>
            <CheckCircle2 aria-hidden="true" />
            {save.isPending ? "Saving…" : "Finish review"}
          </Button>
        </div>
      </ReviewCard>

      <ReviewCard icon={Plus} tone="slate" title="Add a priority">
        <OwnPriority
          disabled={full}
          onAdd={(title) => add({ title, task_id: null, done: false })}
        />
        <p className="mt-4 mb-2 text-xs font-semibold tracking-wider text-muted-foreground uppercase">
          From your tasks
        </p>
        {suggestions.length === 0 ? (
          <EmptyBox>No overdue or upcoming tasks to suggest.</EmptyBox>
        ) : (
          <ul className="flex flex-wrap gap-2">
            {suggestions.map((task) => (
              <li key={task.id}>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={full}
                  aria-label={`Make “${task.title}” a priority`}
                  className="h-auto max-w-full py-1.5"
                  onClick={() => add({ title: task.title, task_id: task.id, done: false })}
                >
                  <Plus aria-hidden="true" />
                  <span className="truncate">{task.title}</span>
                  {task.due_date ? (
                    <span className="text-xs text-muted-foreground">{shortDay(task.due_date)}</span>
                  ) : null}
                </Button>
              </li>
            ))}
          </ul>
        )}
        {full ? (
          <p className="mt-3 text-xs text-muted-foreground">
            Three is plenty. Remove one to choose another.
          </p>
        ) : null}
      </ReviewCard>
    </div>
  );
}

function OwnPriority({ disabled, onAdd }: { disabled: boolean; onAdd: (title: string) => void }) {
  const id = useId();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm({ resolver: yupResolver(ownPrioritySchema), defaultValues: { title: "" } });
  const message = errors.title?.message;

  return (
    <form
      noValidate
      aria-label="Add your own priority"
      className="space-y-1.5"
      onSubmit={(event) =>
        void handleSubmit(({ title }) => {
          onAdd(title);
          reset();
        })(event)
      }
    >
      <label htmlFor={`${id}-title`} className="text-sm font-medium">
        Your own
      </label>
      <div className="flex gap-2">
        <Input
          id={`${id}-title`}
          placeholder="Such as “Go for three runs”"
          disabled={disabled}
          aria-invalid={message ? true : undefined}
          aria-describedby={message ? `${id}-error` : undefined}
          {...register("title")}
        />
        <Button type="submit" variant="soft" disabled={disabled}>
          Add
        </Button>
      </div>
      {message ? (
        <p id={`${id}-error`} className="text-xs text-destructive">
          {message}
        </p>
      ) : null}
    </form>
  );
}

/** After the last step: the plan, the optional AI summary, and where to go next. */
export function ReviewDone({ review }: { review: WeeklyReview }) {
  const plan = review.plan;
  return (
    <div className="grid gap-4 @3xl/review:grid-cols-2">
      <ReviewCard icon={Target} tone="success" title="This week’s priorities">
        {plan === null || plan.priorities.length === 0 ? (
          <EmptyBox>No priorities this week. That’s a plan too.</EmptyBox>
        ) : (
          <ol className="space-y-2 text-sm">
            {plan.priorities.map((priority, index) => (
              <li key={`${index}-${priority.title}`} className="flex items-center gap-2">
                <CheckCircle2
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0",
                    priority.done ? "text-success" : "text-muted-foreground/50",
                  )}
                />
                <span className={cn(priority.done && "text-muted-foreground line-through")}>
                  {priority.title}
                </span>
              </li>
            ))}
          </ol>
        )}
        <div className="mt-4 flex flex-wrap gap-2 border-t pt-4">
          <Link href="/" className={buttonVariants()}>
            <LayoutDashboard aria-hidden="true" />
            Go to the dashboard
          </Link>
          <Link href="/review?step=plan" className={buttonVariants({ variant: "ghost" })}>
            <Pencil aria-hidden="true" />
            Change the plan
          </Link>
        </div>
      </ReviewCard>
      <ReviewSummary plan={plan} />
    </div>
  );
}

/** The optional AI summary: asked for by the person, kept with the week's plan. */
function ReviewSummary({ plan }: { plan: WeekPlan | null }) {
  const ready = useAiReady();
  const { summarize } = useWeekPlanMutations();
  if (!ready) return null;
  const narrative = plan?.narrative;

  return (
    <ReviewCard icon={Sparkles} tone="violet" title="Summary">
      {summarize.isPending ? (
        <p role="status" className="text-sm text-muted-foreground">
          Summarizing your week…
        </p>
      ) : narrative ? (
        <div className="space-y-2">
          <p className="font-medium">{narrative.headline}</p>
          <p className="text-sm text-muted-foreground">{narrative.summary}</p>
          <p className="text-xs text-muted-foreground">
            Written by {narrative.provider_name} from your review, without amounts or health
            measurements.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          Have your AI provider sum up the week in a few sentences. It sees only the modules
          Settings → AI allows, and never amounts or health measurements.
        </p>
      )}
      {summarize.isError ? (
        <div className="mt-3">
          <FormAlert message={describeApiError(summarize.error, "Couldn’t summarize your week.")} />
        </div>
      ) : null}
      <Button
        variant={narrative ? "ghost" : "soft"}
        size="sm"
        className="mt-3"
        disabled={summarize.isPending}
        onClick={() => summarize.mutate()}
      >
        <Sparkles aria-hidden="true" />
        {narrative ? "Write it again" : "Summarize my week"}
      </Button>
    </ReviewCard>
  );
}
