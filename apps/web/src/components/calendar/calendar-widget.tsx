"use client";

import { useQuery } from "@tanstack/react-query";
import { ArrowRight, CalendarDays, CalendarPlus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { garageOptions } from "@/api/garage";
import { peopleOptions } from "@/api/people";
import { taskSummaryOptions } from "@/api/tasks";
import { allBookingsOptions, tripsOptions } from "@/api/trips";
import { WIDGET_CARD_CLASS } from "@/components/dashboard/widget-card";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useActiveWorkspaceId,
  useCalendarAgenda,
  useCalendarCategories,
  useCalendarMutations,
  useCalendarRange,
  useViewerTimeZone,
} from "@/hooks/use-calendar";
import {
  agendaDayLabel,
  calendarHref,
  type CalendarItem,
  describeWhen,
  type EventFormValues,
  eventItem,
  groupByDate,
  habitEntryHref,
  itemsOnDay,
  minutesNow,
  newEventValues,
  personItem,
  snap,
  taskItem,
  todayIn,
  toEventRequest,
  tripItem,
  vehicleItem,
} from "@/lib/calendar";
import { vehicleDatesBetween } from "@/lib/garage";
import { datesBetween, peopleHref } from "@/lib/people";
import { tripDatesBetween } from "@/lib/trips";
import { useAuth } from "@/providers/auth";
import { cn } from "@/utils/common";
import { addDays } from "@/utils/dates";
import { zonedTimeToInstant } from "@/utils/time-zones";

import { agendaItems } from "./agenda-view";
import { ItemChip } from "./calendar-item";
import { EventDialog } from "./event-dialog";

const UPCOMING = 5;

/** Today's events and tasks, what's coming up, and quick event creation, for the dashboard. */
export function CalendarWidget() {
  const workspaceId = useActiveWorkspaceId();
  const timeZone = useViewerTimeZone();
  const today = todayIn(timeZone);
  const tomorrow = addDays(today, 1);
  const router = useRouter();
  const { categories, byId } = useCalendarCategories(workspaceId);
  const [creating, setCreating] = useState<EventFormValues | null>(null);
  const todayRange = useCalendarRange(workspaceId, {
    start: today,
    end: tomorrow,
    timezone: timeZone,
    include_completed_tasks: false,
  });
  const tomorrowStart = zonedTimeToInstant(tomorrow, "00:00", timeZone).toISOString();
  const upcoming = useCalendarAgenda(workspaceId, tomorrowStart, UPCOMING);
  const { withToken } = useAuth();
  // Overdue is judged by the viewer's date, as on the Tasks page.
  const { data: summary } = useQuery(taskSummaryOptions(withToken, workspaceId, { today }));

  // Today's birthdays and other dates from People sit with the day's all-day items.
  const { data: peopleData } = useQuery(peopleOptions(withToken, workspaceId));
  const everyone = peopleData?.people ?? null;
  const { data: garageData } = useQuery(garageOptions(withToken, workspaceId));
  const garage = garageData?.vehicles ?? null;
  const { data: tripsData } = useQuery(tripsOptions(withToken, workspaceId));
  const trips = tripsData?.trips ?? null;
  const { data: bookingsData } = useQuery(allBookingsOptions(withToken, workspaceId));
  const bookings = bookingsData?.bookings ?? null;
  const todayItems = useMemo<CalendarItem[]>(() => {
    if (todayRange.state.status !== "success") return [];
    const { occurrences, scheduled_tasks, due_tasks } = todayRange.state.data;
    return itemsOnDay(
      [
        ...occurrences.filter((item) => item.status !== "cancelled").map(eventItem),
        ...scheduled_tasks.map((task) => taskItem(task)),
        ...due_tasks.map((task) => taskItem(task, true)),
        ...datesBetween(everyone ?? [], today, addDays(today, 1)).map(personItem),
        ...vehicleDatesBetween(garage ?? [], today, addDays(today, 1)).map(vehicleItem),
        ...tripDatesBetween(trips ?? [], bookings ?? [], today, addDays(today, 1)).map(tripItem),
      ],
      today,
      timeZone,
    );
  }, [todayRange.state, today, timeZone, everyone, garage, trips, bookings]);

  const open = (item: CalendarItem) => {
    if (item.kind === "task") {
      router.push(`/tasks?task=${item.task.id}`);
      return;
    }
    if (item.kind === "habit") {
      router.push(habitEntryHref(item.entry));
      return;
    }
    if (item.kind === "person") {
      router.push(peopleHref("upcoming", item.entry.personId));
      return;
    }
    if (item.kind === "vehicle" || item.kind === "trip") {
      router.push(item.entry.href);
      return;
    }
    router.push(calendarHref({ view: "day", date: item.occurrence.start.slice(0, 10) }));
  };

  const loading = todayRange.state.status === "loading";
  const failed = todayRange.state.status === "error";

  return (
    <section aria-labelledby="calendar-widget-heading" className="h-full">
      <Card className={cn("h-full", WIDGET_CARD_CLASS)} aria-busy={loading}>
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 pt-4">
          <h2
            id="calendar-widget-heading"
            className="flex items-center gap-2.5 text-base font-semibold"
          >
            <IconChip icon={CalendarDays} tone="blue" />
            Today’s agenda
          </h2>
          <div className="flex items-center gap-1">
            <Button
              variant="soft"
              size="sm"
              disabled={!workspaceId}
              onClick={() => setCreating(nextEventValues(timeZone))}
            >
              <CalendarPlus aria-hidden="true" />
              New event
            </Button>
            <Link
              href={calendarHref({ view: "week" })}
              className={buttonVariants({ variant: "ghost", size: "sm" })}
            >
              Open calendar
              <ArrowRight aria-hidden="true" />
            </Link>
          </div>
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            <span className="sr-only">Loading today’s agenda…</span>
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-4 w-1/2" />
          </div>
        ) : failed ? (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5">
            <p className="text-sm text-muted-foreground">Couldn’t load your calendar.</p>
            <Button variant="outline" size="sm" onClick={todayRange.reload}>
              Try again
            </Button>
          </div>
        ) : (
          <div className="@container grid gap-x-6 sm:grid-cols-2">
            <div className="space-y-2 p-5">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Today
              </h3>
              {todayItems.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing scheduled today.</p>
              ) : (
                <ul className="space-y-1">
                  {todayItems.map((item) => (
                    <li key={item.id} className="flex items-center gap-3">
                      <span className="w-20 shrink-0 truncate text-xs text-muted-foreground tabular-nums">
                        {describeWhen(item, timeZone).split(/\s[–-]\s/)[0]}
                      </span>
                      <ItemChip
                        item={item}
                        timeZone={timeZone}
                        categories={byId}
                        onClick={() => open(item)}
                      />
                    </li>
                  ))}
                </ul>
              )}
              {summary && summary.overdue > 0 ? (
                <Link
                  href="/tasks"
                  className="inline-block rounded-sm text-sm font-medium text-destructive underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {summary.overdue === 1 ? "1 overdue task" : `${summary.overdue} overdue tasks`}
                </Link>
              ) : null}
            </div>
            <div className="space-y-2 border-t p-5 sm:border-t-0 sm:border-l">
              <h3 className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
                Coming up
              </h3>
              {upcoming.resource.status === "loading" ? (
                <Skeleton className="h-4 w-1/2" />
              ) : upcoming.resource.status === "error" ? (
                <p className="text-sm text-muted-foreground">{upcoming.resource.message}</p>
              ) : upcoming.resource.data.length === 0 ? (
                <p className="text-sm text-muted-foreground">Nothing else in the next year.</p>
              ) : (
                <ul className="space-y-1">
                  {groupByDate(
                    agendaItems(upcoming.resource.data).slice(0, UPCOMING),
                    timeZone,
                  ).flatMap((group) =>
                    group.items.map((item, index) => (
                      <li key={item.id} className="flex items-center gap-3">
                        <span className="w-20 shrink-0 truncate text-xs text-muted-foreground">
                          {index === 0 ? agendaDayLabel(group.date, today) : ""}
                        </span>
                        <ItemChip
                          item={item}
                          timeZone={timeZone}
                          categories={byId}
                          showTime
                          onClick={() => open(item)}
                        />
                      </li>
                    )),
                  )}
                </ul>
              )}
            </div>
          </div>
        )}
      </Card>
      {creating && workspaceId ? (
        <NewEventDialog
          workspaceId={workspaceId}
          initial={creating}
          categories={categories}
          onClose={() => setCreating(null)}
        />
      ) : null}
    </section>
  );
}

/** A new event's starting values: today, about an hour from now on the half hour. */
export function nextEventValues(timeZone: string): EventFormValues {
  return newEventValues(timeZone, {
    date: todayIn(timeZone),
    minutes: Math.min(snap(minutesNow(timeZone) + 60, 30), 22 * 60),
  });
}

/** Create an event in place, without opening the calendar. */
export function NewEventDialog({
  workspaceId,
  initial,
  categories,
  onClose,
  onCreated,
}: {
  workspaceId: string;
  initial: EventFormValues;
  categories: Parameters<typeof EventDialog>[0]["categories"];
  onClose: () => void;
  onCreated?: (title: string) => void;
}) {
  const mutations = useCalendarMutations(workspaceId);
  return (
    <EventDialog
      mode="create"
      initial={initial}
      categories={categories}
      onSave={async (values) => {
        const event = await mutations.create.mutateAsync({
          ...toEventRequest(values),
          status: "confirmed",
        });
        onCreated?.(event.title);
      }}
      onClose={onClose}
    />
  );
}
