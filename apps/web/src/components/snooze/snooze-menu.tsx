"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import { CalendarDays, Clock, Sun, Sunrise } from "lucide-react";
import { type ReactNode, useState } from "react";
import { useForm } from "react-hook-form";
import type { InferType } from "yup";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { DateField, FormAlert } from "@/components/form-field";
import { Menu, type MenuItem } from "@/components/ui/menu";
import {
  describeSnooze,
  snoozeDateSchema,
  snoozeMorning,
  snoozeOptions,
  type SnoozePreset,
} from "@/lib/snooze";
import { useToast } from "@/providers/toast";
import { addDays } from "@/utils/dates";
import { localParts } from "@/utils/time-zones";

const ICONS = { later_today: Clock, tomorrow: Sunrise, next_week: Sun } as const satisfies Record<
  SnoozePreset,
  unknown
>;

type SnoozeMenuProps = {
  /** What is being snoozed, for the trigger's accessible name: `Snooze “title”`. */
  itemTitle: string;
  /** The viewer's time zone; every choice is on its clock. */
  timeZone: string;
  /** Snooze until `until`. A rejection shows as an error toast (or in the date dialog). */
  onSnooze: (until: Date) => Promise<unknown>;
  /** The trigger's content; a clock icon by default. */
  children?: ReactNode;
  className?: string;
};

/**
 * The one snooze control: later today, tomorrow, next week, or "Pick a date…", which opens a
 * dialog. Used by reminders, tasks, notifications, and the briefing's focus cards.
 */
export function SnoozeMenu({
  itemTitle,
  timeZone,
  onSnooze,
  children,
  className,
}: SnoozeMenuProps) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);

  async function snooze(until: Date) {
    await onSnooze(until);
    toast.show({ message: describeSnooze(until, new Date(), timeZone) });
  }

  function choose(until: Date) {
    snooze(until).catch((reason: unknown) => {
      toast.show({
        message: describeApiError(reason, "Couldn’t snooze it. Try again."),
        tone: "error",
      });
    });
  }

  // Computed when rendered, so the times stay current while the page is open.
  const items: MenuItem[] = [
    ...snoozeOptions(new Date(), timeZone).map((option) => ({
      id: option.id,
      label: option.label,
      description: option.detail,
      icon: ICONS[option.id],
      onSelect: () => choose(option.until),
    })),
    {
      id: "pick",
      label: "Pick a date…",
      description: "That morning at 9:00",
      icon: CalendarDays,
      onSelect: () => setPicking(true),
    },
  ];

  return (
    <>
      <Menu
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        aria-label={`Snooze “${itemTitle}”`}
        className={className}
        items={items}
      >
        {children ?? <Clock aria-hidden="true" />}
      </Menu>
      {picking ? (
        <SnoozeDateDialog timeZone={timeZone} onSnooze={snooze} onClose={() => setPicking(false)} />
      ) : null}
    </>
  );
}

function SnoozeDateDialog({
  timeZone,
  onSnooze,
  onClose,
}: {
  timeZone: string;
  onSnooze: (until: Date) => Promise<void>;
  onClose: () => void;
}) {
  const [today] = useState(() => localParts(new Date(), timeZone).date);
  const [schema] = useState(() => snoozeDateSchema(today));
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: yupResolver(schema), defaultValues: { date: addDays(today, 1) } });

  async function save({ date }: InferType<typeof schema>, close: () => void) {
    try {
      await onSnooze(snoozeMorning(date, timeZone));
      close();
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t snooze it. Try again."),
      });
    }
  }

  return (
    <DialogShell
      title="Snooze until"
      description="It comes back that morning at 9:00."
      busy={isSubmitting}
      onClose={onClose}
      submitLabel="Snooze"
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
    >
      <DateField control={control} name="date" label="Date" />
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
