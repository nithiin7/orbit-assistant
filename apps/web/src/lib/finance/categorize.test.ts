import type { FinanceTransaction, StatementRow } from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import {
  categorizeItemFor,
  confidenceLabel,
  rowsNeedingCategories,
  suggestionLabel,
  withSuggestions,
} from "./categorize";
import type { ReviewRow } from "./statements";

function reviewRow(fingerprint: string, overrides: Partial<ReviewRow> = {}): ReviewRow {
  const row: StatementRow = {
    fingerprint,
    line: 1,
    occurred_on: "2026-10-01",
    description: "UPI/SWIGGY",
    amount: 45_000,
    direction: "out",
    balance: null,
    action: "create",
    reason: "new",
    type: "expense",
    category_id: null,
    payment: null,
    duplicate_of: null,
  };
  return { row, choice: "create", categoryId: "", toAccountId: "", ...overrides };
}

describe("categorize helpers", () => {
  it("labels confidence in three bands", () => {
    expect([0.95, 0.8, 0.79, 0.5, 0.49].map(confidenceLabel)).toEqual([
      "High",
      "High",
      "Medium",
      "Medium",
      "Low",
    ]);
    expect(suggestionLabel({ confidence: 0.6, source: "learned" })).toBe("Learned · medium");
  });

  it("leaves transfers out and gives refunds money in", () => {
    const base = {
      id: "t",
      workspace_id: "w",
      amount: 100,
      currency: "INR",
      occurred_on: "2026-10-01",
      description: "x",
      category_id: null,
      account_id: "a",
      to_account_id: null,
      notes: "",
      created_at: "",
      updated_at: "",
    } satisfies Omit<FinanceTransaction, "type">;
    expect(categorizeItemFor({ ...base, type: "transfer", to_account_id: "b" })).toBeNull();
    expect(categorizeItemFor({ ...base, type: "refund" })).toMatchObject({
      direction: "in",
      type: "refund",
    });
  });

  it("fills only rows being added without a category, and keeps the person's choice", () => {
    const rows = [
      reviewRow("a"),
      reviewRow("b", { categoryId: "rent" }),
      reviewRow("c", { choice: "skip" }),
    ];
    expect(rowsNeedingCategories(rows).map((entry) => entry.row.fingerprint)).toEqual(["a"]);
    const filled = withSuggestions(
      rows,
      ["a", "b", "c"].map((key) => ({
        key,
        category_id: "food",
        confidence: 0.9,
        source: "ai" as const,
      })),
    );
    expect(filled.map((entry) => entry.categoryId)).toEqual(["food", "rent", ""]);
    expect(filled[0]?.suggestion).toEqual({ confidence: 0.9, source: "ai" });
    expect(filled[1]?.suggestion).toBeUndefined();
  });
});
