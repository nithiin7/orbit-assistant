import type { VehicleSummary } from "@orbit/contracts";
import { Gauge, Wrench } from "lucide-react";
import Link from "next/link";

import {
  daysLeftText,
  formatKm,
  garageHref,
  missingPapers,
  paperShortName,
  readiness,
  vehicleName,
  vehicleSubtitle,
} from "@/lib/garage";

import { MissingPaperChip, PaperChip, PapersRing, PlateBadge } from "./garage-parts";
import { VehicleSilhouette } from "./vehicle-silhouette";

function nextServiceText(summary: VehicleSummary): string | null {
  const service = summary.next_service;
  if (!service) return null;
  if (service.status === "overdue") return "Service overdue";
  if (service.days_left !== null)
    return `Service: ${daysLeftText(service.days_left).toLowerCase()}`;
  if (service.km_left !== null) return `Service in ${formatKm(service.km_left)}`;
  return null;
}

/** A vehicle in the garage: its paint, plate, papers at a glance, and what's next. */
export function VehicleCard({ summary }: { summary: VehicleSummary }) {
  const { vehicle } = summary;
  const { ready, total } = readiness(summary);
  const missing = missingPapers(summary);
  const service = nextServiceText(summary);
  return (
    <Link
      href={garageHref(vehicle.id)}
      className="group relative flex flex-col gap-4 overflow-hidden rounded-2xl border bg-card p-5 shadow-elevation-1 transition-[transform,box-shadow] duration-200 outline-none hover:-translate-y-0.5 hover:shadow-elevation-2 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-1">
          <h3 className="truncate text-base font-semibold tracking-tight">
            {vehicleName(vehicle)}
          </h3>
          <p className="truncate text-xs text-muted-foreground">{vehicleSubtitle(vehicle)}</p>
          <PlateBadge plate={vehicle.registration_number} className="mt-1" />
        </div>
        <PapersRing ready={ready} total={total} size="sm" />
      </div>
      <div className="rounded-xl bg-linear-to-b from-muted/60 to-transparent px-4 pt-2">
        <VehicleSilhouette
          bodyStyle={vehicle.body_style}
          colour={vehicle.colour}
          className="mx-auto max-w-64 transition-transform duration-300 group-hover:translate-x-1 motion-reduce:group-hover:translate-x-0"
        />
      </div>
      <ul aria-label="Papers" className="flex flex-wrap gap-1.5">
        {summary.papers.slice(0, 4).map((current) => (
          <li key={current.paper.id}>
            <PaperChip current={current} />
          </li>
        ))}
        {missing.map((kind) => (
          <li key={kind}>
            <MissingPaperChip name={paperShortName({ kind, label: "" })} />
          </li>
        ))}
      </ul>
      <div className="mt-auto flex flex-wrap gap-x-4 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        {summary.odometer_km !== null ? (
          <span className="inline-flex items-center gap-1.5">
            <Gauge className="size-3.5" aria-hidden="true" />
            {formatKm(summary.odometer_km)}
          </span>
        ) : null}
        {service ? (
          <span className="inline-flex items-center gap-1.5">
            <Wrench className="size-3.5" aria-hidden="true" />
            {service}
          </span>
        ) : null}
        {summary.odometer_km === null && !service ? <span>No readings yet</span> : null}
      </div>
    </Link>
  );
}
