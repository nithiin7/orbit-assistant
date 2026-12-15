"""Trips in a workspace: their dates, destinations (places), itineraries, packing lists, and
bookings. Every route
authorizes the workspace through `WorkspaceDep` first."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated

from fastapi import APIRouter, HTTPException, Path, Response, status

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import TripServiceDep
from orbit_api.schemas.trips import (
    AddTripDestinationRequest,
    AddTripExpensesRequest,
    AddTripPackingItemsRequest,
    CreateTripBookingRequest,
    CreateTripItineraryItemRequest,
    CreateTripPackingItemRequest,
    CreateTripRequest,
    RecordTripExpenseRequest,
    ReorderTripDestinationsRequest,
    SetTripPackingRequest,
    TripBookingResponse,
    TripBookingsResponse,
    TripCalendarBookingResponse,
    TripCalendarBookingsResponse,
    TripExpenseResponse,
    TripExpenseSuggestionsResponse,
    TripItineraryItemResponse,
    TripItineraryResponse,
    TripPackingItemResponse,
    TripPackingResponse,
    TripResponse,
    TripSpendingResponse,
    TripsResponse,
    UpdateTripBookingRequest,
    UpdateTripItineraryItemRequest,
    UpdateTripPackingItemRequest,
    UpdateTripRequest,
)
from orbit_api.services.documents.models import DocumentNotFoundError
from orbit_api.services.finance.models import (
    AccountNotFoundError,
    CategoryNotFoundError,
    InvalidTransactionError,
)
from orbit_api.services.places.models import PlaceNotFoundError
from orbit_api.services.transactions import ConflictError
from orbit_api.services.trips.models import (
    BookingNotFoundError,
    BookingTimesError,
    DestinationNotFoundError,
    DestinationOrderError,
    DuplicateDestinationError,
    DuplicatePackingItemError,
    ExpenseNotFoundError,
    ExpenseOnAnotherTripError,
    ItineraryDayError,
    ItineraryItemNotFoundError,
    ItineraryTimesError,
    PackingItemNotFoundError,
    TripDatesError,
    TripLimitError,
    TripNotFoundError,
)

router = APIRouter(
    prefix="/workspaces/{workspace_id}/trips",
    tags=["trips"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace or trip is not accessible."},
    },
)

TripId = Annotated[uuid.UUID, Path(description="The trip's ID.")]
DestinationId = Annotated[uuid.UUID, Path(description="The destination's ID.")]
ItemId = Annotated[uuid.UUID, Path(description="The itinerary item's ID.")]
PackingItemId = Annotated[uuid.UUID, Path(description="The packing item's ID.")]
BookingId = Annotated[uuid.UUID, Path(description="The booking's ID.")]
TransactionId = Annotated[uuid.UUID, Path(description="The Finance transaction's ID.")]


@contextmanager
def _trip_errors() -> Generator[None]:
    """Map service errors from trip routes to safe HTTP responses."""
    try:
        yield
    except TripNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found.") from None
    except PlaceNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Place not found.") from None
    except DestinationNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Destination not found.") from None
    except PackingItemNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Packing item not found.") from None
    except DuplicatePackingItemError:
        raise HTTPException(status.HTTP_409_CONFLICT, "That's already on the list.") from None
    except BookingNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Booking not found.") from None
    except DocumentNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Document not found.") from None
    except BookingTimesError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "A booking ends on or after it starts; an end time needs an end day.",
        ) from None
    except ItineraryItemNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Itinerary item not found.") from None
    except TripDatesError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "The trip must end on or after its start, within a year.",
        ) from None
    except ItineraryDayError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Pick a day within the trip's dates."
        ) from None
    except ItineraryTimesError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "An end time needs a start time and can't be before it.",
        ) from None
    except DestinationOrderError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "List each of the trip's destinations exactly once.",
        ) from None
    except (DuplicateDestinationError, ConflictError):
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That place is already on this trip."
        ) from None
    except TripLimitError:
        raise HTTPException(status.HTTP_409_CONFLICT, "This trip is full.") from None
    except ExpenseNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Expense not found.") from None
    except ExpenseOnAnotherTripError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "That expense already counts towards another trip."
        ) from None
    except AccountNotFoundError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "That account doesn't exist in this workspace."
        ) from None
    except CategoryNotFoundError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "That category doesn't exist in this workspace."
        ) from None
    except InvalidTransactionError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error.message) from None


# Trips


@router.get("", summary="List trips")
async def list_trips(workspace: WorkspaceDep, trips: TripServiceDep) -> TripsResponse:
    items = await trips.trips(workspace.id)
    return TripsResponse(trips=[TripResponse.of(trip) for trip in items])


@router.post(
    "",
    status_code=status.HTTP_201_CREATED,
    summary="Add a trip",
    responses={422: {"description": "The dates are out of order or span over a year."}},
)
async def create_trip(
    body: CreateTripRequest, workspace: WorkspaceDep, user: CurrentUserDep, trips: TripServiceDep
) -> TripResponse:
    with _trip_errors():
        return TripResponse.of(await trips.add(workspace.id, body.to_draft(user.timezone)))


# Declared before `/{trip_id}` so the path isn't read as a trip.
@router.get("/bookings", summary="List every trip's bookings")
async def list_all_bookings(
    workspace: WorkspaceDep, trips: TripServiceDep
) -> TripCalendarBookingsResponse:
    """Every booking in the workspace with its trip's name, for the calendar."""
    entries = await trips.all_bookings(workspace.id)
    return TripCalendarBookingsResponse(
        bookings=[TripCalendarBookingResponse.of(entry) for entry in entries]
    )


@router.get("/{trip_id}", summary="Get a trip")
async def get_trip(trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep) -> TripResponse:
    with _trip_errors():
        return TripResponse.of(await trips.get(workspace.id, trip_id))


@router.patch("/{trip_id}", summary="Update a trip")
async def update_trip(
    trip_id: TripId, body: UpdateTripRequest, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripResponse:
    """Itinerary items left outside new dates are kept."""
    with _trip_errors():
        return TripResponse.of(await trips.update(workspace.id, trip_id, body.to_changes()))


@router.delete("/{trip_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a trip")
async def delete_trip(trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep) -> Response:
    """Deletes its destinations and itinerary too. The places stay."""
    with _trip_errors():
        await trips.delete(workspace.id, trip_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Destinations


@router.post(
    "/{trip_id}/destinations",
    status_code=status.HTTP_201_CREATED,
    summary="Add a destination",
    responses={409: {"description": "The place is already on the trip, or the trip is full."}},
)
async def add_destination(
    trip_id: TripId,
    body: AddTripDestinationRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripResponse:
    """Adds one of the workspace's places to the end of the route."""
    with _trip_errors():
        return TripResponse.of(await trips.add_destination(workspace.id, trip_id, body.place_id))


@router.put("/{trip_id}/destinations/order", summary="Reorder destinations")
async def reorder_destinations(
    trip_id: TripId,
    body: ReorderTripDestinationsRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripResponse:
    with _trip_errors():
        return TripResponse.of(
            await trips.reorder_destinations(workspace.id, trip_id, body.destination_ids)
        )


@router.delete("/{trip_id}/destinations/{destination_id}", summary="Remove a destination")
async def remove_destination(
    trip_id: TripId, destination_id: DestinationId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripResponse:
    """Takes the place off the trip; the place itself stays."""
    with _trip_errors():
        return TripResponse.of(
            await trips.remove_destination(workspace.id, trip_id, destination_id)
        )


# Itinerary


@router.get("/{trip_id}/itinerary", summary="List a trip's itinerary")
async def list_itinerary(
    trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripItineraryResponse:
    with _trip_errors():
        items = await trips.itinerary(workspace.id, trip_id)
    return TripItineraryResponse(items=[TripItineraryItemResponse.of(item) for item in items])


@router.post(
    "/{trip_id}/itinerary",
    status_code=status.HTTP_201_CREATED,
    summary="Add an itinerary item",
    responses={409: {"description": "The trip's itinerary is full."}},
)
async def create_itinerary_item(
    trip_id: TripId,
    body: CreateTripItineraryItemRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripItineraryItemResponse:
    with _trip_errors():
        return TripItineraryItemResponse.of(
            await trips.add_item(workspace.id, trip_id, body.to_draft())
        )


@router.patch("/{trip_id}/itinerary/{item_id}", summary="Update an itinerary item")
async def update_itinerary_item(
    trip_id: TripId,
    item_id: ItemId,
    body: UpdateTripItineraryItemRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripItineraryItemResponse:
    with _trip_errors():
        return TripItineraryItemResponse.of(
            await trips.update_item(workspace.id, trip_id, item_id, body.to_changes())
        )


@router.delete(
    "/{trip_id}/itinerary/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an itinerary item",
)
async def delete_itinerary_item(
    trip_id: TripId, item_id: ItemId, workspace: WorkspaceDep, trips: TripServiceDep
) -> Response:
    with _trip_errors():
        await trips.delete_item(workspace.id, trip_id, item_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Packing


@router.get("/{trip_id}/packing", summary="List a trip's packing list")
async def list_packing(
    trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripPackingResponse:
    with _trip_errors():
        return TripPackingResponse.of(await trips.packing(workspace.id, trip_id))


@router.post(
    "/{trip_id}/packing",
    status_code=status.HTTP_201_CREATED,
    summary="Add something to pack",
    responses={409: {"description": "It's already on the list, or the list is full."}},
)
async def create_packing_item(
    trip_id: TripId,
    body: CreateTripPackingItemRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripPackingItemResponse:
    with _trip_errors():
        return TripPackingItemResponse.of(
            await trips.add_packing_item(workspace.id, trip_id, body.to_draft())
        )


@router.post(
    "/{trip_id}/packing/bulk",
    summary="Add several things to pack",
    responses={409: {"description": "They wouldn't fit on the list."}},
)
async def add_packing_items(
    trip_id: TripId,
    body: AddTripPackingItemsRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripPackingResponse:
    """For a starter list or another trip's list. Names already on the list are skipped."""
    drafts = [item.to_draft() for item in body.items]
    with _trip_errors():
        return TripPackingResponse.of(await trips.add_packing_items(workspace.id, trip_id, drafts))


@router.put("/{trip_id}/packing/packed", summary="Tick off or clear the whole list")
async def set_packing(
    trip_id: TripId, body: SetTripPackingRequest, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripPackingResponse:
    with _trip_errors():
        return TripPackingResponse.of(
            await trips.set_all_packed(workspace.id, trip_id, body.packed)
        )


@router.patch(
    "/{trip_id}/packing/{item_id}",
    summary="Update something to pack",
    responses={409: {"description": "Something with the new name is already on the list."}},
)
async def update_packing_item(
    trip_id: TripId,
    item_id: PackingItemId,
    body: UpdateTripPackingItemRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripPackingItemResponse:
    with _trip_errors():
        return TripPackingItemResponse.of(
            await trips.update_packing_item(workspace.id, trip_id, item_id, body.to_changes())
        )


@router.delete(
    "/{trip_id}/packing/{item_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Remove something to pack",
)
async def delete_packing_item(
    trip_id: TripId, item_id: PackingItemId, workspace: WorkspaceDep, trips: TripServiceDep
) -> Response:
    with _trip_errors():
        await trips.delete_packing_item(workspace.id, trip_id, item_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Bookings


@router.get("/{trip_id}/bookings", summary="List a trip's bookings")
async def list_bookings(
    trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripBookingsResponse:
    with _trip_errors():
        items = await trips.bookings(workspace.id, trip_id)
    return TripBookingsResponse(bookings=[TripBookingResponse.of(item) for item in items])


@router.post(
    "/{trip_id}/bookings",
    status_code=status.HTTP_201_CREATED,
    summary="Add a booking",
    responses={
        409: {"description": "The trip has the most bookings allowed."},
        422: {"description": "The booking ends before it starts."},
    },
)
async def create_booking(
    trip_id: TripId,
    body: CreateTripBookingRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripBookingResponse:
    with _trip_errors():
        return TripBookingResponse.of(
            await trips.add_booking(workspace.id, trip_id, body.to_draft())
        )


@router.patch("/{trip_id}/bookings/{booking_id}", summary="Update a booking")
async def update_booking(
    trip_id: TripId,
    booking_id: BookingId,
    body: UpdateTripBookingRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripBookingResponse:
    with _trip_errors():
        return TripBookingResponse.of(
            await trips.update_booking(workspace.id, trip_id, booking_id, body.to_changes())
        )


@router.delete(
    "/{trip_id}/bookings/{booking_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a booking",
)
async def delete_booking(
    trip_id: TripId, booking_id: BookingId, workspace: WorkspaceDep, trips: TripServiceDep
) -> Response:
    with _trip_errors():
        await trips.delete_booking(workspace.id, trip_id, booking_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Spending


@router.get("/{trip_id}/spending", summary="Get a trip's budget and spending")
async def get_spending(
    trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripSpendingResponse:
    with _trip_errors():
        return TripSpendingResponse.of(await trips.spending(workspace.id, trip_id))


@router.get(
    "/{trip_id}/spending/suggestions",
    summary="List Finance expenses from around the trip's dates",
)
async def list_expense_suggestions(
    trip_id: TripId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripExpenseSuggestionsResponse:
    with _trip_errors():
        items = await trips.expense_suggestions(workspace.id, trip_id)
    return TripExpenseSuggestionsResponse(expenses=[TripExpenseResponse.of(item) for item in items])


@router.post(
    "/{trip_id}/spending",
    status_code=status.HTTP_201_CREATED,
    summary="Record an expense in Finance for the trip",
    responses={
        409: {"description": "The trip has the most expenses allowed."},
        422: {"description": "The account or category isn't usable for an expense."},
    },
)
async def record_expense(
    trip_id: TripId,
    body: RecordTripExpenseRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripSpendingResponse:
    with _trip_errors():
        return TripSpendingResponse.of(
            await trips.record_expense(workspace.id, trip_id, body.to_draft())
        )


@router.post(
    "/{trip_id}/spending/expenses",
    summary="Count existing Finance expenses towards the trip",
    responses={
        404: {"description": "A transaction isn't an expense or refund in this workspace."},
        409: {"description": "An expense counts towards another trip, or the trip is full."},
    },
)
async def add_expenses(
    trip_id: TripId,
    body: AddTripExpensesRequest,
    workspace: WorkspaceDep,
    trips: TripServiceDep,
) -> TripSpendingResponse:
    with _trip_errors():
        return TripSpendingResponse.of(
            await trips.add_expenses(workspace.id, trip_id, body.transaction_ids)
        )


@router.delete(
    "/{trip_id}/spending/{transaction_id}",
    summary="Stop counting an expense towards the trip",
    description="The transaction stays in Finance.",
)
async def remove_expense(
    trip_id: TripId, transaction_id: TransactionId, workspace: WorkspaceDep, trips: TripServiceDep
) -> TripSpendingResponse:
    with _trip_errors():
        return TripSpendingResponse.of(
            await trips.remove_expense(workspace.id, trip_id, transaction_id)
        )
