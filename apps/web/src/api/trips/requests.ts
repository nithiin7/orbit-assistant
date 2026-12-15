import type {
  AddTripExpensesRequest,
  CreateTripBookingRequest,
  CreateTripItineraryItemRequest,
  CreateTripPackingItemRequest,
  CreateTripRequest,
  RecordTripExpenseRequest,
  Trip,
  TripBooking,
  TripBookings,
  TripCalendarBookings,
  TripExpenseSuggestions,
  TripItinerary,
  TripItineraryItem,
  TripPacking,
  TripPackingItem,
  Trips,
  TripSpending,
  UpdateTripBookingRequest,
  UpdateTripItineraryItemRequest,
  UpdateTripPackingItemRequest,
  UpdateTripRequest,
} from "@orbit/contracts";

import { request, type Signal, workspacePath } from "../client";

function tripsPath(workspaceId: string, suffix = ""): string {
  return workspacePath(workspaceId, `/trips${suffix}`);
}

function tripPath(workspaceId: string, tripId: string, suffix = ""): string {
  return tripsPath(workspaceId, `/${encodeURIComponent(tripId)}${suffix}`);
}

/** Every trip: dated ones by start date, then trips without dates. */
export function listTrips(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<Trips> {
  return request<Trips>(tripsPath(workspaceId), { token, signal });
}

export function getTrip(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<Trip> {
  return request<Trip>(tripPath(workspaceId, tripId), { token, signal });
}

export function createTrip(
  token: string,
  workspaceId: string,
  body: CreateTripRequest,
): Promise<Trip> {
  return request<Trip>(tripsPath(workspaceId), { method: "POST", body, token });
}

export function updateTrip(
  token: string,
  workspaceId: string,
  tripId: string,
  body: UpdateTripRequest,
): Promise<Trip> {
  return request<Trip>(tripPath(workspaceId, tripId), { method: "PATCH", body, token });
}

export function deleteTrip(token: string, workspaceId: string, tripId: string) {
  return request<void>(tripPath(workspaceId, tripId), { method: "DELETE", token });
}

/** Add one of the workspace's places to the end of the trip's route. */
export function addTripDestination(
  token: string,
  workspaceId: string,
  tripId: string,
  placeId: string,
): Promise<Trip> {
  return request<Trip>(tripPath(workspaceId, tripId, "/destinations"), {
    method: "POST",
    body: { place_id: placeId },
    token,
  });
}

export function reorderTripDestinations(
  token: string,
  workspaceId: string,
  tripId: string,
  destinationIds: string[],
): Promise<Trip> {
  return request<Trip>(tripPath(workspaceId, tripId, "/destinations/order"), {
    method: "PUT",
    body: { destination_ids: destinationIds },
    token,
  });
}

export function removeTripDestination(
  token: string,
  workspaceId: string,
  tripId: string,
  destinationId: string,
): Promise<Trip> {
  return request<Trip>(
    tripPath(workspaceId, tripId, `/destinations/${encodeURIComponent(destinationId)}`),
    { method: "DELETE", token },
  );
}

export function listItinerary(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<TripItinerary> {
  return request<TripItinerary>(tripPath(workspaceId, tripId, "/itinerary"), { token, signal });
}

export function createItineraryItem(
  token: string,
  workspaceId: string,
  tripId: string,
  body: CreateTripItineraryItemRequest,
): Promise<TripItineraryItem> {
  return request<TripItineraryItem>(tripPath(workspaceId, tripId, "/itinerary"), {
    method: "POST",
    body,
    token,
  });
}

function itemPath(workspaceId: string, tripId: string, itemId: string): string {
  return tripPath(workspaceId, tripId, `/itinerary/${encodeURIComponent(itemId)}`);
}

export function updateItineraryItem(
  token: string,
  workspaceId: string,
  tripId: string,
  itemId: string,
  body: UpdateTripItineraryItemRequest,
): Promise<TripItineraryItem> {
  return request<TripItineraryItem>(itemPath(workspaceId, tripId, itemId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteItineraryItem(
  token: string,
  workspaceId: string,
  tripId: string,
  itemId: string,
) {
  return request<void>(itemPath(workspaceId, tripId, itemId), { method: "DELETE", token });
}

// Packing

export function listPacking(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<TripPacking> {
  return request<TripPacking>(tripPath(workspaceId, tripId, "/packing"), { token, signal });
}

export function createPackingItem(
  token: string,
  workspaceId: string,
  tripId: string,
  body: CreateTripPackingItemRequest,
): Promise<TripPackingItem> {
  return request<TripPackingItem>(tripPath(workspaceId, tripId, "/packing"), {
    method: "POST",
    body,
    token,
  });
}

/** Add several things at once; names already on the list are skipped. */
export function addPackingItems(
  token: string,
  workspaceId: string,
  tripId: string,
  items: CreateTripPackingItemRequest[],
): Promise<TripPacking> {
  return request<TripPacking>(tripPath(workspaceId, tripId, "/packing/bulk"), {
    method: "POST",
    body: { items },
    token,
  });
}

/** Tick off, or clear, the whole list. */
export function setAllPacked(
  token: string,
  workspaceId: string,
  tripId: string,
  packed: boolean,
): Promise<TripPacking> {
  return request<TripPacking>(tripPath(workspaceId, tripId, "/packing/packed"), {
    method: "PUT",
    body: { packed },
    token,
  });
}

function packingPath(workspaceId: string, tripId: string, itemId: string): string {
  return tripPath(workspaceId, tripId, `/packing/${encodeURIComponent(itemId)}`);
}

export function updatePackingItem(
  token: string,
  workspaceId: string,
  tripId: string,
  itemId: string,
  body: UpdateTripPackingItemRequest,
): Promise<TripPackingItem> {
  return request<TripPackingItem>(packingPath(workspaceId, tripId, itemId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deletePackingItem(
  token: string,
  workspaceId: string,
  tripId: string,
  itemId: string,
) {
  return request<void>(packingPath(workspaceId, tripId, itemId), { method: "DELETE", token });
}

// Bookings

/** Every trip's bookings with the trip's name, for the calendar. */
export function listAllBookings(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<TripCalendarBookings> {
  return request<TripCalendarBookings>(tripsPath(workspaceId, "/bookings"), { token, signal });
}

export function listBookings(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<TripBookings> {
  return request<TripBookings>(tripPath(workspaceId, tripId, "/bookings"), { token, signal });
}

export function createBooking(
  token: string,
  workspaceId: string,
  tripId: string,
  body: CreateTripBookingRequest,
): Promise<TripBooking> {
  return request<TripBooking>(tripPath(workspaceId, tripId, "/bookings"), {
    method: "POST",
    body,
    token,
  });
}

function bookingPath(workspaceId: string, tripId: string, bookingId: string): string {
  return tripPath(workspaceId, tripId, `/bookings/${encodeURIComponent(bookingId)}`);
}

export function updateBooking(
  token: string,
  workspaceId: string,
  tripId: string,
  bookingId: string,
  body: UpdateTripBookingRequest,
): Promise<TripBooking> {
  return request<TripBooking>(bookingPath(workspaceId, tripId, bookingId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteBooking(
  token: string,
  workspaceId: string,
  tripId: string,
  bookingId: string,
) {
  return request<void>(bookingPath(workspaceId, tripId, bookingId), { method: "DELETE", token });
}

// Spending

/** The trip's budget, what counts towards it per currency and category, and its expenses. */
export function getSpending(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<TripSpending> {
  return request<TripSpending>(tripPath(workspaceId, tripId, "/spending"), { token, signal });
}

/** Finance expenses and refunds from around the trip's dates that count towards no trip yet. */
export function listExpenseSuggestions(
  token: string,
  workspaceId: string,
  tripId: string,
  { signal }: Signal = {},
): Promise<TripExpenseSuggestions> {
  return request<TripExpenseSuggestions>(tripPath(workspaceId, tripId, "/spending/suggestions"), {
    token,
    signal,
  });
}

/** Record a new expense in Finance and count it towards the trip. */
export function recordExpense(
  token: string,
  workspaceId: string,
  tripId: string,
  body: RecordTripExpenseRequest,
): Promise<TripSpending> {
  return request<TripSpending>(tripPath(workspaceId, tripId, "/spending"), {
    method: "POST",
    body,
    token,
  });
}

/** Count existing Finance expenses towards the trip. */
export function addExpenses(
  token: string,
  workspaceId: string,
  tripId: string,
  body: AddTripExpensesRequest,
): Promise<TripSpending> {
  return request<TripSpending>(tripPath(workspaceId, tripId, "/spending/expenses"), {
    method: "POST",
    body,
    token,
  });
}

/** Stop counting an expense towards the trip; the transaction stays in Finance. */
export function removeExpense(
  token: string,
  workspaceId: string,
  tripId: string,
  transactionId: string,
): Promise<TripSpending> {
  return request<TripSpending>(
    tripPath(workspaceId, tripId, `/spending/${encodeURIComponent(transactionId)}`),
    { method: "DELETE", token },
  );
}
