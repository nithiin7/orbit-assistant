import { describe, expect, it } from "vitest";

import { describeSnooze, snoozeDateSchema, snoozeMorning, snoozeOptions } from "./snooze";

const ids = (now: Date, timeZone: string) =>
  snoozeOptions(now, timeZone).map((option) => option.id);

describe("snoozeOptions", () => {
  // Thursday, Nov 26, 2026.
  const thursdayMorning = new Date("2026-11-26T10:10:00Z");

  it("offers later today, tomorrow morning, and next Monday morning", () => {
    const [later, tomorrow, nextWeek] = snoozeOptions(thursdayMorning, "UTC");
    // Three hours on, rounded up to the half hour.
    expect(later?.until.toISOString()).toBe("2026-11-26T13:30:00.000Z");
    expect(tomorrow?.until.toISOString()).toBe("2026-11-27T09:00:00.000Z");
    expect(nextWeek?.until.toISOString()).toBe("2026-11-30T09:00:00.000Z");
  });

  it("uses the viewer's clock", () => {
    // 10:10 UTC is 15:40 in Kolkata; tomorrow morning is 03:30 UTC there.
    const tomorrow = snoozeOptions(thursdayMorning, "Asia/Kolkata").find(
      (option) => option.id === "tomorrow",
    );
    expect(tomorrow?.until.toISOString()).toBe("2026-11-27T03:30:00.000Z");
  });

  it("leaves out later today in the evening", () => {
    expect(ids(new Date("2026-11-26T19:30:00Z"), "UTC")).toEqual(["tomorrow", "next_week"]);
    expect(ids(new Date("2026-11-26T18:45:00Z"), "UTC")).toContain("later_today");
  });

  it("on a Monday, next week is the Monday after", () => {
    const monday = new Date("2026-11-30T08:00:00Z");
    const nextWeek = snoozeOptions(monday, "UTC").find((option) => option.id === "next_week");
    expect(nextWeek?.until.toISOString()).toBe("2026-12-07T09:00:00.000Z");
  });

  it("keeps 9:00 local across a daylight-saving change", () => {
    // Paris leaves summer time on Oct 25, 2026.
    expect(snoozeMorning("2026-10-24", "Europe/Paris").toISOString()).toBe(
      "2026-10-24T07:00:00.000Z",
    );
    expect(snoozeMorning("2026-10-26", "Europe/Paris").toISOString()).toBe(
      "2026-10-26T08:00:00.000Z",
    );
  });
});

describe("describeSnooze", () => {
  const now = new Date("2026-11-26T10:00:00Z");

  it("names the time today, the weekday this week, and the date after that", () => {
    expect(describeSnooze(new Date("2026-11-26T15:00:00Z"), now, "UTC")).toMatch(
      /^Snoozed until 3:00\sPM$/,
    );
    expect(describeSnooze(new Date("2026-11-27T09:00:00Z"), now, "UTC")).toMatch(/Fri/);
    expect(describeSnooze(new Date("2026-12-20T09:00:00Z"), now, "UTC")).toBe(
      "Snoozed until Dec 20",
    );
  });
});

describe("snoozeDateSchema", () => {
  const schema = snoozeDateSchema("2026-11-26");

  it("accepts a day from tomorrow to a year ahead", async () => {
    await expect(schema.validate({ date: "2026-11-27" })).resolves.toBeTruthy();
    await expect(schema.validate({ date: "2027-11-26" })).resolves.toBeTruthy();
  });

  it("rejects today, earlier days, and more than a year ahead", async () => {
    await expect(schema.validate({ date: "2026-11-26" })).rejects.toThrow("after today");
    await expect(schema.validate({ date: "2027-11-27" })).rejects.toThrow("within the next year");
    await expect(schema.validate({ date: "" })).rejects.toThrow("Pick a date.");
  });
});
