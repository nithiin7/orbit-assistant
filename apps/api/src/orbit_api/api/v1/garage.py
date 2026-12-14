"""Garage: the signed-in person's vehicles, with their papers, services, and fuel or charging
entries. Every route authorizes the workspace through `WorkspaceDep` first, and vehicles belong
to one person, so another member of the workspace gets 404."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response, status

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import GarageServiceDep
from orbit_api.schemas.garage import (
    CreateVehicleFuelRequest,
    CreateVehiclePaperRequest,
    CreateVehicleRequest,
    CreateVehicleServiceRequest,
    GarageParams,
    GarageResponse,
    UpdateVehicleFuelRequest,
    UpdateVehiclePaperRequest,
    UpdateVehicleRequest,
    UpdateVehicleServiceRequest,
    VehicleDetailResponse,
    VehicleFuelResponse,
    VehiclePaperResponse,
    VehicleServiceResponse,
    VehicleSummaryResponse,
)
from orbit_api.services.finance.models import CategoryNotFoundError, InvalidTransactionError
from orbit_api.services.garage.models import (
    GarageEntryNotFoundError,
    GarageError,
    Owner,
    VehicleNotFoundError,
)

router = APIRouter(
    prefix="/workspaces/{workspace_id}/garage",
    tags=["garage"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace, vehicle, or entry is not accessible."},
    },
)

VehicleId = Annotated[uuid.UUID, Path(description="The vehicle's ID.")]
EntryId = Annotated[uuid.UUID, Path(description="The paper's, service's, or fuel entry's ID.")]
_INVALID: dict[int | str, dict[str, Any]] = {
    422: {"description": "A value that doesn't fit, or a bad Finance account."}
}


def get_owner(workspace: WorkspaceDep, user: CurrentUserDep) -> Owner:
    """The signed-in person in the authorized workspace: whose vehicles these are."""
    return Owner(workspace_id=workspace.id, user_id=user.id)


OwnerDep = Annotated[Owner, Depends(get_owner)]


@contextmanager
def _errors() -> Generator[None]:
    """Map garage errors to safe HTTP responses."""
    try:
        yield
    except VehicleNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Vehicle not found.") from None
    except GarageEntryNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Entry not found.") from None
    except GarageError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error.message) from None
    except InvalidTransactionError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error.message) from None
    except CategoryNotFoundError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "That category doesn't exist in this workspace."
        ) from None


# Vehicles


@router.get("", summary="List your vehicles")
async def list_vehicles(
    params: Annotated[GarageParams, Query()], owner: OwnerDep, garage: GarageServiceDep
) -> GarageResponse:
    """Each with its current papers, next service, latest reading, and mileage."""
    summaries = await garage.garage(owner, archived=params.archived)
    return GarageResponse(vehicles=[VehicleSummaryResponse.of(item) for item in summaries])


@router.post(
    "/vehicles",
    status_code=status.HTTP_201_CREATED,
    summary="Add a vehicle",
    responses=_INVALID,
)
async def create_vehicle(
    body: CreateVehicleRequest, owner: OwnerDep, user: CurrentUserDep, garage: GarageServiceDep
) -> VehicleDetailResponse:
    with _errors():
        detail = await garage.add_vehicle(owner, body.to_draft(user.timezone))
    return VehicleDetailResponse.of(detail)


@router.get("/vehicles/{vehicle_id}", summary="Get a vehicle and its history")
async def get_vehicle(
    vehicle_id: VehicleId, owner: OwnerDep, garage: GarageServiceDep
) -> VehicleDetailResponse:
    with _errors():
        return VehicleDetailResponse.of(await garage.vehicle(owner, vehicle_id))


@router.patch("/vehicles/{vehicle_id}", summary="Update or archive a vehicle", responses=_INVALID)
async def update_vehicle(
    vehicle_id: VehicleId, body: UpdateVehicleRequest, owner: OwnerDep, garage: GarageServiceDep
) -> VehicleDetailResponse:
    with _errors():
        detail = await garage.update_vehicle(owner, vehicle_id, body.to_changes())
    return VehicleDetailResponse.of(detail)


@router.delete(
    "/vehicles/{vehicle_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a vehicle"
)
async def delete_vehicle(
    vehicle_id: VehicleId, owner: OwnerDep, garage: GarageServiceDep
) -> Response:
    """Deletes its papers, services, fuel entries, and reminder too. Finance expenses recorded
    with them stay."""
    with _errors():
        await garage.delete_vehicle(owner, vehicle_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Papers


@router.post(
    "/vehicles/{vehicle_id}/papers",
    status_code=status.HTTP_201_CREATED,
    summary="Add or renew a paper",
    responses=_INVALID,
)
async def create_paper(
    vehicle_id: VehicleId,
    body: CreateVehiclePaperRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehiclePaperResponse:
    """A renewal is a new paper of the same kind; the one that runs latest is current."""
    with _errors():
        return VehiclePaperResponse.of(await garage.add_paper(owner, vehicle_id, body.to_draft()))


@router.patch(
    "/vehicles/{vehicle_id}/papers/{entry_id}", summary="Update a paper", responses=_INVALID
)
async def update_paper(
    vehicle_id: VehicleId,
    entry_id: EntryId,
    body: UpdateVehiclePaperRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehiclePaperResponse:
    with _errors():
        paper = await garage.update_paper(owner, vehicle_id, entry_id, body.to_changes())
    return VehiclePaperResponse.of(paper)


@router.delete(
    "/vehicles/{vehicle_id}/papers/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a paper",
)
async def delete_paper(
    vehicle_id: VehicleId, entry_id: EntryId, owner: OwnerDep, garage: GarageServiceDep
) -> Response:
    with _errors():
        await garage.delete_paper(owner, vehicle_id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Services


@router.post(
    "/vehicles/{vehicle_id}/services",
    status_code=status.HTTP_201_CREATED,
    summary="Log a service or repair",
    responses=_INVALID,
)
async def create_service(
    vehicle_id: VehicleId,
    body: CreateVehicleServiceRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehicleServiceResponse:
    with _errors():
        entry = await garage.add_service(owner, vehicle_id, body.to_draft())
    return VehicleServiceResponse.of(entry)


@router.patch(
    "/vehicles/{vehicle_id}/services/{entry_id}", summary="Update a service", responses=_INVALID
)
async def update_service(
    vehicle_id: VehicleId,
    entry_id: EntryId,
    body: UpdateVehicleServiceRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehicleServiceResponse:
    with _errors():
        entry = await garage.update_service(owner, vehicle_id, entry_id, body.to_changes())
    return VehicleServiceResponse.of(entry)


@router.delete(
    "/vehicles/{vehicle_id}/services/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a service",
)
async def delete_service(
    vehicle_id: VehicleId, entry_id: EntryId, owner: OwnerDep, garage: GarageServiceDep
) -> Response:
    """A Finance expense recorded with it stays; delete that in Finance if needed."""
    with _errors():
        await garage.delete_service(owner, vehicle_id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Fuel and charging


@router.post(
    "/vehicles/{vehicle_id}/fuel",
    status_code=status.HTTP_201_CREATED,
    summary="Log a fill-up or charge",
    responses=_INVALID,
)
async def create_fuel(
    vehicle_id: VehicleId,
    body: CreateVehicleFuelRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehicleFuelResponse:
    with _errors():
        return VehicleFuelResponse.of(await garage.add_fuel(owner, vehicle_id, body.to_draft()))


@router.patch(
    "/vehicles/{vehicle_id}/fuel/{entry_id}", summary="Update a fill-up", responses=_INVALID
)
async def update_fuel(
    vehicle_id: VehicleId,
    entry_id: EntryId,
    body: UpdateVehicleFuelRequest,
    owner: OwnerDep,
    garage: GarageServiceDep,
) -> VehicleFuelResponse:
    with _errors():
        entry = await garage.update_fuel(owner, vehicle_id, entry_id, body.to_changes())
    return VehicleFuelResponse.of(entry)


@router.delete(
    "/vehicles/{vehicle_id}/fuel/{entry_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a fill-up",
)
async def delete_fuel(
    vehicle_id: VehicleId, entry_id: EntryId, owner: OwnerDep, garage: GarageServiceDep
) -> Response:
    """A Finance expense recorded with it stays; delete that in Finance if needed."""
    with _errors():
        await garage.delete_fuel(owner, vehicle_id, entry_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
