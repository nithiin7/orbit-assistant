import type {
  AiCategorizeItem,
  AiCategorySuggestion,
  FinanceTransaction,
  FinanceTransactionListQuery,
  StatementRow,
} from "@orbit/contracts";

import type { ReviewRow } from "./statements";

/** Suggestions at least this confident start ticked in bulk review. */
export const PRESELECT_CONFIDENCE = 0.7;

/** The most transactions one bulk review covers, newest first (the API's limit per request). */
export const CATEGORIZE_BATCH = 200;

/** Uncategorized income, spending, and refunds, newest first: what bulk review works through. */
export const UNCATEGORIZED_QUERY: FinanceTransactionListQuery = {
  uncategorized: true,
  type: ["expense", "income", "refund"],
  limit: CATEGORIZE_BATCH,
};

export type SuggestionNote = Pick<AiCategorySuggestion, "confidence" | "source">;

export function confidenceLabel(confidence: number): "High" | "Medium" | "Low" {
  if (confidence >= 0.8) return "High";
  if (confidence >= 0.5) return "Medium";
  return "Low";
}

/** "Learned · high", "AI · low": where a suggestion came from and how sure it is. */
export function suggestionLabel({ confidence, source }: SuggestionNote): string {
  const origin = source === "learned" ? "Learned" : "AI";
  return `${origin} · ${confidenceLabel(confidence).toLowerCase()}`;
}

/** A saved transaction as the API's categorize item; transfers take no category. */
export function categorizeItemFor(transaction: FinanceTransaction): AiCategorizeItem | null {
  if (transaction.type === "transfer") return null;
  return {
    key: transaction.id,
    description: transaction.description,
    notes: transaction.notes,
    amount: transaction.amount,
    direction: transaction.type === "expense" ? "out" : "in",
    type: transaction.type,
    occurred_on: transaction.occurred_on,
    account_id: transaction.account_id,
  };
}

/** A statement row as a categorize item, keyed by its fingerprint. Money in may be income or
 * a refund, so its type is left to the category. */
export function statementItemFor(row: StatementRow, accountId: string): AiCategorizeItem {
  return {
    key: row.fingerprint,
    description: row.description,
    notes: "",
    amount: row.amount,
    direction: row.direction,
    type: null,
    occurred_on: row.occurred_on,
    account_id: accountId,
  };
}

/** Review rows that would be added without a category: the ones worth suggesting for. */
export function rowsNeedingCategories(rows: readonly ReviewRow[]): ReviewRow[] {
  return rows.filter((entry) => entry.choice === "create" && entry.categoryId === "");
}

/** Fill suggested categories into rows still without one; a category the person chose stays. */
export function withSuggestions(
  rows: readonly ReviewRow[],
  suggestions: readonly AiCategorySuggestion[],
): ReviewRow[] {
  const byKey = new Map(suggestions.map((suggestion) => [suggestion.key, suggestion]));
  return rows.map((entry) => {
    const suggestion = byKey.get(entry.row.fingerprint);
    if (!suggestion || entry.choice !== "create" || entry.categoryId !== "") return entry;
    return {
      ...entry,
      categoryId: suggestion.category_id,
      suggestion: { confidence: suggestion.confidence, source: suggestion.source },
    };
  });
}
