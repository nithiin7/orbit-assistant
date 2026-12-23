"""The AI layer: per-person settings, providers, and usage under `/me/ai`, and the assistant,
contextual features, semantic search, insights, and index under each workspace.

Everything workspace-scoped is authorized by `WorkspaceDep`, and conversations, proposals, and
dismissals are also scoped to the signed-in person. Settings decide what AI may read before
anything is read; API keys are accepted and never returned.
"""

import json
import logging
import uuid
from collections.abc import AsyncIterator, Generator
from contextlib import contextmanager
from datetime import date, timedelta
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Query, Request, Response, status
from fastapi.responses import StreamingResponse
from pydantic import BaseModel

from orbit_api.api.auth import CurrentUserDep, WorkspaceDep
from orbit_api.api.dependencies import (
    AiServicesDep,
    BookServiceDep,
    GarageServiceDep,
    InvestmentServiceDep,
    MedicationServiceDep,
    ProjectServiceDep,
    RecordLinkServiceDep,
    TripServiceDep,
    WatchlistServiceDep,
    WorkspaceServiceDep,
    build_ai_for,
)
from orbit_api.api.v1.books import book_errors
from orbit_api.api.v1.commitments import local_today
from orbit_api.api.v1.watchlist import watchlist_errors
from orbit_api.schemas.ai import (
    AiAssistRequest,
    AiAssistResponse,
    AiBookingDraftRequest,
    AiBookingDraftResponse,
    AiBookPicksResponse,
    AiCategorizeRequest,
    AiCategorizeResponse,
    AiCitationResponse,
    AiConnectionTestResponse,
    AiConversationDetailResponse,
    AiConversationListResponse,
    AiConversationResponse,
    AiFoodEstimateRequest,
    AiFoodEstimateResponse,
    AiFoodIdeasRequest,
    AiFoodIdeasResponse,
    AiIndexActionResponse,
    AiIndexResponse,
    AiInsightListResponse,
    AiInsightResponse,
    AiItineraryIdeasResponse,
    AiItineraryRequest,
    AiMedicationDraftRequest,
    AiMedicationDraftResponse,
    AiMedicationReviewRequest,
    AiMedicationReviewResponse,
    AiMessageResponse,
    AiMilestoneTasksResponse,
    AiModelListResponse,
    AiPackingIdeasResponse,
    AiPortfolioReviewRequest,
    AiPortfolioReviewResponse,
    AiProjectDocRequest,
    AiProjectDocResponse,
    AiProjectsReviewResponse,
    AiProjectStatusResponse,
    AiProposalResponse,
    AiProviderListResponse,
    AiProviderResponse,
    AiRunningCostsResponse,
    AiSearchMatchResponse,
    AiSearchParams,
    AiSearchResponse,
    AiServicePlanResponse,
    AiSettingsResponse,
    AiStreamDone,
    AiTimezoneParams,
    AiTripBriefResponse,
    AiTripRecapResponse,
    AiTurnStarted,
    AiUsageParams,
    AiUsageResponse,
    AiVehicleCheckResponse,
    AiVisitSummaryRequest,
    AiVisitSummaryResponse,
    AiWatchPicksResponse,
    AiWorkoutSuggestionRequest,
    AiWorkoutSuggestionResponse,
    CreateAiProviderRequest,
    DismissAiInsightRequest,
    RenameAiConversationRequest,
    SendAiMessageRequest,
    TestAiProviderRequest,
    UpdateAiProviderRequest,
    UpdateAiSettingsRequest,
)
from orbit_api.services.ai.assist import AssistRequest
from orbit_api.services.ai.assistant import (
    DeltaEvent,
    DoneEvent,
    ErrorEvent,
    SourcesEvent,
    Turn,
    viewer_for,
)
from orbit_api.services.ai.configuration import ProviderChanges, ProviderDraft, SettingsChanges
from orbit_api.services.ai.health_assist import EmptyLibraryError
from orbit_api.services.ai.indexing import permitted_types
from orbit_api.services.ai.medications_assist import MedicationFacts, medication_facts
from orbit_api.services.ai.models import (
    AiDisabledError,
    AiNotConfiguredError,
    CloudProcessingNotAllowedError,
    ConversationNotFoundError,
    CredentialsUnavailableError,
    EndpointNotAllowedError,
    ModuleNotPermittedError,
    ProposalNotFoundError,
    ProposalNotPendingError,
    ProviderNameTakenError,
    ProviderNotFoundError,
    SourceNotFoundError,
    UsageLimitReachedError,
)
from orbit_api.services.ai.portfolio_review import EmptyPortfolioError
from orbit_api.services.ai.projects_assist import LinkedTask
from orbit_api.services.ai.providers import (
    ProviderError,
    ProviderRequestError,
    UnsupportedCapabilityError,
)
from orbit_api.services.finance.models import AccountNotFoundError
from orbit_api.services.garage.models import Owner as GarageOwner
from orbit_api.services.garage.models import VehicleDetail, VehicleNotFoundError
from orbit_api.services.garage.service import GarageService
from orbit_api.services.links.models import RecordRef
from orbit_api.services.links.service import RecordLinkService
from orbit_api.services.medications.models import Owner as MedicationOwner
from orbit_api.services.medications.service import MedicationService
from orbit_api.services.projects.models import Project, ProjectNotFoundError
from orbit_api.services.projects.service import ProjectService
from orbit_api.services.trips.models import Trip, TripNotFoundError
from orbit_api.services.trips.service import TripService
from orbit_api.utils.changes import UNSET
from orbit_api.utils.clock import utc_now

logger = logging.getLogger(__name__)

_RESPONSES: dict[int | str, dict[str, str]] = {401: {"description": "Not signed in."}}
me_router = APIRouter(prefix="/me/ai", tags=["ai"], responses=_RESPONSES)
router = APIRouter(
    prefix="/workspaces/{workspace_id}/ai",
    tags=["ai"],
    responses={
        **_RESPONSES,
        404: {"description": "The workspace (or record) does not exist or is not accessible."},
    },
)


@contextmanager
def _errors() -> Generator[None]:
    """Map the AI layer's errors to safe HTTP errors. Provider messages never contain keys."""
    try:
        yield
    except AiDisabledError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "AI is turned off. Turn it on in Settings → AI."
        ) from None
    except AiNotConfiguredError as exc:
        raise HTTPException(status.HTTP_409_CONFLICT, exc.message) from None
    except CloudProcessingNotAllowedError:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "The selected provider runs in the cloud. Allow cloud processing in Settings → AI, "
            "or choose a local provider.",
        ) from None
    except ModuleNotPermittedError as exc:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"AI isn't allowed to read {exc.module}. Change it in Settings → AI.",
        ) from None
    except UsageLimitReachedError:
        raise HTTPException(
            status.HTTP_429_TOO_MANY_REQUESTS, "This month's AI token limit has been reached."
        ) from None
    except ProviderNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Provider not found.") from None
    except ProviderNameTakenError:
        raise HTTPException(status.HTTP_409_CONFLICT, "Another provider has that name.") from None
    except CredentialsUnavailableError:
        raise HTTPException(
            status.HTTP_409_CONFLICT,
            "This server can't store or read API keys. Set ORBIT_AI_SECRET_KEY, then enter the "
            "key again.",
        ) from None
    except EndpointNotAllowedError as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, str(exc)) from None
    except ConversationNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Conversation not found.") from None
    except ProposalNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Proposal not found.") from None
    except ProposalNotPendingError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This proposal was already handled."
        ) from None
    except SourceNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "That record wasn't found.") from None
    except EmptyLibraryError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Add some exercises to your library first.",
        ) from None
    except EmptyPortfolioError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "Add a holding or a deposit in this currency first.",
        ) from None
    except (UnsupportedCapabilityError, ProviderRequestError) as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, exc.message) from None
    except ProviderError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, exc.message) from None


# For routes built on the AI layer (voice).
ai_errors = _errors


def _zone(requested: str | None, profile: str | None) -> str:
    return requested or profile or "UTC"


# Settings


@me_router.get("/settings", summary="Get AI settings")
async def get_settings(user: CurrentUserDep, ai: AiServicesDep) -> AiSettingsResponse:
    settings = await ai.config.settings(user.id)
    return AiSettingsResponse.of(settings, ai.config.server_enabled)


@me_router.patch("/settings", summary="Update AI settings")
async def update_settings(
    body: UpdateAiSettingsRequest,
    user: CurrentUserDep,
    ai: AiServicesDep,
    workspaces: WorkspaceServiceDep,
) -> AiSettingsResponse:
    """Switching a module off removes its records from the index of every workspace at once."""
    provided = body.model_fields_set
    changes = SettingsChanges(
        enabled=body.enabled if body.enabled is not None else UNSET,
        chat_provider_id=body.chat_provider_id if "chat_provider_id" in provided else UNSET,
        chat_model=body.chat_model if "chat_model" in provided else UNSET,
        embedding_provider_id=body.embedding_provider_id
        if "embedding_provider_id" in provided
        else UNSET,
        embedding_model=body.embedding_model if "embedding_model" in provided else UNSET,
        fallback_provider_id=body.fallback_provider_id
        if "fallback_provider_id" in provided
        else UNSET,
        fallback_model=body.fallback_model if "fallback_model" in provided else UNSET,
        allow_cloud=body.allow_cloud if body.allow_cloud is not None else UNSET,
        modules=frozenset(body.modules) if body.modules is not None else UNSET,
        response_style=body.response_style if body.response_style is not None else UNSET,
        monthly_token_limit=body.monthly_token_limit
        if "monthly_token_limit" in provided
        else UNSET,
        indexing_enabled=body.indexing_enabled if body.indexing_enabled is not None else UNSET,
        auto_capture=body.auto_capture if body.auto_capture is not None else UNSET,
    )
    with _errors():
        settings = await ai.config.update_settings(user.id, changes)
    if body.modules is not None:
        for workspace in await workspaces.list_for(user.id):
            await ai.index.forget_modules(workspace.id, settings.modules)
    return AiSettingsResponse.of(settings, ai.config.server_enabled)


# Providers


@me_router.get("/providers", summary="List AI providers")
async def list_providers(user: CurrentUserDep, ai: AiServicesDep) -> AiProviderListResponse:
    providers = await ai.config.providers(user.id)
    return AiProviderListResponse(providers=[AiProviderResponse.of(p) for p in providers])


@me_router.post("/providers", status_code=status.HTTP_201_CREATED, summary="Add an AI provider")
async def create_provider(
    body: CreateAiProviderRequest, user: CurrentUserDep, ai: AiServicesDep
) -> AiProviderResponse:
    with _errors():
        connection = await ai.config.create_provider(
            user.id,
            ProviderDraft(
                name=body.name,
                kind=body.kind,
                base_url=body.base_url,
                api_key=body.api_key,
                input_price=body.input_price,
                output_price=body.output_price,
            ),
        )
    return AiProviderResponse.of(connection)


@me_router.patch("/providers/{provider_id}", summary="Update an AI provider")
async def update_provider(
    provider_id: uuid.UUID, body: UpdateAiProviderRequest, user: CurrentUserDep, ai: AiServicesDep
) -> AiProviderResponse:
    provided = body.model_fields_set
    changes = ProviderChanges(
        name=body.name if body.name is not None else UNSET,
        base_url=body.base_url if "base_url" in provided else UNSET,
        api_key=body.api_key if "api_key" in provided else UNSET,
        input_price=body.input_price if "input_price" in provided else UNSET,
        output_price=body.output_price if "output_price" in provided else UNSET,
    )
    with _errors():
        return AiProviderResponse.of(await ai.config.update_provider(user.id, provider_id, changes))


@me_router.delete(
    "/providers/{provider_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete an AI provider",
)
async def delete_provider(
    provider_id: uuid.UUID, user: CurrentUserDep, ai: AiServicesDep
) -> Response:
    with _errors():
        await ai.config.delete_provider(user.id, provider_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@me_router.post("/providers/test", summary="Test a provider connection without saving it")
async def test_provider(
    body: TestAiProviderRequest, user: CurrentUserDep, ai: AiServicesDep
) -> AiConnectionTestResponse:
    """Lists the provider's models, which spends no tokens."""
    draft = (
        ProviderDraft(name="Test", kind=body.kind, base_url=body.base_url, api_key=body.api_key)
        if body.kind is not None
        else None
    )
    with _errors():
        result = await ai.config.test_connection(user.id, draft=draft, provider_id=body.provider_id)
    return AiConnectionTestResponse.of(result)


@me_router.get("/providers/{provider_id}/models", summary="List a provider's models")
async def list_models(
    provider_id: uuid.UUID, user: CurrentUserDep, ai: AiServicesDep
) -> AiModelListResponse:
    with _errors():
        return AiModelListResponse.of(await ai.config.models(user.id, provider_id))


@me_router.get("/usage", summary="AI usage")
async def usage(
    params: Annotated[AiUsageParams, Query()], user: CurrentUserDep, ai: AiServicesDep
) -> AiUsageResponse:
    """Requests, tokens, and estimated cost per provider, model, and kind of request. No prompts
    or answers are stored."""
    settings = await ai.config.settings(user.id)
    return AiUsageResponse.of(
        await ai.usage.summary(user.id, params.days, settings.monthly_token_limit)
    )


# Conversations


@router.get("/conversations", summary="List assistant conversations")
async def list_conversations(
    workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiConversationListResponse:
    conversations = await ai.assistant.conversations(workspace.id, user.id)
    return AiConversationListResponse(
        conversations=[AiConversationResponse.of(c) for c in conversations]
    )


@router.get("/conversations/{conversation_id}", summary="Get a conversation with its messages")
async def get_conversation(
    conversation_id: uuid.UUID, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiConversationDetailResponse:
    with _errors():
        conversation, messages, proposals = await ai.assistant.conversation(
            workspace.id, user.id, conversation_id
        )
    return AiConversationDetailResponse(
        **AiConversationResponse.of(conversation).model_dump(),
        messages=[AiMessageResponse.of(m) for m in messages],
        proposals=[AiProposalResponse.of(p) for p in proposals],
    )


@router.patch("/conversations/{conversation_id}", summary="Rename a conversation")
async def rename_conversation(
    conversation_id: uuid.UUID,
    body: RenameAiConversationRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
) -> AiConversationResponse:
    with _errors():
        return AiConversationResponse.of(
            await ai.assistant.rename(workspace.id, user.id, conversation_id, body.title)
        )


@router.delete(
    "/conversations/{conversation_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a conversation",
)
async def delete_conversation(
    conversation_id: uuid.UUID, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> Response:
    with _errors():
        await ai.assistant.delete(workspace.id, user.id, conversation_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


@router.post(
    "/messages",
    summary="Ask the assistant (streamed)",
    response_class=StreamingResponse,
    responses={
        200: {
            "description": "Server-sent events: `start` (AiTurnStarted), `sources` "
            "({citations}), `delta` ({text}), `error` ({message}), then `done` (AiStreamDone).",
            "content": {"text/event-stream": {}},
        },
        409: {"description": "AI is off, not configured, or cloud processing isn't allowed."},
        429: {"description": "The monthly token limit has been reached."},
    },
)
async def send_message(
    body: SendAiMessageRequest,
    request: Request,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
) -> StreamingResponse:
    """Checks settings and saves the question first (failures are ordinary errors), then
    streams the answer. Closing the connection stops generation; what was written is kept."""
    with _errors():
        turn = await ai.assistant.prepare(
            workspace.id,
            user.id,
            body.conversation_id,
            body.content,
            _zone(body.timezone, user.timezone),
            body.input_mode,
        )
    return StreamingResponse(
        _stream(request, turn),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


async def _stream(request: Request, turn: Turn) -> AsyncIterator[str]:
    # A session of its own: the request's session may close before streaming finishes.
    database = request.app.state.database
    async with database.session() as session:
        ai = build_ai_for(session, request.app.state)
        try:
            provider = await ai.config.chat_provider(
                turn.settings, turn.viewer.workspace_id, "chat"
            )
        except (CloudProcessingNotAllowedError, AiNotConfiguredError, ProviderNotFoundError):
            yield _event("error", {"message": "The AI provider is no longer available."})
            return
        turn = Turn(
            conversation=turn.conversation,
            settings=turn.settings,
            provider=provider,
            viewer=turn.viewer,
            question=turn.question,
            history=turn.history,
            input_mode=turn.input_mode,
        )
        yield _event("start", AiTurnStarted.of(turn.conversation, provider))
        async for event in ai.assistant.run(turn):
            match event:
                case SourcesEvent(citations=citations):
                    yield _event(
                        "sources",
                        {
                            "citations": [
                                AiCitationResponse.of(c).model_dump(mode="json") for c in citations
                            ]
                        },
                    )
                case DeltaEvent(text=text):
                    yield _event("delta", {"text": text})
                case ErrorEvent(message=message):
                    yield _event("error", {"message": message})
                case DoneEvent(message=message, proposals=proposals):
                    yield _event(
                        "done",
                        AiStreamDone(
                            message=AiMessageResponse.of(message),
                            proposals=[AiProposalResponse.of(p) for p in proposals],
                        ),
                    )


def _event(name: str, data: BaseModel | dict[str, object]) -> str:
    payload = data.model_dump_json() if isinstance(data, BaseModel) else json.dumps(data)
    return f"event: {name}\ndata: {payload}\n\n"


# Proposals


@router.post("/proposals/{proposal_id}/approve", summary="Approve and run a proposed action")
async def approve_proposal(
    proposal_id: uuid.UUID, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiProposalResponse:
    """Runs once: a second approval is 409. A refusal by the module is recorded as `failed`
    with a safe message."""
    with _errors():
        await ai.config.require_enabled(user.id)
        proposal = await ai.proposals.approve(workspace.id, user.id, proposal_id, user.timezone)
    return AiProposalResponse.of(proposal)


@router.post("/proposals/{proposal_id}/reject", summary="Reject a proposed action")
async def reject_proposal(
    proposal_id: uuid.UUID, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiProposalResponse:
    with _errors():
        return AiProposalResponse.of(await ai.proposals.reject(workspace.id, user.id, proposal_id))


# Contextual features


@router.post("/assist", summary="Run a contextual AI feature")
async def assist(
    body: AiAssistRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiAssistResponse:
    """Summaries, extraction, and drafts for one record or range. Changes come back as pending
    proposals; nothing is changed until approved."""
    with _errors():
        result = await ai.assist.run(
            workspace.id,
            user.id,
            AssistRequest(
                kind=body.kind,
                target_id=body.target_id,
                text=body.text,
                instruction=body.instruction,
                start=body.start,
                end=body.end,
            ),
            _zone(body.timezone, user.timezone),
        )
    return AiAssistResponse.of(result)


# Health helpers


@router.post("/health/food-estimate", summary="Estimate a food's nutrients")
async def estimate_food(
    body: AiFoodEstimateRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiFoodEstimateResponse:
    """Estimated nutrients for one serving, to review in the food form. Sends only the text
    typed, so it needs AI on but not permission to read Health. Nothing is saved."""
    with _errors():
        result = await ai.health.estimate_food(workspace.id, user.id, body.description)
    return AiFoodEstimateResponse.of(result)


@router.post("/health/food-ideas", summary="Suggest common foods of a cuisine")
async def food_ideas(
    body: AiFoodIdeasRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiFoodIdeasResponse:
    """Everyday foods of a region or cuisine with estimated nutrients. Sends only the cuisine
    typed. Nothing is saved until the person adds the foods."""
    with _errors():
        result = await ai.health.food_ideas(workspace.id, user.id, body.cuisine)
    return AiFoodIdeasResponse.of(result)


@router.post("/health/workout-suggestion", summary="Suggest a workout")
async def suggest_workout(
    body: AiWorkoutSuggestionRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
) -> AiWorkoutSuggestionResponse:
    """A workout from the person's own exercise library, shaped by their active goals and
    recent workouts. Needs permission to read Health. Nothing is saved."""
    with _errors():
        result = await ai.health.suggest_workout(
            workspace.id, user.id, body.focus, _zone(body.timezone, user.timezone)
        )
    return AiWorkoutSuggestionResponse.of(result)


# Finance helpers


@router.post("/finance/categorize", summary="Suggest categories for transactions")
async def categorize_transactions(
    body: AiCategorizeRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiCategorizeResponse:
    """Categories for saved transactions, statement rows, or the transaction form. Learned
    merchants are matched on the server first; only the rest go to the model. Needs permission
    to read Finance. Nothing is saved: the person applies what they accept."""
    try:
        with _errors():
            result = await ai.finance.categorize(
                workspace.id,
                user.id,
                [item.to_item() for item in body.items],
                include_amounts=body.include_amounts,
            )
    except AccountNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Account not found.") from None
    return AiCategorizeResponse.of(result)


# Watchlist helpers


@router.post(
    "/watchlist/suggestions",
    summary="Pick watchlist suggestions with AI",
    responses={409: {"description": "AI or title lookup is off."}},
)
async def pick_watch_suggestions(
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    watchlist: WatchlistServiceDep,
) -> AiWatchPicksResponse:
    """Chooses among the watchlist's TMDB suggestions and says why each suits the person.
    Sends the watchlist's titles, genres, statuses, and ratings (not notes) to the AI
    provider, so it needs permission to read Watchlist. Nothing is saved."""
    with _errors():
        # Checked first, so a person without AI doesn't spend TMDB calls.
        await ai.watchlist.require_permission(user.id)
    with watchlist_errors():
        items, candidates = await watchlist.suggestions(workspace.id)
    with _errors():
        result = await ai.watchlist.pick(workspace.id, user.id, items, candidates)
    return AiWatchPicksResponse.of(result)


# Book helpers


@router.post(
    "/books/suggestions",
    summary="Pick book suggestions with AI",
    responses={409: {"description": "AI or book lookup is off."}},
)
async def pick_book_suggestions(
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    books: BookServiceDep,
) -> AiBookPicksResponse:
    """Chooses among the reading list's suggestions and says why each suits the person. Sends
    the list's titles, authors, subjects, statuses, and ratings (not notes or highlights) to the
    AI provider, so it needs permission to read Books. Nothing is saved."""
    with _errors():
        # Checked first, so a person without AI doesn't spend Open Library searches.
        await ai.books.require_permission(user.id)
    with book_errors():
        items, candidates = await books.suggestions(workspace.id)
    with _errors():
        result = await ai.books.pick(workspace.id, user.id, items, candidates)
    return AiBookPicksResponse.of(result)


# Trip helpers


@router.post(
    "/trips/{trip_id}/packing",
    summary="Suggest things to pack with AI",
    responses={
        404: {"description": "The trip is not accessible."},
        409: {"description": "AI is off or not set up."},
    },
)
async def suggest_packing(
    trip_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    trips: TripServiceDep,
) -> AiPackingIdeasResponse:
    """Things to pack that aren't on the trip's list yet. Sends the trip's months and length,
    its destinations, the kinds of its bookings, and the packing list's labels (not the trip's
    name, note, bookings' details, or budget) to the AI provider, so it needs permission to
    read Trips. Nothing is saved."""
    with _errors():
        await ai.trips.require_permission(user.id)
    try:
        trip = await trips.get(workspace.id, trip_id)
    except TripNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found.") from None
    packing = await trips.packing(workspace.id, trip_id)
    bookings = await trips.bookings(workspace.id, trip_id)
    with _errors():
        result = await ai.trips.packing_ideas(workspace.id, user.id, trip, packing, bookings)
    return AiPackingIdeasResponse.of(result)


_TRIP_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"description": "The trip is not accessible."},
    409: {"description": "AI is off or not set up."},
}


async def _trip(trips: TripService, workspace_id: uuid.UUID, trip_id: uuid.UUID) -> Trip:
    try:
        return await trips.get(workspace_id, trip_id)
    except TripNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Trip not found.") from None


@router.post(
    "/trips/{trip_id}/itinerary",
    summary="Draft an itinerary with AI",
    responses={**_TRIP_RESPONSES, 422: {"description": "The trip has no dates."}},
)
async def draft_itinerary(
    trip_id: uuid.UUID,
    body: AiItineraryRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    trips: TripServiceDep,
) -> AiItineraryIdeasResponse:
    """A day-by-day plan around the trip's bookings and itinerary. Sends the trip's name, dates,
    destinations, itinerary, and bookings (never confirmation codes, providers, notes, or
    tickets) to the AI provider, so it needs permission to read Trips. Nothing is saved."""
    with _errors():
        await ai.trips.require_permission(user.id)
    trip = await _trip(trips, workspace.id, trip_id)
    if trip.start_on is None:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Set the trip's dates to plan it."
        )
    items = await trips.itinerary(workspace.id, trip_id)
    bookings = await trips.bookings(workspace.id, trip_id)
    with _errors():
        result = await ai.trips.itinerary_ideas(
            workspace.id, user.id, trip, items, bookings, body.pace, body.focus
        )
    return AiItineraryIdeasResponse.of(result)


@router.post("/trips/{trip_id}/brief", summary="Brief me on a trip", responses=_TRIP_RESPONSES)
async def brief_trip(
    trip_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    trips: TripServiceDep,
) -> AiTripBriefResponse:
    """Where the trip stands and what needs attention, such as nights without a stay. Sends
    what the itinerary draft does, plus packing progress, and the budget and spending by
    category only when Finance is readable too. Nothing is saved."""
    with _errors():
        settings = await ai.trips.require_permission(user.id)
    trip = await _trip(trips, workspace.id, trip_id)
    items = await trips.itinerary(workspace.id, trip_id)
    bookings = await trips.bookings(workspace.id, trip_id)
    packing = await trips.packing(workspace.id, trip_id)
    spending = (
        await trips.spending(workspace.id, trip_id) if "finance" in settings.modules else None
    )
    with _errors():
        brief = await ai.trips.brief(
            workspace.id,
            user.id,
            trip,
            items,
            bookings,
            packing,
            spending,
            local_today(user, None),
        )
    return AiTripBriefResponse.of(brief)


@router.post("/trips/{trip_id}/recap", summary="Write a trip recap", responses=_TRIP_RESPONSES)
async def recap_trip(
    trip_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    trips: TripServiceDep,
) -> AiTripRecapResponse:
    """A look back at the trip in Markdown, to keep as a note. Sends what the brief does,
    without packing. Nothing is saved."""
    with _errors():
        settings = await ai.trips.require_permission(user.id)
    trip = await _trip(trips, workspace.id, trip_id)
    items = await trips.itinerary(workspace.id, trip_id)
    bookings = await trips.bookings(workspace.id, trip_id)
    spending = (
        await trips.spending(workspace.id, trip_id) if "finance" in settings.modules else None
    )
    with _errors():
        recap = await ai.trips.recap(workspace.id, user.id, trip, items, bookings, spending)
    return AiTripRecapResponse.of(recap)


@router.post(
    "/trips/{trip_id}/booking-draft",
    summary="Read a booking from a pasted confirmation",
    responses=_TRIP_RESPONSES,
)
async def draft_booking(
    trip_id: uuid.UUID,
    body: AiBookingDraftRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    trips: TripServiceDep,
) -> AiBookingDraftResponse:
    """The booking form's fields from a pasted confirmation. Sends only that text (and the
    trip's dates) to the AI provider, but needs permission to read Trips. Nothing is saved."""
    with _errors():
        await ai.trips.require_permission(user.id)
    trip = await _trip(trips, workspace.id, trip_id)
    with _errors():
        booking = await ai.trips.booking_draft(workspace.id, user.id, trip, body.text)
    return AiBookingDraftResponse.of(booking)


# Medication helpers


_PROJECT_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"description": "The project is not accessible."},
    409: {"description": "AI is off or not set up."},
}


async def _project(
    projects: ProjectService, workspace_id: uuid.UUID, project_id: uuid.UUID
) -> Project:
    try:
        return await projects.get(workspace_id, project_id)
    except ProjectNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Project not found.") from None


async def _linked_tasks(
    links: RecordLinkService, workspace_id: uuid.UUID, user_id: uuid.UUID, project_id: uuid.UUID
) -> list[LinkedTask]:
    """The project's linked tasks, as its related list shows them."""
    related = await links.related(workspace_id, user_id, RecordRef(kind="project", id=project_id))
    return [
        LinkedTask(
            title=record.title,
            done=record.status == "completed",
            priority=dict(record.details).get("priority", ""),
        )
        for record in related
        if record.kind == "task"
    ]


@router.post(
    "/projects/review", summary="Review the week across projects", responses=_PROJECT_RESPONSES
)
async def review_projects(
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    projects: ProjectServiceDep,
) -> AiProjectsReviewResponse:
    """The past week across active projects: milestones done and overdue, task progress, and
    last activity, never addresses, folders, or links. Needs permission to read Projects.
    Nothing is saved."""
    with _errors():
        await ai.projects.require_permission(user.id)
    active = [p for p in await projects.projects(workspace.id) if p.status == "active"]
    if not active:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No active projects to review.")
    with _errors():
        review = await ai.projects.review(workspace.id, user.id, active, local_today(user, None))
    return AiProjectsReviewResponse.of(review)


@router.post(
    "/projects/{project_id}/status", summary="Check a project with AI", responses=_PROJECT_RESPONSES
)
async def check_project(
    project_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    projects: ProjectServiceDep,
    links: RecordLinkServiceDep,
) -> AiProjectStatusResponse:
    """Where the project stands and next steps. Sends its name, status, description, tags,
    milestones, linked tasks' titles and states, and the host's numbers; never its addresses,
    folder, links, or code. Nothing is saved."""
    with _errors():
        await ai.projects.require_permission(user.id)
    project = await _project(projects, workspace.id, project_id)
    tasks = await _linked_tasks(links, workspace.id, user.id, project_id)
    with _errors():
        check = await ai.projects.status(
            workspace.id, user.id, project, tasks, local_today(user, None)
        )
    return AiProjectStatusResponse.of(check)


@router.post(
    "/projects/{project_id}/milestones/{milestone_id}/tasks",
    summary="Suggest tasks for a milestone",
    responses={**_PROJECT_RESPONSES, 404: {"description": "The milestone is not accessible."}},
)
async def suggest_milestone_tasks(
    project_id: uuid.UUID,
    milestone_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    projects: ProjectServiceDep,
    links: RecordLinkServiceDep,
) -> AiMilestoneTasksResponse:
    """Tasks that would get the milestone done, skipping ones already linked. Sends what the
    project check does. Nothing is saved: the person adds the ones wanted."""
    with _errors():
        await ai.projects.require_permission(user.id)
    project = await _project(projects, workspace.id, project_id)
    milestone = next((m for m in project.milestones if m.id == milestone_id), None)
    if milestone is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Milestone not found.")
    tasks = await _linked_tasks(links, workspace.id, user.id, project_id)
    with _errors():
        result = await ai.projects.milestone_tasks(
            workspace.id, user.id, project, milestone, tasks, local_today(user, None)
        )
    return AiMilestoneTasksResponse.of(result)


@router.post(
    "/projects/{project_id}/doc-draft",
    summary="Draft a project doc with AI",
    responses=_PROJECT_RESPONSES,
)
async def draft_project_doc(
    project_id: uuid.UUID,
    body: AiProjectDocRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    projects: ProjectServiceDep,
    links: RecordLinkServiceDep,
) -> AiProjectDocResponse:
    """A doc that follows a template's outline, filled from what the project check sends.
    Nothing is saved: the person may keep it as a project doc."""
    with _errors():
        await ai.projects.require_permission(user.id)
    project = await _project(projects, workspace.id, project_id)
    tasks = await _linked_tasks(links, workspace.id, user.id, project_id)
    with _errors():
        draft = await ai.projects.doc_draft(
            workspace.id,
            user.id,
            project,
            tasks,
            title=body.title,
            outline=body.outline,
            focus=body.focus,
            today=local_today(user, None),
        )
    return AiProjectDocResponse.of(draft)


_VEHICLE_RESPONSES: dict[int | str, dict[str, Any]] = {
    404: {"description": "The vehicle is not accessible."},
    409: {"description": "AI is off or not set up."},
}


async def _vehicle(
    garage: GarageService, workspace_id: uuid.UUID, user_id: uuid.UUID, vehicle_id: uuid.UUID
) -> VehicleDetail:
    """One of the person's own vehicles; another person's is not found."""
    try:
        return await garage.vehicle(
            GarageOwner(workspace_id=workspace_id, user_id=user_id), vehicle_id
        )
    except VehicleNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Vehicle not found.") from None


@router.post(
    "/garage/vehicles/{vehicle_id}/check",
    summary="Check a vehicle with AI",
    responses=_VEHICLE_RESPONSES,
)
async def check_vehicle(
    vehicle_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    garage: GarageServiceDep,
) -> AiVehicleCheckResponse:
    """Service, papers, and mileage at a glance, with next steps. Sends the vehicle's make,
    model, odometer, papers' kinds and expiry, services, and fuel fills; never its
    registration, chassis, engine, or policy numbers, notes, or documents. Nothing is saved."""
    with _errors():
        await ai.garage.require_permission(user.id)
    detail = await _vehicle(garage, workspace.id, user.id, vehicle_id)
    with _errors():
        check = await ai.garage.check(workspace.id, user.id, detail, local_today(user, None))
    return AiVehicleCheckResponse.of(check)


@router.post(
    "/garage/vehicles/{vehicle_id}/service-plan",
    summary="Suggest a service plan with AI",
    responses=_VEHICLE_RESPONSES,
)
async def plan_vehicle_service(
    vehicle_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    garage: GarageServiceDep,
) -> AiServicePlanResponse:
    """Maintenance for the next two years from the vehicle's history and typical intervals.
    Sends what the vehicle check does. Nothing is saved: the person picks reminders."""
    with _errors():
        await ai.garage.require_permission(user.id)
    detail = await _vehicle(garage, workspace.id, user.id, vehicle_id)
    with _errors():
        plan = await ai.garage.service_plan(workspace.id, user.id, detail, local_today(user, None))
    return AiServicePlanResponse.of(plan)


@router.post(
    "/garage/vehicles/{vehicle_id}/costs",
    summary="Explain a vehicle's running costs with AI",
    responses=_VEHICLE_RESPONSES,
)
async def explain_vehicle_costs(
    vehicle_id: uuid.UUID,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    garage: GarageServiceDep,
) -> AiRunningCostsResponse:
    """The past year's fuel, service, and paper costs, worked out by Orbit, explained by the
    model. Sends what the vehicle check does, plus the totals. Nothing is saved."""
    with _errors():
        await ai.garage.require_permission(user.id)
    detail = await _vehicle(garage, workspace.id, user.id, vehicle_id)
    with _errors():
        costs = await ai.garage.running_costs(
            workspace.id, user.id, detail, local_today(user, None)
        )
    return AiRunningCostsResponse.of(costs)


@router.post("/medications/draft", summary="Read a medication from plain words")
async def draft_medication(
    body: AiMedicationDraftRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiMedicationDraftResponse:
    """The add form's fields from a description such as "Metformin 500mg twice a day after
    food". Sends only that text to the AI provider, but needs permission to read Health.
    Nothing is saved."""
    with _errors():
        draft = await ai.medications.draft(
            workspace.id, user.id, body.text, local_today(user, body.today)
        )
    return AiMedicationDraftResponse.of(draft)


async def _medication_facts(
    medications: MedicationService, owner: MedicationOwner, start: date, end: date
) -> list[MedicationFacts]:
    summaries = await medications.medications(owner)
    if not summaries:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Add a medication first.")
    history = await medications.history(owner, start, end)
    return medication_facts(summaries, history.doses, start, end, utc_now())


@router.post(
    "/medications/review",
    summary="Review how medications are being taken",
    responses={422: {"description": "No medications yet."}},
)
async def review_medications(
    body: AiMedicationReviewRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    medications: MedicationServiceDep,
) -> AiMedicationReviewResponse:
    """What's going well and what slips, from doses Orbit counted over the last `days`. Sends
    the person's current medications (names, schedules, stock), the counts, and dose notes to
    the AI provider, so it needs permission to read Health. Nothing is saved."""
    with _errors():
        await ai.medications.require_permission(user.id)
    end = local_today(user, None)
    start = end - timedelta(days=body.days - 1)
    owner = MedicationOwner(workspace_id=workspace.id, user_id=user.id)
    facts = await _medication_facts(medications, owner, start, end)
    with _errors():
        review = await ai.medications.review(workspace.id, user.id, facts, start, end)
    return AiMedicationReviewResponse.of(start, end, review)


@router.post(
    "/medications/visit-summary",
    summary="Write a medication summary for an appointment",
    responses={422: {"description": "No medications yet."}},
)
async def summarize_medications_for_visit(
    body: AiVisitSummaryRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    medications: MedicationServiceDep,
) -> AiVisitSummaryResponse:
    """A factual Markdown page to show a doctor or pharmacist: current medications, how
    they've been taken over the last `days`, as-needed use, stock, and topics to mention. Sends
    the same as the review, plus the topics, so it needs permission to read Health. Nothing is
    saved."""
    with _errors():
        await ai.medications.require_permission(user.id)
    end = local_today(user, None)
    start = end - timedelta(days=body.days - 1)
    owner = MedicationOwner(workspace_id=workspace.id, user_id=user.id)
    facts = await _medication_facts(medications, owner, start, end)
    with _errors():
        summary = await ai.medications.visit_summary(
            workspace.id, user.id, facts, start, end, body.focus
        )
    return AiVisitSummaryResponse.of(start, end, summary)


# Finance helpers


@router.post(
    "/finance/portfolio-review",
    summary="Review the investment portfolio with AI",
    responses={
        409: {"description": "AI is off or not set up."},
        422: {"description": "Nothing is held in the currency."},
    },
)
async def review_portfolio(
    body: AiPortfolioReviewRequest,
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
    investments: InvestmentServiceDep,
) -> AiPortfolioReviewResponse:
    """What looks good in the portfolio, what needs attention, and a word on each holding.
    Orbit measures allocation, concentration, and overlap itself; the provider sees holdings'
    names, categories, weights, and returns (never amounts, folios, or notes), so it needs
    permission to read Finance. Nothing is saved."""
    with _errors():
        await ai.portfolio.require_permission(user.id)
    today = local_today(user, None)
    book = await investments.book(workspace.id, today)
    summary = await investments.portfolio(workspace.id, body.currency, today)
    sips = await investments.sip_plans(workspace.id, today)
    with _errors():
        result = await ai.portfolio.review(
            workspace.id, user.id, summary, book.holdings, book.deposits, sips, body.focus
        )
    return AiPortfolioReviewResponse.of(body.currency, result)


# Semantic search


@router.get("/search", summary="Search by meaning and keywords")
async def semantic_search(
    params: Annotated[AiSearchParams, Query()],
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
) -> AiSearchResponse:
    """Hybrid search over modules AI may read. Without an embedding model it is keyword only
    (`semantic: false`). The existing `/search` endpoint is unchanged."""
    with _errors():
        settings = await ai.config.require_enabled(user.id)
    modules = settings.modules & frozenset(params.module) if params.module else settings.modules
    embedder = await ai.config.embedding_provider(settings, workspace.id)
    retrieval = await ai.retriever.search(
        workspace.id,
        params.q,
        modules=modules,
        embedder=embedder,
        limit=params.limit,
        start=params.date_from,
        end=params.date_to,
    )
    return AiSearchResponse(
        query=params.q,
        matches=[AiSearchMatchResponse.of(m) for m in retrieval.matches],
        semantic=retrieval.semantic,
        semantic_error=retrieval.semantic_error,
    )


# Insights


@router.get("/insights", summary="Personal insights")
async def insights(
    params: Annotated[AiTimezoneParams, Query()],
    workspace: WorkspaceDep,
    user: CurrentUserDep,
    ai: AiServicesDep,
) -> AiInsightListResponse:
    """Deterministic observations from modules AI may read; no model is called."""
    with _errors():
        settings = await ai.config.require_enabled(user.id)
    viewer = viewer_for(workspace.id, user.id, _zone(params.timezone, user.timezone), utc_now())
    found = await ai.insights.insights(viewer, settings)
    return AiInsightListResponse(insights=[AiInsightResponse.of(i) for i in found])


@router.post(
    "/insights/dismiss", status_code=status.HTTP_204_NO_CONTENT, summary="Dismiss an insight"
)
async def dismiss_insight(
    body: DismissAiInsightRequest, workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> Response:
    await ai.insights.dismiss(workspace.id, user.id, body.key)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Index


@router.get("/index", summary="Retrieval index status")
async def index_status(
    workspace: WorkspaceDep, user: CurrentUserDep, ai: AiServicesDep
) -> AiIndexResponse:
    settings = await ai.config.settings(user.id)
    embedder = await ai.config.embedding_provider(settings, workspace.id)
    active = embedder if settings.indexing_enabled and permitted_types(settings.modules) else None
    return AiIndexResponse.of(await ai.index.summary(workspace.id, active))


@router.post("/index/rebuild", summary="Re-index everything")
async def rebuild_index(workspace: WorkspaceDep, ai: AiServicesDep) -> AiIndexActionResponse:
    """Marks every indexed record pending; the worker re-embeds them."""
    return AiIndexActionResponse(affected=await ai.index.rebuild(workspace.id))


@router.post("/index/retry", summary="Retry records that failed to index")
async def retry_index(workspace: WorkspaceDep, ai: AiServicesDep) -> AiIndexActionResponse:
    return AiIndexActionResponse(affected=await ai.index.retry_failed(workspace.id))


@router.delete("/index", status_code=status.HTTP_204_NO_CONTENT, summary="Delete the index")
async def clear_index(workspace: WorkspaceDep, ai: AiServicesDep) -> Response:
    """Deletes indexed text and embeddings for the workspace; records are untouched. With
    indexing on, the worker builds it again."""
    await ai.index.clear(workspace.id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
