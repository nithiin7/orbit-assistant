import { describe, expect, it } from "vitest";

import { tripCheckLabel, tripChipLabel } from "./day-summary";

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

describe("tripCheckLabel", () => {
  const trip = {
    name: "Lisbon",
    phase: "upcoming",
    days_away: 3,
    booking_count: 2,
    nights_without_stay: 0,
  };

  it("flags a close trip with nothing booked or nights without a stay", () => {
    expect(tripCheckLabel({ ...trip, booking_count: 0, nights_without_stay: 4 })).toBe(
      "Lisbon: nothing booked",
    );
    expect(tripCheckLabel({ ...trip, nights_without_stay: 1 })).toBe(
      "Lisbon: 1 night without a stay",
    );
    expect(
      tripCheckLabel({ ...trip, phase: "ongoing", days_away: null, nights_without_stay: 2 }),
    ).toBe("Lisbon: 2 nights without a stay");
  });

  it("stays quiet when all is booked or the trip is weeks away", () => {
    expect(tripCheckLabel(trip)).toBeNull();
    expect(tripCheckLabel({ ...trip, days_away: 20, booking_count: 0 })).toBeNull();
  });
});
