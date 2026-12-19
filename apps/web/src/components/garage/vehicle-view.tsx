"use client";

import type {
  VehicleDetail,
  VehicleFuel,
  VehiclePaper,
  VehiclePaperKind,
  VehicleService,
} from "@orbit/contracts";
import {
  Archive,
  ArchiveRestore,
  ArrowLeft,
  Fuel,
  MoreHorizontal,
  Pencil,
  Plus,
  ScrollText,
  Trash2,
  Wrench,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import type { GarageEntryKind } from "@/api/garage";
import { useConfirm } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { HeroSkeleton, Skeleton } from "@/components/ui/skeleton";
import {
  useAiReady,
  useCheckVehicle,
  usePlanVehicleService,
  useVehicleCosts,
} from "@/hooks/use-ai";
import { useAddServiceReminders, useGarageMutations, useVehicle } from "@/hooks/use-garage";
import {
  fuelRequestOf,
  type FuelValues,
  fuelValues,
  garageHref,
  newFuelValues,
  newPaperValues,
  newServiceValues,
  paperName,
  paperRequestOf,
  type PaperValues,
  paperValues,
  parseVehicleView,
  renewalValues,
  serviceRequestOf,
  type ServiceValues,
  serviceValues,
  unitForFuel,
  VEHICLE_VIEWS,
  vehicleName,
  vehicleRequestOf,
  vehicleSubtitle,
  type VehicleValues,
  vehicleValues,
  type VehicleView,
  withoutCreateOnly,
} from "@/lib/garage";
import { useWorkspaces } from "@/providers/workspace";

import { RunningCostsCard, ServicePlanDialog, VehicleCheckCard } from "./garage-ai";
import { FuelDialog, PaperDialog, ServiceDialog, VehicleDialog } from "./garage-dialogs";
import { LoadError } from "./garage-parts";
import { VehicleNav, VIEW_ICONS } from "./vehicle-nav";
import {
  FuelView,
  OverviewView,
  type PaperActions,
  PapersView,
  ServiceView,
} from "./vehicle-sections";
import { VehicleShowcase } from "./vehicle-showcase";

/** One vehicle's page for the active workspace. */
export function VehiclePanel({ vehicleId }: { vehicleId: string }) {
  const { state, refresh } = useWorkspaces();
  const params = useSearchParams();
  const view = parseVehicleView(params);
  if (state.status === "error") {
    return (
      <Shell title="Garage" vehicleId={vehicleId} view={view}>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") {
    return <VehicleSkeleton vehicleId={vehicleId} view={view} />;
  }
  return (
    <VehiclePage
      key={state.active.id}
      workspaceId={state.active.id}
      vehicleId={vehicleId}
      view={view}
    />
  );
}

type Dialog =
  | { kind: "vehicle" }
  | { kind: "paper"; title: string; initial: PaperValues; editing: VehiclePaper | null }
  | { kind: "service"; initial: ServiceValues; editing: VehicleService | null }
  | { kind: "fuel"; initial: FuelValues; editing: VehicleFuel | null }
  | { kind: "service-plan" };

function VehiclePage({
  workspaceId,
  vehicleId,
  view,
}: {
  workspaceId: string;
  vehicleId: string;
  view: VehicleView;
}) {
  const router = useRouter();
  const { vehicle, reload } = useVehicle(workspaceId, vehicleId);
  const mutations = useGarageMutations(workspaceId);
  const aiReady = useAiReady("garage");
  const check = useCheckVehicle(workspaceId, vehicleId);
  const costs = useVehicleCosts(workspaceId, vehicleId);
  const plan = usePlanVehicleService(workspaceId, vehicleId);
  const addReminders = useAddServiceReminders(workspaceId);
  const { confirm, confirmDialog } = useConfirm();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  if (vehicle.status === "loading") return <VehicleSkeleton vehicleId={vehicleId} view={view} />;
  if (vehicle.status === "error") {
    return (
      <Shell title="Garage" vehicleId={vehicleId} view={view}>
        <LoadError message={vehicle.message} onRetry={() => void reload()} />
      </Shell>
    );
  }

  const detail: VehicleDetail = vehicle.data;
  const { summary } = detail;
  const car = summary.vehicle;
  const name = vehicleName(car);
  const archived = car.archived_at !== null;

  function addPaper(kind?: VehiclePaperKind) {
    setDialog({
      kind: "paper",
      title: "Add a paper",
      initial: newPaperValues(kind, car.currency),
      editing: null,
    });
  }
  function addService() {
    setDialog({
      kind: "service",
      initial: newServiceValues(car.currency, summary.odometer_km),
      editing: null,
    });
  }
  function addFuel() {
    setDialog({
      kind: "fuel",
      initial: newFuelValues(unitForFuel(car.fuel_type), car.currency),
      editing: null,
    });
  }

  function removeEntry(kind: GarageEntryKind, entryId: string, label: string, stays: boolean) {
    void confirm({
      title: `Delete ${label}?`,
      description: stays
        ? "The expense recorded in Finance stays; delete it there if you need to."
        : "It’s removed from this vehicle’s history.",
      confirmLabel: "Delete",
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      setError(null);
      try {
        await mutations.removeEntry.mutateAsync({ vehicleId, kind, entryId });
        setAnnouncement(`Deleted ${label}.`);
      } catch (reason) {
        setError(describeApiError(reason, "Couldn’t delete that. Try again."));
      }
    });
  }

  const paperActions: PaperActions = {
    add: addPaper,
    renew: (paper) =>
      setDialog({
        kind: "paper",
        title: `Renew ${paperName(paper)}`,
        initial: renewalValues(paper),
        editing: null,
      }),
    edit: (paper) =>
      setDialog({
        kind: "paper",
        title: `Edit ${paperName(paper)}`,
        initial: paperValues(paper),
        editing: paper,
      }),
    remove: (paper) =>
      removeEntry("papers", paper.id, paperName(paper), paper.transaction_id !== null),
  };
  const serviceActions = {
    edit: (entry: VehicleService) =>
      setDialog({ kind: "service", initial: serviceValues(entry), editing: entry }),
    remove: (entry: VehicleService) =>
      removeEntry("services", entry.id, "this service", entry.transaction_id !== null),
  };
  const fuelActions = {
    edit: (entry: VehicleFuel) =>
      setDialog({ kind: "fuel", initial: fuelValues(entry), editing: entry }),
    remove: (entry: VehicleFuel) =>
      removeEntry("fuel", entry.id, "this fill", entry.transaction_id !== null),
  };

  async function saveVehicle(values: VehicleValues) {
    await mutations.updateVehicle.mutateAsync({ vehicleId, changes: vehicleRequestOf(values) });
    setAnnouncement(`Saved ${values.nickname || `${values.make} ${values.model}`}.`);
  }

  async function savePaper(values: PaperValues, editing: VehiclePaper | null) {
    const body = paperRequestOf(values);
    if (editing) {
      await mutations.updatePaper.mutateAsync({ paper: editing, changes: withoutCreateOnly(body) });
    } else {
      await mutations.addPaper.mutateAsync({ vehicleId, body });
    }
    setAnnouncement(body.record_in_finance ? "Saved, and recorded in Finance." : "Saved.");
  }

  async function saveService(values: ServiceValues, editing: VehicleService | null) {
    const body = serviceRequestOf(values);
    if (editing) {
      await mutations.updateService.mutateAsync({
        entry: editing,
        changes: withoutCreateOnly(body),
      });
    } else {
      await mutations.addService.mutateAsync({ vehicleId, body });
    }
    setAnnouncement(body.record_in_finance ? "Saved, and recorded in Finance." : "Saved.");
  }

  async function saveFuel(values: FuelValues, editing: VehicleFuel | null) {
    const body = fuelRequestOf(values);
    if (editing) {
      await mutations.updateFuel.mutateAsync({ entry: editing, changes: withoutCreateOnly(body) });
    } else {
      await mutations.addFuel.mutateAsync({ vehicleId, body });
    }
    setAnnouncement(body.record_in_finance ? "Saved, and recorded in Finance." : "Saved.");
  }

  function toggleArchive() {
    setError(null);
    mutations.updateVehicle
      .mutateAsync({ vehicleId, changes: { archived: !archived } })
      .then(() => setAnnouncement(archived ? `Restored ${name}.` : `Archived ${name}.`))
      .catch((reason: unknown) =>
        setError(describeApiError(reason, "Couldn’t update this vehicle. Try again.")),
      );
  }

  function remove() {
    void confirm({
      title: `Delete ${name}?`,
      description:
        "Its papers, services, fills, and reminder are removed. Expenses recorded in Finance stay. To keep the history, archive it instead.",
      confirmLabel: "Delete",
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      try {
        await mutations.removeVehicle.mutateAsync(vehicleId);
        router.push(garageHref());
      } catch (reason) {
        setError(describeApiError(reason, "Couldn’t delete this vehicle. Try again."));
      }
    });
  }

  // One primary action per view; the others sit in the Add menu on the overview.
  const primary: Record<VehicleView, ReactNode> = {
    overview: (
      <Menu
        items={[
          { id: "fuel", label: "Log a fill-up", icon: Fuel, onSelect: addFuel },
          { id: "service", label: "Log a service", icon: Wrench, onSelect: addService },
          { id: "paper", label: "Add a paper", icon: ScrollText, onSelect: () => addPaper() },
        ]}
      >
        <Plus aria-hidden="true" />
        Add
      </Menu>
    ),
    papers: (
      <Button onClick={() => addPaper()}>
        <Plus aria-hidden="true" />
        Add paper
      </Button>
    ),
    service: (
      <Button onClick={addService}>
        <Plus aria-hidden="true" />
        Log service
      </Button>
    ),
    fuel: (
      <Button onClick={addFuel}>
        <Plus aria-hidden="true" />
        Log fill-up
      </Button>
    ),
  };
  const more: MenuItem[] = [
    {
      id: "edit",
      label: "Edit details",
      icon: Pencil,
      onSelect: () => setDialog({ kind: "vehicle" }),
    },
    {
      id: "archive",
      label: archived ? "Restore to the garage" : "Archive (sold or scrapped)",
      icon: archived ? ArchiveRestore : Archive,
      onSelect: toggleArchive,
    },
    { id: "delete", label: "Delete", icon: Trash2, destructive: true, onSelect: remove },
  ];

  let content: ReactNode;
  if (view === "papers") content = <PapersView detail={detail} actions={paperActions} />;
  else if (view === "service") content = <ServiceView detail={detail} actions={serviceActions} />;
  else if (view === "fuel") content = <FuelView detail={detail} actions={fuelActions} />;
  else
    content = (
      <OverviewView
        detail={detail}
        paperActions={paperActions}
        ai={
          aiReady && !archived ? (
            <>
              <VehicleCheckCard
                check={{
                  status: check.status,
                  data: check.data,
                  error: check.error,
                  run: () => check.mutate(),
                }}
                onPlan={() => {
                  plan.mutate();
                  setDialog({ kind: "service-plan" });
                }}
              />
              <RunningCostsCard
                costs={{
                  status: costs.status,
                  data: costs.data,
                  error: costs.error,
                  run: () => costs.mutate(),
                }}
              />
            </>
          ) : null
        }
      />
    );

  return (
    <Shell
      title={name}
      description={vehicleSubtitle(car)}
      vehicleId={vehicleId}
      view={view}
      counts={{
        papers: summary.papers.length,
        service: detail.services.length,
        fuel: detail.fuel.length,
      }}
      actions={
        <>
          {archived ? null : primary[view]}
          <Menu
            aria-label={`More for ${name}`}
            variant="ghost"
            size="icon"
            chevron={false}
            align="end"
            items={more}
          >
            <MoreHorizontal aria-hidden="true" />
          </Menu>
        </>
      }
      showcase={<VehicleShowcase summary={summary} />}
      archived={archived}
    >
      <FormAlert message={error} />
      {content}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {dialog?.kind === "vehicle" ? (
        <VehicleDialog
          title={`Edit ${name}`}
          initial={vehicleValues(car)}
          onSave={saveVehicle}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "paper" ? (
        <PaperDialog
          workspaceId={workspaceId}
          title={dialog.title}
          initial={dialog.initial}
          adding={dialog.editing === null}
          onSave={(values) => savePaper(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "service" ? (
        <ServiceDialog
          workspaceId={workspaceId}
          title={dialog.editing ? "Edit service" : "Log a service"}
          initial={dialog.initial}
          adding={dialog.editing === null}
          onSave={(values) => saveService(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "fuel" ? (
        <FuelDialog
          workspaceId={workspaceId}
          title={dialog.editing ? "Edit fill-up" : "Log a fill-up"}
          initial={dialog.initial}
          adding={dialog.editing === null}
          onSave={(values) => saveFuel(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "service-plan" ? (
        <ServicePlanDialog
          vehicleName={name}
          plan={{
            status: plan.status,
            data: plan.data,
            error: plan.error,
            run: () => plan.mutate(),
          }}
          onAdd={async (items) => {
            await addReminders.mutateAsync(
              items.map((item) => ({
                title: `${name}: ${item.title}`,
                description: [
                  item.reason,
                  item.due_km !== null ? `Or at ${item.due_km.toLocaleString()} km.` : "",
                ]
                  .filter(Boolean)
                  .join(" "),
                enabled: true,
                start_date: item.due_on,
                time_of_day: car.reminder_time.slice(0, 5),
                timezone: car.timezone,
              })),
            );
            setAnnouncement(
              `Added ${items.length} ${items.length === 1 ? "reminder" : "reminders"}.`,
            );
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {confirmDialog}
    </Shell>
  );
}

// Layout

function Shell({
  title,
  description,
  vehicleId,
  view,
  counts = null,
  actions,
  showcase,
  archived = false,
  children,
}: {
  title: string;
  description?: string;
  vehicleId: string;
  view: VehicleView;
  counts?: Partial<Record<VehicleView, number>> | null;
  actions?: ReactNode;
  showcase?: ReactNode;
  archived?: boolean;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  const viewTitle = VEHICLE_VIEWS.find((option) => option.value === view)?.label ?? "";
  return (
    <div className="space-y-6">
      <Link
        href={garageHref()}
        className="inline-flex items-center gap-1.5 rounded-md text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Garage
      </Link>
      <PageHeader title={title} description={description} actions={actions} />
      {archived ? (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-muted-foreground">
          Archived: hidden from the garage, with no reminders. Its history is kept.
        </p>
      ) : null}
      {/* Layout follows the space the page gets (which depends on the app sidebar), not the screen. */}
      <div className="@container/vehicle space-y-6">
        {showcase}
        <div className="grid gap-6 @5xl/vehicle:grid-cols-[13rem_minmax(0,1fr)] @5xl/vehicle:gap-8">
          <aside className="min-w-0 @5xl/vehicle:sticky @5xl/vehicle:top-6 @5xl/vehicle:self-start">
            <VehicleNav vehicleId={vehicleId} view={view} counts={counts} />
          </aside>
          <div key={view} className="min-w-0 animate-page-in space-y-6">
            <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight">
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="truncate">{viewTitle}</span>
            </h2>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

function VehicleSkeleton({ vehicleId, view }: { vehicleId: string; view: VehicleView }) {
  return (
    <Shell
      title="Garage"
      vehicleId={vehicleId}
      view={view}
      actions={<Skeleton aria-hidden="true" className="h-9 w-28" />}
      showcase={<HeroSkeleton />}
    >
      <span className="sr-only">Loading this vehicle…</span>
      <div className="grid gap-4 @4xl/vehicle:grid-cols-2">
        {[0, 1, 2, 3].map((key) => (
          <Skeleton key={key} className="h-40 rounded-2xl" />
        ))}
      </div>
    </Shell>
  );
}
