"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { LogMedicationDoseRequest, MedicationDay, MedicationSummary } from "@orbit/contracts";
import { useId } from "react";
import { Controller, useForm, useWatch } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, FormField, SelectField } from "@/components/form-field";
import {
  amountText,
  clockTime,
  EXTRA_DOSE,
  likelySlot,
  type LogDoseFormValues,
  logDoseSchema,
  medicationName,
  openSlots,
  SLOT_STATUS_LABELS,
  toLogDoseRequest,
  UNIT_OPTIONS,
} from "@/lib/medications";
import { cn } from "@/utils/common";
import { formatCalendarDate } from "@/utils/dates";
import { localParts } from "@/utils/time-zones";

/** Now on the medication's clock, when `day` is its today; otherwise `null`. */
function nowOn(day: string, timeZone: string): string | null {
  const now = localParts(new Date(), timeZone);
  return now.date === day ? now.time : null;
}

/**
 * Log a dose of any medication at any time of the day: early, late, or extra. A scheduled
 * medication's dose can count as one of its open doses, so taking the evening dose early ticks
 * it off, or as an extra dose on top of the schedule.
 */
export function LogDoseDialog({
  day,
  plan,
  medications,
  initialId,
  onLog,
  onClose,
}: {
  day: string;
  plan: MedicationDay;
  medications: readonly MedicationSummary[];
  initialId?: string;
  onLog: (medicationId: string, body: LogMedicationDoseRequest) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const byId = new Map(medications.map((item) => [item.medication.id, item.medication]));
  const first = byId.get(initialId ?? "") ?? medications[0]?.medication;

  function defaultsFor(medicationId: string): Omit<LogDoseFormValues, "note"> {
    const medication = byId.get(medicationId);
    const slot = likelySlot(plan, medicationId);
    const now = medication ? nowOn(day, medication.timezone) : null;
    return {
      medicationId,
      slot,
      time: now ?? (slot === EXTRA_DOSE ? "12:00" : clockTime(slot)),
      amount: medication ? amountText(medication.dose_milli) : "",
    };
  }

  const {
    register,
    control,
    handleSubmit,
    setValue,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm<LogDoseFormValues>({
    resolver: (values, context, options) => {
      const medication = byId.get(values.medicationId);
      const latest = medication ? nowOn(day, medication.timezone) : null;
      return yupResolver(logDoseSchema(latest))(values, context, options);
    },
    defaultValues: { ...defaultsFor(first?.id ?? ""), note: "" },
  });
  const medicationId = useWatch({ control, name: "medicationId" });
  const medication = byId.get(medicationId);
  const slots = medication?.kind === "scheduled" ? openSlots(plan, medicationId) : [];
  const asNeeded = plan.as_needed.find((entry) => entry.summary.medication.id === medicationId);

  async function save(values: LogDoseFormValues, close: () => void) {
    const chosen = byId.get(values.medicationId);
    if (!chosen) return;
    try {
      await onLog(chosen.id, toLogDoseRequest(values, day, chosen));
      close();
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t log the dose. Try again."),
      });
    }
  }

  return (
    <DialogShell
      title="Log a dose"
      description={`For ${formatCalendarDate(day)}. Early, late, or extra: log it when you take it.`}
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Log dose"
    >
      <SelectField
        control={control}
        name="medicationId"
        label="Medication"
        options={medications.map((item) => ({
          value: item.medication.id,
          label: medicationName(item.medication),
        }))}
        onValueChange={(value) => {
          const next = defaultsFor(value);
          setValue("slot", next.slot);
          setValue("amount", next.amount);
          setValue("time", next.time);
        }}
      />

      {medication?.kind === "scheduled" ? (
        <Controller
          control={control}
          name="slot"
          render={({ field }) => (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Counts as</legend>
              <div className="flex flex-wrap gap-2">
                {[
                  ...slots.map((slot) => ({
                    value: slot.scheduled_time,
                    label: `${clockTime(slot.scheduled_time)} dose`,
                    hint: SLOT_STATUS_LABELS[slot.status],
                  })),
                  { value: EXTRA_DOSE, label: "An extra dose", hint: "Off schedule" },
                ].map((option) => (
                  <label
                    key={option.value}
                    className={cn(
                      "flex cursor-pointer flex-col rounded-xl border px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
                      field.value === option.value
                        ? "border-brand bg-brand-subtle text-brand"
                        : "hover:bg-muted",
                    )}
                  >
                    <input
                      type="radio"
                      name={`${id}-slot`}
                      value={option.value}
                      checked={field.value === option.value}
                      onChange={() => field.onChange(option.value)}
                      className="sr-only"
                    />
                    <span className="font-medium">{option.label}</span>
                    <span className="text-xs opacity-75">{option.hint}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
        />
      ) : null}

      {asNeeded ? (
        <p className="rounded-xl bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
          {asNeeded.doses.length} {asNeeded.doses.length === 1 ? "dose" : "doses"} logged this day
          {medication?.max_per_day ? `, up to ${medication.max_per_day} a day` : ""}.
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Taken at"
          type="time"
          {...register("time")}
          error={errors.time?.message}
        />
        <FormField
          label="Amount"
          inputMode="decimal"
          {...register("amount")}
          error={errors.amount?.message}
          hint={UNIT_OPTIONS.find((option) => option.value === medication?.unit)?.label}
        />
      </div>
      <FormField
        label="Note (optional)"
        autoComplete="off"
        placeholder="With breakfast"
        {...register("note")}
        error={errors.note?.message}
      />
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
