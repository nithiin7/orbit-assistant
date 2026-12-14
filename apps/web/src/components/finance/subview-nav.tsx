"use client";

import { type FinanceView, financeViewLabel, railViewOf, subviewsOf } from "@/lib/finance-views";
import { cn } from "@/utils/common";

import { VIEW_ICONS, type ViewBadges } from "./finance-nav";

/** Where a chip's name differs from the view's own: Bills & loans opens on what's due. */
const CHIP_LABELS: Partial<Record<FinanceView, string>> = { upcoming: "Due soon" };

/**
 * The row of chips above a rail entry with tabs, such as Bills & loans or Budgets. Each chip is
 * a view of its own in the URL (`?view=loans`), so links to one land on it. Renders nothing for
 * a view without tabs.
 */
export function SubviewNav({
  view,
  onChange,
  badges,
}: {
  view: FinanceView;
  onChange: (view: FinanceView) => void;
  badges: ViewBadges;
}) {
  const views = subviewsOf(view);
  if (views.length === 0) return null;
  return (
    <nav
      aria-label={financeViewLabel(railViewOf(view))}
      className="-mx-1 scrollbar-none flex gap-2 overflow-x-auto px-1 pb-0.5"
    >
      {views.map((id) => {
        const Icon = VIEW_ICONS[id];
        const selected = id === view;
        const badge = badges[id];
        return (
          <button
            key={id}
            type="button"
            aria-pressed={selected}
            onClick={() => onChange(id)}
            className={cn(
              "inline-flex h-9 shrink-0 items-center gap-2 rounded-full border px-3.5 text-sm font-medium transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring",
              selected
                ? "border-transparent bg-brand-subtle text-brand"
                : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground",
            )}
          >
            <Icon className="size-4" aria-hidden="true" />
            {CHIP_LABELS[id] ?? financeViewLabel(id)}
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
