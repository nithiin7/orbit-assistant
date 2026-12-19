import type {
  CurrentVehiclePaper,
  VehicleDetail,
  VehicleFuel,
  VehiclePaper,
  VehicleService,
} from "@orbit/contracts";
import {
  CalendarClock,
  FileText,
  Fuel,
  Gauge,
  Landmark,
  MoreHorizontal,
  Pencil,
  RefreshCw,
  ScrollText,
  Trash2,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Menu } from "@/components/ui/menu";
import { formatMoney } from "@/lib/finance";
import {
  daysLeftText,
  formatKm,
  formatMileage,
  formatQuantity,
  FUEL_TYPE_OPTIONS,
  garageHref,
  INSURANCE_TYPE_OPTIONS,
  labelOf,
  maskIdentifier,
  missingPapers,
  PAPER_KIND_OPTIONS,
  paperName,
} from "@/lib/garage";
import { formatCalendarDate } from "@/utils/dates";

import { MissingPaperChip, PaperChip } from "./garage-parts";

export type EntryActions<T> = {
  edit: (entry: T) => void;
  remove: (entry: T) => void;
};

export type PaperActions = EntryActions<VehiclePaper> & {
  renew: (paper: VehiclePaper) => void;
  add: (kind?: VehiclePaper["kind"]) => void;
};

function day(value: string): string {
  return formatCalendarDate(value);
}

function Card({
  icon,
  tone,
  title,
  action,
  children,
}: {
  icon: typeof Wrench;
  tone: "brand" | "blue" | "green" | "amber" | "violet" | "teal";
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4 rounded-2xl border bg-card p-5 shadow-elevation-1">
      <div className="flex items-center gap-3">
        <IconChip icon={icon} tone={tone} />
        <h3 className="flex-1 text-base font-semibold tracking-tight">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

function EntryMenu<T>({
  label,
  entry,
  actions,
  extra = [],
}: {
  label: string;
  entry: T;
  actions: EntryActions<T>;
  extra?: { id: string; label: string; icon: typeof Pencil; onSelect: () => void }[];
}) {
  return (
    <Menu
      aria-label={`Actions for ${label}`}
      variant="ghost"
      size="icon"
      chevron={false}
      align="end"
      items={[
        ...extra,
        { id: "edit", label: "Edit", icon: Pencil, onSelect: () => actions.edit(entry) },
        {
          id: "delete",
          label: "Delete",
          icon: Trash2,
          destructive: true,
          onSelect: () => actions.remove(entry),
        },
      ]}
    >
      <MoreHorizontal aria-hidden="true" />
    </Menu>
  );
}

function Dashed({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function Facts({ items }: { items: readonly (readonly [string, ReactNode])[] }) {
  const shown = items.filter(([, value]) => value !== null && value !== "" && value !== undefined);
  if (shown.length === 0) return null;
  return (
    <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm @2xl/vehicle:grid-cols-3">
      {shown.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="truncate font-medium">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

// Overview

export function OverviewView({
  detail,
  paperActions,
  ai,
}: {
  detail: VehicleDetail;
  paperActions: PaperActions;
  /** The AI vehicle check and running costs, when AI is ready for the garage. */
  ai?: ReactNode;
}) {
  const { summary } = detail;
  const { vehicle } = summary;
  const missing = missingPapers(summary);
  const service = summary.next_service;
  return (
    <div className="grid gap-4 @4xl/vehicle:grid-cols-2">
      {ai}
      <Card
        icon={ScrollText}
        tone="brand"
        title="Papers"
        action={
          <Link
            href={garageHref(vehicle.id, "papers")}
            className="text-sm font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            Open ›
          </Link>
        }
      >
        {summary.papers.length === 0 && missing.length === 0 ? (
          <Dashed>No papers yet.</Dashed>
        ) : (
          <ul className="flex flex-wrap gap-1.5">
            {summary.papers.map((current) => (
              <li key={current.paper.id}>
                <PaperChip current={current} />
              </li>
            ))}
            {missing.map((kind) => (
              <li key={kind}>
                <button
                  type="button"
                  onClick={() => paperActions.add(kind)}
                  className="rounded-full outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={`Add ${labelOf(PAPER_KIND_OPTIONS, kind)}`}
                >
                  <MissingPaperChip
                    name={labelOf(PAPER_KIND_OPTIONS, kind).replace(/ \(.*\)$/, "")}
                  />
                </button>
              </li>
            ))}
          </ul>
        )}
      </Card>
      <Card icon={Wrench} tone="amber" title="Next service">
        {service ? (
          <Facts
            items={[
              ["Due on", service.due_on ? day(service.due_on) : null],
              ["Or at", service.due_km !== null ? formatKm(service.due_km) : null],
              [
                "Left",
                service.status === "overdue"
                  ? "Overdue"
                  : service.days_left !== null
                    ? daysLeftText(service.days_left)
                    : service.km_left !== null
                      ? formatKm(service.km_left)
                      : null,
              ],
            ]}
          />
        ) : (
          <Dashed>Log a service with the next due date or reading to see it here.</Dashed>
        )}
      </Card>
      <Card icon={Fuel} tone="teal" title="Fuel">
        {summary.mileage.unit && summary.mileage.average_milli !== null ? (
          <Facts
            items={[
              ["Average", formatMileage(summary.mileage.average_milli, summary.mileage.unit)],
              [
                "Last fill",
                summary.mileage.latest_milli !== null
                  ? formatMileage(summary.mileage.latest_milli, summary.mileage.unit)
                  : null,
              ],
              [
                "Cost per km",
                summary.mileage.cost_per_km !== null
                  ? formatMoney(summary.mileage.cost_per_km, vehicle.currency)
                  : null,
              ],
            ]}
          />
        ) : (
          <Dashed>Log two full fills with odometer readings to see your mileage.</Dashed>
        )}
      </Card>
      <Card icon={Gauge} tone="violet" title="Details">
        <Facts
          items={[
            ["Fuel", labelOf(FUEL_TYPE_OPTIONS, vehicle.fuel_type)],
            ["Year", vehicle.year ? String(vehicle.year) : null],
            ["Bought", vehicle.purchased_on ? day(vehicle.purchased_on) : null],
            [
              "Price",
              vehicle.purchase_price !== null
                ? formatMoney(vehicle.purchase_price, vehicle.currency)
                : null,
            ],
            ["Chassis", vehicle.chassis_number ? maskIdentifier(vehicle.chassis_number) : null],
            ["Engine", vehicle.engine_number ? maskIdentifier(vehicle.engine_number) : null],
          ]}
        />
        {vehicle.notes ? (
          <p className="text-sm whitespace-pre-line text-muted-foreground">{vehicle.notes}</p>
        ) : null}
      </Card>
    </div>
  );
}

// Papers

function CurrentPaperCard({
  current,
  actions,
}: {
  current: CurrentVehiclePaper;
  actions: PaperActions;
}) {
  const { paper } = current;
  const name = paperName(paper);
  return (
    <li className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1 space-y-1.5">
          <h3 className="truncate font-semibold">{name}</h3>
          <PaperChip current={current} />
        </div>
        <Button
          variant="soft"
          size="sm"
          aria-label={`Renew ${name}`}
          onClick={() => actions.renew(paper)}
        >
          <RefreshCw aria-hidden="true" />
          Renew
        </Button>
        <EntryMenu label={name} entry={paper} actions={actions} />
      </div>
      <Facts
        items={[
          ["Provider", paper.provider],
          ["Number", paper.number],
          ["From", paper.starts_on ? day(paper.starts_on) : null],
          ["Until", paper.expires_on ? day(paper.expires_on) : "No expiry"],
          [
            "Cover",
            paper.insurance_type ? labelOf(INSURANCE_TYPE_OPTIONS, paper.insurance_type) : null,
          ],
          [
            "Insured value",
            paper.insured_value !== null ? formatMoney(paper.insured_value, paper.currency) : null,
          ],
          ["No-claim bonus", paper.no_claim_bonus !== null ? `${paper.no_claim_bonus}%` : null],
          ["Cost", paper.cost !== null ? formatMoney(paper.cost, paper.currency) : null],
        ]}
      />
      <div className="flex flex-wrap gap-3 text-xs text-muted-foreground">
        {paper.remind_days_before !== null && paper.expires_on ? (
          <span className="inline-flex items-center gap-1.5">
            <CalendarClock className="size-3.5" aria-hidden="true" />
            Reminder {paper.remind_days_before} days before
          </span>
        ) : null}
        {paper.document_id ? (
          <Link
            href={`/documents?document=${encodeURIComponent(paper.document_id)}`}
            className="inline-flex items-center gap-1.5 text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            <FileText className="size-3.5" aria-hidden="true" />
            Open the copy in Documents
          </Link>
        ) : null}
        {paper.transaction_id ? (
          <span className="inline-flex items-center gap-1.5">
            <Landmark className="size-3.5" aria-hidden="true" />
            Recorded in Finance
          </span>
        ) : null}
      </div>
    </li>
  );
}

export function PapersView({ detail, actions }: { detail: VehicleDetail; actions: PaperActions }) {
  const current = detail.summary.papers;
  const currentIds = new Set(current.map((item) => item.paper.id));
  const history = detail.papers.filter((paper) => !currentIds.has(paper.id));
  const missing = missingPapers(detail.summary);
  return (
    <div className="space-y-6">
      {current.length === 0 ? (
        <Dashed>
          Add the insurance, pollution certificate, and registration, and Orbit reminds you before
          each one runs out.
        </Dashed>
      ) : (
        <ul className="grid gap-4 @4xl/vehicle:grid-cols-2">
          {current.map((item) => (
            <CurrentPaperCard key={item.paper.id} current={item} actions={actions} />
          ))}
        </ul>
      )}
      {missing.length > 0 ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Not added yet:</span>
          {missing.map((kind) => (
            <Button key={kind} variant="ghost" size="sm" onClick={() => actions.add(kind)}>
              Add {labelOf(PAPER_KIND_OPTIONS, kind)}
            </Button>
          ))}
        </div>
      ) : null}
      {history.length > 0 ? (
        <section aria-labelledby="paper-history" className="space-y-3">
          <h3 id="paper-history" className="text-base font-semibold tracking-tight">
            History
          </h3>
          <ul className="divide-y rounded-2xl border bg-card">
            {history.map((paper) => (
              <li key={paper.id} className="flex items-center gap-3 px-4 py-3 text-sm">
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{paperName(paper)}</span>
                  <span className="block text-xs text-muted-foreground">
                    {[
                      paper.provider,
                      paper.starts_on && paper.expires_on
                        ? `${day(paper.starts_on)} – ${day(paper.expires_on)}`
                        : paper.expires_on
                          ? `Until ${day(paper.expires_on)}`
                          : null,
                      paper.cost !== null ? formatMoney(paper.cost, paper.currency) : null,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </span>
                <EntryMenu label={paperName(paper)} entry={paper} actions={actions} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}

// Services

export function ServiceView({
  detail,
  actions,
}: {
  detail: VehicleDetail;
  actions: EntryActions<VehicleService>;
}) {
  if (detail.services.length === 0) {
    return <Dashed>No services yet. Log one to track costs and when the next is due.</Dashed>;
  }
  const total = new Map<string, number>();
  for (const entry of detail.services) {
    if (entry.cost !== null)
      total.set(entry.currency, (total.get(entry.currency) ?? 0) + entry.cost);
  }
  return (
    <div className="space-y-4">
      {total.size > 0 ? (
        <p className="text-sm text-muted-foreground">
          Spent on servicing:{" "}
          <span className="font-medium text-foreground">
            {[...total]
              .map(([currency, amount]) =>
                formatMoney(amount, currency as VehicleService["currency"]),
              )
              .join(" + ")}
          </span>
        </p>
      ) : null}
      <ul className="divide-y rounded-2xl border bg-card shadow-elevation-1">
        {detail.services.map((entry) => (
          <li key={entry.id} className="flex items-start gap-3 px-4 py-3 text-sm">
            <IconChip icon={Wrench} tone="amber" />
            <div className="min-w-0 flex-1 space-y-0.5">
              <p className="font-medium whitespace-pre-line">{entry.work_done}</p>
              <p className="text-xs text-muted-foreground">
                {[
                  day(entry.serviced_on),
                  entry.odometer_km !== null ? formatKm(entry.odometer_km) : null,
                  entry.garage,
                  entry.cost !== null ? formatMoney(entry.cost, entry.currency) : null,
                  entry.transaction_id ? "In Finance" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {entry.next_due_on || entry.next_due_km !== null ? (
                <p className="text-xs text-muted-foreground">
                  Next:{" "}
                  {[
                    entry.next_due_on ? day(entry.next_due_on) : null,
                    entry.next_due_km !== null ? formatKm(entry.next_due_km) : null,
                  ]
                    .filter(Boolean)
                    .join(" or ")}
                </p>
              ) : null}
            </div>
            <EntryMenu
              label={`service on ${day(entry.serviced_on)}`}
              entry={entry}
              actions={actions}
            />
          </li>
        ))}
      </ul>
    </div>
  );
}

// Fuel

export function FuelView({
  detail,
  actions,
}: {
  detail: VehicleDetail;
  actions: EntryActions<VehicleFuel>;
}) {
  const { mileage } = detail.summary;
  if (detail.fuel.length === 0) {
    return (
      <Dashed>
        No fills yet. Log each fill-up or charge with the odometer reading to see your mileage.
      </Dashed>
    );
  }
  return (
    <div className="space-y-4">
      {mileage.unit && mileage.average_milli !== null ? (
        <div className="grid grid-cols-2 gap-3 @3xl/vehicle:grid-cols-3">
          <Tile label="Average">{formatMileage(mileage.average_milli, mileage.unit)}</Tile>
          {mileage.latest_milli !== null ? (
            <Tile label="Last fill">{formatMileage(mileage.latest_milli, mileage.unit)}</Tile>
          ) : null}
          {mileage.cost_per_km !== null ? (
            <Tile label="Cost per km">
              {formatMoney(mileage.cost_per_km, detail.summary.vehicle.currency)}
            </Tile>
          ) : null}
        </div>
      ) : null}
      <ul className="divide-y rounded-2xl border bg-card shadow-elevation-1">
        {detail.fuel.map((entry) => (
          <li key={entry.id} className="flex items-center gap-3 px-4 py-3 text-sm">
            <IconChip icon={Fuel} tone="teal" />
            <div className="min-w-0 flex-1">
              <p className="font-medium">
                {formatQuantity(entry.quantity_milli, entry.unit)}
                {entry.cost !== null ? ` · ${formatMoney(entry.cost, entry.currency)}` : ""}
              </p>
              <p className="text-xs text-muted-foreground">
                {[
                  day(entry.filled_on),
                  entry.odometer_km !== null ? formatKm(entry.odometer_km) : null,
                  entry.station,
                  entry.full_tank ? null : "Part fill",
                  entry.transaction_id ? "In Finance" : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            </div>
            <EntryMenu label={`fill on ${day(entry.filled_on)}`} entry={entry} actions={actions} />
          </li>
        ))}
      </ul>
    </div>
  );
}

function Tile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border bg-card p-4 shadow-elevation-1">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-base font-semibold tabular-nums">{children}</p>
    </div>
  );
}
