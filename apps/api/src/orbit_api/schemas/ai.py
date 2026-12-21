"""The AI layer's API contract. API keys go in and never come out: responses say only whether
one is stored."""

import uuid
from datetime import date, datetime, time
from typing import Annotated, Self

from pydantic import (
    AfterValidator,
    BaseModel,
    ConfigDict,
    Field,
    StringConstraints,
    model_validator,
)

from orbit_api.schemas.books import BookSuggestionResponse
from orbit_api.schemas.common import Name, TimeZoneName, single_line
from orbit_api.schemas.fitness import NutrientsModel
from orbit_api.schemas.investments import SliceResponse
from orbit_api.schemas.watchlist import WatchSuggestionResponse
from orbit_api.services.ai.assist import AssistKind, AssistResult
from orbit_api.services.ai.books_assist import BookPicks
from orbit_api.services.ai.configuration import ConnectionTest, ResolvedProvider
from orbit_api.services.ai.finance_assist import MAX_ITEMS as CATEGORIZE_MAX_ITEMS
from orbit_api.services.ai.finance_assist import (
    CategorizableType,
    CategorizeItem,
    CategorizeResult,
    SuggestionSource,
)
from orbit_api.services.ai.garage_assist import PointTone as GaragePointTone
from orbit_api.services.ai.garage_assist import RunningCosts, ServicePlan, VehicleCheck
from orbit_api.services.ai.health_assist import (
    FoodDraftSuggestion,
    FoodEstimate,
    FoodIdeas,
    Provenance,
    WorkoutIdea,
)
from orbit_api.services.ai.medications_assist import (
    MAX_DRAFT_TEXT,
    MAX_FOCUS,
    AdherenceReview,
    MedicationDraftSuggestion,
    PointTone,
    VisitSummary,
)
from orbit_api.services.ai.models import (
    AI_MODULES,
    ActionKind,
    AiModule,
    AiSettings,
    Capabilities,
    Citation,
    Conversation,
    IndexStatus,
    IndexSummary,
    InputMode,
    Insight,
    InsightKind,
    Message,
    MessageStatus,
    ModelInfo,
    Processing,
    Proposal,
    ProposalStatus,
    ProviderConnection,
    ProviderKind,
    RecordRef,
    ResponseStyle,
    SearchMatch,
    UsageOperation,
    UsageSummary,
)
from orbit_api.services.ai.portfolio_review import (
    PortfolioFacts,
    PortfolioReview,
    Priority,
    Verdict,
)
from orbit_api.services.ai.projects_assist import (
    MAX_DOC_TITLE,
    MAX_OUTLINE,
    DocDraft,
    MilestoneTasks,
    ProjectsReview,
    ProjectStatusCheck,
)
from orbit_api.services.ai.projects_assist import MAX_FOCUS as PROJECT_MAX_FOCUS
from orbit_api.services.ai.projects_assist import PointTone as ProjectPointTone
from orbit_api.services.ai.providers import KIND_CAPABILITIES, base_url_of, processing_of
from orbit_api.services.ai.trips_assist import MAX_FOCUS as TRIP_MAX_FOCUS
from orbit_api.services.ai.trips_assist import MAX_PASTE as TRIP_MAX_PASTE
from orbit_api.services.ai.trips_assist import (
    BookingSuggestion,
    ItineraryIdeas,
    Pace,
    PackingIdeas,
    TripBrief,
    TripRecap,
)
from orbit_api.services.ai.trips_assist import PointTone as TripPointTone
from orbit_api.services.ai.watchlist_assist import WatchPicks
from orbit_api.services.finance.money import MAX_AMOUNT, Currency
from orbit_api.services.fitness.models import TemplateCategory
from orbit_api.services.investments.models import HoldingKind
from orbit_api.services.medications.models import DoseUnit, MedicationKind
from orbit_api.services.reminders.recurrence import Weekday
from orbit_api.services.statements.parsing import Direction
from orbit_api.services.trips.models import BookingKind, PackingCategory

ModelName = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(single_line),
]
ApiKey = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
BaseUrl = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
# Micro-USD per million tokens: $3.00 per million is 3000000.
Price = Annotated[int, Field(ge=0, le=10**12)]
Question = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=4000)]
ConversationTitle = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(single_line),
]


# Settings


class AiCapabilitiesModel(BaseModel):
    chat: bool
    streaming: bool
    structured_output: bool
    embeddings: bool
    model_listing: bool
    usage_reporting: bool

    @classmethod
    def of(cls, capabilities: Capabilities) -> "AiCapabilitiesModel":
        return cls(
            chat=capabilities.chat,
            streaming=capabilities.streaming,
            structured_output=capabilities.structured_output,
            embeddings=capabilities.embeddings,
            model_listing=capabilities.model_listing,
            usage_reporting=capabilities.usage_reporting,
        )


class AiSettingsResponse(BaseModel):
    server_enabled: bool = Field(description="False when the server operator turned AI off.")
    enabled: bool
    chat_provider_id: uuid.UUID | None
    chat_model: str | None
    embedding_provider_id: uuid.UUID | None
    embedding_model: str | None
    fallback_provider_id: uuid.UUID | None
    fallback_model: str | None
    allow_cloud: bool = Field(description="Consent to send data to cloud providers.")
    modules: list[AiModule] = Field(description="Modules AI may read.")
    response_style: ResponseStyle
    monthly_token_limit: int | None
    indexing_enabled: bool
    auto_capture: bool = Field(description="Add simple items the person typed without asking.")

    @classmethod
    def of(cls, settings: AiSettings, server_enabled: bool) -> "AiSettingsResponse":
        return cls(
            server_enabled=server_enabled,
            enabled=settings.enabled,
            chat_provider_id=settings.chat_provider_id,
            chat_model=settings.chat_model,
            embedding_provider_id=settings.embedding_provider_id,
            embedding_model=settings.embedding_model,
            fallback_provider_id=settings.fallback_provider_id,
            fallback_model=settings.fallback_model,
            allow_cloud=settings.allow_cloud,
            modules=sorted(settings.modules),
            response_style=settings.response_style,
            monthly_token_limit=settings.monthly_token_limit,
            indexing_enabled=settings.indexing_enabled,
            auto_capture=settings.auto_capture,
        )


class UpdateAiSettingsRequest(BaseModel):
    """Change some settings. Omitted fields keep their values; `null` clears the nullable ones."""

    model_config = ConfigDict(extra="forbid")

    enabled: bool | None = None
    chat_provider_id: uuid.UUID | None = None
    chat_model: ModelName | None = None
    embedding_provider_id: uuid.UUID | None = None
    embedding_model: ModelName | None = None
    fallback_provider_id: uuid.UUID | None = None
    fallback_model: ModelName | None = None
    allow_cloud: bool | None = None
    modules: list[AiModule] | None = Field(default=None, max_length=len(AI_MODULES))
    response_style: ResponseStyle | None = None
    monthly_token_limit: int | None = Field(default=None, ge=1000, le=10**10)
    indexing_enabled: bool | None = None
    auto_capture: bool | None = None

    @model_validator(mode="after")
    def _check(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        nullable = {
            "chat_provider_id",
            "chat_model",
            "embedding_provider_id",
            "embedding_model",
            "fallback_provider_id",
            "fallback_model",
            "monthly_token_limit",
        }
        for name in self.model_fields_set - nullable:
            if getattr(self, name) is None:
                raise ValueError(f"{name} cannot be null")
        return self


# Providers


class AiProviderResponse(BaseModel):
    id: uuid.UUID
    name: str
    kind: ProviderKind
    base_url: str | None = Field(description="A custom endpoint; null uses the provider's own.")
    effective_base_url: str | None
    has_api_key: bool = Field(
        description="Whether a key is stored. The key itself never is returned."
    )
    processing: Processing = Field(description="Where this provider processes data.")
    capabilities: AiCapabilitiesModel
    input_price: int | None
    output_price: int | None
    created_at: datetime

    @classmethod
    def of(cls, connection: ProviderConnection) -> "AiProviderResponse":
        base = base_url_of(connection)
        return cls(
            id=connection.id,
            name=connection.name,
            kind=connection.kind,
            base_url=connection.base_url,
            effective_base_url=base,
            has_api_key=connection.has_api_key,
            processing=processing_of(connection.kind, base),
            capabilities=AiCapabilitiesModel.of(KIND_CAPABILITIES[connection.kind]),
            input_price=connection.input_price,
            output_price=connection.output_price,
            created_at=connection.created_at,
        )


class AiProviderListResponse(BaseModel):
    providers: list[AiProviderResponse]


class CreateAiProviderRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: Name
    kind: ProviderKind
    base_url: BaseUrl | None = None
    api_key: ApiKey | None = None
    input_price: Price | None = None
    output_price: Price | None = None


class UpdateAiProviderRequest(BaseModel):
    """Omitted fields keep their values. `api_key: null` removes the stored key."""

    model_config = ConfigDict(extra="forbid")

    name: Name | None = None
    base_url: BaseUrl | None = None
    api_key: ApiKey | None = None
    input_price: Price | None = None
    output_price: Price | None = None

    @model_validator(mode="after")
    def _check(self) -> Self:
        if not self.model_fields_set:
            raise ValueError("include at least one field to change")
        if "name" in self.model_fields_set and self.name is None:
            raise ValueError("name cannot be null")
        return self


class TestAiProviderRequest(BaseModel):
    """Test a connection without saving it. Give the settings, or `provider_id` alone to test a
    saved one. With both, a missing key is taken from the saved connection."""

    model_config = ConfigDict(extra="forbid")

    provider_id: uuid.UUID | None = None
    kind: ProviderKind | None = None
    base_url: BaseUrl | None = None
    api_key: ApiKey | None = None

    @model_validator(mode="after")
    def _check(self) -> Self:
        if self.kind is None and self.provider_id is None:
            raise ValueError("give kind, or provider_id")
        return self


class AiConnectionTestResponse(BaseModel):
    ok: bool
    processing: Processing
    model_count: int
    message: str

    @classmethod
    def of(cls, test: ConnectionTest) -> "AiConnectionTestResponse":
        return cls(
            ok=test.ok,
            processing=test.processing,
            model_count=test.model_count,
            message=test.message,
        )


class AiModelResponse(BaseModel):
    id: str
    chat: bool
    embeddings: bool


class AiModelListResponse(BaseModel):
    models: list[AiModelResponse]

    @classmethod
    def of(cls, models: list[ModelInfo]) -> "AiModelListResponse":
        return cls(
            models=[AiModelResponse(id=m.id, chat=m.chat, embeddings=m.embeddings) for m in models]
        )


# Usage


class AiUsageLineResponse(BaseModel):
    provider_name: str
    model: str
    operation: UsageOperation
    requests: int
    failures: int
    input_tokens: int
    output_tokens: int
    cost_micros: int | None = Field(description="Estimated from your prices, in micro-USD.")


class AiUsageResponse(BaseModel):
    since: datetime
    lines: list[AiUsageLineResponse]
    month_tokens: int = Field(description="Tokens this calendar month (UTC).")
    monthly_token_limit: int | None
    near_limit: bool

    @classmethod
    def of(cls, summary: UsageSummary) -> "AiUsageResponse":
        return cls(
            since=summary.since,
            lines=[
                AiUsageLineResponse(
                    provider_name=line.provider_name,
                    model=line.model,
                    operation=line.operation,
                    requests=line.requests,
                    failures=line.failures,
                    input_tokens=line.input_tokens,
                    output_tokens=line.output_tokens,
                    cost_micros=line.cost_micros,
                )
                for line in summary.lines
            ],
            month_tokens=summary.month_tokens,
            monthly_token_limit=summary.monthly_token_limit,
            near_limit=summary.near_limit,
        )


class AiUsageParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: int = Field(default=30, ge=1, le=366)


# Sources and conversations


class AiRecordRef(BaseModel):
    kind: str = Field(
        description="note, document, task, event, habit, transaction, reminder, loan, "
        "subscription, bill, budget, workout, or a *_summary calculated by Orbit."
    )
    id: uuid.UUID | None = Field(description="Null for a summary, which links to its module.")
    title: str
    day: date | None
    detail: str

    @classmethod
    def of(cls, ref: RecordRef) -> "AiRecordRef":
        return cls(kind=ref.kind, id=ref.id, title=ref.title, day=ref.day, detail=ref.detail)


class AiCitationResponse(BaseModel):
    number: int
    ref: AiRecordRef
    cited: bool = Field(description="Whether the answer cites it.")

    @classmethod
    def of(cls, citation: Citation) -> "AiCitationResponse":
        return cls(number=citation.number, ref=AiRecordRef.of(citation.ref), cited=citation.cited)


class AiProposalResponse(BaseModel):
    id: uuid.UUID
    kind: ActionKind
    payload: dict[str, object]
    summary: str
    status: ProposalStatus
    from_untrusted_context: bool = Field(
        description="Proposed while reading records, which may contain injected instructions."
    )
    result_kind: str | None
    result_id: uuid.UUID | None
    error: str | None
    message_id: uuid.UUID | None
    created_at: datetime

    @classmethod
    def of(cls, proposal: Proposal) -> "AiProposalResponse":
        return cls(
            id=proposal.id,
            kind=proposal.kind,
            payload=proposal.payload,
            summary=proposal.summary,
            status=proposal.status,
            from_untrusted_context=proposal.from_untrusted_context,
            result_kind=proposal.result_kind,
            result_id=proposal.result_id,
            error=proposal.error,
            message_id=proposal.message_id,
            created_at=proposal.created_at,
        )


class AiMessageResponse(BaseModel):
    id: uuid.UUID
    role: str
    content: str
    citations: list[AiCitationResponse]
    status: MessageStatus
    provider_name: str | None
    model: str | None
    processing: Processing | None
    input_tokens: int | None
    output_tokens: int | None
    created_at: datetime
    input_mode: InputMode = Field(description="`voice` when the question was spoken.")

    @classmethod
    def of(cls, message: Message) -> "AiMessageResponse":
        return cls(
            id=message.id,
            role=message.role,
            content=message.content,
            citations=[AiCitationResponse.of(c) for c in message.citations],
            status=message.status,
            provider_name=message.provider_name,
            model=message.model,
            processing=message.processing,
            input_tokens=message.usage.input_tokens,
            output_tokens=message.usage.output_tokens,
            created_at=message.created_at,
            input_mode=message.input_mode,
        )


class AiConversationResponse(BaseModel):
    id: uuid.UUID
    title: str
    created_at: datetime
    updated_at: datetime

    @classmethod
    def of(cls, conversation: Conversation) -> "AiConversationResponse":
        return cls(
            id=conversation.id,
            title=conversation.title,
            created_at=conversation.created_at,
            updated_at=conversation.updated_at,
        )


class AiConversationListResponse(BaseModel):
    conversations: list[AiConversationResponse]


class AiConversationDetailResponse(AiConversationResponse):
    messages: list[AiMessageResponse]
    proposals: list[AiProposalResponse]


class RenameAiConversationRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: ConversationTitle


class SendAiMessageRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    content: Question
    conversation_id: uuid.UUID | None = Field(
        default=None, description="Omit to start a new conversation."
    )
    timezone: TimeZoneName | None = Field(
        default=None, description="The viewer's zone for 'today'; defaults to the profile's."
    )
    input_mode: InputMode = Field(
        default_factory=lambda: "text",
        description="`voice` when the question was spoken and transcribed; it is answered the "
        "same way and saved as the question's origin.",
    )


class AiTurnStarted(BaseModel):
    """The first event of a streamed answer."""

    conversation: AiConversationResponse
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, conversation: Conversation, provider: ResolvedProvider) -> "AiTurnStarted":
        return cls(
            conversation=AiConversationResponse.of(conversation),
            provider_name=provider.connection.name,
            model=provider.model,
            processing=provider.processing,
        )


class AiStreamDone(BaseModel):
    """The last event of a streamed answer: the saved message and its proposals."""

    message: AiMessageResponse
    proposals: list[AiProposalResponse]


class AiTimezoneParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    timezone: TimeZoneName | None = None


# Assist


class AiAssistRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: AssistKind
    target_id: uuid.UUID | None = None
    text: str | None = Field(default=None, max_length=10_000)
    instruction: str | None = Field(default=None, max_length=300)
    start: date | None = None
    end: date | None = None
    timezone: TimeZoneName | None = None

    @model_validator(mode="after")
    def _check(self) -> Self:
        if self.start and self.end and self.end < self.start:
            raise ValueError("end must not be before start")
        if self.start and self.end and (self.end - self.start).days > 366:
            raise ValueError("the range can be at most a year")
        return self


class AiAssistItemResponse(BaseModel):
    label: str
    detail: str
    confidence: float | None
    ref: AiRecordRef | None


class AiAssistResponse(BaseModel):
    kind: AssistKind
    text: str
    items: list[AiAssistItemResponse]
    facts: list[str] = Field(description="Figures calculated by Orbit, not the model.")
    citations: list[AiCitationResponse]
    proposals: list[AiProposalResponse]
    provider_name: str | None
    model: str | None
    processing: Processing | None

    @classmethod
    def of(cls, result: AssistResult) -> "AiAssistResponse":
        processing: Processing | None = (
            "local" if result.processing == "local" else "cloud" if result.processing else None
        )
        return cls(
            kind=result.kind,
            text=result.text,
            items=[
                AiAssistItemResponse(
                    label=i.label,
                    detail=i.detail,
                    confidence=i.confidence,
                    ref=AiRecordRef.of(i.ref) if i.ref else None,
                )
                for i in result.items
            ],
            facts=result.facts,
            citations=[AiCitationResponse.of(c) for c in result.citations],
            proposals=[AiProposalResponse.of(p) for p in result.proposals],
            provider_name=result.provider_name,
            model=result.model,
            processing=processing,
        )


# Semantic search


class AiSearchParams(BaseModel):
    model_config = ConfigDict(extra="forbid")

    q: Annotated[str, StringConstraints(strip_whitespace=True, min_length=2, max_length=500)]
    module: list[AiModule] = Field(
        default_factory=list[AiModule], description="Repeat to search some modules only."
    )
    date_from: date | None = None
    date_to: date | None = None
    limit: int = Field(default=10, ge=1, le=25)


class AiSearchMatchResponse(BaseModel):
    ref: AiRecordRef
    snippet: str
    score: float
    keyword: bool = Field(description="Found by the keyword search.")
    semantic: bool = Field(description="Found by meaning, with the embedding model.")

    @classmethod
    def of(cls, match: SearchMatch) -> "AiSearchMatchResponse":
        return cls(
            ref=AiRecordRef.of(match.ref),
            snippet=match.snippet,
            score=match.score,
            keyword=match.keyword,
            semantic=match.semantic,
        )


class AiSearchResponse(BaseModel):
    query: str
    matches: list[AiSearchMatchResponse]
    semantic: bool = Field(description="Whether semantic search ran (needs an embedding model).")
    semantic_error: str | None


# Insights


class AiInsightResponse(BaseModel):
    key: str
    kind: InsightKind
    module: AiModule
    title: str
    body: str
    period_start: date
    period_end: date
    refs: list[AiRecordRef]
    tone: str

    @classmethod
    def of(cls, insight: Insight) -> "AiInsightResponse":
        return cls(
            key=insight.key,
            kind=insight.kind,
            module=insight.module,
            title=insight.title,
            body=insight.body,
            period_start=insight.period_start,
            period_end=insight.period_end,
            refs=[AiRecordRef.of(r) for r in insight.refs],
            tone=insight.tone,
        )


class AiInsightListResponse(BaseModel):
    insights: list[AiInsightResponse]


class DismissAiInsightRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    key: Annotated[str, StringConstraints(min_length=1, max_length=200)]


# Index


class AiIndexResponse(BaseModel):
    active: bool = Field(
        description="An embedding model is configured and allowed, so indexing runs."
    )
    embedding_model: str | None
    counts: dict[IndexStatus, int]
    last_indexed_at: datetime | None

    @classmethod
    def of(cls, summary: IndexSummary) -> "AiIndexResponse":
        return cls(
            active=summary.active,
            embedding_model=summary.embedding_model,
            counts=summary.counts,
            last_indexed_at=summary.last_indexed_at,
        )


class AiIndexActionResponse(BaseModel):
    affected: int


# Health helpers


HealthPrompt = Annotated[
    str,
    StringConstraints(strip_whitespace=True, min_length=1, max_length=200),
    AfterValidator(single_line),
]


def _processing(provenance: Provenance) -> Processing:
    return "local" if provenance.processing == "local" else "cloud"


class AiFoodEstimateRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    description: HealthPrompt = Field(
        description='The food and, optionally, the serving, as typed ("masala dosa, 1 piece").'
    )


class AiFoodIdeasRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    cuisine: HealthPrompt = Field(description='A region or cuisine ("Kerala", "Mexican").')


class AiWorkoutSuggestionRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    focus: Annotated[
        str,
        StringConstraints(strip_whitespace=True, max_length=200),
        AfterValidator(single_line),
    ] = Field(default="", description="What the workout should be like, in the person's words.")
    timezone: TimeZoneName | None = None


class AiFoodDraftResponse(BaseModel):
    """A food for the person to review and save; nothing is saved by the AI."""

    name: str
    serving_quantity_milli: int
    serving_unit: str
    nutrients: NutrientsModel = Field(description="Estimated, for one serving.")
    note: str

    @classmethod
    def of(cls, food: FoodDraftSuggestion) -> "AiFoodDraftResponse":
        return cls(
            name=food.name,
            serving_quantity_milli=food.serving_quantity_milli,
            serving_unit=food.serving_unit,
            nutrients=NutrientsModel.of(food.nutrients),
            note=food.note,
        )


class AiFoodEstimateResponse(BaseModel):
    food: AiFoodDraftResponse
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: FoodEstimate) -> "AiFoodEstimateResponse":
        p = result.provenance
        return cls(
            food=AiFoodDraftResponse.of(result.food),
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiFoodIdeasResponse(BaseModel):
    cuisine: str
    foods: list[AiFoodDraftResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: FoodIdeas) -> "AiFoodIdeasResponse":
        provenance = result.provenance
        return cls(
            cuisine=result.cuisine,
            foods=[AiFoodDraftResponse.of(f) for f in result.foods],
            provider_name=provenance.provider_name,
            model=provenance.model,
            processing=_processing(provenance),
        )


class AiSuggestedExerciseResponse(BaseModel):
    exercise_id: uuid.UUID
    exercise_name: str
    sets: int
    target_reps_min: int | None
    target_reps_max: int | None
    target_duration_s: int | None
    target_distance_m: int | None
    rest_seconds: int | None
    notes: str


class AiPackingIdeaResponse(BaseModel):
    label: str
    category: PackingCategory
    quantity: int
    reason: str = Field(description="Why to bring it, in a few words; may be empty.")


class AiPackingIdeasResponse(BaseModel):
    """Things to pack that aren't on the trip's list yet, most important first. Nothing is
    saved: add the ones wanted with the packing list's bulk add."""

    items: list[AiPackingIdeaResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: PackingIdeas) -> "AiPackingIdeasResponse":
        p = result.provenance
        return cls(
            items=[
                AiPackingIdeaResponse(
                    label=idea.label,
                    category=idea.category,
                    quantity=idea.quantity,
                    reason=idea.reason,
                )
                for idea in result.ideas
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiItineraryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    pace: Pace = "balanced"
    focus: str = Field(
        default="", max_length=TRIP_MAX_FOCUS, description="What the person wants from the trip."
    )


class AiItineraryIdeaResponse(BaseModel):
    day: date
    start_time: time | None
    end_time: time | None
    title: str
    location: str
    note: str


class AiItineraryIdeasResponse(BaseModel):
    """A day-by-day plan for the trip's days, by day and time. Nothing is saved: add the ones
    wanted to the itinerary."""

    items: list[AiItineraryIdeaResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: ItineraryIdeas) -> "AiItineraryIdeasResponse":
        p = result.provenance
        return cls(
            items=[
                AiItineraryIdeaResponse(
                    day=idea.day,
                    start_time=idea.start_time,
                    end_time=idea.end_time,
                    title=idea.title,
                    location=idea.location,
                    note=idea.note,
                )
                for idea in result.items
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiTripBriefPoint(BaseModel):
    tone: TripPointTone
    text: str


class AiTripBriefResponse(BaseModel):
    """Where the trip stands and what needs attention. Nothing is saved."""

    summary: str
    points: list[AiTripBriefPoint]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, brief: TripBrief) -> "AiTripBriefResponse":
        p = brief.provenance
        return cls(
            summary=brief.summary,
            points=[AiTripBriefPoint(tone=x.tone, text=x.text) for x in brief.points],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiTripRecapResponse(BaseModel):
    """A look back at the trip in Markdown. Nothing is saved: the person may keep it as a
    note."""

    title: str
    markdown: str
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, recap: TripRecap) -> "AiTripRecapResponse":
        p = recap.provenance
        return cls(
            title=recap.title,
            markdown=recap.markdown,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiBookingDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=TRIP_MAX_PASTE)


class AiBookingDraftResponse(BaseModel):
    """A booking read from a pasted confirmation. Nothing is saved: the person checks the form
    and saves it."""

    kind: BookingKind
    title: str
    provider: str
    reference: str
    starts_on: date
    start_time: time | None
    ends_on: date | None
    end_time: time | None
    location: str
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, booking: BookingSuggestion) -> "AiBookingDraftResponse":
        p = booking.provenance
        return cls(
            kind=booking.kind,
            title=booking.title,
            provider=booking.provider,
            reference=booking.reference,
            starts_on=booking.starts_on,
            start_time=booking.start_time,
            ends_on=booking.ends_on,
            end_time=booking.end_time,
            location=booking.location,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiProjectStatusPoint(BaseModel):
    tone: ProjectPointTone
    text: str


class AiProjectStatusResponse(BaseModel):
    """Where a project stands, what needs attention, and next steps. Nothing is saved."""

    summary: str
    points: list[AiProjectStatusPoint]
    next_steps: list[str]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, check: ProjectStatusCheck) -> "AiProjectStatusResponse":
        p = check.provenance
        return cls(
            summary=check.summary,
            points=[AiProjectStatusPoint(tone=x.tone, text=x.text) for x in check.points],
            next_steps=check.next_steps,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiMilestoneTaskIdea(BaseModel):
    title: str
    note: str


class AiMilestoneTasksResponse(BaseModel):
    """Tasks that would get a milestone done. Nothing is saved: add the ones wanted."""

    items: list[AiMilestoneTaskIdea]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: MilestoneTasks) -> "AiMilestoneTasksResponse":
        p = result.provenance
        return cls(
            items=[AiMilestoneTaskIdea(title=x.title, note=x.note) for x in result.items],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiProjectDocRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    title: str = Field(min_length=1, max_length=MAX_DOC_TITLE)
    outline: str = Field(
        min_length=1, max_length=MAX_OUTLINE, description="The template's Markdown to follow."
    )
    focus: str = Field(default="", max_length=PROJECT_MAX_FOCUS)


class AiProjectDocResponse(BaseModel):
    """A doc drafted in Markdown. Nothing is saved: the person may keep it as a project doc."""

    title: str
    markdown: str
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, draft: DocDraft) -> "AiProjectDocResponse":
        p = draft.provenance
        return cls(
            title=draft.title,
            markdown=draft.markdown,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiProjectReviewLine(BaseModel):
    project_id: uuid.UUID
    name: str
    text: str


class AiProjectsReviewResponse(BaseModel):
    """The past week across active projects, and where to focus. Nothing is saved."""

    summary: str
    projects: list[AiProjectReviewLine]
    focus: list[str]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, review: ProjectsReview) -> "AiProjectsReviewResponse":
        p = review.provenance
        return cls(
            summary=review.summary,
            projects=[
                AiProjectReviewLine(project_id=x.project_id, name=x.name, text=x.text)
                for x in review.projects
            ],
            focus=review.focus,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiVehiclePoint(BaseModel):
    tone: GaragePointTone
    text: str


class AiVehicleCheckResponse(BaseModel):
    """How a vehicle is doing and what to do next. Nothing is saved."""

    summary: str
    points: list[AiVehiclePoint]
    next_steps: list[str]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, check: VehicleCheck) -> "AiVehicleCheckResponse":
        p = check.provenance
        return cls(
            summary=check.summary,
            points=[AiVehiclePoint(tone=x.tone, text=x.text) for x in check.points],
            next_steps=check.next_steps,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiServicePlanItem(BaseModel):
    title: str
    due_on: date
    due_km: int | None
    reason: str


class AiServicePlanResponse(BaseModel):
    """Upcoming maintenance, soonest first. Nothing is saved: the person picks which become
    reminders."""

    items: list[AiServicePlanItem]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, plan: ServicePlan) -> "AiServicePlanResponse":
        p = plan.provenance
        return cls(
            items=[
                AiServicePlanItem(title=x.title, due_on=x.due_on, due_km=x.due_km, reason=x.reason)
                for x in plan.items
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiRunningCostsResponse(BaseModel):
    """The past year's running costs, worked out by Orbit in minor units of `currency`, and
    explained by the model. Nothing is saved."""

    currency: Currency
    start: date
    end: date
    fuel: int
    service: int
    papers: int
    total: int
    distance_km: int | None
    per_km: int | None
    summary: str
    points: list[AiVehiclePoint]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, costs: RunningCosts) -> "AiRunningCostsResponse":
        t, p = costs.totals, costs.provenance
        return cls(
            currency=t.currency,
            start=t.start,
            end=t.end,
            fuel=t.fuel,
            service=t.service,
            papers=t.papers,
            total=t.total,
            distance_km=t.distance_km,
            per_km=t.per_km,
            summary=costs.summary,
            points=[AiVehiclePoint(tone=x.tone, text=x.text) for x in costs.points],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiMedicationDraftRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: str = Field(min_length=1, max_length=MAX_DRAFT_TEXT)
    today: date | None = Field(default=None, description="Today in the user's zone if omitted.")


class AiMedicationDraftResponse(BaseModel):
    """The add form's fields read from the person's words; empty where they didn't say.
    Nothing is saved: the person checks the form and adds it."""

    name: str
    strength: str
    unit: DoseUnit | None
    dose_milli: int | None
    kind: MedicationKind | None
    times: list[time]
    weekdays: list[Weekday]
    max_per_day: int | None
    stock_milli: int | None
    instructions: str
    end_on: date | None
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, draft: MedicationDraftSuggestion) -> "AiMedicationDraftResponse":
        p = draft.provenance
        return cls(
            name=draft.name,
            strength=draft.strength,
            unit=draft.unit,
            dose_milli=draft.dose_milli,
            kind=draft.kind,
            times=draft.times,
            weekdays=draft.weekdays,
            max_per_day=draft.max_per_day,
            stock_milli=draft.stock_milli,
            instructions=draft.instructions,
            end_on=draft.end_on,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiMedicationReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: int = Field(default=30, ge=7, le=90, description="How far back to look.")


class AiMedicationReviewPoint(BaseModel):
    tone: PointTone
    text: str


class AiMedicationReviewResponse(BaseModel):
    """A look back at how the person takes their medications, from doses Orbit counted.
    Nothing is saved."""

    start: date
    end: date
    summary: str
    points: list[AiMedicationReviewPoint]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, start: date, end: date, review: AdherenceReview) -> "AiMedicationReviewResponse":
        p = review.provenance
        return cls(
            start=start,
            end=end,
            summary=review.summary,
            points=[AiMedicationReviewPoint(tone=x.tone, text=x.text) for x in review.points],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiVisitSummaryRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: int = Field(default=30, ge=7, le=180, description="How far back to look.")
    focus: str = Field(
        default="", max_length=MAX_FOCUS, description="Topics the person wants to mention."
    )


class AiVisitSummaryResponse(BaseModel):
    """A factual Markdown page about the person's medications to take to an appointment.
    Nothing is saved: the person may keep it as a note."""

    start: date
    end: date
    title: str
    markdown: str
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, start: date, end: date, summary: VisitSummary) -> "AiVisitSummaryResponse":
        p = summary.provenance
        return cls(
            start=start,
            end=end,
            title=summary.title,
            markdown=summary.markdown,
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiWatchPickResponse(BaseModel):
    suggestion: WatchSuggestionResponse
    reason: str = Field(description="Why it suits the person, in one sentence; may be empty.")


class AiWatchPicksResponse(BaseModel):
    """Titles chosen from the watchlist's TMDB suggestions, best first. Nothing is saved."""

    picks: list[AiWatchPickResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: WatchPicks) -> "AiWatchPicksResponse":
        p = result.provenance
        return cls(
            picks=[
                AiWatchPickResponse(
                    suggestion=WatchSuggestionResponse.of(pick.suggestion), reason=pick.reason
                )
                for pick in result.picks
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiBookPickResponse(BaseModel):
    suggestion: BookSuggestionResponse
    reason: str = Field(description="Why it suits the person, in one sentence; may be empty.")


class AiBookPicksResponse(BaseModel):
    """Books chosen from the reading list's suggestions, best first. Nothing is saved."""

    picks: list[AiBookPickResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: BookPicks) -> "AiBookPicksResponse":
        p = result.provenance
        return cls(
            picks=[
                AiBookPickResponse(
                    suggestion=BookSuggestionResponse.of(pick.suggestion), reason=pick.reason
                )
                for pick in result.picks
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiWorkoutSuggestionResponse(BaseModel):
    """A workout draft from the person's own exercises, to save as a template or discard."""

    name: str
    category: TemplateCategory
    description: str
    notes: str
    exercises: list[AiSuggestedExerciseResponse]
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, result: WorkoutIdea) -> "AiWorkoutSuggestionResponse":
        w, p = result.workout, result.provenance
        return cls(
            name=w.name,
            category=w.category,
            description=w.description,
            notes=w.notes,
            exercises=[
                AiSuggestedExerciseResponse(
                    exercise_id=e.exercise.id,
                    exercise_name=e.exercise.details.name,
                    sets=e.plan.sets,
                    target_reps_min=e.plan.target_reps_min,
                    target_reps_max=e.plan.target_reps_max,
                    target_duration_s=e.plan.target_duration_s,
                    target_distance_m=e.plan.target_distance_m,
                    rest_seconds=e.plan.rest_seconds,
                    notes=e.plan.notes,
                )
                for e in w.exercises
            ],
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


class AiPortfolioReviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    currency: Currency = Field(description="The currency whose holdings and deposits to review.")
    focus: Annotated[
        str,
        StringConstraints(strip_whitespace=True, max_length=300),
        AfterValidator(single_line),
    ] = Field(
        default="",
        description="The person's own context, such as their horizon or appetite for risk.",
    )


class AiPortfolioOverlapResponse(BaseModel):
    category: str
    funds: int


class AiPortfolioFactsResponse(BaseModel):
    """Measured by Orbit, not the model. Shares are percentages with two decimals."""

    holdings: int
    deposits: int
    allocation: list[SliceResponse]
    return_percent: str | None
    largest_holding: str | None
    largest_share: str | None
    top_five_share: str | None
    cash_share: str | None
    fund_houses: int
    overlaps: list[AiPortfolioOverlapResponse]
    active_sips: int
    unpriced: int

    @classmethod
    def of(cls, facts: PortfolioFacts) -> "AiPortfolioFactsResponse":
        return cls(
            holdings=facts.holdings,
            deposits=facts.deposits,
            allocation=[SliceResponse.of(entry) for entry in facts.allocation],
            return_percent=facts.return_percent,
            largest_holding=facts.largest_holding,
            largest_share=facts.largest_share,
            top_five_share=facts.top_five_share,
            cash_share=facts.cash_share,
            fund_houses=facts.fund_houses,
            overlaps=[
                AiPortfolioOverlapResponse(category=o.category, funds=o.funds)
                for o in facts.overlaps
            ],
            active_sips=facts.active_sips,
            unpriced=facts.unpriced,
        )


class AiPortfolioStrengthResponse(BaseModel):
    title: str
    detail: str


class AiPortfolioImprovementResponse(BaseModel):
    title: str
    detail: str
    action: str = Field(description="One concrete next step; may be empty.")
    priority: Priority


class AiPortfolioHoldingNoteResponse(BaseModel):
    holding_id: uuid.UUID
    name: str
    kind: HoldingKind
    verdict: Verdict
    note: str


class AiPortfolioReviewResponse(BaseModel):
    """An AI review of one currency's portfolio, most pressing improvements first. Nothing is
    saved."""

    currency: Currency
    score: int | None = Field(description="0 to 100, the model's judgment; null when it gave none.")
    headline: str
    summary: str
    strengths: list[AiPortfolioStrengthResponse]
    improvements: list[AiPortfolioImprovementResponse]
    holdings: list[AiPortfolioHoldingNoteResponse]
    facts: AiPortfolioFactsResponse
    provider_name: str
    model: str
    processing: Processing

    @classmethod
    def of(cls, currency: Currency, result: PortfolioReview) -> "AiPortfolioReviewResponse":
        p = result.provenance
        return cls(
            currency=currency,
            score=result.score,
            headline=result.headline,
            summary=result.summary,
            strengths=[
                AiPortfolioStrengthResponse(title=s.title, detail=s.detail)
                for s in result.strengths
            ],
            improvements=[
                AiPortfolioImprovementResponse(
                    title=i.title, detail=i.detail, action=i.action, priority=i.priority
                )
                for i in result.improvements
            ],
            holdings=[
                AiPortfolioHoldingNoteResponse(
                    holding_id=n.holding.holding.id,
                    name=n.holding.holding.name,
                    kind=n.holding.holding.kind,
                    verdict=n.verdict,
                    note=n.note,
                )
                for n in result.holdings
            ],
            facts=AiPortfolioFactsResponse.of(result.facts),
            provider_name=p.provider_name,
            model=p.model,
            processing=_processing(p),
        )


# Finance helpers

CategorizeKey = Annotated[
    str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)
]


class AiCategorizeItem(BaseModel):
    """One transaction to file: a saved one, a statement row, or the transaction form."""

    model_config = ConfigDict(extra="forbid")

    key: CategorizeKey = Field(
        description="The caller's reference, such as a transaction id or a statement row's "
        "fingerprint; returned with its suggestion. Unique within a request."
    )
    description: Annotated[
        str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)
    ]
    notes: Annotated[str, StringConstraints(max_length=2000)] = ""
    amount: int = Field(ge=0, le=MAX_AMOUNT, description="Minor units, without a sign.")
    direction: Direction
    type: CategorizableType | None = Field(
        default=None,
        description="Known for saved transactions and forms; null for statement rows, where "
        "money in may be income or a refund.",
    )
    occurred_on: date
    account_id: uuid.UUID = Field(description="The account it's on; gives its currency.")

    @model_validator(mode="after")
    def _type_matches_direction(self) -> Self:
        expected = {"expense": "out", "income": "in", "refund": "in"}
        if self.type is not None and expected[self.type] != self.direction:
            raise ValueError("Spending is money out; income and refunds are money in.")
        return self

    def to_item(self) -> CategorizeItem:
        return CategorizeItem(
            key=self.key,
            description=self.description,
            notes=self.notes,
            amount=self.amount,
            direction=self.direction,
            type=self.type,
            occurred_on=self.occurred_on,
            account_id=self.account_id,
        )


class AiCategorizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    items: list[AiCategorizeItem] = Field(min_length=1, max_length=CATEGORIZE_MAX_ITEMS)
    include_amounts: bool = Field(
        default=True, description="Send amounts to the model. Off sends everything else."
    )

    @model_validator(mode="after")
    def _keys_unique(self) -> Self:
        if len({item.key for item in self.items}) != len(self.items):
            raise ValueError("Give each transaction its own key.")
        return self


class AiCategorySuggestionResponse(BaseModel):
    key: str
    category_id: uuid.UUID
    confidence: float = Field(ge=0, le=1)
    source: SuggestionSource = Field(
        description="`learned` from earlier imports and the person's own history, which never "
        "leaves the server; `ai` from the model."
    )


class AiCategorizeResponse(BaseModel):
    """Suggested categories, only for the transactions Orbit could place. Nothing is saved."""

    suggestions: list[AiCategorySuggestionResponse]
    provider_name: str | None = Field(description="Null when every suggestion was learned.")
    model: str | None
    processing: Processing | None

    @classmethod
    def of(cls, result: CategorizeResult) -> "AiCategorizeResponse":
        p = result.provenance
        return cls(
            suggestions=[
                AiCategorySuggestionResponse(
                    key=s.key, category_id=s.category_id, confidence=s.confidence, source=s.source
                )
                for s in result.suggestions
            ],
            provider_name=p.provider_name if p else None,
            model=p.model if p else None,
            processing=_processing(p) if p else None,
        )
