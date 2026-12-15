"use client";

import type { TripExpense, TripSpending } from "@orbit/contracts";
import { Landmark, MoreHorizontal, Pencil, Plus, Unlink, Wallet } from "lucide-react";

import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { formatMoney } from "@/lib/finance";
import { budgetProgress, signedAmount } from "@/lib/trips";
import { cn } from "@/utils/common";
import { formatCalendarDate } from "@/utils/dates";

import { ProgressRing } from "./trip-parts";

export type BudgetActions = {
  record: () => void;
  addFromFinance: () => void;
  editBudget: () => void;
  remove: (expense: TripExpense) => void;
};

/** The trip's budget against what it has cost, by category, with each expense from Finance. */
export function BudgetView({
  spending,
  actions,
}: {
  spending: TripSpending;
  actions: BudgetActions;
}) {
  const progress = budgetProgress(spending);
  const main = spending.totals[0];
  // Spending in other currencies is listed beside the budget's, never converted.
  const others = progress
    ? spending.totals.filter((total) => total.currency !== progress.currency)
    : spending.totals.slice(1);
  const empty = spending.expenses.length === 0;
  return (
    <div className="space-y-6">
      <section
        aria-label="Budget"
        className="flex flex-col gap-5 rounded-2xl border bg-card p-5 shadow-elevation-1 @2xl/trip:flex-row @2xl/trip:items-center"
      >
        {progress ? (
          <ProgressRing
            value={progress.ratio}
            label="Budget spent"
            size="lg"
            done={!progress.over && progress.ratio > 0}
          >
            <span className="text-xl font-semibold tabular-nums">
              {Math.round(progress.ratio * 100)}%
            </span>
            <span className="text-[0.6875rem] text-muted-foreground">spent</span>
          </ProgressRing>
        ) : (
          <IconChip icon={Wallet} tone="brand" />
        )}
        <div className="min-w-0 flex-1 space-y-1">
          {progress ? (
            <>
              <p className="text-2xl font-semibold tracking-tight tabular-nums">
                {formatMoney(progress.spent, progress.currency)}
                <span className="text-base font-normal text-muted-foreground">
                  {" "}
                  of {formatMoney(progress.budget, progress.currency)}
                </span>
              </p>
              <p
                className={cn(
                  "text-sm font-medium",
                  progress.over ? "text-destructive" : "text-muted-foreground",
                )}
              >
                {progress.over
                  ? `${formatMoney(-progress.left, progress.currency)} over budget`
                  : `${formatMoney(progress.left, progress.currency)} left`}
              </p>
            </>
          ) : (
            <>
              <p className="text-lg font-semibold tracking-tight">
                {main ? `${formatMoney(main.spent, main.currency)} spent` : "No budget yet"}
              </p>
              <p className="text-sm text-muted-foreground">
                Set a budget to see how much is left as you spend.
              </p>
            </>
          )}
          {others.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              Also spent{" "}
              {others.map((total) => formatMoney(total.spent, total.currency)).join(" · ")}
              <span className="block text-xs">Other currencies aren’t converted.</span>
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2 @2xl/trip:flex-col @2xl/trip:items-stretch">
          <Button variant="soft" onClick={actions.addFromFinance}>
            <Landmark aria-hidden="true" />
            Add from Finance
          </Button>
          <Button variant="ghost" onClick={actions.editBudget}>
            <Pencil aria-hidden="true" />
            {progress ? "Change budget" : "Set a budget"}
          </Button>
        </div>
      </section>

      {empty ? (
        <section className="rounded-2xl border bg-card p-6 text-center shadow-elevation-1">
          <div className="mx-auto max-w-md space-y-1.5">
            <p className="text-lg font-semibold tracking-tight">Track what the trip costs</p>
            <p className="text-sm text-muted-foreground">
              Record expenses as you go: they’re saved in Finance too. Or add ones you’ve already
              recorded around the trip’s dates.
            </p>
          </div>
          <Button className="mt-5" onClick={actions.record}>
            <Plus aria-hidden="true" />
            Record an expense
          </Button>
        </section>
      ) : (
        <div className="grid gap-6 @4xl/trip:grid-cols-[minmax(0,1fr)_18rem]">
          <section aria-labelledby="trip-expenses" className="min-w-0 space-y-2">
            <h3 id="trip-expenses" className="font-semibold tracking-tight">
              Expenses
            </h3>
            <ul className="divide-y rounded-2xl border bg-card shadow-elevation-1">
              {spending.expenses.map((expense) => (
                <ExpenseRow key={expense.transaction_id} expense={expense} actions={actions} />
              ))}
            </ul>
          </section>
          {main && spending.categories.length > 0 ? (
            <CategoryBars spending={spending} currency={main.currency} />
          ) : null}
        </div>
      )}
    </div>
  );
}

function CategoryBars({
  spending,
  currency,
}: {
  spending: TripSpending;
  currency: TripSpending["totals"][number]["currency"];
}) {
  const largest = Math.max(...spending.categories.map((category) => category.spent), 1);
  return (
    <section aria-labelledby="trip-categories" className="space-y-2">
      <h3 id="trip-categories" className="font-semibold tracking-tight">
        By category
      </h3>
      <ul className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1">
        {spending.categories.map((category) => {
          const name = category.name ?? "Uncategorized";
          const amount = formatMoney(category.spent, currency);
          return (
            <li key={category.category_id ?? "none"} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 text-sm">
                <span className="truncate">{name}</span>
                <span className="font-medium tabular-nums">{amount}</span>
              </div>
              <div
                aria-hidden="true"
                className="h-1.5 overflow-hidden rounded-full bg-foreground/8"
              >
                <div
                  className="h-full rounded-full bg-brand"
                  style={{ width: `${(Math.max(category.spent, 0) / largest) * 100}%` }}
                />
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ExpenseRow({ expense, actions }: { expense: TripExpense; actions: BudgetActions }) {
  const refund = expense.type === "refund";
  const more: MenuItem[] = [
    {
      id: "remove",
      label: "Remove from trip",
      icon: Unlink,
      onSelect: () => actions.remove(expense),
    },
  ];
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{expense.description}</p>
        <p className="truncate text-xs text-muted-foreground">
          {formatCalendarDate(expense.occurred_on)} · {expense.category_name ?? "Uncategorized"} ·{" "}
          {expense.account_name}
          {refund ? " · Refund" : ""}
        </p>
      </div>
      <span
        className={cn("shrink-0 font-medium tabular-nums", refund && "text-success")}
        aria-label={
          refund ? `Refund of ${formatMoney(expense.amount, expense.currency)}` : undefined
        }
      >
        {formatMoney(signedAmount(expense), expense.currency)}
      </span>
      <Menu
        aria-label={`More for ${expense.description}`}
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        items={more}
      >
        <MoreHorizontal aria-hidden="true" />
      </Menu>
    </li>
  );
}
