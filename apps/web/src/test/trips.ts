import type {
  Trip,
  TripBooking,
  TripDestination,
  TripExpense,
  TripItineraryItem,
  TripPackingItem,
  TripSpending,
} from "@orbit/contracts";

/** Test data for the Trips views. */
export function trip(overrides: Partial<Trip> = {}): Trip {
  return {
    id: "t1",
    name: "Japan",
    start_on: "2099-04-01",
    end_on: "2099-04-03",
    note: "",
    destinations: [],
    itinerary_count: 0,
    packing_total: 0,
    packing_packed: 0,
    booking_count: 0,
    reminders: true,
    reminder_time: "09:00:00",
    timezone: "UTC",
    budget: null,
    budget_currency: null,
    spent: 0,
    expense_count: 0,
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

export function packingItem(overrides: Partial<TripPackingItem> = {}): TripPackingItem {
  return {
    id: "k1",
    trip_id: "t1",
    label: "Socks",
    category: "clothes",
    quantity: 1,
    packed: false,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

export function booking(overrides: Partial<TripBooking> = {}): TripBooking {
  return {
    id: "b1",
    trip_id: "t1",
    kind: "flight",
    title: "AI 302 to Tokyo",
    provider: "",
    reference: "",
    starts_on: "2099-04-01",
    start_time: null,
    ends_on: null,
    end_time: null,
    location: "",
    note: "",
    document_id: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

export function expense(overrides: Partial<TripExpense> = {}): TripExpense {
  return {
    transaction_id: "x1",
    type: "expense",
    amount: 4_500_00,
    currency: "INR",
    occurred_on: "2099-04-02",
    description: "Ramen",
    category_id: null,
    category_name: null,
    account_id: "a1",
    account_name: "HDFC Savings",
    ...overrides,
  };
}

export function spending(overrides: Partial<TripSpending> = {}): TripSpending {
  return {
    budget: null,
    budget_currency: null,
    totals: [],
    categories: [],
    expenses: [],
    ...overrides,
  };
}
