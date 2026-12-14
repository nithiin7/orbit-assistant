"use client";

import type { Currency } from "@orbit/contracts";
import {
  CalendarClock,
  ChevronRight,
  CircleAlert,
  type LucideIcon,
  PiggyBank,
  Scale,
  Target,
} from "lucide-react";
import { type ReactNode, useId } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useBudgetMonth, useGoals } from "@/hooks/use-budgets";
import { useCommitmentSummary } from "@/hooks/use-commitments";
import { useNetWorth } from "@/hooks/use-investments";
import { formatMoney } from "@/lib/finance";
import { cn } from "@/utils/common";
import { localDateString } from "@/utils/dates";

import { UtilizationBar } from "./budget-parts";
import type { FinanceTab } from "./finance-view";

type OverviewCardsProps = {
  workspaceId: string;
  month: string;
  currency: Currency;
  onShowTab: (tab: FinanceTab) => void;
};

/**
 * What needs doing now: overdue payments, and budgets over or close to their limit. Nothing is
 * shown when all is well, so the Overview stays quiet.
 */
export function NeedsAttention({ workspaceId, month, currency, onShowTab }: OverviewCardsProps) {
  const today = localDateString();
  const commitments = useCommitmentSummary(workspaceId, currency, today);
  const budgets = useBudgetMonth(workspaceId, month, currency, today);
  const headingId = useId();

  const items: { id: string; text: string; detail?: string; tab: FinanceTab }[] = [];
  if (commitments.state.status === "success") {
    const { overdue } = commitments.state.data;
    if (overdue.count > 0) {
      items.push({
        id: "overdue",
        text: `${overdue.count} overdue ${overdue.count === 1 ? "payment" : "payments"}`,
        detail: formatMoney(overdue.amount, currency),
        tab: "upcoming",
      });
    }
  }
  if (budgets.state.status === "success") {
    const statuses = budgets.state.data.budgets.map((budget) => budget.current_period?.status);
    const over = statuses.filter((status) => status === "exceeded").length;
    const near = statuses.filter((status) => status === "near").length;
    if (over > 0) {
      items.push({
        id: "over",
        text: `${over} ${over === 1 ? "budget" : "budgets"} over the limit`,
        tab: "budgets",
      });
    }
    if (near > 0) {
      items.push({
        id: "near",
        text: `${near} ${near === 1 ? "budget" : "budgets"} close to the limit`,
        detail: "90% or more used",
        tab: "budgets",
      });
    }
  }
  if (items.length === 0) return null;

  return (
    <section
      aria-labelledby={headingId}
      className="space-y-2 rounded-2xl border border-warning/30 bg-warning/5 p-3 @3xl/list:p-4"
    >
      <h3
        id={headingId}
        className="flex items-center gap-2 px-1 text-sm font-semibold text-foreground"
      >
        <CircleAlert aria-hidden="true" className="size-4 text-warning" />
        Needs attention
      </h3>
      <ul className="grid gap-2 @3xl/list:grid-cols-[repeat(auto-fit,minmax(14rem,1fr))]">
        {items.map((item) => (
          <li key={item.id} className="min-w-0">
            <button
              type="button"
              onClick={() => onShowTab(item.tab)}
              className="group flex w-full items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-left text-sm shadow-elevation-1 transition-colors duration-150 outline-none hover:border-warning/50 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">{item.text}</span>
                {item.detail ? (
                  <span className="block text-xs text-muted-foreground tabular-nums">
                    {item.detail}
                  </span>
                ) : null}
              </span>
              <ChevronRight
                aria-hidden="true"
                className="size-4 shrink-0 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5"
              />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/**
 * One card each for what's due, the budget, net worth, and savings goals (when there are any),
 * each opening its view.
 */
export function SummaryCards({ workspaceId, month, currency, onShowTab }: OverviewCardsProps) {
  const today = localDateString();
  const commitments = useCommitmentSummary(workspaceId, currency, today);
  const budgets = useBudgetMonth(workspaceId, month, currency, today);
  const worth = useNetWorth(workspaceId, { today, currency });
  const goals = useGoals(workspaceId, today);

  const goalsInProgress =
    goals.state.status === "success"
      ? goals.state.data.goals.filter(
          (goal) => goal.state === "active" && goal.currency === currency,
        )
      : [];

  return (
    <ul
      aria-label="This month at a glance"
      className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,13rem),1fr))] gap-3 @3xl/list:gap-4"
    >
      <li className="min-w-0">
        {commitments.state.status === "success" ? (
          <SummaryCard
            label="Due this month"
            icon={CalendarClock}
            value={formatMoney(commitments.state.data.due_this_month.amount, currency)}
            onOpen={() => onShowTab("upcoming")}
          >
            {commitments.state.data.due_this_month.count === 0
              ? "Nothing left to pay"
              : `${commitments.state.data.due_this_month.count} ${
                  commitments.state.data.due_this_month.count === 1 ? "payment" : "payments"
                } left to pay`}
          </SummaryCard>
        ) : (
          <CardFallback
            status={commitments.state.status}
            label="Due this month"
            onRetry={commitments.reload}
          />
        )}
      </li>
      <li className="min-w-0">
        {budgets.state.status === "success" ? (
          budgets.state.data.total !== null ? (
            <SummaryCard
              label="Budget left"
              icon={Target}
              value={formatMoney(Math.max(0, budgets.state.data.remaining ?? 0), currency)}
              tone={(budgets.state.data.remaining ?? 0) < 0 ? "negative" : "default"}
              onOpen={() => onShowTab("budgets")}
              footer={
                <UtilizationBar
                  label="Monthly budget used"
                  percent={budgets.state.data.utilization_percent}
                  status={budgets.state.data.status ?? "on_track"}
                />
              }
            >
              {(budgets.state.data.remaining ?? 0) < 0
                ? `${formatMoney(-(budgets.state.data.remaining ?? 0), currency)} over`
                : `${formatMoney(budgets.state.data.spent, currency)} of ${formatMoney(
                    budgets.state.data.total,
                    currency,
                  )} spent`}
            </SummaryCard>
          ) : (
            <SummaryCard
              label="Budget left"
              icon={Target}
              value="Not set"
              onOpen={() => onShowTab("budgets")}
            >
              Set a monthly budget
            </SummaryCard>
          )
        ) : (
          <CardFallback
            status={budgets.state.status}
            label="Budget left"
            onRetry={budgets.reload}
          />
        )}
      </li>
      <li className="min-w-0">
        {worth.state.status === "success" ? (
          <SummaryCard
            label="Net worth"
            icon={Scale}
            value={formatMoney(worth.state.data.net_worth, currency)}
            tone={worth.state.data.net_worth < 0 ? "negative" : "default"}
            onOpen={() => onShowTab("net-worth")}
          >
            {formatMoney(worth.state.data.assets, currency)} owned ·{" "}
            {formatMoney(worth.state.data.liabilities, currency)} owed
          </SummaryCard>
        ) : (
          <CardFallback status={worth.state.status} label="Net worth" onRetry={worth.reload} />
        )}
      </li>
      {goalsInProgress.length > 0 ? (
        <li className="min-w-0">
          <SummaryCard
            label="Savings goals"
            icon={PiggyBank}
            value={formatMoney(
              goalsInProgress.reduce((sum, goal) => sum + goal.saved, 0),
              currency,
            )}
            onOpen={() => onShowTab("goals")}
          >
            of{" "}
            {formatMoney(
              goalsInProgress.reduce((sum, goal) => sum + goal.target_amount, 0),
              currency,
            )}{" "}
            across {goalsInProgress.length} {goalsInProgress.length === 1 ? "goal" : "goals"}
          </SummaryCard>
        </li>
      ) : null}
    </ul>
  );
}

function SummaryCard({
  label,
  icon: Icon,
  value,
  tone = "default",
  onOpen,
  footer,
  children,
}: {
  label: string;
  icon: LucideIcon;
  value: string;
  tone?: "default" | "negative";
  onOpen: () => void;
  /** Shown under the detail, such as a progress bar. */
  footer?: ReactNode;
  /** One line of detail under the value. */
  children: ReactNode;
}) {
  const detailId = useId();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={`${label}: ${value}`}
      aria-describedby={detailId}
      className="group flex h-full w-full flex-col rounded-2xl border bg-card p-4 text-left shadow-elevation-1 transition-[box-shadow,border-color,translate] duration-150 outline-none hover:-translate-y-0.5 hover:border-brand/40 hover:shadow-elevation-2 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
    >
      <span className="flex w-full items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand"
        >
          <Icon className="size-4" />
        </span>
        <span className="min-w-0 flex-1 truncate text-sm font-medium">{label}</span>
        <ChevronRight
          aria-hidden="true"
          className="size-4 text-muted-foreground transition-transform duration-150 group-hover:translate-x-0.5"
        />
      </span>
      <span
        className={cn(
          "mt-3 text-xl font-semibold tracking-tight whitespace-nowrap tabular-nums",
          tone === "negative" && "text-destructive",
        )}
      >
        {value}
      </span>
      <span id={detailId} className="mt-0.5 text-xs text-muted-foreground">
        {children}
      </span>
      {footer ? <span className="mt-3 block w-full">{footer}</span> : null}
    </button>
  );
}

/** A card's place while it loads, or a quiet retry when it couldn't. */
function CardFallback({
  status,
  label,
  onRetry,
}: {
  status: "loading" | "error";
  label: string;
  onRetry: () => void;
}) {
  if (status === "loading") return <Skeleton className="h-28 rounded-2xl" />;
  return (
    <div className="flex h-full flex-col justify-between gap-2 rounded-2xl border border-dashed p-4 text-sm">
      <p className="text-muted-foreground">Couldn’t load {label.toLowerCase()}.</p>
      <Button variant="ghost" size="sm" className="self-start" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
