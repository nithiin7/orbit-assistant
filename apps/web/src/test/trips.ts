import type { Trip, TripDestination, TripItineraryItem } from "@orbit/contracts";

/** Test data for the Trips views. */
export function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: "t1",
    name: "Japan",
    start_on: "2099-04-01",
    end_on: "2099-04-03",
    note: "",
    destinations: [],
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

export function destination(overrides: Partial<TripDestination> = {}): TripDestination {
  return {
    id: "d1",
    place_id: "p1",
    name: "Kyoto",
    locality: "",
    country_code: "JP",
    location: null,
    status: "want_to_visit",
    ...overrides,
  };
}

export function itineraryItem(overrides: Partial<TripItineraryItem> = {}): TripItineraryItem {
  return {
    id: "i1",
    trip_id: "t1",
    day: "2099-04-01",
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
