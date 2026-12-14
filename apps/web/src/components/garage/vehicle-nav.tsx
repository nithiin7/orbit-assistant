import { Fuel, LayoutGrid, type LucideIcon, ScrollText, Wrench } from "lucide-react";
import Link from "next/link";

import { garageHref, VEHICLE_VIEWS, type VehicleView } from "@/lib/garage";
import { cn } from "@/utils/common";

export const VIEW_ICONS: Record<VehicleView, LucideIcon> = {
  overview: LayoutGrid,
  papers: ScrollText,
  service: Wrench,
  fuel: Fuel,
};

/**
 * A vehicle's sections. A sticky side rail when the page is wide; below that, a row of chips
 * that scrolls sideways.
 */
export function VehicleNav({
  vehicleId,
  view,
  counts,
}: {
  vehicleId: string;
  view: VehicleView;
  counts?: Partial<Record<VehicleView, number>> | null;
}) {
  return (
    <nav aria-label="Vehicle views" className="min-w-0">
      <ul className="-mx-1 scrollbar-none flex gap-1 overflow-x-auto px-1 @5xl/vehicle:mx-0 @5xl/vehicle:flex-col @5xl/vehicle:overflow-visible @5xl/vehicle:px-0">
        {VEHICLE_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option.value];
          const selected = view === option.value;
          const count = counts?.[option.value];
          return (
            <li key={option.value}>
              <Link
                href={garageHref(vehicleId, option.value)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring @5xl/vehicle:w-full @5xl/vehicle:rounded-lg @5xl/vehicle:border-transparent",
                  selected
                    ? "border-transparent bg-brand-subtle text-brand"
                    : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground @5xl/vehicle:bg-transparent",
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
