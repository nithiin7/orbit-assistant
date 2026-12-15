"use client";

import type { ReviewTaskItem, ReviewTaskList, WeeklyReview } from "@orbit/contracts";
import { AlarmClockOff, CalendarClock, Check, PartyPopper, Trash2 } from "lucide-react";
import Link from "next/link";
import { useId } from "react";

import { describeApiError } from "@/api/client";
import { SnoozeMenu } from "@/components/snooze/snooze-menu";
import { Button } from "@/components/ui/button";
import { DatePicker } from "@/components/ui/date-picker";
import { useCleanUpActions } from "@/hooks/use-weekly-review";
import { shortDay } from "@/lib/review";
import { useToast } from "@/providers/toast";

import { EmptyBox, ReviewCard, Unavailable } from "./review-parts";

/** Step two: overdue and snoozed tasks, each with one-tap choices. */
export function CleanUpStep({ review, timeZone }: { review: WeeklyReview; timeZone: string }) {
  const { overdue, snoozed } = review.clean_up;
  const nothing = overdue?.total === 0 && snoozed?.total === 0;

  if (nothing) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed bg-success/5 px-6 py-10 text-center">
        <PartyPopper className="size-8 text-success" aria-hidden="true" />
        <p className="font-semibold">Nothing to clean up</p>
        <p className="text-sm text-muted-foreground">
          No overdue or snoozed tasks. On to the week ahead.
        </p>
      </div>
    );
  }

  return (
    <div className="grid gap-4">
      <TaskSection
        title="Overdue"
        icon={CalendarClock}
        list={overdue}
        empty="Nothing overdue."
        timeZone={timeZone}
      />
      <TaskSection
        title="Snoozed"
        icon={AlarmClockOff}
        list={snoozed}
        empty="Nothing snoozed from your briefing."
        timeZone={timeZone}
      />
    </div>
  );
}

function TaskSection({
  title,
  icon,
  list,
  empty,
  timeZone,
}: {
  title: string;
  icon: typeof CalendarClock;
  list: ReviewTaskList | null;
  empty: string;
  timeZone: string;
}) {
  return (
    <ReviewCard
      icon={icon}
      tone={title === "Overdue" ? "warning" : "slate"}
      title={title}
      count={list?.total}
    >
      {list === null ? (
        <Unavailable what="your tasks" />
      ) : list.items.length === 0 ? (
        <EmptyBox>{empty}</EmptyBox>
      ) : (
        <>
          <ul className="divide-y">
            {list.items.map((task) => (
              <CleanUpRow key={task.id} task={task} timeZone={timeZone} />
            ))}
          </ul>
          {list.total > list.items.length ? (
            <p className="mt-3 text-sm text-muted-foreground">
              {list.total - list.items.length} more in{" "}
              <Link href="/tasks" className="font-medium text-brand hover:underline">
                Tasks
              </Link>
              .
            </p>
          ) : null}
        </>
      )}
    </ReviewCard>
  );
}

function CleanUpRow({ task, timeZone }: { task: ReviewTaskItem; timeZone: string }) {
  const id = useId();
  const actions = useCleanUpActions();
  const toast = useToast();

  function run(action: Promise<unknown>, failure: string) {
    action.catch((reason: unknown) => {
      toast.show({ message: describeApiError(reason, failure), tone: "error" });
    });
  }

  return (
    <li className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0 @2xl/review:flex-row @2xl/review:items-center">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{task.title}</p>
        <p className="text-xs text-muted-foreground">
          {task.due_date ? `Due ${shortDay(task.due_date)}` : "No due date"}
          {task.priority === "high" ? " · High priority" : ""}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <Button
          variant="soft"
          size="sm"
          aria-label={`Done: “${task.title}”`}
          onClick={() => run(actions.complete(task), "Couldn’t complete the task. Try again.")}
        >
          <Check aria-hidden="true" />
          Done
        </Button>
        <label htmlFor={`${id}-date`} className="sr-only">
          {`Move “${task.title}” to`}
        </label>
        <DatePicker
          id={`${id}-date`}
          value=""
          placeholder="Reschedule"
          className="h-8 w-auto"
          onValueChange={(day) => {
            if (day) run(actions.reschedule(task, day), "Couldn’t move the task. Try again.");
          }}
        />
        <SnoozeMenu
          itemTitle={task.title}
          timeZone={timeZone}
          onSnooze={(until) => actions.snooze(task, until)}
        />
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Drop “${task.title}”`}
          onClick={() => actions.drop(task)}
        >
          <Trash2 aria-hidden="true" />
          Drop
        </Button>
      </div>
    </li>
  );
}
