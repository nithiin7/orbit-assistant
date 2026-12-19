"use client";

import type {
  LogMedicationDoseRequest,
  Medication,
  MedicationAsNeeded,
  MedicationDay,
  MedicationDose,
  MedicationSlot,
  MedicationSlotStatus,
  MedicationSummary,
} from "@orbit/contracts";
import {
  Archive,
  ArchiveRestore,
  BellRing,
  Check,
  CircleAlert,
  CircleCheck,
  CircleSlash,
  Clock,
  ClockAlert,
  FileText,
  type LucideIcon,
  Moon,
  MoreHorizontal,
  Pencil,
  Pill,
  Plus,
  RefreshCw,
  Sun,
  Sunrise,
  Sunset,
  Trash2,
  Undo2,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { ConfirmDialog } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Menu } from "@/components/ui/menu";
import { HeroSkeleton, Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useAiReady, useDraftMedication, useMedicationVisitSummary } from "@/hooks/use-ai";
import { useMedicationDay, useMedicationMutations, useMedications } from "@/hooks/use-medications";
import { useNoteMutations } from "@/hooks/use-notes";
import {
  clockTime,
  DAY_PERIODS,
  type DayPeriod,
  dayPeriod,
  dayTotals,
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
import { markdownToDocument } from "@/lib/note-content";
import { noteHref } from "@/lib/note-links";
import { useToast } from "@/providers/toast";
import { cn } from "@/utils/common";
import { formatCalendarDate } from "@/utils/dates";
import { localParts } from "@/utils/time-zones";

import { DayNavigator } from "../fitness/nutrition";
import { Gauge, Loaded, Section } from "../fitness/shared";
import { LogDoseDialog } from "./log-dose-dialog";
import { MedicationDialog, RefillDialog } from "./medication-dialog";
import { MedicationHistory } from "./medication-history";
import { VisitSummaryDialog } from "./visit-summary-dialog";

type Editing = { kind: "new" } | { kind: "edit"; summary: MedicationSummary } | null;

/**
 * Health's Medications view: how the day is going, its doses by part of the day to tick off,
 * a dose logged at any time (early, late, or extra), and the medications themselves.
 */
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
  const [logging, setLogging] = useState<{ initialId?: string } | null>(null);
  const [summarizing, setSummarizing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const current = useMedications(workspaceId, false);
  const list = useMedications(workspaceId, stopped);
  const plan = useMedicationDay(workspaceId, day);
  const mutations = useMedicationMutations(workspaceId);
  const aiReady = useAiReady("health");
  const draft = useDraftMedication(workspaceId);
  const visit = useMedicationVisitSummary(workspaceId);
  const notes = useNoteMutations(workspaceId);
  const toast = useToast();
  const router = useRouter();

  const fail = (fallback: string) => (reason: unknown) =>
    setError(describeApiError(reason, fallback));
  const active = current.medications.status === "success" ? current.medications.data : [];
  const names = new Map<string, MedicationSummary>();
  for (const resource of [list.medications, current.medications]) {
    if (resource.status !== "success") continue;
    for (const item of resource.data) names.set(item.medication.id, item);
  }
  const canLog = active.length > 0 && plan.day.status === "success";

  function logDose(id: string, body: LogMedicationDoseRequest) {
    setError(null);
    mutations.logDose.mutateAsync({ id, body }).catch(fail("Couldn’t log the dose."));
  }

  function undoDose(id: string, doseId: string) {
    setError(null);
    mutations.undoDose.mutateAsync({ id, doseId }).catch(fail("Couldn’t undo the dose."));
  }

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
        <Button disabled={!canLog} onClick={() => setLogging({})}>
          <Plus aria-hidden="true" />
          Log a dose
        </Button>
      </div>
      <FormAlert message={error} />

      <Loaded
        resource={plan.day}
        reload={() => void plan.reload()}
        fallback={<HeroSkeleton ring className="@3xl:p-6" titleClassName="text-xl @3xl:text-2xl" />}
      >
        {(data) => (
          <DayHero
            data={data}
            day={day}
            today={today}
            names={names}
            lowStock={active.filter((item) => item.low_stock)}
            onRefill={setRefilling}
          />
        )}
      </Loaded>

      <Section
        icon={Pill}
        tone="violet"
        title={day === today ? "Today’s doses" : "Doses"}
        description="Tick doses off as you take them. Took one early, late, or extra? Log it."
      >
        <Loaded resource={plan.day} reload={() => void plan.reload()} fallback={<DosesSkeleton />}>
          {(data) =>
            data.slots.length === 0 &&
            data.as_needed.length === 0 &&
            data.extra_doses.length === 0 ? (
              <EmptyBox icon={Pill}>
                {names.size === 0 && !stopped ? (
                  <>
                    <p>No medications yet. Add one to see its doses here.</p>
                    <Button variant="soft" size="sm" onClick={() => setEditing({ kind: "new" })}>
                      <Plus aria-hidden="true" />
                      Add medication
                    </Button>
                  </>
                ) : (
                  <p>No doses scheduled for this day.</p>
                )}
              </EmptyBox>
            ) : (
              <div className="space-y-5">
                <DoseTimeline
                  data={data}
                  names={names}
                  onLog={(slot, status) =>
                    logDose(slot.medication_id, {
                      status,
                      scheduled_on: slot.scheduled_on,
                      scheduled_time: slot.scheduled_time,
                      taken_at: null,
                      amount_milli: null,
                      note: "",
                    })
                  }
                  onUndo={undoDose}
                />
                {data.as_needed.length > 0 ? (
                  <div className="space-y-2">
                    <PeriodHeading icon={Clock} label="As needed" />
                    <ul className="grid gap-2 @3xl:grid-cols-2">
                      {data.as_needed.map((entry) => (
                        <AsNeededCard
                          key={entry.summary.medication.id}
                          entry={entry}
                          onLog={() => {
                            const id = entry.summary.medication.id;
                            // Today it's taken now; another day asks when.
                            if (day !== today) {
                              setLogging({ initialId: id });
                              return;
                            }
                            logDose(id, {
                              status: "taken",
                              scheduled_on: null,
                              scheduled_time: null,
                              taken_at: null,
                              amount_milli: null,
                              note: "",
                            });
                          }}
                          onUndo={(doseId) => undoDose(entry.summary.medication.id, doseId)}
                        />
                      ))}
                    </ul>
                  </div>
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
          <div className="flex flex-wrap gap-1.5">
            {aiReady && !stopped && active.length > 0 ? (
              <Button variant="ghost" size="sm" onClick={() => setSummarizing(true)}>
                <FileText aria-hidden="true" />
                Visit summary
              </Button>
            ) : null}
            <Button variant="ghost" size="sm" onClick={() => setStopped(!stopped)}>
              {stopped ? "Show current" : "Show stopped"}
            </Button>
            {!stopped ? (
              <Button variant="soft" size="sm" onClick={() => setEditing({ kind: "new" })}>
                <Plus aria-hidden="true" />
                Add medication
              </Button>
            ) : null}
          </div>
        }
      >
        <Loaded
          resource={list.medications}
          reload={() => void list.reload()}
          fallback={<ListSkeleton />}
        >
          {(medications) =>
            medications.length === 0 ? (
              <EmptyBox icon={stopped ? Archive : Pill}>
                <p>
                  {stopped
                    ? "Nothing stopped. Medications you stop keep their history here."
                    : "Add what you take, when, and how many you have. Reminders and refill warnings follow."}
                </p>
                {!stopped ? (
                  <Button variant="soft" size="sm" onClick={() => setEditing({ kind: "new" })}>
                    <Plus aria-hidden="true" />
                    Add your first medication
                  </Button>
                ) : null}
              </EmptyBox>
            ) : (
              <ul className="grid gap-3 @3xl:grid-cols-2">
                {medications.map((summary) => (
                  <MedicationCard
                    key={summary.medication.id}
                    summary={summary}
                    today={today}
                    onLog={() => {
                      setDay(today);
                      setLogging({ initialId: summary.medication.id });
                    }}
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

      {logging && plan.day.status === "success" ? (
        <LogDoseDialog
          day={day}
          plan={plan.day.data}
          medications={active}
          initialId={logging.initialId}
          onLog={async (id, body) => {
            setError(null);
            await mutations.logDose.mutateAsync({ id, body });
          }}
          onClose={() => setLogging(null)}
        />
      ) : null}
      {editing ? (
        <MedicationDialog
          editing={editing.kind === "edit"}
          initial={
            editing.kind === "edit"
              ? toMedicationFormValues(editing.summary.medication)
              : newMedicationValues(today, timeZone)
          }
          onSave={save}
          onDraft={
            aiReady && editing.kind === "new"
              ? (text) => draft.mutateAsync({ text, today })
              : undefined
          }
          onClose={() => setEditing(null)}
        />
      ) : null}
      {summarizing ? (
        <VisitSummaryDialog
          onWrite={(body) => visit.mutateAsync(body)}
          onSave={async (summary) => {
            const note = await notes.create.mutateAsync({
              title: summary.title,
              content: markdownToDocument(summary.markdown),
              note_type: "note",
            });
            toast.show({
              message: "Saved to Notes.",
              action: { label: "Open", onAction: () => router.push(noteHref(note.id)) },
            });
          }}
          onClose={() => setSummarizing(false)}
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

// The day at a glance

function longDay(day: string): string {
  return new Intl.DateTimeFormat(undefined, {
    weekday: "long",
    month: "long",
    day: "numeric",
    // The calendar day itself, whatever the viewer's time zone.
    timeZone: "UTC",
  }).format(new Date(`${day}T00:00:00Z`));
}

function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}

function DayHero({
  data,
  day,
  today,
  names,
  lowStock,
  onRefill,
}: {
  data: MedicationDay;
  day: string;
  today: string;
  names: ReadonlyMap<string, MedicationSummary>;
  lowStock: readonly MedicationSummary[];
  onRefill: (summary: MedicationSummary) => void;
}) {
  const totals = dayTotals(data);
  const done = totals.scheduled > 0 && totals.open === 0 && totals.missed === 0;
  const allTaken = totals.scheduled > 0 && totals.taken === totals.scheduled;
  const next = totals.next;
  const nextName = next ? names.get(next.medication_id)?.medication : undefined;

  let headline: string;
  if (totals.scheduled === 0) {
    headline = totals.extra > 0 ? `${plural(totals.extra, "dose")} logged` : "Nothing scheduled";
  } else if (allTaken) {
    headline = "Every dose taken";
  } else if (next && day === today) {
    headline = `Next: ${nextName ? medicationName(nextName) : "a dose"} at ${clockTime(next.scheduled_time)}`;
  } else if (done) {
    headline = "All doses logged";
  } else {
    headline = `${totals.taken} of ${totals.scheduled} taken`;
  }
  const details = [
    totals.scheduled > 0 ? `${totals.taken} of ${totals.scheduled} taken` : null,
    totals.skipped > 0 ? `${totals.skipped} skipped` : null,
    totals.missed > 0 ? `${totals.missed} missed` : null,
    totals.extra > 0 ? `${totals.extra} extra or as needed` : null,
  ].filter((item) => item !== null);

  return (
    <section
      aria-labelledby="medications-day"
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-linear-to-br via-card to-card p-5 shadow-elevation-1 transition-colors duration-300 @3xl:p-6",
        allTaken ? "border-success/40 from-success/15" : "from-brand-subtle/80",
      )}
    >
      <Pill
        aria-hidden="true"
        className="pointer-events-none absolute -top-6 -right-6 size-40 -rotate-12 text-brand opacity-[0.06]"
      />
      <div className="relative flex flex-wrap items-center gap-5">
        <Gauge
          label="Doses taken"
          fraction={totals.scheduled === 0 ? null : totals.taken / totals.scheduled}
          tone={allTaken ? "success" : "violet"}
          valueText={`${totals.taken} of ${totals.scheduled} taken`}
          icon={Pill}
        />
        <div className="min-w-0 flex-1 space-y-1.5">
          <p
            className={cn(
              "text-xs font-medium tracking-wide uppercase",
              allTaken ? "text-success" : "text-brand",
            )}
          >
            {day === today ? `Today · ${longDay(day)}` : longDay(day)}
          </p>
          <h2
            id="medications-day"
            className="flex items-center gap-2 text-xl font-semibold tracking-tight @3xl:text-2xl"
          >
            {allTaken ? (
              <CircleCheck
                aria-hidden="true"
                className="size-5 shrink-0 animate-check-pop text-success"
              />
            ) : null}
            <span className="min-w-0 truncate">{headline}</span>
          </h2>
          <p className="text-sm text-muted-foreground tabular-nums">
            {details.length > 0 ? details.join(" · ") : "Nothing logged yet."}
          </p>
          {lowStock.length > 0 ? (
            <ul aria-label="Running low" className="flex flex-wrap gap-2 pt-1">
              {lowStock.map((summary) => {
                const name = medicationName(summary.medication);
                return (
                  <li key={summary.medication.id}>
                    <button
                      type="button"
                      onClick={() => onRefill(summary)}
                      className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning/12 px-2.5 py-1 text-xs font-medium text-warning transition-colors outline-none hover:bg-warning/20 focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      <ClockAlert aria-hidden="true" className="size-3.5" />
                      Low on {name} · Refill
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}
        </div>
      </div>
    </section>
  );
}

// The day's doses

type TimelineItem =
  | { kind: "slot"; at: string; slot: MedicationSlot }
  | { kind: "extra"; at: string; dose: MedicationDose };

const PERIOD_ICONS: Record<DayPeriod, LucideIcon> = {
  morning: Sunrise,
  afternoon: Sun,
  evening: Sunset,
  night: Moon,
};

/** A logged dose's time on its medication's clock. */
function takenTime(dose: MedicationDose, medication: Medication | undefined): string {
  const zone = medication?.timezone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return localParts(new Date(dose.taken_at), zone).time;
}

function DoseTimeline({
  data,
  names,
  onLog,
  onUndo,
}: {
  data: MedicationDay;
  names: ReadonlyMap<string, MedicationSummary>;
  onLog: (slot: MedicationSlot, status: "taken" | "skipped") => void;
  onUndo: (medicationId: string, doseId: string) => void;
}) {
  const items: TimelineItem[] = [
    ...data.slots.map((slot) => ({
      kind: "slot" as const,
      at: clockTime(slot.scheduled_time),
      slot,
    })),
    ...data.extra_doses.map((dose) => ({
      kind: "extra" as const,
      at: takenTime(dose, names.get(dose.medication_id)?.medication),
      dose,
    })),
  ].sort((a, b) => a.at.localeCompare(b.at));
  if (items.length === 0) return null;

  return (
    <div className="space-y-4">
      {DAY_PERIODS.map((period) => {
        const group = items.filter((item) => dayPeriod(item.at) === period.id);
        if (group.length === 0) return null;
        const slots = group.flatMap((item) => (item.kind === "slot" ? [item.slot] : []));
        const taken = slots.filter((slot) => slot.status === "taken").length;
        return (
          <div key={period.id} className="space-y-2">
            <PeriodHeading
              icon={PERIOD_ICONS[period.id]}
              label={period.label}
              count={slots.length > 0 ? `${taken} of ${slots.length} taken` : undefined}
            />
            <ul className="space-y-1.5">
              {group.map((item) =>
                item.kind === "slot" ? (
                  <SlotRow
                    key={`${item.slot.medication_id}-${item.slot.scheduled_time}`}
                    slot={item.slot}
                    summary={names.get(item.slot.medication_id)}
                    onLog={(status) => onLog(item.slot, status)}
                    onUndo={(doseId) => onUndo(item.slot.medication_id, doseId)}
                  />
                ) : (
                  <ExtraRow
                    key={item.dose.id}
                    dose={item.dose}
                    at={item.at}
                    summary={names.get(item.dose.medication_id)}
                    onUndo={() => onUndo(item.dose.medication_id, item.dose.id)}
                  />
                ),
              )}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function PeriodHeading({
  icon: Icon,
  label,
  count,
}: {
  icon: LucideIcon;
  label: string;
  count?: string;
}) {
  return (
    <div className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
      <Icon aria-hidden="true" className="size-3.5" />
      <h3 className="tracking-wide uppercase">{label}</h3>
      <span aria-hidden="true" className="h-px flex-1 bg-border" />
      {count ? <span className="tabular-nums">{count}</span> : null}
    </div>
  );
}

const SLOT_LOOKS: Record<
  MedicationSlotStatus,
  { icon: LucideIcon; row: string; dot: string; badge: string }
> = {
  taken: {
    icon: Check,
    row: "border-success/25 bg-success/5",
    dot: "bg-success text-white",
    badge: "bg-success/12 text-success",
  },
  skipped: {
    icon: CircleSlash,
    row: "bg-muted/40",
    dot: "bg-muted text-muted-foreground",
    badge: "bg-muted text-muted-foreground",
  },
  due: {
    icon: BellRing,
    row: "border-warning/40 bg-warning/5",
    dot: "bg-warning/15 text-warning",
    badge: "bg-warning/15 text-warning",
  },
  missed: {
    icon: CircleAlert,
    row: "border-destructive/25 bg-destructive/5",
    dot: "bg-destructive/10 text-destructive",
    badge: "bg-destructive/10 text-destructive",
  },
  upcoming: {
    icon: Clock,
    row: "bg-card",
    dot: "bg-muted text-muted-foreground",
    badge: "bg-muted text-muted-foreground",
  },
};

function doseDetail(medication: Medication | undefined, amountMilli?: number): string {
  if (!medication) return "";
  const amount = formatAmount(amountMilli ?? medication.dose_milli, medication.unit);
  return medication.instructions ? `${amount} · ${medication.instructions}` : amount;
}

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
  const look = SLOT_LOOKS[slot.status];
  const Icon = look.icon;
  const dose = slot.dose;
  const takenAt = dose?.status === "taken" ? takenTime(dose, medication) : null;
  return (
    <li
      className={cn(
        "flex flex-wrap items-center gap-3 rounded-xl border px-3 py-2.5 transition-colors duration-200",
        look.row,
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "grid size-9 shrink-0 place-items-center rounded-full transition-colors",
          look.dot,
        )}
      >
        <Icon className={cn("size-4", slot.status === "taken" && "animate-check-pop")} />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <p
            className={cn(
              "truncate text-sm font-medium",
              slot.status === "skipped" && "text-muted-foreground",
            )}
          >
            {name}
          </p>
          <Badge className={cn("shrink-0", look.badge)}>{SLOT_STATUS_LABELS[slot.status]}</Badge>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {doseDetail(medication, dose?.amount_milli)}
          {takenAt && takenAt !== time ? ` · taken at ${takenAt}` : null}
        </p>
      </div>
      <span className="text-sm font-semibold tabular-nums">{time}</span>
      {dose ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Undo ${name} at ${time}`}
          onClick={() => onUndo(dose.id)}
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
            {slot.status === "upcoming" ? "Take early" : "Taken"}
          </Button>
        </div>
      )}
    </li>
  );
}

function ExtraRow({
  dose,
  at,
  summary,
  onUndo,
}: {
  dose: MedicationDose;
  at: string;
  summary: MedicationSummary | undefined;
  onUndo: () => void;
}) {
  const medication = summary?.medication;
  const name = medication ? medicationName(medication) : "Medication";
  return (
    <li className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed border-brand/30 bg-brand-subtle/30 px-3 py-2.5">
      <span
        aria-hidden="true"
        className="grid size-9 shrink-0 place-items-center rounded-full bg-brand-subtle text-brand"
      >
        <Plus className="size-4" />
      </span>
      <div className="min-w-0 flex-1 space-y-0.5">
        <div className="flex min-w-0 items-center gap-2">
          <p className="truncate text-sm font-medium">{name}</p>
          <Badge variant="brand" className="shrink-0">
            Extra
          </Badge>
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {doseDetail(medication, dose.amount_milli)}
          {dose.note ? ` · ${dose.note}` : null}
        </p>
      </div>
      <span className="text-sm font-semibold tabular-nums">{at}</span>
      <Button
        variant="ghost"
        size="sm"
        aria-label={`Undo the extra ${name} at ${at}`}
        onClick={onUndo}
      >
        <Undo2 aria-hidden="true" />
        Undo
      </Button>
    </li>
  );
}

function AsNeededCard({
  entry,
  onLog,
  onUndo,
}: {
  entry: MedicationAsNeeded;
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
    <li className="space-y-2.5 rounded-xl border bg-card p-3">
      <div className="flex items-start gap-3">
        <IconChip icon={Pill} tone={atLimit ? "warning" : "teal"} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="truncate text-sm font-medium">{name}</p>
          <p className={cn("text-xs", atLimit ? "text-warning" : "text-muted-foreground")}>
            As needed: {count} {count === 1 ? "dose" : "doses"}
            {max !== null ? ` of up to ${max}` : ""}
            {last ? `, last at ${takenTime(last, medication)}` : ""}
          </p>
        </div>
      </div>
      {max !== null ? (
        <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className={cn(
              "h-full rounded-full transition-[width] duration-300",
              atLimit ? "bg-warning" : "bg-event-teal",
            )}
            style={{ width: `${Math.min(100, (count / max) * 100)}%` }}
          />
        </div>
      ) : null}
      <div className="flex justify-end gap-1.5">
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
        <Button variant="soft" size="sm" aria-label={`Log a dose of ${name}`} onClick={onLog}>
          <Plus aria-hidden="true" />
          Log a dose
        </Button>
      </div>
    </li>
  );
}

// Medications

function nextDoseText(summary: MedicationSummary, today: string): string | null {
  if (!summary.next_dose_at) return null;
  const { date, time } = localParts(new Date(summary.next_dose_at), summary.medication.timezone);
  return date === today
    ? `Next dose today at ${time}`
    : `Next dose ${formatCalendarDate(date)} at ${time}`;
}

function MedicationCard({
  summary,
  today,
  onLog,
  onEdit,
  onRefill,
  onStop,
  onDelete,
}: {
  summary: MedicationSummary;
  today: string;
  onLog: () => void;
  onEdit: () => void;
  onRefill: () => void;
  onStop: (archived: boolean) => void;
  onDelete: () => void;
}) {
  const { medication } = summary;
  const stopped = medication.archived_at !== null;
  const stock = stockText(summary);
  const name = medicationName(medication);
  const low = summary.low_stock && !stopped;
  const next = stopped ? null : nextDoseText(summary, today);
  // A full bar is a month's supply, or twice the refill warning if that's longer.
  const fullDays = Math.max(30, medication.refill_days * 2);
  const stockFraction =
    summary.days_left === null ? null : Math.min(1, summary.days_left / fullDays);
  return (
    <li
      className={cn(
        "flex flex-col gap-3 rounded-2xl border bg-card p-4 transition-shadow hover:shadow-elevation-1",
        low && "border-warning/40",
        stopped && "bg-muted/30",
      )}
    >
      <div className="flex items-start gap-3">
        <IconChip icon={Pill} tone={stopped ? "slate" : low ? "warning" : "violet"} />
        <div className="min-w-0 flex-1 space-y-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="truncate text-sm font-semibold">{name}</p>
            {low ? (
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
            <p className="text-xs text-muted-foreground">
              Until {formatCalendarDate(medication.end_on)}
            </p>
          ) : null}
        </div>
        <Menu
          variant="ghost"
          size="icon"
          chevron={false}
          align="end"
          aria-label={`More actions for ${name}`}
          className="size-8"
          items={[
            ...(stopped
              ? []
              : [{ id: "log", label: "Log a dose", icon: Plus, onSelect: onLog } as const]),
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
      </div>

      {stock ? (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between gap-2 text-xs">
            <span className={low ? "font-medium text-warning" : "text-muted-foreground"}>
              {stock}
            </span>
            {low ? (
              <Button
                variant="soft"
                size="sm"
                className="h-7"
                aria-label={`Refill ${name}`}
                onClick={onRefill}
              >
                <RefreshCw aria-hidden="true" />
                Refill
              </Button>
            ) : null}
          </div>
          {stockFraction !== null ? (
            <div aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div
                className={cn(
                  "h-full rounded-full transition-[width] duration-300",
                  low ? "bg-warning" : "bg-event-violet",
                )}
                style={{ width: `${Math.max(4, stockFraction * 100)}%` }}
              />
            </div>
          ) : null}
        </div>
      ) : null}

      {next ? (
        <p className="flex items-center gap-1.5 border-t pt-2.5 text-xs text-muted-foreground">
          <Clock aria-hidden="true" className="size-3.5" />
          {next}
        </p>
      ) : null}
    </li>
  );
}

function EmptyBox({ icon: Icon, children }: { icon: LucideIcon; children: ReactNode }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
      <span className="grid size-10 place-items-center rounded-full bg-muted">
        <Icon aria-hidden="true" className="size-5" />
      </span>
      {children}
    </div>
  );
}

// Loading

function DosesSkeleton() {
  return (
    <div className="space-y-4">
      {[2, 1].map((rows, group) => (
        <div key={group} className="space-y-2">
          <div className="flex items-center gap-2">
            <SkeletonText className="w-20 text-xs" />
            <span className="h-px flex-1 bg-border" />
          </div>
          <ul className="space-y-1.5">
            {Array.from({ length: rows }, (_, row) => (
              <li key={row} className="flex items-center gap-3 rounded-xl border px-3 py-2.5">
                <Skeleton className="size-9 rounded-full" />
                <div className="flex-1 space-y-1">
                  <SkeletonText className="w-40 text-sm" />
                  <SkeletonText className="w-24 text-xs" />
                </div>
                <Skeleton className="h-4 w-10" />
                <Skeleton className="h-8 w-36" />
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

function ListSkeleton() {
  return (
    <ul className="grid gap-3 @3xl:grid-cols-2">
      {[0, 1].map((card) => (
        <li key={card} className="flex flex-col gap-3 rounded-2xl border p-4">
          <div className="flex gap-3">
            <Skeleton className="size-8 rounded-xl" />
            <div className="flex-1 space-y-1">
              <SkeletonText className="w-36 text-sm" />
              <SkeletonText className="w-48 text-xs" />
            </div>
            <Skeleton className="size-8" />
          </div>
          <Skeleton className="h-1.5 w-full rounded-full" />
        </li>
      ))}
    </ul>
  );
}
