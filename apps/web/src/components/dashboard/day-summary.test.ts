import { describe, expect, it } from "vitest";

import { tripChipLabel } from "./day-summary";

describe("tripChipLabel", () => {
  it("names the trip under way or how soon it starts", () => {
    const trip = { name: "Japan", phase: "upcoming", days_away: 3, day_number: null };
    expect(tripChipLabel({ ...trip, phase: "ongoing", days_away: null, day_number: 2 })).toBe(
      "Day 2 of Japan",
    );
    expect(tripChipLabel({ ...trip, days_away: 0 })).toBe("Japan starts today");
    expect(tripChipLabel({ ...trip, days_away: 1 })).toBe("Japan tomorrow");
    expect(tripChipLabel(trip)).toBe("Japan in 3 days");
  });
});
