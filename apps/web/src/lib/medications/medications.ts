/** Medications in Health: labels, amounts, schedule text, and the add/edit form. */

import type {
  CreateMedicationRequest,
  Medication,
  MedicationAdherenceDay,
  MedicationKind,
  MedicationSlotStatus,
  MedicationSummary,
  MedicationUnit,
  UpdateMedicationRequest,
  Weekday,
} from "@orbit/contracts";
import { array, boolean, mixed, object, string } from "yup";

import { WEEKDAYS } from "@/lib/reminders";
import { type Option } from "@/utils/common";
import { multiLineText, singleLineText } from "@/utils/validation";

// Limits, as the API applies them.
export const NAME_MAX_LENGTH = 120;
export const STRENGTH_MAX_LENGTH = 60;
export const INSTRUCTIONS_MAX_LENGTH = 500;
export const NOTES_MAX_LENGTH = 2000;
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
