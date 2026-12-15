import { describe, expect, it } from "vitest";

import { budgetProgress, expenseRequestOf, newExpenseValues, signedAmount } from "./spending";

describe("trip spending", () => {
  it("counts refunds against the total", () => {
    expect(signedAmount({ type: "expense", amount: 500 })).toBe(500);
    expect(signedAmount({ type: "refund", amount: 500 })).toBe(-500);
  });

  it("measures the budget's currency only", () => {
    const totals = [
      { currency: "EUR" as const, spent: 1_200_00 },
      { currency: "INR" as const, spent: 9_000_00 },
    ];
    expect(budgetProgress({ budget: 1_000_00, budget_currency: "EUR", totals })).toEqual({
      budget: 1_000_00,
      currency: "EUR",
      spent: 1_200_00,
      left: -200_00,
      ratio: 1.2,
      over: true,
    });
    expect(budgetProgress({ budget: 1_000_00, budget_currency: "USD", totals })).toMatchObject({
      spent: 0,
      left: 1_000_00,
      ratio: 0,
      over: false,
    });
    expect(budgetProgress({ budget: null, budget_currency: null, totals })).toBeNull();
  });

  it("dates a new expense today during the trip, else on its first day", () => {
    const trip = { start_on: "2027-04-01", end_on: "2027-04-10" };
    expect(newExpenseValues(trip, "2027-04-05").occurredOn).toBe("2027-04-05");
    expect(newExpenseValues(trip, "2027-03-01").occurredOn).toBe("2027-04-01");
    expect(newExpenseValues({ start_on: null, end_on: null }, "2027-03-01").occurredOn).toBe(
      "2027-03-01",
    );
  });

  it("parses the amount in the account's currency", () => {
    const values = {
      ...newExpenseValues({ start_on: null, end_on: null }, "2027-04-02"),
      accountId: "a1",
      amount: "1,250.50",
      description: " Ramen ",
    };
    expect(expenseRequestOf(values, "INR")).toEqual({
      account_id: "a1",
      amount: 1_250_50,
      occurred_on: "2027-04-02",
      description: "Ramen",
      category_id: null,
      notes: "",
    });
    expect(expenseRequestOf(values, "JPY")).toBeNull();
  });
});
