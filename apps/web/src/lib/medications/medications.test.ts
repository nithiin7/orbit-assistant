import type {
  Medication,
  MedicationDay,
  MedicationSlot,
  MedicationSummary,
} from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import {
  adherenceDayState,
  adherenceSummary,
  applyMedicationDraft,
  dayPeriod,
  dayTotals,
  EXTRA_DOSE,
  formatAmount,
  likelySlot,
  logDoseSchema,
  medicationSchema,
  newMedicationValues,
  parseAmount,
  scheduleText,
  stockText,
  toCreateMedicationRequest,
  toLogDoseRequest,
  toMedicationFormValues,
} from "./medications";

const base: Medication = {
  id: "m1",
  name: "Metformin",
  strength: "",
  unit: "tablet",
  dose_milli: 1000,
  instructions: "",
  notes: "",
  kind: "scheduled",
  times: ["08:00:00"],
  weekdays: ["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
  max_per_day: null,
  start_on: "2026-01-01",
  end_on: null,
  stock_milli: null,
  refill_days: 7,
  reminders: true,
  show_name: false,
  timezone: "UTC",
  archived_at: null,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
};

describe("amounts", () => {
  it("formats and parses thousandths", () => {
    expect(formatAmount(1000, "tablet")).toBe("1 tablet");
    expect(formatAmount(500, "tablet")).toBe("0.5 tablets");
    expect(formatAmount(5000, "ml")).toBe("5 ml");
    expect(parseAmount("1.5")).toBe(1500);
    expect(parseAmount("0,25")).toBe(250);
    expect(parseAmount("0")).toBeNull();
    expect(parseAmount("abc")).toBeNull();
    expect(parseAmount("")).toBeNull();
  });
});

describe("scheduleText", () => {
  it("describes times, days, and as-needed limits", () => {
    expect(scheduleText({ ...base, times: ["08:00:00", "14:00:00", "20:00:00"] })).toBe(
      "Daily at 08:00, 14:00 and 20:00",
    );
    expect(scheduleText({ ...base, weekdays: ["mon", "fri"] })).toBe("Mon, Fri at 08:00");
    expect(scheduleText({ ...base, kind: "as_needed", times: [], max_per_day: 3 })).toBe(
      "As needed, up to 3 a day",
    );
  });
});

describe("stockText", () => {
  const summary = (fields: Partial<MedicationSummary>): MedicationSummary => ({
    medication: base,
    active: true,
    days_left: null,
    low_stock: false,
    next_dose_at: null,
    taken_today: 0,
    ...fields,
  });

  it("says what's left and for how long", () => {
    expect(stockText(summary({}))).toBeNull();
    expect(stockText(summary({ medication: { ...base, stock_milli: 1000 }, days_left: 1 }))).toBe(
      "1 tablet left, about 1 day",
    );
    expect(stockText(summary({ medication: { ...base, stock_milli: 30_000 } }))).toBe(
      "30 tablets left",
    );
  });
});

describe("the form", () => {
  it("round-trips a medication and sends times only when scheduled", async () => {
    const values = toMedicationFormValues({
      ...base,
      times: ["20:00:00", "08:00:00"],
      stock_milli: 2500,
    });
    expect(values.times).toEqual(["20:00", "08:00"]);
    expect(values.stock).toBe("2.5");
    expect(toCreateMedicationRequest(values)).toEqual(
      expect.objectContaining({ times: ["08:00", "20:00"], stock_milli: 2500 }),
    );

    const asNeeded = toCreateMedicationRequest({ ...values, kind: "as_needed", maxPerDay: "4" });
    expect(asNeeded).toEqual(expect.objectContaining({ times: [], weekdays: [], max_per_day: 4 }));
    await expect(medicationSchema.isValid(values)).resolves.toBe(true);
  });

  it("needs a time and a day when scheduled", async () => {
    const values = newMedicationValues("2026-03-04", "UTC");
    await expect(medicationSchema.isValid({ ...values, name: "A", times: [] })).resolves.toBe(
      false,
    );
    await expect(medicationSchema.isValid({ ...values, name: "A", weekdays: [] })).resolves.toBe(
      false,
    );
    await expect(
      medicationSchema.isValid({ ...values, name: "A", kind: "as_needed", times: [] }),
    ).resolves.toBe(true);
    await expect(
      medicationSchema.isValid({ ...values, name: "A", times: ["08:00", "08:00"] }),
    ).resolves.toBe(false);
  });
});

describe("adherence", () => {
  const day = (date: string, scheduled: number, taken: number, skipped = 0, missed = 0) => ({
    date,
    scheduled,
    taken,
    skipped,
    missed,
  });

  it("classifies days", () => {
    expect(adherenceDayState(day("2026-03-01", 0, 0), "2026-03-04")).toBe("none");
    expect(adherenceDayState(day("2026-03-01", 2, 2), "2026-03-04")).toBe("all");
    expect(adherenceDayState(day("2026-03-01", 2, 1, 1), "2026-03-04")).toBe("partial");
    expect(adherenceDayState(day("2026-03-01", 2, 1, 0, 1), "2026-03-04")).toBe("missed");
    expect(adherenceDayState(day("2026-03-04", 2, 1), "2026-03-04")).toBe("pending");
  });

  it("sums doses and counts the streak back from the latest finished day", () => {
    const summary = adherenceSummary(
      [
        day("2026-02-28", 2, 1, 0, 1),
        day("2026-03-01", 2, 2),
        day("2026-03-02", 0, 0),
        day("2026-03-03", 2, 1, 1),
        day("2026-03-04", 2, 1),
      ],
      "2026-03-04",
    );
    expect(summary).toEqual({ percent: 71, taken: 5, skipped: 1, missed: 1, streak: 0 });
    const clean = adherenceSummary(
      [day("2026-03-01", 2, 2), day("2026-03-02", 0, 0), day("2026-03-03", 1, 1)],
      "2026-03-04",
    );
    expect(clean.streak).toBe(2);
    expect(adherenceSummary([day("2026-03-01", 0, 0)], "2026-03-04").percent).toBeNull();
  });
});

describe("the day's doses", () => {
  const slot = (time: string, status: MedicationSlot["status"]): MedicationSlot => ({
    medication_id: "m1",
    scheduled_on: "2026-03-04",
    scheduled_time: time,
    at: `2026-03-04T${time}Z`,
    status,
    dose:
      status === "taken" || status === "skipped"
        ? {
            id: `d-${time}`,
            medication_id: "m1",
            status,
            scheduled_on: "2026-03-04",
            scheduled_time: time,
            taken_at: `2026-03-04T${time}Z`,
            amount_milli: 1000,
            note: "",
            created_at: `2026-03-04T${time}Z`,
          }
        : null,
  });
  const plan = (slots: MedicationSlot[]): MedicationDay => ({
    date: "2026-03-04",
    slots,
    as_needed: [],
    extra_doses: [],
  });

  it("groups times into parts of the day", () => {
    expect(dayPeriod("06:30")).toBe("morning");
    expect(dayPeriod("12:00:00")).toBe("afternoon");
    expect(dayPeriod("18:00")).toBe("evening");
    expect(dayPeriod("22:15")).toBe("night");
  });

  it("totals the day and finds the next dose", () => {
    const day = plan([
      slot("08:00:00", "taken"),
      slot("13:00:00", "missed"),
      slot("18:00:00", "upcoming"),
      slot("22:00:00", "upcoming"),
    ]);
    const totals = dayTotals(day);
    expect(totals).toMatchObject({ scheduled: 4, taken: 1, missed: 1, open: 2, extra: 0 });
    expect(totals.next?.scheduled_time).toBe("18:00:00");
    expect(
      dayTotals(plan([slot("09:00:00", "due"), slot("07:00:00", "upcoming")])).next,
    ).toMatchObject({ scheduled_time: "09:00:00" });
  });

  it("guesses which dose a log answers", () => {
    expect(likelySlot(plan([slot("08:00:00", "taken"), slot("20:00:00", "upcoming")]), "m1")).toBe(
      "20:00:00",
    );
    expect(likelySlot(plan([slot("08:00:00", "missed"), slot("20:00:00", "upcoming")]), "m1")).toBe(
      "08:00:00",
    );
    expect(likelySlot(plan([slot("08:00:00", "taken")]), "m1")).toBe(EXTRA_DOSE);
  });
});

describe("logging a dose", () => {
  const values = { medicationId: "m1", slot: EXTRA_DOSE, time: "14:30", amount: "1", note: " " };

  it("reads the time on the medication's clock and leaves a usual dose to the API", () => {
    expect(
      toLogDoseRequest(values, "2026-03-04", { dose_milli: 1000, timezone: "Asia/Kolkata" }),
    ).toEqual({
      status: "taken",
      scheduled_on: null,
      scheduled_time: null,
      taken_at: "2026-03-04T09:00:00.000Z",
      amount_milli: null,
      note: "",
    });
    expect(
      toLogDoseRequest({ ...values, slot: "20:00:00", amount: "2" }, "2026-03-04", base),
    ).toMatchObject({ scheduled_on: "2026-03-04", scheduled_time: "20:00:00", amount_milli: 2000 });
  });

  it("refuses times still to come today", async () => {
    await expect(logDoseSchema("12:00").isValid(values)).resolves.toBe(false);
    await expect(logDoseSchema(null).isValid(values)).resolves.toBe(true);
    await expect(logDoseSchema(null).isValid({ ...values, amount: "0" })).resolves.toBe(false);
  });
});

describe("applyMedicationDraft", () => {
  it("fills in only what the draft says", () => {
    const values = newMedicationValues("2026-03-04", "Asia/Kolkata");
    const filled = applyMedicationDraft(values, {
      name: "Salbutamol",
      strength: "",
      unit: "puff",
      dose_milli: 2000,
      kind: "as_needed",
      times: [],
      weekdays: [],
      max_per_day: 8,
      stock_milli: null,
      instructions: "",
      end_on: null,
      provider_name: "Local",
      model: "m",
      processing: "local",
    });
    expect(filled).toEqual({
      ...values,
      name: "Salbutamol",
      unit: "puff",
      dose: "2",
      kind: "as_needed",
      maxPerDay: "8",
    });
  });
});
