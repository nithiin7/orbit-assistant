"use client";

import type { FinanceView } from "@/lib/finance-views";
import { cn } from "@/utils/common";

import { VIEW_ICONS, type ViewBadges } from "./finance-nav";

/** The tabs of Bills & loans: what's due across them all, then each kind on its own. */
export const COMMITMENT_VIEWS = [
  { id: "upcoming", label: "Due soon" },
  { id: "loans", label: "Loans" },
  { id: "subscriptions", label: "Subscriptions" },
  { id: "bills", label: "Bills" },
] as const satisfies readonly { id: FinanceView; label: string }[];

export type CommitmentView = (typeof COMMITMENT_VIEWS)[number]["id"];

const IDS: ReadonlySet<FinanceView> = new Set(COMMITMENT_VIEWS.map((entry) => entry.id));

export function isCommitmentView(view: FinanceView): view is CommitmentView {
  return IDS.has(view);
}

/**
 * The row of chips above Bills & loans. Each chip is a view of its own in the URL
 * (`?view=loans`), so links to one kind still land on it.
 */
export function CommitmentsNav({
  view,
  onChange,
  badges,
}: {
  view: CommitmentView;
  onChange: (view: CommitmentView) => void;
  badges: ViewBadges;
}) {
  return (
    <nav
      aria-label="Bills & loans"
      className="-mx-1 scrollbar-none flex gap-2 overflow-x-auto px-1 pb-0.5"
    >
      {COMMITMENT_VIEWS.map((entry) => {
        const Icon = VIEW_ICONS[entry.id];
        const selected = entry.id === view;
        const badge = badges[entry.id];
        return (
          <button
            key={entry.id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(entry.id)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "border-transparent bg-brand-subtle text-brand"
                : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {entry.label}
            {badge && badge.count > 0 ? (
              // The view itself says what needs attention; this is a visual cue.
              <span
                aria-hidden="true"
                title={badge.label}
                className="min-w-6 rounded-full bg-destructive/10 px-1.5 text-center text-xs text-destructive tabular-nums"
              >
                {badge.count}
              </span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}
