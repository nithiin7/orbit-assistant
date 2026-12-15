import type {
  Currency,
  RecordTripExpenseRequest,
  Trip,
  TripExpense,
  TripSpending,
} from "@orbit/contracts";
import { type InferType, object, string } from "yup";

import { DESCRIPTION_MAX_LENGTH, NOTES_MAX_LENGTH, parseAmount } from "@/lib/finance";
import { multiLineText, singleLineText } from "@/utils/validation";

/** The most transactions a trip can count, matching the API. */
export const MAX_TRIP_EXPENSES = 500;

export const AMOUNT_HINT = "Enter an amount, such as 1,250.50.";

export const expenseSchema = object({
  /** `""` until chosen: the dialog then uses the default account. */
  accountId: string().defined(),
  /** Checked against the account's currency on save. */
  amount: string().trim().required("Enter an amount."),
  occurredOn: string().required("Choose a date."),
  description: singleLineText(DESCRIPTION_MAX_LENGTH).required("Enter a description."),
  /** `""` for no category. */
  categoryId: string().defined(),
  notes: multiLineText(NOTES_MAX_LENGTH),
});

export type ExpenseValues = InferType<typeof expenseSchema>;

/** A new expense: dated today during the trip, else its first day (or today without dates). */
export function newExpenseValues(
  trip: Pick<Trip, "start_on" | "end_on">,
  today: string,
  accountId = "",
): ExpenseValues {
  const during = trip.start_on && trip.end_on && today >= trip.start_on && today <= trip.end_on;
  return {
    accountId,
    amount: "",
    occurredOn: during ? today : (trip.start_on ?? today),
    description: "",
    categoryId: "",
    notes: "",
  };
}

/** The request, or `null` when the amount isn't one in the account's currency. */
export function expenseRequestOf(
  values: ExpenseValues,
  currency: Currency,
): RecordTripExpenseRequest | null {
  const amount = parseAmount(values.amount, currency);
  if (amount === null) return null;
  return {
    account_id: values.accountId,
    amount,
    occurred_on: values.occurredOn,
    description: values.description.trim(),
    category_id: values.categoryId || null,
    notes: values.notes.trim(),
  };
}

/** What an expense does to the total: refunds take their amount back off. */
export function signedAmount(expense: Pick<TripExpense, "type" | "amount">): number {
  return expense.type === "refund" ? -expense.amount : expense.amount;
}

export type BudgetProgress = {
  budget: number;
  currency: Currency;
  spent: number;
  /** What's left; negative once over budget. */
  left: number;
  /** Spent as a share of the budget, from 0; over 1 once over budget. */
  ratio: number;
  over: boolean;
};

/** How the trip is doing against its budget, or `null` without one. */
export function budgetProgress(
  spending: Pick<TripSpending, "budget" | "budget_currency" | "totals">,
): BudgetProgress | null {
  const { budget, budget_currency: currency } = spending;
  if (budget === null || currency === null) return null;
  const spent = spending.totals.find((total) => total.currency === currency)?.spent ?? 0;
  return {
    budget,
    currency,
    spent,
    left: budget - spent,
    ratio: Math.max(spent, 0) / budget,
    over: spent > budget,
  };
}
