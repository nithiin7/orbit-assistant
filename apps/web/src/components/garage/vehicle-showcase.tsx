import type { VehicleSummary } from "@orbit/contracts";
import { Fuel, Gauge, Wrench } from "lucide-react";
import type { ReactNode } from "react";

import { daysLeftText, formatKm, formatMileage, readiness, vehicleName } from "@/lib/garage";

import { PapersRing, PlateBadge } from "./garage-parts";
import { VehicleViewer } from "./vehicle-viewer";

/** The vehicle on show at the top of its page, with its plate and the numbers that matter. */
export function VehicleShowcase({ summary }: { summary: VehicleSummary }) {
  const { vehicle, mileage, next_service: service } = summary;
  const { ready, total } = readiness(summary);
  const serviceText = service
    ? service.status === "overdue"
      ? "Overdue"
      : service.days_left !== null
        ? daysLeftText(service.days_left)
        : service.km_left !== null
          ? `In ${formatKm(service.km_left)}`
          : "Planned"
    : "Not planned";
  return (
    <section
      aria-label={`${vehicleName(vehicle)} at a glance`}
      className="relative overflow-hidden rounded-2xl border bg-linear-to-br from-brand-subtle/80 via-card to-card p-5 shadow-elevation-1 @3xl/vehicle:p-6"
    >
      <div className="grid items-center gap-6 @3xl/vehicle:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="relative">
          <VehicleViewer
            bodyStyle={vehicle.body_style}
            colour={vehicle.colour}
            plate={vehicle.registration_number}
            className="mx-auto max-w-2xl"
          />
          <PlateBadge
            plate={vehicle.registration_number}
            className="absolute top-0 left-0 text-sm"
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="col-span-2 flex items-center gap-4 rounded-xl border bg-card/80 p-4 backdrop-blur-sm">
            <PapersRing ready={ready} total={total} />
            <p className="text-sm text-muted-foreground">
              {total === 0
                ? "No papers added yet."
                : ready === total
                  ? "Every paper is in order."
                  : `${total - ready} of ${total} need renewing soon.`}
            </p>
          </div>
          <Stat icon={Gauge} label="Odometer">
            {summary.odometer_km !== null ? formatKm(summary.odometer_km) : "—"}
          </Stat>
          <Stat icon={Fuel} label="Mileage">
            {mileage.average_milli !== null && mileage.unit
              ? formatMileage(mileage.average_milli, mileage.unit)
              : "—"}
          </Stat>
          <Stat icon={Wrench} label="Next service" wide>
            {serviceText}
          </Stat>
        </div>
      </div>
    </section>
  );
}

function Stat({
  icon: Icon,
  label,
  wide = false,
  children,
}: {
  icon: typeof Gauge;
  label: string;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div
      className={
        wide
          ? "relative col-span-2 rounded-xl border bg-card/80 p-4 backdrop-blur-sm"
          : "relative rounded-xl border bg-card/80 p-4 backdrop-blur-sm"
      }
    >
      <Icon className="absolute top-3 right-3 size-4 text-muted-foreground" aria-hidden="true" />
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums">{children}</p>
    </div>
  );
}
