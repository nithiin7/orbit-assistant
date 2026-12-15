"""Medications in Health: the signed-in person's medicines, the doses they log, a day's plan, and
the adherence history. Every route authorizes the workspace through `WorkspaceDep` first, and
medications belong to one person, so another member of the workspace gets 404."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException, Path, Query, Response, status

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import MedicationServiceDep
from orbit_api.schemas.medications import (
    CreateMedicationRequest,
    LogMedicationDoseRequest,
    MedicationDayParams,
    MedicationDayResponse,
    MedicationDoseResponse,
    MedicationHistoryParams,
    MedicationHistoryResponse,
    MedicationListParams,
    MedicationsResponse,
    MedicationSummaryResponse,
    RefillMedicationRequest,
    UpdateMedicationRequest,
)
from orbit_api.services.medications.models import (
    DoseNotFoundError,
    MedicationError,
    MedicationNotFoundError,
    Owner,
)
from orbit_api.utils.clock import utc_now

router = APIRouter(
    prefix="/workspaces/{workspace_id}/medications",
    tags=["medications"],
    responses={
        401: {"description": "Not signed in."},
        404: {"description": "The workspace, medication, or dose is not accessible."},
    },
)

MedicationId = Annotated[uuid.UUID, Path(description="The medication's ID.")]
DoseId = Annotated[uuid.UUID, Path(description="The dose's ID.")]
_INVALID: dict[int | str, dict[str, Any]] = {422: {"description": "A value that doesn't fit."}}


def get_owner(workspace: WorkspaceDep, user: CurrentUserDep) -> Owner:
    """The signed-in person in the authorized workspace: whose medications these are."""
    return Owner(workspace_id=workspace.id, user_id=user.id)


OwnerDep = Annotated[Owner, Depends(get_owner)]


@contextmanager
def _errors() -> Generator[None]:
    """Map medication errors to safe HTTP responses."""
    try:
        yield
    except MedicationNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Medication not found.") from None
    except DoseNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Dose not found.") from None
    except MedicationError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error.message) from None


# A day and the history come first, so their paths aren't read as medication IDs.


@router.get("/day", summary="Get a day's doses")
async def get_day(
    params: Annotated[MedicationDayParams, Query()],
    owner: OwnerDep,
    user: CurrentUserDep,
    medications: MedicationServiceDep,
) -> MedicationDayResponse:
    """The scheduled doses on a day by time, with their state, and the as-needed medications
    with the doses taken that day."""
    day = params.date or utc_now().astimezone(ZoneInfo(user.timezone or "UTC")).date()
    return MedicationDayResponse.of(await medications.day(owner, day))


@router.get("/history", summary="Get adherence over a range", responses=_INVALID)
async def get_history(
    params: Annotated[MedicationHistoryParams, Query()],
    owner: OwnerDep,
    medications: MedicationServiceDep,
) -> MedicationHistoryResponse:
    with _errors():
        history = await medications.history(owner, params.start, params.end)
    return MedicationHistoryResponse.of(history)


# Medications


@router.get("", summary="List your medications")
async def list_medications(
    params: Annotated[MedicationListParams, Query()],
    owner: OwnerDep,
    medications: MedicationServiceDep,
) -> MedicationsResponse:
    summaries = await medications.medications(owner, archived=params.archived)
    return MedicationsResponse(
        medications=[MedicationSummaryResponse.of(item) for item in summaries]
    )


@router.post(
    "", status_code=status.HTTP_201_CREATED, summary="Add a medication", responses=_INVALID
)
async def create_medication(
    body: CreateMedicationRequest,
    owner: OwnerDep,
    user: CurrentUserDep,
    medications: MedicationServiceDep,
) -> MedicationSummaryResponse:
    zone = body.timezone or user.timezone or "UTC"
    today = utc_now().astimezone(ZoneInfo(zone)).date()
    with _errors():
        summary = await medications.add_medication(owner, body.to_draft(user.timezone, today))
    return MedicationSummaryResponse.of(summary)


@router.get("/{medication_id}", summary="Get a medication")
async def get_medication(
    medication_id: MedicationId, owner: OwnerDep, medications: MedicationServiceDep
) -> MedicationSummaryResponse:
    with _errors():
        return MedicationSummaryResponse.of(await medications.medication(owner, medication_id))


@router.patch("/{medication_id}", summary="Update or stop a medication", responses=_INVALID)
async def update_medication(
    medication_id: MedicationId,
    body: UpdateMedicationRequest,
    owner: OwnerDep,
    medications: MedicationServiceDep,
) -> MedicationSummaryResponse:
    with _errors():
        summary = await medications.update_medication(owner, medication_id, body.to_changes())
    return MedicationSummaryResponse.of(summary)


@router.delete(
    "/{medication_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Delete a medication"
)
async def delete_medication(
    medication_id: MedicationId, owner: OwnerDep, medications: MedicationServiceDep
) -> Response:
    """Deletes its doses and reminder too. To keep the history, stop it instead."""
    with _errors():
        await medications.delete_medication(owner, medication_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post("/{medication_id}/refill", summary="Add to a medication's stock", responses=_INVALID)
async def refill_medication(
    medication_id: MedicationId,
    body: RefillMedicationRequest,
    owner: OwnerDep,
    medications: MedicationServiceDep,
) -> MedicationSummaryResponse:
    with _errors():
        summary = await medications.refill(owner, medication_id, body.amount_milli)
    return MedicationSummaryResponse.of(summary)


# Doses


@router.post(
    "/{medication_id}/doses",
    status_code=status.HTTP_201_CREATED,
    summary="Log a dose taken or skipped",
    responses=_INVALID,
)
async def log_dose(
    medication_id: MedicationId,
    body: LogMedicationDoseRequest,
    owner: OwnerDep,
    medications: MedicationServiceDep,
) -> MedicationDoseResponse:
    """Taking a dose lowers tracked stock. Logging a scheduled dose again replaces the earlier
    log."""
    with _errors():
        dose = await medications.log_dose(owner, medication_id, body.to_draft())
    return MedicationDoseResponse.of(dose)


@router.delete(
    "/{medication_id}/doses/{dose_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Undo a logged dose",
)
async def delete_dose(
    medication_id: MedicationId, dose_id: DoseId, owner: OwnerDep, medications: MedicationServiceDep
) -> Response:
    """A taken dose goes back into stock, and a scheduled one is due again."""
    with _errors():
        await medications.delete_dose(owner, medication_id, dose_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
