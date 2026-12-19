/** Medications in Health: labels, amounts, schedule text, and the add/edit form. */

import type {
  AiMedicationDraft,
  CreateMedicationRequest,
  LogMedicationDoseRequest,
  Medication,
  MedicationAdherenceDay,
  MedicationDay,
  MedicationKind,
  MedicationSlot,
  MedicationSlotStatus,
  MedicationSummary,
  MedicationUnit,
  UpdateMedicationRequest,
  Weekday,
} from "@orbit/contracts";
import { array, boolean, mixed, object, string } from "yup";

import { WEEKDAYS } from "@/lib/reminders";
import { type Option } from "@/utils/common";
import { zonedTimeToInstant } from "@/utils/time-zones";
import { multiLineText, singleLineText } from "@/utils/validation";

// Limits, as the API applies them.
export const NAME_MAX_LENGTH = 120;
export const STRENGTH_MAX_LENGTH = 60;
export const INSTRUCTIONS_MAX_LENGTH = 500;
export const NOTES_MAX_LENGTH = 2000;
export const DOSE_NOTE_MAX_LENGTH = 500;
export const MAX_TIMES = 8;
export const MAX_PER_DAY = 24;
export const MAX_REFILL_DAYS = 90;
export const DEFAULT_REFILL_DAYS = 7;
/** Thousandths of a unit: up to 100,000 units. */
export const MAX_AMOUNT_MILLI = 100_000_000;

export const UNIT_OPTIONS: readonly Option<MedicationUnit>[] = [
  { value: "tablet", label: "Tablets" },
  { value: "capsule", label: "Capsules" },
  { value: "ml", label: "Millilitres (ml)" },
  { value: "drop", label: "Drops" },
  { value: "puff", label: "Puffs" },
  { value: "application", label: "Applications" },
  { value: "injection", label: "Injections" },
  { value: "patch", label: "Patches" },
  { value: "unit", label: "Units" },
];

export const KIND_OPTIONS: readonly Option<MedicationKind>[] = [
  { value: "scheduled", label: "At set times" },
  { value: "as_needed", label: "As needed" },
];

const UNIT_NAMES: Record<MedicationUnit, [string, string]> = {
  tablet: ["tablet", "tablets"],
  capsule: ["capsule", "capsules"],
  ml: ["ml", "ml"],
  drop: ["drop", "drops"],
  puff: ["puff", "puffs"],
  application: ["application", "applications"],
  injection: ["injection", "injections"],
  patch: ["patch", "patches"],
  unit: ["unit", "units"],
};

export const SLOT_STATUS_LABELS: Record<MedicationSlotStatus, string> = {
  taken: "Taken",
  skipped: "Skipped",
  due: "Due",
  missed: "Missed",
  upcoming: "Later",
};

const ALL_WEEKDAYS: readonly Weekday[] = WEEKDAYS.map((day) => day.value);

// Amounts

/** `1500, tablet` is `1.5 tablets`; `5000, ml` is `5 ml`. */
export function formatAmount(amountMilli: number, unit: MedicationUnit): string {
  const number = Number((amountMilli / 1000).toFixed(3)).toString();
  const [singular, plural] = UNIT_NAMES[unit];
  return `${number} ${amountMilli === 1000 ? singular : plural}`;
}

/** A typed amount such as `1.5` in thousandths, or `null` if it isn't a number above zero. */
export function parseAmount(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  if (!text.trim() || !Number.isFinite(value) || value <= 0) return null;
  const milli = Math.round(value * 1000);
  return milli > 0 && milli <= MAX_AMOUNT_MILLI ? milli : null;
}

/** The amount as typed in a form: `1500` is `1.5`. */
export function amountText(amountMilli: number): string {
  return Number((amountMilli / 1000).toFixed(3)).toString();
}

// Schedule and stock

/** `08:00:00` is `08:00`. */
export function clockTime(time: string): string {
  return time.slice(0, 5);
}

/** The medication's name with its strength: `Metformin 500 mg`. */
export function medicationName(medication: Pick<Medication, "name" | "strength">): string {
  return medication.strength ? `${medication.name} ${medication.strength}` : medication.name;
}

/** `Daily at 08:00 and 20:00`, `Mon, Wed, Fri at 09:00`, or `As needed, up to 4 a day`. */
export function scheduleText(medication: Medication): string {
  if (medication.kind === "as_needed") {
    return medication.max_per_day
      ? `As needed, up to ${medication.max_per_day} a day`
      : "As needed";
  }
  const times = medication.times.map(clockTime);
  const at =
    times.length <= 1
      ? times.join("")
      : `${times.slice(0, -1).join(", ")} and ${times[times.length - 1]}`;
  const days =
    medication.weekdays.length === 7
      ? "Daily"
      : WEEKDAYS.filter((day) => medication.weekdays.includes(day.value))
          .map((day) => day.label)
          .join(", ");
  return `${days} at ${at}`;
}

/** `24 tablets left, about 12 days`, or `null` when stock isn't tracked. */
export function stockText(summary: MedicationSummary): string | null {
  const { stock_milli: stock, unit } = summary.medication;
  if (stock === null) return null;
  const left = `${formatAmount(stock, unit)} left`;
  if (summary.days_left === null) return left;
  return `${left}, about ${summary.days_left} ${summary.days_left === 1 ? "day" : "days"}`;
}

// The add/edit form

export type MedicationFormValues = {
  name: string;
  strength: string;
  unit: MedicationUnit;
  dose: string;
  kind: MedicationKind;
  times: string[];
  weekdays: Weekday[];
  maxPerDay: string;
  startOn: string;
  endOn: string;
  trackStock: boolean;
  stock: string;
  refillDays: string;
  instructions: string;
  notes: string;
  reminders: boolean;
  showName: boolean;
  timeZone: string;
};

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

function wholeNumber(text: string, min: number, max: number): boolean {
  const value = Number(text);
  return text.trim() !== "" && Number.isInteger(value) && value >= min && value <= max;
}

export const medicationSchema = object({
  name: singleLineText(NAME_MAX_LENGTH).required("Name the medication."),
  strength: singleLineText(STRENGTH_MAX_LENGTH),
  unit: mixed<MedicationUnit>().defined(),
  dose: string()
    .defined()
    .test("dose", "Enter a dose above zero.", (value) => parseAmount(value) !== null),
  kind: mixed<MedicationKind>().defined(),
  times: array(string().defined().matches(TIME, "Choose a time."))
    .defined()
    .when("kind", {
      is: "scheduled",
      then: (schema) =>
        schema
          .min(1, "Add a time to take it.")
          .max(MAX_TIMES, `Use ${MAX_TIMES} times or fewer.`)
          .test("unique", "Each time once.", (value) => new Set(value).size === value.length),
    }),
  weekdays: array(mixed<Weekday>().defined())
    .defined()
    .when("kind", {
      is: "scheduled",
      then: (schema) => schema.min(1, "Choose at least one day."),
    }),
  maxPerDay: string()
    .defined()
    .test(
      "max",
      `Use 1 to ${MAX_PER_DAY}, or leave it empty.`,
      (value) => !value.trim() || wholeNumber(value, 1, MAX_PER_DAY),
    ),
  startOn: string().defined().required("Choose a start date."),
  endOn: string()
    .defined()
    .test(
      "after-start",
      "End on or after the start date.",
      (value, context) => !value || value >= String(context.parent.startOn),
    ),
  trackStock: boolean().defined(),
  stock: string()
    .defined()
    .when("trackStock", {
      is: true,
      then: (schema) =>
        schema.test(
          "stock",
          "Enter how many you have.",
          (value) => value.trim() === "0" || parseAmount(value) !== null,
        ),
    }),
  refillDays: string()
    .defined()
    .test("refill", `Use 0 to ${MAX_REFILL_DAYS} days.`, (value) =>
      wholeNumber(value, 0, MAX_REFILL_DAYS),
    ),
  instructions: singleLineText(INSTRUCTIONS_MAX_LENGTH),
  notes: multiLineText(NOTES_MAX_LENGTH),
  reminders: boolean().defined(),
  showName: boolean().defined(),
  timeZone: string().defined().required("Choose a time zone."),
});

export function newMedicationValues(today: string, timeZone: string): MedicationFormValues {
  return {
    name: "",
    strength: "",
    unit: "tablet",
    dose: "1",
    kind: "scheduled",
    times: ["08:00"],
    weekdays: [...ALL_WEEKDAYS],
    maxPerDay: "",
    startOn: today,
    endOn: "",
    trackStock: false,
    stock: "",
    refillDays: String(DEFAULT_REFILL_DAYS),
    instructions: "",
    notes: "",
    reminders: true,
    showName: false,
    timeZone,
  };
}

export function toMedicationFormValues(medication: Medication): MedicationFormValues {
  return {
    name: medication.name,
    strength: medication.strength,
    unit: medication.unit,
    dose: amountText(medication.dose_milli),
    kind: medication.kind,
    times: medication.times.map(clockTime),
    weekdays: medication.kind === "scheduled" ? [...medication.weekdays] : [...ALL_WEEKDAYS],
    maxPerDay: medication.max_per_day === null ? "" : String(medication.max_per_day),
    startOn: medication.start_on,
    endOn: medication.end_on ?? "",
    trackStock: medication.stock_milli !== null,
    stock: medication.stock_milli === null ? "" : amountText(medication.stock_milli),
    refillDays: String(medication.refill_days),
    instructions: medication.instructions,
    notes: medication.notes,
    reminders: medication.reminders,
    showName: medication.show_name,
    timeZone: medication.timezone,
  };
}

function stockMilli(values: MedicationFormValues): number | null {
  if (!values.trackStock) return null;
  return values.stock.trim() === "0" ? 0 : parseAmount(values.stock);
}

/** The whole medication as the form describes it; times and days only when scheduled. */
export function toCreateMedicationRequest(values: MedicationFormValues): CreateMedicationRequest {
  const scheduled = values.kind === "scheduled";
  return {
    name: values.name.trim(),
    strength: values.strength.trim(),
    unit: values.unit,
    dose_milli: parseAmount(values.dose) ?? 1000,
    instructions: values.instructions.trim(),
    notes: values.notes.trim(),
    kind: values.kind,
    times: scheduled ? [...values.times].sort() : [],
    weekdays: scheduled
      ? WEEKDAYS.map((d) => d.value).filter((d) => values.weekdays.includes(d))
      : [],
    max_per_day: !scheduled && values.maxPerDay.trim() ? Number(values.maxPerDay) : null,
    start_on: values.startOn,
    end_on: values.endOn || null,
    stock_milli: stockMilli(values),
    refill_days: Number(values.refillDays),
    reminders: values.reminders,
    show_name: values.showName,
    timezone: values.timeZone,
  };
}

/** Every field, so an edit saves exactly what the form shows. */
export function toUpdateMedicationRequest(values: MedicationFormValues): UpdateMedicationRequest {
  return toCreateMedicationRequest(values);
}

/**
 * The form with an AI draft's fields filled in. Only what the draft says replaces what's there,
 * so the person's own choices (time zone, reminders, start date) stay.
 */
export function applyMedicationDraft(
  values: MedicationFormValues,
  draft: AiMedicationDraft,
): MedicationFormValues {
  const kind = draft.kind ?? (draft.times.length > 0 ? "scheduled" : values.kind);
  return {
    ...values,
    name: draft.name || values.name,
    strength: draft.strength || values.strength,
    unit: draft.unit ?? values.unit,
    dose: draft.dose_milli === null ? values.dose : amountText(draft.dose_milli),
    kind,
    times: draft.times.length > 0 ? draft.times.map(clockTime) : values.times,
    weekdays: draft.weekdays.length > 0 ? [...draft.weekdays] : values.weekdays,
    maxPerDay: draft.max_per_day === null ? values.maxPerDay : String(draft.max_per_day),
    endOn: draft.end_on ?? values.endOn,
    trackStock: draft.stock_milli === null ? values.trackStock : true,
    stock: draft.stock_milli === null ? values.stock : amountText(draft.stock_milli),
    instructions: draft.instructions || values.instructions,
  };
}

// A summary for an appointment

export const VISIT_SUMMARY_DAYS = [30, 90, 180] as const;
export const VISIT_FOCUS_MAX_LENGTH = 500;

export type VisitSummaryFormValues = { days: string; focus: string };

export const visitSummarySchema = object({
  days: string().defined().oneOf(VISIT_SUMMARY_DAYS.map(String), "Choose how far back to look."),
  focus: multiLineText(VISIT_FOCUS_MAX_LENGTH),
});

// History

export type AdherenceDayState = "none" | "all" | "partial" | "missed" | "pending";

export type AdherenceSummary = {
  /** Taken out of the doses whose outcome is known, 0-100, or `null` when there were none. */
  percent: number | null;
  taken: number;
  skipped: number;
  missed: number;
  /** Days in a row, back from the latest finished day, with every scheduled dose taken. */
  streak: number;
};

/**
 * How a day went: nothing scheduled, every dose taken, some skipped (or not yet logged), any
 * missed, or today with doses still to come.
 */
export function adherenceDayState(day: MedicationAdherenceDay, today: string): AdherenceDayState {
  if (day.scheduled === 0) return "none";
  if (day.missed > 0) return "missed";
  if (day.taken === day.scheduled) return "all";
  if (day.date >= today) return "pending";
  return "partial";
}

export function adherenceSummary(
  days: readonly MedicationAdherenceDay[],
  today: string,
): AdherenceSummary {
  let taken = 0;
  let skipped = 0;
  let missed = 0;
  for (const day of days) {
    taken += day.taken;
    skipped += day.skipped;
    missed += day.missed;
  }
  const known = taken + skipped + missed;
  let streak = 0;
  for (const day of [...days].reverse()) {
    const state = adherenceDayState(day, today);
    // Today doesn't break the streak while doses are still to come; empty days are passed over.
    if (state === "none" || state === "pending") continue;
    if (state !== "all") break;
    streak += 1;
  }
  return {
    percent: known === 0 ? null : Math.round((taken / known) * 100),
    taken,
    skipped,
    missed,
    streak,
  };
}

// The day's doses

export type DayPeriod = "morning" | "afternoon" | "evening" | "night";

export const DAY_PERIODS: readonly { id: DayPeriod; label: string }[] = [
  { id: "morning", label: "Morning" },
  { id: "afternoon", label: "Afternoon" },
  { id: "evening", label: "Evening" },
  { id: "night", label: "Night" },
];

/** The part of the day a `HH:MM` (or `HH:MM:SS`) time falls in: before noon is morning. */
export function dayPeriod(time: string): DayPeriod {
  const hour = Number(time.slice(0, 2));
  if (hour < 12) return "morning";
  if (hour < 17) return "afternoon";
  if (hour < 21) return "evening";
  return "night";
}

export type DayTotals = {
  scheduled: number;
  taken: number;
  skipped: number;
  missed: number;
  /** Scheduled doses not logged yet: due now or later today. */
  open: number;
  /** Doses taken off the schedule: extra doses and as-needed ones. */
  extra: number;
  /** The dose to take next: the earliest one due, else the earliest still to come. */
  next: MedicationSlot | null;
};

export function dayTotals(day: MedicationDay): DayTotals {
  const count = (status: MedicationSlotStatus) =>
    day.slots.filter((slot) => slot.status === status).length;
  const due = day.slots.find((slot) => slot.status === "due");
  return {
    scheduled: day.slots.length,
    taken: count("taken"),
    skipped: count("skipped"),
    missed: count("missed"),
    open: count("due") + count("upcoming"),
    extra:
      day.extra_doses.length +
      day.as_needed.reduce((total, entry) => total + entry.doses.length, 0),
    next: due ?? day.slots.find((slot) => slot.status === "upcoming") ?? null,
  };
}

// Logging a dose

/** The "counts as" choice for a dose taken off the schedule. */
export const EXTRA_DOSE = "extra";

export type LogDoseFormValues = {
  medicationId: string;
  /** A scheduled time (`HH:MM:SS`) the dose answers, or `EXTRA_DOSE`. */
  slot: string;
  time: string;
  amount: string;
  note: string;
};

/** The log form's rules; `latest` is the latest time allowed (now, when logging today). */
export function logDoseSchema(latest: string | null) {
  return object({
    medicationId: string().defined().required("Choose a medication."),
    slot: string().defined(),
    time: string()
      .defined()
      .matches(TIME, "Choose a time.")
      .test(
        "not-future",
        "Choose a time that has passed.",
        (value) => latest === null || value <= latest,
      ),
    amount: string()
      .defined()
      .test("amount", "Enter an amount above zero.", (value) => parseAmount(value) !== null),
    note: singleLineText(DOSE_NOTE_MAX_LENGTH),
  });
}

/**
 * The unlogged scheduled doses a logged dose can count as. Taking one early or late answers that
 * slot; anything else is an extra dose.
 */
export function openSlots(day: MedicationDay, medicationId: string): MedicationSlot[] {
  return day.slots.filter((slot) => slot.medication_id === medicationId && slot.dose === null);
}

/** The slot a new log most likely answers: one that's due or missed, else the next to come. */
export function likelySlot(day: MedicationDay, medicationId: string): string {
  const open = openSlots(day, medicationId);
  const pick =
    open.find((slot) => slot.status === "due" || slot.status === "missed") ??
    open.find((slot) => slot.status === "upcoming");
  return pick?.scheduled_time ?? EXTRA_DOSE;
}

/** The log as the API takes it: the time is read on the medication's own clock. */
export function toLogDoseRequest(
  values: LogDoseFormValues,
  day: string,
  medication: Pick<Medication, "dose_milli" | "timezone">,
): LogMedicationDoseRequest {
  const scheduled = values.slot !== EXTRA_DOSE;
  const amount = parseAmount(values.amount);
  return {
    status: "taken",
    scheduled_on: scheduled ? day : null,
    scheduled_time: scheduled ? values.slot : null,
    taken_at: zonedTimeToInstant(day, values.time, medication.timezone).toISOString(),
    amount_milli: amount === medication.dose_milli ? null : amount,
    note: values.note.trim(),
  };
}
