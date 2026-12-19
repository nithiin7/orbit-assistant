"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { AiMedicationDraft, MedicationSummary } from "@orbit/contracts";
import { Plus, Sparkles, X } from "lucide-react";
import { useId, useState } from "react";
import { type Control, Controller, useForm, useWatch } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { DateField, FormAlert, FormField, SelectField } from "@/components/form-field";
import { WeekdayChips } from "@/components/habits/habit-dialog";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { processingLabel } from "@/lib/ai";
import {
  applyMedicationDraft,
  formatAmount,
  KIND_OPTIONS,
  MAX_TIMES,
  type MedicationFormValues,
  medicationName,
  medicationSchema,
  parseAmount,
  UNIT_OPTIONS,
} from "@/lib/medications";
import { timeZoneLabel, timeZoneNames } from "@/utils/time-zones";

/** Add or edit a medication: what it is, when it's taken, stock, and reminders. */
export function MedicationDialog({
  editing,
  initial,
  onSave,
  onDraft,
  onClose,
}: {
  editing: boolean;
  initial: MedicationFormValues;
  onSave: (values: MedicationFormValues) => Promise<void>;
  /** Reads the form from plain words with AI; given only when AI may read Health. */
  onDraft?: (text: string) => Promise<AiMedicationDraft>;
  onClose: () => void;
}) {
  const id = useId();
  const {
    register,
    control,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors, isSubmitting: saving },
  } = useForm<MedicationFormValues>({
    resolver: yupResolver(medicationSchema),
    defaultValues: initial,
  });
  const [kind, trackStock, reminders] = useWatch({
    control,
    name: ["kind", "trackStock", "reminders"],
  });
  const zoneOptions = timeZoneNames(initial.timeZone).map((zone) => ({
    value: zone,
    label: timeZoneLabel(zone),
  }));

  async function save(values: MedicationFormValues, close: () => void) {
    try {
      await onSave(values);
      close();
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t save the medication. Try again."),
      });
    }
  }

  return (
    <DialogShell
      title={editing ? "Edit medication" : "Add a medication"}
      description="A log for you, not medical advice. Follow your prescriber’s instructions."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel={editing ? "Save changes" : "Add medication"}
      wide
    >
      {onDraft ? (
        <DescribeMedication
          onDraft={onDraft}
          onFill={(draft) => reset(applyMedicationDraft(getValues(), draft))}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <FormField
          label="Name"
          autoComplete="off"
          autoFocus
          placeholder="Metformin"
          {...register("name")}
          error={errors.name?.message}
        />
        <FormField
          label="Strength (optional)"
          autoComplete="off"
          placeholder="500 mg"
          {...register("strength")}
          error={errors.strength?.message}
        />
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="One dose"
          inputMode="decimal"
          {...register("dose")}
          error={errors.dose?.message}
        />
        <SelectField control={control} name="unit" label="Counted in" options={UNIT_OPTIONS} />
      </div>

      <FormField
        label="Instructions (optional)"
        autoComplete="off"
        placeholder="After food"
        {...register("instructions")}
        error={errors.instructions?.message}
      />

      <fieldset className="space-y-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">When</legend>
        <SelectField control={control} name="kind" label="Take it" options={KIND_OPTIONS} />
        {kind === "scheduled" ? (
          <>
            <Controller
              control={control}
              name="times"
              render={({ field }) => (
                <DoseTimes
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.times?.message ?? errors.times?.root?.message}
                />
              )}
            />
            <Controller
              control={control}
              name="weekdays"
              render={({ field }) => (
                <WeekdayChips
                  legend="On"
                  value={field.value}
                  onChange={field.onChange}
                  error={errors.weekdays?.message}
                />
              )}
            />
          </>
        ) : (
          <FormField
            label="Most in a day (optional)"
            inputMode="numeric"
            {...register("maxPerDay")}
            error={errors.maxPerDay?.message}
            hint="Shown as a guide when you log a dose."
          />
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField control={control} name="startOn" label="Starts on" />
          <DateField control={control} name="endOn" label="Ends on (optional)" />
        </div>
        {kind === "scheduled" ? (
          <SelectField control={control} name="timeZone" label="Time zone" options={zoneOptions} />
        ) : null}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border p-3">
        <legend className="px-1 text-sm font-medium">Stock</legend>
        <SwitchRow
          control={control}
          name="trackStock"
          label="Track how many I have"
          description="Each dose taken counts down."
        />
        {trackStock ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="On hand"
              inputMode="decimal"
              {...register("stock")}
              error={errors.stock?.message}
            />
            <FormField
              label="Warn when this many days are left"
              inputMode="numeric"
              {...register("refillDays")}
              error={errors.refillDays?.message}
            />
          </div>
        ) : null}
      </fieldset>

      {kind === "scheduled" ? (
        <fieldset className="space-y-3 rounded-lg border p-3">
          <legend className="px-1 text-sm font-medium">Reminders</legend>
          <SwitchRow
            control={control}
            name="reminders"
            label="Remind me at each dose"
            description="A notification when a dose is due, unless you’ve logged it."
          />
          {reminders ? (
            <SwitchRow
              control={control}
              name="showName"
              label="Name the medication in reminders"
              description="Off: reminders only say a dose is due, so notifications stay private."
            />
          ) : null}
        </fieldset>
      ) : null}

      <div className="space-y-1.5">
        <label htmlFor={`${id}-notes`} className="block text-sm font-medium">
          Notes <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea id={`${id}-notes`} rows={2} {...register("notes")} />
      </div>

      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

function SwitchRow({
  control,
  name,
  label,
  description,
}: {
  control: Control<MedicationFormValues>;
  name: "trackStock" | "reminders" | "showName";
  label: string;
  description: string;
}) {
  const id = useId();
  return (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <div className="flex items-start justify-between gap-3">
          <div className="space-y-0.5">
            <label htmlFor={id} className="block text-sm font-medium">
              {label}
            </label>
            <p id={`${id}-description`} className="text-xs text-muted-foreground">
              {description}
            </p>
          </div>
          <Switch
            id={id}
            checked={field.value}
            onCheckedChange={field.onChange}
            aria-describedby={`${id}-description`}
          />
        </div>
      )}
    />
  );
}

function DoseTimes({
  value,
  onChange,
  error,
}: {
  value: readonly string[];
  onChange: (times: string[]) => void;
  error?: string;
}) {
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">At</legend>
      <ul className="flex flex-wrap gap-2">
        {value.map((time, index) => (
          // The list only changes by adding at the end or removing, so the index is stable.
          <li key={index} className="flex items-center gap-1 rounded-md border bg-card pr-1">
            <input
              type="time"
              aria-label={`Dose ${index + 1} time`}
              value={time}
              onChange={(event) =>
                onChange(value.map((t, i) => (i === index ? event.target.value : t)))
              }
              className="h-8 rounded-md bg-transparent px-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            {value.length > 1 ? (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={`Remove dose ${index + 1} time`}
                onClick={() => onChange(value.filter((_, i) => i !== index))}
              >
                <X aria-hidden="true" />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {value.length < MAX_TIMES ? (
        <Button
          variant="soft"
          size="sm"
          onClick={() => onChange([...value, value.length === 0 ? "08:00" : "20:00"])}
        >
          <Plus aria-hidden="true" />
          Add a time
        </Button>
      ) : null}
      {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
    </fieldset>
  );
}

/** Type the medication the way you'd say it, and AI fills in the form below to check. */
function DescribeMedication({
  onDraft,
  onFill,
}: {
  onDraft: (text: string) => Promise<AiMedicationDraft>;
  onFill: (draft: AiMedicationDraft) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<AiMedicationDraft | null>(null);

  async function fill() {
    if (!text.trim()) {
      setError("Describe the medication first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await onDraft(text.trim());
      onFill(draft);
      setFilled(draft);
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t read that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-dashed border-brand/30 bg-brand-subtle/30 p-3">
      <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-medium">
        <Sparkles aria-hidden="true" className="size-4 text-brand" />
        Describe it
      </label>
      <Textarea
        id={id}
        rows={2}
        maxLength={1000}
        value={text}
        placeholder="Metformin 500 mg twice a day after food, 60 tablets"
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            void fill();
          }
        }}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {filled
            ? `Filled in by ${filled.provider_name} (${processingLabel(filled.processing).toLowerCase()}). Check it before adding.`
            : "AI fills in the form below; nothing is added until you do."}
        </p>
        <Button variant="soft" size="sm" disabled={busy} onClick={() => void fill()}>
          <Sparkles aria-hidden="true" />
          {busy ? "Reading…" : "Fill in with AI"}
        </Button>
      </div>
      {error ? <p className="text-xs font-medium text-destructive">{error}</p> : null}
    </div>
  );
}

/** Add to a medication's stock, such as a new pack. */
export function RefillDialog({
  summary,
  onRefill,
  onClose,
}: {
  summary: MedicationSummary;
  onRefill: (amountMilli: number) => Promise<void>;
  onClose: () => void;
}) {
  const { medication } = summary;
  const [amount, setAmount] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  return (
    <DialogShell
      title={`Refill ${medicationName(medication)}`}
      description={
        medication.stock_milli === null
          ? "Starts tracking stock from this amount."
          : `You have ${formatAmount(medication.stock_milli, medication.unit)}.`
      }
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        const milli = parseAmount(amount);
        if (milli === null) {
          setError("Enter how many you’re adding.");
          return;
        }
        setSaving(true);
        setError(null);
        onRefill(milli)
          .then(close)
          .catch((reason: unknown) => {
            setError(describeApiError(reason, "Couldn’t add the refill. Try again."));
            setSaving(false);
          });
      }}
      submitLabel="Add to stock"
    >
      <FormField
        label="Adding"
        inputMode="decimal"
        autoFocus
        value={amount}
        onChange={(event) => setAmount(event.target.value)}
        hint={UNIT_OPTIONS.find((option) => option.value === medication.unit)?.label}
      />
      <FormAlert message={error} />
    </DialogShell>
  );
}
