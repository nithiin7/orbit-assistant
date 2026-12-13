"use client";

import type { Routine } from "@orbit/contracts";
import {
  AlarmClock,
  CalendarPlus,
  CheckSquare,
  Droplets,
  Dumbbell,
  FileUp,
  Footprints,
  type LucideIcon,
  Pin,
  PinOff,
  Play,
  Receipt,
  RotateCcw,
  Zap,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { Fragment, type ReactNode, useState } from "react";

import { useQuickActions } from "@/components/quick-actions/quick-actions";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Menu } from "@/components/ui/menu";
import { useActiveWorkspaceId, useViewerTimeZone } from "@/hooks/use-calendar";
import { useUnits, useWaterDay } from "@/hooks/use-fitness";
import { useRoutineList, useRoutineMutations } from "@/hooks/use-habits";
import { todayIn } from "@/lib/calendar";
import {
  clearQuickActionUsage,
  emptyQuickActionUsage,
  orderQuickActions,
  type QuickActionId,
  quickActionIds,
  type QuickActionUsage,
  readQuickActionUsage,
  recordQuickActionUse,
  toggleQuickActionPin,
  writeQuickActionUsage,
} from "@/lib/dashboard";
import { formatWater } from "@/lib/fitness";
import { habitsHref } from "@/lib/habits";
import { useCurrentUser } from "@/providers/auth";
import { cn } from "@/utils/common";

const PILLS: Record<QuickActionId, { label: string; icon: LucideIcon }> = {
  task: { label: "Task", icon: CheckSquare },
  note: { label: "Note", icon: Zap },
  event: { label: "Event", icon: CalendarPlus },
  reminder: { label: "Reminder", icon: AlarmClock },
  expense: { label: "Expense", icon: Receipt },
  workout: { label: "Workout", icon: Dumbbell },
  document: { label: "Upload", icon: FileUp },
  water: { label: "Water", icon: Droplets },
  activity: { label: "Steps & sleep", icon: Footprints },
  routine: { label: "Routine", icon: Play },
};

/**
 * One-tap creation from the dashboard. Each button opens its module's own dialog in place, or
 * does the job at once (water, a quick note), through the shared quick actions. Pinned actions
 * come first, then the most used. The order is worked out when the widget opens (and on a pin),
 * never on a tap, so a pill doesn't move under the pointer.
 */
export function QuickActionsWidget() {
  const { run, message, messageQuiet, error, waterLabel, waterPending } = useQuickActions();
  const userId = useCurrentUser().id;
  const [usage, setUsage] = useState<QuickActionUsage>(() => readQuickActionUsage(userId));
  const [order, setOrder] = useState<QuickActionId[]>(() => orderQuickActions(usage));

  // Read storage afresh each time, so quick repeated taps all count.
  const recordUse = (id: QuickActionId) => {
    const next = recordQuickActionUse(readQuickActionUsage(userId), id);
    writeQuickActionUsage(userId, next);
    setUsage(next);
  };
  const togglePin = (id: QuickActionId) => {
    const next = toggleQuickActionPin(readQuickActionUsage(userId), id);
    writeQuickActionUsage(userId, next);
    setUsage(next);
    setOrder(orderQuickActions(next));
  };
  const resetOrder = () => {
    clearQuickActionUsage(userId);
    setUsage(emptyQuickActionUsage);
    setOrder(orderQuickActions(emptyQuickActionUsage));
  };

  const workspaceId = useActiveWorkspaceId();
  const today = todayIn(useViewerTimeZone());
  // Today's total sits on the water button, so every tap visibly adds to it.
  const water = useWaterDay(workspaceId, today);
  const units = useUnits(workspaceId);
  const waterTotal =
    water.state.status === "success" && water.state.data.total_ml > 0
      ? formatWater(water.state.data.total_ml, units.water_unit)
      : null;
  const router = useRouter();
  const routines = useRoutineList(workspaceId, "active");
  const { start } = useRoutineMutations(workspaceId ?? "");
  const active: Routine[] = routines.state.status === "success" ? routines.state.data.routines : [];

  const startRoutine = (routine: Routine) => {
    const open = () => router.push(habitsHref({ kind: "routine", id: routine.id }));
    if (routine.active_session) {
      open();
      return;
    }
    void start.mutateAsync(routine.id).then(open, open);
  };

  const pill = (id: QuickActionId): ReactNode => {
    if (id === "water") {
      return (
        <Button
          variant="soft"
          size="sm"
          disabled={workspaceId === null}
          aria-label={`Record ${waterLabel} of water`}
          title={waterTotal ? `${waterTotal} of water today` : undefined}
          onClick={() => {
            recordUse("water");
            run("water");
          }}
        >
          <Droplets aria-hidden="true" className={cn(waterPending > 0 && "animate-pulse")} />+
          {waterLabel}
          {waterTotal ? (
            <span
              key={waterTotal}
              aria-hidden="true"
              className="-mr-1 inline-block animate-check-pop rounded-full bg-background/70 px-1.5 py-px text-[11px] font-medium text-muted-foreground tabular-nums"
            >
              {waterTotal} today
            </span>
          ) : null}
        </Button>
      );
    }
    if (id === "routine") {
      return (
        <Menu
          variant="soft"
          size="sm"
          chevron
          items={
            active.length === 0
              ? [
                  {
                    id: "routines",
                    label: "Set up a routine",
                    onSelect: () => {
                      recordUse("routine");
                      router.push(habitsHref({ kind: "view", view: "routines" }));
                    },
                  },
                ]
              : active.map((routine) => ({
                  id: routine.id,
                  label: routine.active_session ? `Continue ${routine.name}` : routine.name,
                  description: `${routine.steps.length} steps`,
                  onSelect: () => {
                    recordUse("routine");
                    startRoutine(routine);
                  },
                }))
          }
        >
          <Play aria-hidden="true" />
          Routine
        </Menu>
      );
    }
    const { label, icon: Icon } = PILLS[id];
    return (
      <Button
        variant="soft"
        size="sm"
        disabled={workspaceId === null}
        onClick={() => {
          recordUse(id);
          run(id);
        }}
      >
        <Icon aria-hidden="true" />
        {label}
      </Button>
    );
  };

  return (
    <section aria-labelledby="quick-actions-heading" className="h-full">
      <Card className="h-full rounded-2xl p-4 shadow-elevation-1">
        <h2 id="quick-actions-heading" className="sr-only">
          Quick actions
        </h2>
        <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Create">
          {order.map((id) => (
            <Fragment key={id}>{pill(id)}</Fragment>
          ))}
          <Menu
            variant="ghost"
            size="sm"
            aria-label="Arrange quick actions"
            items={[
              ...quickActionIds.map((id) => {
                const pinned = usage.pinned.includes(id);
                return {
                  id: `pin-${id}`,
                  label: `${pinned ? "Unpin" : "Pin"} ${PILLS[id].label}`,
                  icon: pinned ? PinOff : Pin,
                  group: "Pinned actions come first",
                  onSelect: () => togglePin(id),
                };
              }),
              {
                id: "reset",
                label: "Reset order",
                description: "Forget pins and how often each action is used.",
                icon: RotateCcw,
                onSelect: resetOrder,
              },
            ]}
          >
            <Pin aria-hidden="true" />
          </Menu>
        </div>
        <p
          role="status"
          className={cn(
            "mt-2 text-xs text-muted-foreground empty:hidden",
            messageQuiet && "sr-only",
          )}
        >
          {error ? "" : message}
        </p>
        {error ? (
          <p role="alert" className="mt-2 text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </Card>
    </section>
  );
}
