import type { Trip, TripItineraryItem } from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import { destination } from "@/test/trips";

import {
  countdownText,
  defaultItemDay,
  groupTrips,
  itemRequestOf,
  itemSchema,
  itemValues,
  planDays,
  travelStats,
  tripPhase,
  tripRequestOf,
  tripSchema,
  tripsHref,
  tripTone,
} from "./trips";

function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: "t1",
    name: "Japan",
    start_on: "2027-04-01",
    end_on: "2027-04-03",
    note: "",
    destinations: [],
    itinerary_count: 0,
    packing_total: 0,
    packing_packed: 0,
    booking_count: 0,
    reminders: true,
    reminder_time: "09:00:00",
    timezone: "UTC",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

function item(overrides: Partial<TripItineraryItem> = {}): TripItineraryItem {
  return {
    id: "i1",
    trip_id: "t1",
    day: "2027-04-01",
    start_time: null,
    end_time: null,
    title: "Temple",
    location: "",
    note: "",
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

describe("tripsHref", () => {
  it("links to the list, a trip, or one of its views", () => {
    expect(tripsHref()).toBe("/trips");
    expect(tripsHref("t1")).toBe("/trips/t1");
    expect(tripsHref("t1", "itinerary")).toBe("/trips/t1?view=itinerary");
  });
});

describe("tripPhase and countdownText", () => {
  it("follows the dates and today", () => {
    const japan = trip();
    expect(tripPhase(trip({ start_on: null, end_on: null }), "2027-01-01")).toBe("idea");
    expect(tripPhase(japan, "2027-03-31")).toBe("upcoming");
    expect(tripPhase(japan, "2027-04-02")).toBe("ongoing");
    expect(tripPhase(japan, "2027-04-04")).toBe("past");

    expect(countdownText(japan, "2027-03-31")).toBe("Tomorrow");
    expect(countdownText(japan, "2027-03-21")).toBe("In 11 days");
    expect(countdownText(japan, "2027-04-02")).toBe("Day 2 of 3");
    expect(countdownText(japan, "2027-05-01")).toBe("Done");
  });
});

describe("groupTrips", () => {
  it("puts current and upcoming first, then ideas, then past trips newest first", () => {
    const old = trip({ id: "old", start_on: "2025-01-01", end_on: "2025-01-02" });
    const recent = trip({ id: "recent", start_on: "2026-06-01", end_on: "2026-06-02" });
    const now = trip({ id: "now", start_on: "2026-12-10", end_on: "2026-12-20" });
    const idea = trip({ id: "idea", start_on: null, end_on: null });

    const groups = groupTrips([old, recent, now, idea], "2026-12-15");
    expect(groups.ahead.map((t) => t.id)).toEqual(["now"]);
    expect(groups.ideas.map((t) => t.id)).toEqual(["idea"]);
    expect(groups.past.map((t) => t.id)).toEqual(["recent", "old"]);
  });
});

describe("planDays", () => {
  it("lists every day with its items and keeps items outside the dates apart", () => {
    const plan = planDays(trip(), [
      item({ id: "a", day: "2027-04-02" }),
      item({ id: "b", day: "2027-04-09" }),
    ]);
    expect(plan.days.map((d) => [d.day, d.number, d.items.map((i) => i.id)])).toEqual([
      ["2027-04-01", 1, []],
      ["2027-04-02", 2, ["a"]],
      ["2027-04-03", 3, []],
    ]);
    expect(plan.outside.map((i) => i.id)).toEqual(["b"]);
  });

  it("has no days without dates", () => {
    expect(planDays(trip({ start_on: null, end_on: null }), []).days).toEqual([]);
  });
});

describe("defaultItemDay", () => {
  it("is today during the trip, else its first day", () => {
    expect(defaultItemDay(trip(), "2027-04-02")).toBe("2027-04-02");
    expect(defaultItemDay(trip(), "2027-01-01")).toBe("2027-04-01");
  });
});

describe("trip form", () => {
  it("needs both dates or neither, in order", () => {
    const base = { name: "Japan", note: "", reminders: true, reminderTime: "09:00" };
    expect(tripSchema.isValidSync({ ...base, startOn: "", endOn: "" })).toBe(true);
    expect(tripSchema.isValidSync({ ...base, startOn: "2027-04-01", endOn: "" })).toBe(false);
    expect(tripSchema.isValidSync({ ...base, startOn: "2027-04-02", endOn: "2027-04-01" })).toBe(
      false,
    );
    expect(tripSchema.isValidSync({ ...base, startOn: "2027-01-01", endOn: "2028-01-02" })).toBe(
      false,
    );
  });

  it("sends empty dates as null, and the reminder time with seconds", () => {
    expect(
      tripRequestOf({
        name: " Japan ",
        startOn: "",
        endOn: "",
        note: "",
        reminders: false,
        reminderTime: "07:30",
      }),
    ).toEqual({
      name: "Japan",
      start_on: null,
      end_on: null,
      note: "",
      reminders: false,
      reminder_time: "07:30:00",
    });
  });
});

describe("itinerary item form", () => {
  it("needs a start time before an end time, and the end after it", () => {
    const base = { day: "2027-04-01", title: "Temple", location: "", note: "" };
    expect(itemSchema.isValidSync({ ...base, startTime: "", endTime: "10:00" })).toBe(false);
    expect(itemSchema.isValidSync({ ...base, startTime: "10:00", endTime: "09:00" })).toBe(false);
    expect(itemSchema.isValidSync({ ...base, startTime: "09:00", endTime: "10:00" })).toBe(true);
  });

  it("round-trips the API's times through the form", () => {
    const values = itemValues(item({ start_time: "09:00:00", end_time: "10:30:00" }));
    expect(values.startTime).toBe("09:00");
    expect(itemRequestOf(values)).toMatchObject({ start_time: "09:00", end_time: "10:30" });
  });
});

describe("tripTone", () => {
  it("gives a trip the same colour every time", () => {
    expect(tripTone("t1")).toBe(tripTone("t1"));
    const tones = new Set(["a", "b", "c", "d", "e", "f", "g", "h"].map(tripTone));
    expect(tones.size).toBeGreaterThan(1);
  });
});

describe("travelStats", () => {
  it("counts trips ahead, countries, and days away this year", () => {
    const stats = travelStats(
      [
        trip({
          id: "a",
          start_on: "2027-04-01",
          end_on: "2027-04-03",
          destinations: [destination(), destination({ id: "d2", country_code: "KR" })],
        }),
        trip({
          id: "b",
          start_on: "2027-01-10",
          end_on: "2027-01-11",
          destinations: [destination({ id: "d3" })],
        }),
        trip({ id: "c", start_on: "2026-06-01", end_on: "2026-06-05" }),
        trip({ id: "d", start_on: null, end_on: null }),
      ],
      "2027-02-01",
    );
    expect(stats).toEqual({ ahead: 1, countries: 2, daysThisYear: 5 });
  });
});
