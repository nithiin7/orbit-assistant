"use client";

import type { Briefing, Reminder, Task } from "@orbit/contracts";
import { type QueryClient, useQueryClient } from "@tanstack/react-query";

import { briefingKeys, snoozeBriefingItem } from "@/api/briefings";
import { calendarKeys } from "@/api/calendar";
import { dashboardKeys } from "@/api/dashboard";
import { reminderKeys, snoozeReminder } from "@/api/reminders";
import { snoozeTask, taskKeys } from "@/api/tasks";
import { useActiveWorkspaceId, useViewerTimeZone } from "@/hooks/use-calendar";
import { useAuth } from "@/providers/auth";

/** A snooze moves reminders and due dates, which tasks, reminders, the calendar, and the
 * dashboard's overview all show. */
function refetchSnoozed(queryClient: QueryClient, workspaceId: string) {
  for (const queryKey of [
    reminderKeys.all(workspaceId),
    taskKeys.all(workspaceId),
    calendarKeys.all(workspaceId),
    dashboardKeys.todayAll(workspaceId),
  ]) {
    void queryClient.invalidateQueries({ queryKey });
  }
}

/**
 * Snoozing, with the choices from `SnoozeMenu`, on the viewer's clock:
 * - `reminder`: it fires next at that time (a repeating one moves only that firing);
 * - `task`: due that day unless due later already, and reminded about then;
 * - `briefingItem`: left out of the briefing's focus list until then. A task or reminder item
 *   is also snoozed itself, first, so it comes back as a reminder.
 * Each returns the request's promise; failures reject.
 */
export function useSnooze() {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();

  function inWorkspace(): string {
    if (workspaceId === null) throw new Error("No workspace is open.");
    return workspaceId;
  }

  /** `inWorkspaceId` names another workspace's reminder, such as a notification's. */
  async function reminder(
    target: Pick<Reminder, "id">,
    until: Date,
    inWorkspaceId?: string,
  ): Promise<void> {
    const id = inWorkspaceId ?? inWorkspace();
    await withToken((token) =>
      snoozeReminder(token, id, target.id, { until: until.toISOString() }),
    );
    refetchSnoozed(queryClient, id);
  }

  async function task(target: Pick<Task, "id">, until: Date): Promise<void> {
    const id = inWorkspace();
    await withToken((token) =>
      snoozeTask(token, id, target.id, { until: until.toISOString(), timezone: timeZone }),
    );
    refetchSnoozed(queryClient, id);
  }

  async function briefingItem(key: string, until: Date): Promise<void> {
    const id = inWorkspace();
    const [type, recordId] = key.split(":");
    if (recordId && type === "task") await task({ id: recordId }, until);
    if (recordId && type === "reminder") await reminder({ id: recordId }, until);
    await withToken((token) => snoozeBriefingItem(token, id, { key, until: until.toISOString() }));
    // The stored briefing hides it from now on; drop it from the one on screen without a refetch.
    queryClient.setQueryData<Briefing>(briefingKeys.today(id, timeZone), (briefing) =>
      briefing?.narrative
        ? {
            ...briefing,
            narrative: {
              ...briefing.narrative,
              priorities: briefing.narrative.priorities.filter((p) => p.key !== key),
            },
          }
        : briefing,
    );
  }

  return { timeZone, reminder, task, briefingItem };
}
