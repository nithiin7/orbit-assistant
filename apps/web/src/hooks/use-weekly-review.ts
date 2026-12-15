"use client";

import type {
  PinnedPlan,
  ReviewTaskItem,
  WeeklyReview,
  WeekPlan,
  WeekPriority,
  WeekPriorityInput,
} from "@orbit/contracts";
import { type QueryClient, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { briefingKeys } from "@/api/briefings";
import { dashboardKeys } from "@/api/dashboard";
import {
  pinnedPlanOptions,
  reviewKeys,
  saveWeekPlan,
  summarizeWeeklyReview,
  weeklyReviewOptions,
} from "@/api/reviews";
import { completeTask, deleteTask, reopenTask, taskKeys, updateTask } from "@/api/tasks";
import { queryResource, type Resource } from "@/hooks/query-resource";
import { useActiveWorkspaceId, useViewerTimeZone } from "@/hooks/use-calendar";
import { useSnooze } from "@/hooks/use-snooze";
import { useUndoableDelete } from "@/hooks/use-undoable-delete";
import { useAuth } from "@/providers/auth";
import { localDateString } from "@/utils/dates";

/** The plan's priorities as the API takes them back. */
export function priorityInputs(priorities: readonly WeekPriority[]): WeekPriorityInput[] {
  return priorities.map(({ title, task_id, done }) => ({ title, task_id, done }));
}

/** A saved plan changes the review, the dashboard's pinned priorities, and (from its next
 * preparation) the briefing. */
function refetchPlans(queryClient: QueryClient, workspaceId: string) {
  void queryClient.invalidateQueries({ queryKey: reviewKeys.all(workspaceId) });
}

/** A task changed from the review shows on every task view, the dashboard, and the review. */
function refetchTasks(queryClient: QueryClient, workspaceId: string) {
  for (const queryKey of [
    reviewKeys.all(workspaceId),
    taskKeys.all(workspaceId),
    dashboardKeys.todayAll(workspaceId),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/** The review without one task in its clean-up lists, so a handled task leaves at once. */
function withoutTask(review: WeeklyReview, taskId: string): WeeklyReview {
  const drop = (list: WeeklyReview["clean_up"]["overdue"]) =>
    list && {
      items: list.items.filter((t) => t.id !== taskId),
      total: list.items.some((t) => t.id === taskId) ? list.total - 1 : list.total,
    };
  return {
    ...review,
    clean_up: { overdue: drop(review.clean_up.overdue), snoozed: drop(review.clean_up.snoozed) },
  };
}

/** The weekly review, read live in the viewer's time zone. */
export function useWeeklyReview(): {
  resource: Resource<WeeklyReview>;
  reload: () => void;
  timeZone: string;
} {
  const { withToken } = useAuth();
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();
  const result = useQuery(weeklyReviewOptions(withToken, workspaceId, timeZone));
  return {
    resource: queryResource(result, "Couldn’t load your weekly review."),
    reload: () => void result.refetch(),
    timeZone,
  };
}

/** Saving the week's plan, and asking AI to summarize the review. Await to handle failures. */
export function useWeekPlanMutations() {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();

  function inWorkspace(): string {
    if (workspaceId === null) throw new Error("No workspace is open.");
    return workspaceId;
  }

  /** Keep the saved plan on the review on screen, then refetch what shows it. */
  function keep(id: string, plan: WeekPlan) {
    queryClient.setQueryData<WeeklyReview>(reviewKeys.week(id, timeZone), (review) =>
      review && review.week_start === plan.week_start ? { ...review, plan } : review,
    );
    refetchPlans(queryClient, id);
  }

  const save = useMutation({
    mutationFn: ({
      weekStart,
      priorities,
      completed,
    }: {
      weekStart: string;
      priorities: WeekPriorityInput[];
      completed: boolean;
    }) => {
      const id = inWorkspace();
      return withToken((token) =>
        saveWeekPlan(token, id, {
          week_start: weekStart,
          priorities,
          completed,
          timezone: timeZone,
        }),
      );
    },
    onSuccess: (plan) => keep(inWorkspace(), plan),
  });

  const summarize = useMutation({
    mutationFn: () => {
      const id = inWorkspace();
      return withToken((token) => summarizeWeeklyReview(token, id, { timezone: timeZone }));
    },
    onSuccess: (plan) => keep(inWorkspace(), plan),
  });

  return { save, summarize };
}

/**
 * The clean-up step's one-tap choices for a task: do it, move it to another day, snooze it, or
 * drop it (with Undo). Each takes the task off the list at once; a failure brings it back.
 */
export function useCleanUpActions() {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();
  const snooze = useSnooze();
  const undoableDelete = useUndoableDelete();

  function inWorkspace(): string {
    if (workspaceId === null) throw new Error("No workspace is open.");
    return workspaceId;
  }

  function hide(id: string, task: ReviewTaskItem) {
    queryClient.setQueryData<WeeklyReview>(
      reviewKeys.week(id, timeZone),
      (review) => review && withoutTask(review, task.id),
    );
  }

  async function handled(task: ReviewTaskItem, send: (id: string) => Promise<unknown>) {
    const id = inWorkspace();
    const key = reviewKeys.week(id, timeZone);
    await queryClient.cancelQueries({ queryKey: key });
    const before = queryClient.getQueryData<WeeklyReview>(key);
    hide(id, task);
    try {
      await send(id);
    } catch (reason) {
      queryClient.setQueryData(key, before);
      throw reason;
    } finally {
      refetchTasks(queryClient, id);
    }
  }

  return {
    complete: (task: ReviewTaskItem) =>
      handled(task, (id) =>
        withToken((token) => completeTask(token, id, task.id, { today: localDateString() })),
      ),
    reschedule: (task: ReviewTaskItem, dueDate: string) =>
      handled(task, (id) =>
        withToken((token) => updateTask(token, id, task.id, { due_date: dueDate })),
      ),
    snooze: (task: ReviewTaskItem, until: Date) => handled(task, () => snooze.task(task, until)),
    drop: (task: ReviewTaskItem) => {
      const id = inWorkspace();
      void undoableDelete({
        message: `Dropped “${task.title}”.`,
        queryKey: reviewKeys.week(id, timeZone),
        hide: () => hide(id, task),
        commit: async () => {
          await withToken((token) => deleteTask(token, id, task.id));
          refetchTasks(queryClient, id);
        },
        failure: "Couldn’t drop the task. Try again.",
      });
    },
  };
}

/**
 * The plan whose priorities apply today, for the dashboard greeting, and ticking one off: a
 * task priority completes (or reopens) its task; another is ticked on the plan.
 */
export function usePinnedPlan(): {
  resource: Resource<PinnedPlan>;
  toggle: (index: number) => Promise<unknown>;
} {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();
  const result = useQuery(pinnedPlanOptions(withToken, workspaceId, timeZone));

  const toggle = useMutation({
    scope: { id: "pinned-priority" },
    mutationFn: async ({ id, plan, index }: { id: string; plan: WeekPlan; index: number }) => {
      const priority = plan.priorities[index];
      if (priority === undefined) return;
      if (priority.task_id !== null) {
        const taskId = priority.task_id;
        await withToken((token) =>
          priority.done
            ? reopenTask(token, id, taskId)
            : completeTask(token, id, taskId, { today: localDateString() }),
        );
        refetchTasks(queryClient, id);
        return;
      }
      await withToken((token) =>
        saveWeekPlan(token, id, {
          week_start: plan.week_start,
          priorities: priorityInputs(
            plan.priorities.map((p, i) => (i === index ? { ...p, done: !p.done } : p)),
          ),
          completed: plan.completed_at !== null,
          timezone: timeZone,
        }),
      );
    },
    // Show the tick at once; the refetch settles it either way.
    onMutate: async ({ id, plan, index }) => {
      const key = reviewKeys.pinned(id, timeZone);
      await queryClient.cancelQueries({ queryKey: key });
      queryClient.setQueryData<PinnedPlan>(key, {
        plan: {
          ...plan,
          priorities: plan.priorities.map((p, i) => (i === index ? { ...p, done: !p.done } : p)),
        },
      });
    },
    onSettled: (_data, _error, { id }) => {
      refetchPlans(queryClient, id);
      void queryClient.invalidateQueries({ queryKey: briefingKeys.all(id), refetchType: "none" });
    },
  });

  return {
    resource: queryResource(result, "Couldn’t load this week’s priorities."),
    toggle: (index) => {
      const plan = result.data?.plan;
      if (workspaceId === null || !plan) return Promise.resolve();
      return toggle.mutateAsync({ id: workspaceId, plan, index });
    },
  };
}
