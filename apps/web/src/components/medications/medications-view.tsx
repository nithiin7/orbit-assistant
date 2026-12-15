"use client";

import type { MedicationAsNeeded, MedicationSlot, MedicationSummary } from "@orbit/contracts";
import {
  Archive,
  ArchiveRestore,
  Check,
  CircleSlash,
  ClockAlert,
  MoreHorizontal,
  Pencil,
  Pill,
  Plus,
  RefreshCw,
  Trash2,
  Undo2,
} from "lucide-react";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useMedicationDay, useMedicationMutations, useMedications } from "@/hooks/use-medications";
import {
  clockTime,
  formatAmount,
  type MedicationFormValues,
  medicationName,
  newMedicationValues,
  scheduleText,
  SLOT_STATUS_LABELS,
  stockText,
  toCreateMedicationRequest,
  toMedicationFormValues,
  toUpdateMedicationRequest,
} from "@/lib/medications";
import { cn } from "@/utils/common";

import { DayNavigator } from "../fitness/nutrition";
import { Loaded, Section } from "../fitness/shared";
import { MedicationDialog, RefillDialog } from "./medication-dialog";
import { MedicationHistory } from "./medication-history";

type Editing = { kind: "new" } | { kind: "edit"; summary: MedicationSummary } | null;

/** Health's Medications view: the day's doses to tick off, and the medications themselves. */
export function MedicationsView({
  workspaceId,
  today,
  timeZone,
}: {
  workspaceId: string;
  today: string;
  timeZone: string;
}) {
  const [day, setDay] = useState(today);
  const [stopped, setStopped] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [refilling, setRefilling] = useState<MedicationSummary | null>(null);
  const [deleting, setDeleting] = useState<MedicationSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const list = useMedications(workspaceId, stopped);
  const plan = useMedicationDay(workspaceId, day);
  const mutations = useMedicationMutations(workspaceId);

  const fail = (fallback: string) => (reason: unknown) =>
    setError(describeApiError(reason, fallback));
  const names = new Map(
    list.medications.status === "success"
      ? list.medications.data.map((item) => [item.medication.id, item])
      : [],
  );

  async function save(values: MedicationFormValues) {
    if (editing?.kind === "edit") {
      await mutations.update.mutateAsync({
        id: editing.summary.medication.id,
        changes: toUpdateMedicationRequest(values),
      });
    } else {
      await mutations.add.mutateAsync(toCreateMedicationRequest(values));
    }
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <DayNavigator day={day} today={today} onChange={setDay} />
        <Button onClick={() => setEditing({ kind: "new" })}>
          <Plus aria-hidden="true" />
          Add medication
        </Button>
      </div>
      <FormAlert message={error} />

      <Section
        icon={Pill}
        tone="violet"
        title={day === today ? "Today’s doses" : "Doses"}
        description="Tick each dose off as you take it. Missed doses show once the day ends."
      >
        <Loaded resource={plan.day} reload={() => void plan.reload()} fallback={<DosesSkeleton />}>
          {(data) =>
            data.slots.length === 0 && data.as_needed.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {names.size === 0 && !stopped
                  ? "No medications yet. Add one to see its doses here."
                  : "No doses scheduled for this day."}
              </p>
            ) : (
              <div className="space-y-4">
                {data.slots.length > 0 ? (
                  <ul className="divide-y">
                    {data.slots.map((slot) => (
                      <SlotRow
                        key={`${slot.medication_id}-${slot.scheduled_time}`}
                        slot={slot}
                        summary={names.get(slot.medication_id)}
                        onLog={(status) => {
                          setError(null);
                          mutations.logDose
                            .mutateAsync({
                              id: slot.medication_id,
                              body: {
                                status,
                                scheduled_on: slot.scheduled_on,
                                scheduled_time: slot.scheduled_time,
                                taken_at: null,
                                amount_milli: null,
                                note: "",
                              },
                            })
                            .catch(fail("Couldn’t log the dose."));
                        }}
                        onUndo={(doseId) => {
                          setError(null);
                          mutations.undoDose
                            .mutateAsync({ id: slot.medication_id, doseId })
                            .catch(fail("Couldn’t undo the dose."));
                        }}
                      />
                    ))}
                  </ul>
                ) : null}
                {data.as_needed.length > 0 ? (
                  <ul className="divide-y rounded-xl border px-3">
                    {data.as_needed.map((entry) => (
                      <AsNeededRow
                        key={entry.summary.medication.id}
                        entry={entry}
                        canLog={day === today}
                        onLog={() => {
                          setError(null);
                          mutations.logDose
                            .mutateAsync({
                              id: entry.summary.medication.id,
                              body: {
                                status: "taken",
                                scheduled_on: null,
                                scheduled_time: null,
                                taken_at: null,
                                amount_milli: null,
                                note: "",
                              },
                            })
                            .catch(fail("Couldn’t log the dose."));
                        }}
                        onUndo={(doseId) => {
                          setError(null);
                          mutations.undoDose
                            .mutateAsync({ id: entry.summary.medication.id, doseId })
                            .catch(fail("Couldn’t undo the dose."));
                        }}
                      />
                    ))}
                  </ul>
                ) : null}
              </div>
            )
          }
        </Loaded>
      </Section>

      <Section
        icon={Pill}
        tone="slate"
        title={stopped ? "Stopped medications" : "Your medications"}
        action={
          <Button variant="ghost" size="sm" onClick={() => setStopped(!stopped)}>
            {stopped ? "Show current" : "Show stopped"}
          </Button>
        }
      >
        <Loaded
          resource={list.medications}
          reload={() => void list.reload()}
          fallback={<ListSkeleton />}
        >
          {(medications) =>
            medications.length === 0 ? (
              <div className="space-y-3 py-2 text-sm text-muted-foreground">
                <p>
                  {stopped
                    ? "Nothing stopped. Medications you stop keep their history here."
                    : "Add what you take, when, and how many you have. Reminders and refill warnings follow."}
                </p>
                {!stopped ? (
                  <Button variant="soft" onClick={() => setEditing({ kind: "new" })}>
                    <Plus aria-hidden="true" />
                    Add your first medication
                  </Button>
                ) : null}
              </div>
            ) : (
              <ul className="grid gap-3 @3xl:grid-cols-2">
                {medications.map((summary) => (
                  <MedicationCard
                    key={summary.medication.id}
                    summary={summary}
                    onEdit={() => setEditing({ kind: "edit", summary })}
                    onRefill={() => setRefilling(summary)}
                    onStop={(archived) => {
                      setError(null);
                      mutations.update
                        .mutateAsync({ id: summary.medication.id, changes: { archived } })
                        .catch(fail("Couldn’t change the medication."));
                    }}
                    onDelete={() => setDeleting(summary)}
                  />
                ))}
              </ul>
            )
          }
        </Loaded>
      </Section>

      <MedicationHistory workspaceId={workspaceId} today={today} />

      {editing ? (
        <MedicationDialog
          editing={editing.kind === "edit"}
          initial={
            editing.kind === "edit"
              ? toMedicationFormValues(editing.summary.medication)
              : newMedicationValues(today, timeZone)
          }
          onSave={save}
          onClose={() => setEditing(null)}
        />
      ) : null}
      {refilling ? (
        <RefillDialog
          summary={refilling}
          onRefill={async (amountMilli) => {
            await mutations.refill.mutateAsync({ id: refilling.medication.id, amountMilli });
          }}
          onClose={() => setRefilling(null)}
        />
      ) : null}
      {deleting ? (
        <ConfirmDialog
          title={`Delete ${medicationName(deleting.medication)}?`}
          description="Its dose history and reminder go too. To keep the history, stop it instead."
          confirmLabel="Delete"
          destructive
          onClose={(confirmed) => {
            const id = deleting.medication.id;
            setDeleting(null);
            if (confirmed) {
              setError(null);
              mutations.remove.mutateAsync(id).catch(fail("Couldn’t delete the medication."));
            }
          }}
        />
      ) : null}
    </div>
  );
}

const STATUS_STYLES: Record<MedicationSlot["status"], string> = {
  taken: "text-success",
  skipped: "text-muted-foreground",
  due: "text-warning",
  missed: "text-destructive",
  upcoming: "text-muted-foreground",
};

function SlotRow({
  slot,
  summary,
  onLog,
  onUndo,
}: {
  slot: MedicationSlot;
  summary: MedicationSummary | undefined;
  onLog: (status: "taken" | "skipped") => void;
  onUndo: (doseId: string) => void;
}) {
  const medication = summary?.medication;
  const name = medication ? medicationName(medication) : "Medication";
  const time = clockTime(slot.scheduled_time);
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <span className="w-12 text-sm font-semibold tabular-nums">{time}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className="truncate text-xs text-muted-foreground">
          {medication ? formatAmount(medication.dose_milli, medication.unit) : null}
          {medication?.instructions ? `, ${medication.instructions}` : null}
          <span className={cn("ml-2 font-medium", STATUS_STYLES[slot.status])}>
            {SLOT_STATUS_LABELS[slot.status]}
          </span>
        </p>
      </div>
      {slot.dose ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Undo ${name} at ${time}`}
          onClick={() => slot.dose && onUndo(slot.dose.id)}
        >
          <Undo2 aria-hidden="true" />
          Undo
        </Button>
      ) : (
        <div className="flex gap-1.5">
          <Button
            variant="ghost"
            size="sm"
            aria-label={`Skip ${name} at ${time}`}
            onClick={() => onLog("skipped")}
          >
            <CircleSlash aria-hidden="true" />
            Skip
          </Button>
          <Button
            variant={slot.status === "upcoming" ? "soft" : "default"}
            size="sm"
            aria-label={`Took ${name} at ${time}`}
            onClick={() => onLog("taken")}
          >
            <Check aria-hidden="true" />
            Taken
          </Button>
        </div>
      )}
    </li>
  );
}

function AsNeededRow({
  entry,
  canLog,
  onLog,
  onUndo,
}: {
  entry: MedicationAsNeeded;
  canLog: boolean;
  onLog: () => void;
  onUndo: (doseId: string) => void;
}) {
  const { medication } = entry.summary;
  const name = medicationName(medication);
  const count = entry.doses.length;
  const max = medication.max_per_day;
  const atLimit = max !== null && count >= max;
  const last = entry.doses.at(-1);
  return (
    <li className="flex flex-wrap items-center gap-3 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{name}</p>
        <p className={cn("text-xs", atLimit ? "text-warning" : "text-muted-foreground")}>
          As needed: {count} {count === 1 ? "dose" : "doses"}
          {max !== null ? ` of up to ${max}` : ""}
          {last
            ? `, last at ${new Date(last.taken_at).toLocaleTimeString([], { timeStyle: "short" })}`
            : ""}
        </p>
      </div>
      {last ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Undo the last dose of ${name}`}
          onClick={() => onUndo(last.id)}
        >
          <Undo2 aria-hidden="true" />
          Undo
        </Button>
      ) : null}
      {canLog ? (
        <Button variant="soft" size="sm" aria-label={`Log a dose of ${name}`} onClick={onLog}>
          <Plus aria-hidden="true" />
          Log a dose
        </Button>
      ) : null}
    </li>
  );
}

function MedicationCard({
  summary,
  onEdit,
  onRefill,
  onStop,
  onDelete,
}: {
  summary: MedicationSummary;
  onEdit: () => void;
  onRefill: () => void;
  onStop: (archived: boolean) => void;
  onDelete: () => void;
}) {
  const { medication } = summary;
  const stopped = medication.archived_at !== null;
  const stock = stockText(summary);
  const name = medicationName(medication);
  return (
    <li className="flex items-start gap-3 rounded-xl border p-3">
      <div className="min-w-0 flex-1 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-semibold">{name}</p>
          {summary.low_stock && !stopped ? (
            <Badge className="bg-warning/15 text-warning">
              <ClockAlert className="size-3" aria-hidden="true" />
              Refill soon
            </Badge>
          ) : null}
          {!summary.active && !stopped ? <Badge>Not active</Badge> : null}
        </div>
        <p className="text-xs text-muted-foreground">
          {formatAmount(medication.dose_milli, medication.unit)} · {scheduleText(medication)}
        </p>
        {medication.end_on ? (
          <p className="text-xs text-muted-foreground">Until {medication.end_on}</p>
        ) : null}
        {stock ? <p className="text-xs text-muted-foreground">{stock}</p> : null}
      </div>
      <Menu
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        aria-label={`More actions for ${name}`}
        className="size-8"
        items={[
          { id: "edit", label: "Edit", icon: Pencil, onSelect: onEdit },
          { id: "refill", label: "Refill", icon: RefreshCw, onSelect: onRefill },
          stopped
            ? {
                id: "resume",
                label: "Take again",
                icon: ArchiveRestore,
                onSelect: () => onStop(false),
              }
            : {
                id: "stop",
                label: "Stop taking",
                description: "Hides it and stops reminders; history stays.",
                icon: Archive,
                onSelect: () => onStop(true),
              },
          { id: "delete", label: "Delete", icon: Trash2, destructive: true, onSelect: onDelete },
        ]}
      >
        <MoreHorizontal aria-hidden="true" />
      </Menu>
    </li>
  );
}

function DosesSkeleton() {
  return (
    <ul className="divide-y">
      {[0, 1, 2].map((row) => (
        <li key={row} className="flex items-center gap-3 py-2.5">
          <Skeleton className="h-4 w-12" />
          <div className="flex-1 space-y-1">
            <SkeletonText className="w-40 text-sm" />
            <SkeletonText className="w-24 text-xs" />
          </div>
          <Skeleton className="h-8 w-36" />
        </li>
      ))}
    </ul>
  );
}

function ListSkeleton() {
  return (
    <ul className="grid gap-3 @3xl:grid-cols-2">
      {[0, 1].map((card) => (
        <li key={card} className="flex gap-3 rounded-xl border p-3">
          <div className="flex-1 space-y-1">
            <SkeletonText className="w-36 text-sm" />
            <SkeletonText className="w-48 text-xs" />
            <SkeletonText className="w-28 text-xs" />
          </div>
          <Skeleton className="size-8" />
        </li>
      ))}
    </ul>
  );
}
