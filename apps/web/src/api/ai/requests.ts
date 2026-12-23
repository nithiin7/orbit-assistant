import type {
  AiAssistRequest,
  AiAssistResult,
  AiBookingDraft,
  AiBookingDraftRequest,
  AiBookPicks,
  AiCategorizeRequest,
  AiCategorizeResult,
  AiConnectionTest,
  AiConversation,
  AiConversationDetail,
  AiConversationList,
  AiFoodEstimate,
  AiFoodEstimateRequest,
  AiFoodIdeas,
  AiFoodIdeasRequest,
  AiIndexStatus,
  AiInsightList,
  AiItineraryIdeas,
  AiItineraryRequest,
  AiMedicationDraft,
  AiMedicationDraftRequest,
  AiMedicationReview,
  AiMedicationReviewRequest,
  AiMilestoneTasks,
  AiModelList,
  AiPackingIdeas,
  AiPortfolioReview,
  AiPortfolioReviewRequest,
  AiProjectDoc,
  AiProjectDocRequest,
  AiProjectsReview,
  AiProjectStatus,
  AiProposal,
  AiProvider,
  AiProviderList,
  AiRunningCosts,
  AiSearchQuery,
  AiSearchResults,
  AiServicePlan,
  AiSettings,
  AiTripBrief,
  AiTripRecap,
  AiUsage,
  AiVehicleCheck,
  AiVisitSummary,
  AiVisitSummaryRequest,
  AiWatchPicks,
  AiWorkoutSuggestion,
  AiWorkoutSuggestionRequest,
  CreateAiProviderRequest,
  TestAiProviderRequest,
  UpdateAiProviderRequest,
  UpdateAiSettingsRequest,
} from "@orbit/contracts";

import { request, type Signal, toQueryString, workspacePath } from "../client";

const ME = "/api/v1/me/ai";

// Settings, providers, and usage (per person)

export function getAiSettings(token: string, { signal }: Signal = {}): Promise<AiSettings> {
  return request<AiSettings>(`${ME}/settings`, { token, signal });
}

export function updateAiSettings(
  token: string,
  body: UpdateAiSettingsRequest,
): Promise<AiSettings> {
  return request<AiSettings>(`${ME}/settings`, { method: "PATCH", body, token });
}

export function listAiProviders(token: string, { signal }: Signal = {}): Promise<AiProviderList> {
  return request<AiProviderList>(`${ME}/providers`, { token, signal });
}

export function createAiProvider(
  token: string,
  body: CreateAiProviderRequest,
): Promise<AiProvider> {
  return request<AiProvider>(`${ME}/providers`, { method: "POST", body, token });
}

export function updateAiProvider(
  token: string,
  providerId: string,
  body: UpdateAiProviderRequest,
): Promise<AiProvider> {
  return request<AiProvider>(`${ME}/providers/${encodeURIComponent(providerId)}`, {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteAiProvider(token: string, providerId: string): Promise<void> {
  return request<void>(`${ME}/providers/${encodeURIComponent(providerId)}`, {
    method: "DELETE",
    token,
  });
}

/** Check a connection without saving it. Spends no tokens. */
export function testAiProvider(
  token: string,
  body: TestAiProviderRequest,
): Promise<AiConnectionTest> {
  return request<AiConnectionTest>(`${ME}/providers/test`, { method: "POST", body, token });
}

export function listAiModels(
  token: string,
  providerId: string,
  { signal }: Signal = {},
): Promise<AiModelList> {
  return request<AiModelList>(`${ME}/providers/${encodeURIComponent(providerId)}/models`, {
    token,
    signal,
  });
}

export function getAiUsage(token: string, days = 30, { signal }: Signal = {}): Promise<AiUsage> {
  return request<AiUsage>(`${ME}/usage${toQueryString({ days })}`, { token, signal });
}

// Conversations, proposals, and features (per workspace)

const ai = (workspaceId: string, suffix: string) => workspacePath(workspaceId, `/ai${suffix}`);

export function listConversations(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<AiConversationList> {
  return request<AiConversationList>(ai(workspaceId, "/conversations"), { token, signal });
}

export function getConversation(
  token: string,
  workspaceId: string,
  conversationId: string,
  { signal }: Signal = {},
): Promise<AiConversationDetail> {
  return request<AiConversationDetail>(
    ai(workspaceId, `/conversations/${encodeURIComponent(conversationId)}`),
    { token, signal },
  );
}

export function renameConversation(
  token: string,
  workspaceId: string,
  conversationId: string,
  title: string,
): Promise<AiConversation> {
  return request<AiConversation>(
    ai(workspaceId, `/conversations/${encodeURIComponent(conversationId)}`),
    { method: "PATCH", body: { title }, token },
  );
}

export function deleteConversation(
  token: string,
  workspaceId: string,
  conversationId: string,
): Promise<void> {
  return request<void>(ai(workspaceId, `/conversations/${encodeURIComponent(conversationId)}`), {
    method: "DELETE",
    token,
  });
}

export function decideProposal(
  token: string,
  workspaceId: string,
  proposalId: string,
  decision: "approve" | "reject",
): Promise<AiProposal> {
  return request<AiProposal>(
    ai(workspaceId, `/proposals/${encodeURIComponent(proposalId)}/${decision}`),
    { method: "POST", token },
  );
}

export function runAssist(
  token: string,
  workspaceId: string,
  body: AiAssistRequest,
): Promise<AiAssistResult> {
  return request<AiAssistResult>(ai(workspaceId, "/assist"), { method: "POST", body, token });
}

// Finance helpers: suggestions only; the person applies them through the finance routes.

export function categorizeTransactions(
  token: string,
  workspaceId: string,
  body: AiCategorizeRequest,
): Promise<AiCategorizeResult> {
  return request<AiCategorizeResult>(ai(workspaceId, "/finance/categorize"), {
    method: "POST",
    body,
    token,
  });
}

// Health helpers: drafts only; the person saves them through the fitness routes.

export function estimateFood(
  token: string,
  workspaceId: string,
  body: AiFoodEstimateRequest,
): Promise<AiFoodEstimate> {
  return request<AiFoodEstimate>(ai(workspaceId, "/health/food-estimate"), {
    method: "POST",
    body,
    token,
  });
}

export function suggestFoods(
  token: string,
  workspaceId: string,
  body: AiFoodIdeasRequest,
): Promise<AiFoodIdeas> {
  return request<AiFoodIdeas>(ai(workspaceId, "/health/food-ideas"), {
    method: "POST",
    body,
    token,
  });
}

/** AI's review of one currency's investments: strengths, improvements, and holding notes. */
export function reviewPortfolio(
  token: string,
  workspaceId: string,
  body: AiPortfolioReviewRequest,
): Promise<AiPortfolioReview> {
  return request<AiPortfolioReview>(ai(workspaceId, "/finance/portfolio-review"), {
    method: "POST",
    body,
    token,
  });
}

/** Things to pack that aren't on the trip's list yet; nothing is saved. */
export function suggestPacking(
  token: string,
  workspaceId: string,
  tripId: string,
): Promise<AiPackingIdeas> {
  return request<AiPackingIdeas>(ai(workspaceId, `/trips/${encodeURIComponent(tripId)}/packing`), {
    method: "POST",
    token,
  });
}

function tripAi(workspaceId: string, tripId: string, path: string): string {
  return ai(workspaceId, `/trips/${encodeURIComponent(tripId)}${path}`);
}

/** A day-by-day plan for the trip's dates; nothing is saved. */
export function suggestItinerary(
  token: string,
  workspaceId: string,
  tripId: string,
  body: AiItineraryRequest,
): Promise<AiItineraryIdeas> {
  return request<AiItineraryIdeas>(tripAi(workspaceId, tripId, "/itinerary"), {
    method: "POST",
    body,
    token,
  });
}

/** Where the trip stands and what needs attention; nothing is saved. */
export function briefTrip(
  token: string,
  workspaceId: string,
  tripId: string,
): Promise<AiTripBrief> {
  return request<AiTripBrief>(tripAi(workspaceId, tripId, "/brief"), { method: "POST", token });
}

/** A look back at a trip in Markdown; nothing is saved. */
export function recapTrip(
  token: string,
  workspaceId: string,
  tripId: string,
): Promise<AiTripRecap> {
  return request<AiTripRecap>(tripAi(workspaceId, tripId, "/recap"), { method: "POST", token });
}

/** The booking form's fields read from a pasted confirmation; nothing is saved. */
export function draftBooking(
  token: string,
  workspaceId: string,
  tripId: string,
  body: AiBookingDraftRequest,
): Promise<AiBookingDraft> {
  return request<AiBookingDraft>(tripAi(workspaceId, tripId, "/booking-draft"), {
    method: "POST",
    body,
    token,
  });
}

function projectAi(workspaceId: string, projectId: string, path: string): string {
  return ai(workspaceId, `/projects/${encodeURIComponent(projectId)}${path}`);
}

/** Where a project stands and next steps; nothing is saved. */
export function checkProject(
  token: string,
  workspaceId: string,
  projectId: string,
): Promise<AiProjectStatus> {
  return request<AiProjectStatus>(projectAi(workspaceId, projectId, "/status"), {
    method: "POST",
    token,
  });
}

/** Tasks that would get a milestone done; nothing is saved. */
export function suggestMilestoneTasks(
  token: string,
  workspaceId: string,
  projectId: string,
  milestoneId: string,
): Promise<AiMilestoneTasks> {
  return request<AiMilestoneTasks>(
    projectAi(workspaceId, projectId, `/milestones/${encodeURIComponent(milestoneId)}/tasks`),
    { method: "POST", token },
  );
}

/** A project doc drafted from a template's outline; nothing is saved. */
export function draftProjectDoc(
  token: string,
  workspaceId: string,
  projectId: string,
  body: AiProjectDocRequest,
): Promise<AiProjectDoc> {
  return request<AiProjectDoc>(projectAi(workspaceId, projectId, "/doc-draft"), {
    method: "POST",
    body,
    token,
  });
}

/** The past week across active projects; nothing is saved. */
export function reviewProjects(token: string, workspaceId: string): Promise<AiProjectsReview> {
  return request<AiProjectsReview>(ai(workspaceId, "/projects/review"), {
    method: "POST",
    token,
  });
}

function vehicleAi(workspaceId: string, vehicleId: string, path: string): string {
  return ai(workspaceId, `/garage/vehicles/${encodeURIComponent(vehicleId)}${path}`);
}

/** How a vehicle is doing and what to do next; nothing is saved. */
export function checkVehicle(
  token: string,
  workspaceId: string,
  vehicleId: string,
): Promise<AiVehicleCheck> {
  return request<AiVehicleCheck>(vehicleAi(workspaceId, vehicleId, "/check"), {
    method: "POST",
    token,
  });
}

/** Upcoming maintenance for a vehicle; nothing is saved. */
export function planVehicleService(
  token: string,
  workspaceId: string,
  vehicleId: string,
): Promise<AiServicePlan> {
  return request<AiServicePlan>(vehicleAi(workspaceId, vehicleId, "/service-plan"), {
    method: "POST",
    token,
  });
}

/** The past year's running costs, explained; nothing is saved. */
export function explainVehicleCosts(
  token: string,
  workspaceId: string,
  vehicleId: string,
): Promise<AiRunningCosts> {
  return request<AiRunningCosts>(vehicleAi(workspaceId, vehicleId, "/costs"), {
    method: "POST",
    token,
  });
}

/** The add-medication form's fields read from plain words; nothing is saved. */
export function draftMedication(
  token: string,
  workspaceId: string,
  body: AiMedicationDraftRequest,
): Promise<AiMedicationDraft> {
  return request<AiMedicationDraft>(ai(workspaceId, "/medications/draft"), {
    method: "POST",
    body,
    token,
  });
}

/** A look back at how medications are being taken, from doses Orbit counted. */
export function reviewMedications(
  token: string,
  workspaceId: string,
  body: AiMedicationReviewRequest,
): Promise<AiMedicationReview> {
  return request<AiMedicationReview>(ai(workspaceId, "/medications/review"), {
    method: "POST",
    body,
    token,
  });
}

/** A factual Markdown page about medications to take to an appointment. */
export function summarizeMedicationsForVisit(
  token: string,
  workspaceId: string,
  body: AiVisitSummaryRequest,
): Promise<AiVisitSummary> {
  return request<AiVisitSummary>(ai(workspaceId, "/medications/visit-summary"), {
    method: "POST",
    body,
    token,
  });
}

/** AI's picks among the watchlist's suggestions, each with a reason. */
export function pickWatchSuggestions(token: string, workspaceId: string): Promise<AiWatchPicks> {
  return request<AiWatchPicks>(ai(workspaceId, "/watchlist/suggestions"), {
    method: "POST",
    token,
  });
}

/** AI's picks among the reading list's suggestions, each with a reason. */
export function pickBookSuggestions(token: string, workspaceId: string): Promise<AiBookPicks> {
  return request<AiBookPicks>(ai(workspaceId, "/books/suggestions"), { method: "POST", token });
}

export function suggestWorkout(
  token: string,
  workspaceId: string,
  body: AiWorkoutSuggestionRequest,
): Promise<AiWorkoutSuggestion> {
  return request<AiWorkoutSuggestion>(ai(workspaceId, "/health/workout-suggestion"), {
    method: "POST",
    body,
    token,
  });
}

export function semanticSearch(
  token: string,
  workspaceId: string,
  query: AiSearchQuery,
  { signal }: Signal = {},
): Promise<AiSearchResults> {
  return request<AiSearchResults>(`${ai(workspaceId, "/search")}${toQueryString(query)}`, {
    token,
    signal,
  });
}

export function listInsights(
  token: string,
  workspaceId: string,
  timezone: string | undefined,
  { signal }: Signal = {},
): Promise<AiInsightList> {
  return request<AiInsightList>(`${ai(workspaceId, "/insights")}${toQueryString({ timezone })}`, {
    token,
    signal,
  });
}

export function dismissInsight(token: string, workspaceId: string, key: string): Promise<void> {
  return request<void>(ai(workspaceId, "/insights/dismiss"), {
    method: "POST",
    body: { key },
    token,
  });
}

export function getAiIndex(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<AiIndexStatus> {
  return request<AiIndexStatus>(ai(workspaceId, "/index"), { token, signal });
}

export function changeAiIndex(
  token: string,
  workspaceId: string,
  action: "rebuild" | "retry" | "clear",
): Promise<void> {
  if (action === "clear") {
    return request<void>(ai(workspaceId, "/index"), { method: "DELETE", token });
  }
  return request<{ affected: number }>(ai(workspaceId, `/index/${action}`), {
    method: "POST",
    token,
  }).then(() => undefined);
}
