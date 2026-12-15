"use client";

import type { VehicleSummary } from "@orbit/contracts";
import { AlertTriangle, Archive, Car, ChevronRight, Clock, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { HeroSkeleton, Skeleton } from "@/components/ui/skeleton";
import { useGarage, useGarageMutations } from "@/hooks/use-garage";
import {
  attentionItems,
  garageHref,
  newVehicleValues,
  vehicleName,
  vehicleRequestOf,
  type VehicleValues,
} from "@/lib/garage";
import { useWorkspaces } from "@/providers/workspace";
import { cn } from "@/utils/common";
import { browserTimeZone } from "@/utils/time-zones";

import { VehicleDialog } from "./garage-dialogs";
import { LoadError } from "./garage-parts";
import { VehicleCard } from "./vehicle-card";

const DESCRIPTION = "Your vehicles, their papers and renewals, services, and fuel.";

/** The Garage home for the active workspace. Remounts (and resets) when the workspace changes. */
export function GaragePanel() {
  const { state, refresh } = useWorkspaces();
  if (state.status === "error") {
    return (
      <Shell>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") {
    return (
      <Shell actions={<Skeleton aria-hidden="true" className="h-9 w-32" />}>
        <GarageSkeleton />
      </Shell>
    );
  }
  return <GaragePage key={state.active.id} workspaceId={state.active.id} />;
}

function GaragePage({ workspaceId }: { workspaceId: string }) {
  const router = useRouter();
  const { vehicles, reload } = useGarage(workspaceId);
  const mutations = useGarageMutations(workspaceId);
  const [adding, setAdding] = useState(false);
  const [showArchived, setShowArchived] = useState(false);

  async function add(values: VehicleValues) {
    const detail = await mutations.addVehicle.mutateAsync({
      ...vehicleRequestOf(values),
      timezone: browserTimeZone(),
    });
    router.push(garageHref(detail.summary.vehicle.id, "papers"));
  }

  const addAction = (
    <Button onClick={() => setAdding(true)}>
      <Plus aria-hidden="true" />
      Add vehicle
    </Button>
  );

  let content: ReactNode;
  if (vehicles.status === "loading") content = <GarageSkeleton />;
  else if (vehicles.status === "error") {
    content = <LoadError message={vehicles.message} onRetry={() => void reload()} />;
  } else if (vehicles.data.length === 0) {
    content = (
      <>
        <EmptyState
          icon={Car}
          title="Park your first vehicle"
          description="Add your car, bike, or scooter with its insurance, pollution certificate, and registration. Orbit reminds you before each one runs out."
        >
          {addAction}
        </EmptyState>
        <div className="mt-4 flex flex-col items-center gap-3">
          <ArchivedToggle open={showArchived} onToggle={() => setShowArchived((open) => !open)} />
          {showArchived ? <ArchivedVehicles workspaceId={workspaceId} /> : null}
        </div>
      </>
    );
  } else {
    content = (
      <div className="space-y-6">
        {/* On wide pages the summary and what needs attention sit side by side. */}
        <div
          className={cn(
            "grid items-start gap-6",
            attentionItems(vehicles.data).length > 0 &&
              "@5xl/garage:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]",
          )}
        >
          <GarageHero vehicles={vehicles.data} />
          <AttentionList vehicles={vehicles.data} />
        </div>
        <section aria-labelledby="garage-vehicles" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 id="garage-vehicles" className="text-lg font-semibold tracking-tight">
              Vehicles
            </h2>
            <ArchivedToggle open={showArchived} onToggle={() => setShowArchived((open) => !open)} />
          </div>
          <VehicleGrid vehicles={vehicles.data} />
          {showArchived ? <ArchivedVehicles workspaceId={workspaceId} /> : null}
        </section>
      </div>
    );
  }

  return (
    <Shell actions={addAction}>
      {content}
      {adding ? (
        <VehicleDialog
          title="Add a vehicle"
          initial={newVehicleValues()}
          onSave={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
    </Shell>
  );
}

function Shell({ actions, children }: { actions?: ReactNode; children: ReactNode }) {
  return (
    <div className="space-y-8">
      <PageHeader title="Garage" description={DESCRIPTION} actions={actions} />
      <div className="@container/garage animate-page-in">{children}</div>
    </div>
  );
}

function VehicleGrid({ vehicles }: { vehicles: readonly VehicleSummary[] }) {
  return (
    // Columns of a steady width: wide pages get more cards per row, not stretched ones.
    <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
      {vehicles.map((summary) => (
        <li key={summary.vehicle.id} className="flex">
          <VehicleCard summary={summary} />
        </li>
      ))}
    </ul>
  );
}

function GarageHero({ vehicles }: { vehicles: readonly VehicleSummary[] }) {
  const attention = attentionItems(vehicles);
  const overdue = attention.filter((item) => item.severity === "overdue").length;
  const allGood = attention.length === 0;
  const headline = allGood
    ? "Everything’s in order"
    : `${attention.length} ${attention.length === 1 ? "thing needs" : "things need"} attention`;
  const count = `${vehicles.length} ${vehicles.length === 1 ? "vehicle" : "vehicles"}`;
  return (
    <section
      aria-label="Garage summary"
      className={cn(
        "relative self-stretch overflow-hidden rounded-2xl border bg-linear-to-br via-card to-card p-5 shadow-elevation-1 @3xl/garage:p-6",
        allGood ? "from-success/15" : "from-brand-subtle/80",
      )}
    >
      <Car
        aria-hidden="true"
        className="absolute -top-6 -right-6 size-40 -rotate-12 opacity-[0.06]"
      />
      <p className="text-xs font-semibold tracking-wider text-brand uppercase">Garage</p>
      <p className="mt-1 text-xl font-semibold tracking-tight @3xl/garage:text-2xl">{headline}</p>
      <p className="mt-1 text-sm text-muted-foreground">
        {count}
        {overdue > 0 ? ` · ${overdue} overdue` : ""}
      </p>
    </section>
  );
}

function AttentionList({ vehicles }: { vehicles: readonly VehicleSummary[] }) {
  const items = attentionItems(vehicles);
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="garage-attention" className="space-y-3">
      <h2 id="garage-attention" className="text-lg font-semibold tracking-tight">
        Needs attention
      </h2>
      <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-elevation-1">
        {items.map((item) => {
          const Icon = item.severity === "overdue" ? AlertTriangle : Clock;
          return (
            <li key={item.key}>
              <Link
                href={garageHref(item.vehicle.id, item.view)}
                className="flex items-center gap-3 px-4 py-3 text-sm outline-none hover:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
              >
                <span
                  aria-hidden="true"
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-xl",
                    item.severity === "overdue"
                      ? "bg-destructive/10 text-destructive"
                      : "bg-warning/15 text-warning",
                  )}
                >
                  <Icon className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{item.label}</span>
                  <span className="block text-xs text-muted-foreground">{item.detail}</span>
                </span>
                <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function ArchivedToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  return (
    <Button variant="ghost" size="sm" aria-expanded={open} onClick={onToggle}>
      <Archive aria-hidden="true" />
      {open ? "Hide sold and archived" : "Show sold and archived"}
    </Button>
  );
}

function ArchivedVehicles({ workspaceId }: { workspaceId: string }) {
  const { vehicles, reload } = useGarage(workspaceId, true);
  if (vehicles.status === "loading") {
    return <Skeleton className="h-24 rounded-2xl" />;
  }
  if (vehicles.status === "error") {
    return <LoadError message={vehicles.message} onRetry={() => void reload()} />;
  }
  if (vehicles.data.length === 0) {
    return <p className="text-sm text-muted-foreground">Nothing archived.</p>;
  }
  return (
    <section aria-label="Sold and archived" className="w-full space-y-2 pt-2">
      <h3 className="text-sm font-medium text-muted-foreground">Sold and archived</h3>
      <ul className="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-2">
        {vehicles.data.map(({ vehicle }) => (
          <li key={vehicle.id}>
            <Link
              href={garageHref(vehicle.id)}
              className="flex items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3 text-sm text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="truncate">{vehicleName(vehicle)}</span>
              <ChevronRight className="size-4 text-muted-foreground" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function GarageSkeleton() {
  return (
    <div className="space-y-6">
      <span className="sr-only">Loading your garage…</span>
      <HeroSkeleton />
      <div className="flex items-center justify-between gap-2">
        <Skeleton className="h-6 w-28" />
        <Skeleton className="h-8 w-48" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
        {[0, 1].map((key) => (
          <Skeleton key={key} className="h-80 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
