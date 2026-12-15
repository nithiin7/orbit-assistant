import { CalendarRange, LayoutGrid, type LucideIcon, Luggage, Ticket, Wallet } from "lucide-react";
import Link from "next/link";

import { TRIP_VIEWS, tripsHref, type TripView } from "@/lib/trips";
import { cn } from "@/utils/common";

export const VIEW_ICONS: Record<TripView, LucideIcon> = {
  overview: LayoutGrid,
  itinerary: CalendarRange,
  bookings: Ticket,
  budget: Wallet,
  packing: Luggage,
};

/**
 * A trip's sections. A sticky side rail when the page is wide; below that, a row of chips that
 * scrolls sideways.
 */
export function TripNav({
  tripId,
  view,
  counts,
}: {
  tripId: string;
  view: TripView;
  counts?: Partial<Record<TripView, number>> | null;
}) {
  return (
    <nav aria-label="Trip views" className="min-w-0">
      <ul className="-mx-1 scrollbar-none flex gap-1 overflow-x-auto px-1 @5xl/trip:mx-0 @5xl/trip:flex-col @5xl/trip:overflow-visible @5xl/trip:px-0">
        {TRIP_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option.value];
          const selected = view === option.value;
          const count = counts?.[option.value];
          return (
            <li key={option.value}>
              <Link
                href={tripsHref(tripId, option.value)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring @5xl/trip:w-full @5xl/trip:rounded-lg @5xl/trip:border-transparent",
                  selected
                    ? "border-transparent bg-brand-subtle text-brand"
                    : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground @5xl/trip:bg-transparent",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                <span className="flex-1 text-left">{option.label}</span>
                {count !== undefined && count > 0 ? (
                  <span className="text-xs tabular-nums opacity-70">{count}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
