"use client";

import type {
  AiRunningCosts,
  AiServicePlan,
  AiServicePlanItem,
  AiVehicleCheck,
} from "@orbit/contracts";
import { CalendarPlus, CircleAlert, CircleCheck, RefreshCw, Sparkles } from "lucide-react";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { processingLabel } from "@/lib/ai";
import { formatMoney } from "@/lib/finance";
import { formatCalendarDate } from "@/utils/dates";

/** The state of a request started from a card or dialog. */
export type AiRequest<T> = {
  status: "idle" | "pending" | "error" | "success";
  data: T | undefined;
  error: Error | null;
  run: () => void;
};

function Provenance({ by }: { by: { provider_name: string; processing: "local" | "cloud" } }) {
  return (
    <p className="text-xs text-muted-foreground">
      By {by.provider_name} ({processingLabel(by.processing)}). Not a mechanic’s advice; check
      before you rely on it.
    </p>
  );
}

function Points({ points }: { points: readonly { tone: "good" | "attention"; text: string }[] }) {
  if (points.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {points.map((point) => (
        <li key={point.text} className="flex items-start gap-2 text-sm">
          {point.tone === "good" ? (
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          ) : (
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          )}
          <span>
            <span className="sr-only">
              {point.tone === "good" ? "Fine: " : "Needs attention: "}
            </span>
            {point.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

function AiCard({
  id,
  title,
  request,
  idle,
  action,
  pendingLabel,
  footer,
  children,
}: {
  id: string;
  title: string;
  request: AiRequest<unknown>;
  idle: string;
  action: string;
  pendingLabel: string;
  /** Extra actions, always shown. */
  footer?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-2xl border border-brand/20 bg-brand-subtle/30 p-5 shadow-elevation-1"
    >
      <div className="flex items-center gap-3">
        <IconChip icon={Sparkles} tone="brand" />
        <h3 id={id} className="flex-1 text-base font-semibold tracking-tight">
          {title}
        </h3>
        {request.status === "success" ? (
          <Button variant="ghost" size="sm" onClick={request.run} aria-label={`${action} again`}>
            <RefreshCw aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {request.status === "pending" ? (
        <div aria-busy="true" aria-label={pendingLabel} className="space-y-2">
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-4/5 text-sm" />
          <Skeleton className="h-8 rounded-lg" />
        </div>
      ) : request.status === "error" ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{describeApiError(request.error, "Couldn’t do that. Try again.")}</p>
          <Button variant="outline" size="sm" onClick={request.run}>
            Try again
          </Button>
        </div>
      ) : request.status === "success" ? (
        children
      ) : (
        <p className="text-sm text-muted-foreground">{idle}</p>
      )}
      <div className="flex flex-wrap gap-2">
        {request.status === "idle" ? (
          <Button variant="soft" size="sm" onClick={request.run}>
            <Sparkles aria-hidden="true" />
            {action}
          </Button>
        ) : null}
        {footer}
      </div>
    </section>
  );
}

/** AI's read of the vehicle: service, papers, mileage, and next steps. */
export function VehicleCheckCard({
  check,
  onPlan,
}: {
  check: AiRequest<AiVehicleCheck>;
  /** Opens the service plan. */
  onPlan: () => void;
}) {
  return (
    <AiCard
      id="vehicle-ai-check"
      title="Vehicle check"
      request={check}
      idle="See how it’s doing from its services, papers, and fill-ups, and what to do next."
      action="Check it"
      pendingLabel="Checking the vehicle"
      footer={
        <Button variant="ghost" size="sm" onClick={onPlan}>
          <CalendarPlus aria-hidden="true" />
          Plan maintenance
        </Button>
      }
    >
      {check.data ? (
        <div className="space-y-3">
          <p className="text-sm">{check.data.summary}</p>
          <Points points={check.data.points} />
          {check.data.next_steps.length > 0 ? (
            <ol className="list-decimal space-y-0.5 pl-5 text-sm">
              {check.data.next_steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          ) : null}
          <Provenance by={check.data} />
        </div>
      ) : null}
    </AiCard>
  );
}

function CostTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl bg-card px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm font-semibold tabular-nums">{value}</dd>
    </div>
  );
}

/** The past year's costs, worked out by Orbit and explained by AI. */
export function RunningCostsCard({ costs }: { costs: AiRequest<AiRunningCosts> }) {
  const data = costs.data;
  return (
    <AiCard
      id="vehicle-ai-costs"
      title="Running costs"
      request={costs}
      idle="What it cost over the past year in fuel, servicing, and papers, and where the money went."
      action="Explain my costs"
      pendingLabel="Adding up the costs"
    >
      {data ? (
        <div className="space-y-3">
          <dl className="grid grid-cols-2 gap-2 @sm:grid-cols-4">
            <CostTile label="Total" value={formatMoney(data.total, data.currency)} />
            <CostTile label="Fuel" value={formatMoney(data.fuel, data.currency)} />
            <CostTile label="Servicing" value={formatMoney(data.service, data.currency)} />
            <CostTile label="Papers" value={formatMoney(data.papers, data.currency)} />
          </dl>
          {data.per_km !== null && data.distance_km !== null ? (
            <p className="text-xs text-muted-foreground">
              {formatMoney(data.per_km, data.currency)} a km over {data.distance_km} km, from{" "}
              {formatCalendarDate(data.start)} to {formatCalendarDate(data.end)}.
            </p>
          ) : null}
          <p className="text-sm">{data.summary}</p>
          <Points points={data.points} />
          <Provenance by={data} />
        </div>
      ) : null}
    </AiCard>
  );
}

function itemKey(item: AiServicePlanItem): string {
  return `${item.due_on}|${item.title}`;
}

/** AI's maintenance plan, all ticked; the ticked items become reminders on their days. */
export function ServicePlanDialog({
  vehicleName,
  plan,
  onAdd,
  onClose,
}: {
  vehicleName: string;
  plan: AiRequest<AiServicePlan>;
  /** Throws to show the API's message in the dialog. */
  onAdd: (items: AiServicePlanItem[]) => Promise<void>;
  onClose: () => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = plan.data?.items ?? [];
  const picked = items.filter((item) => !skipped.has(itemKey(item)));

  function toggle(item: AiServicePlanItem, on: boolean) {
    setSkipped((current) => {
      const next = new Set(current);
      if (on) next.delete(itemKey(item));
      else next.add(itemKey(item));
      return next;
    });
  }

  async function save(close: () => void) {
    if (picked.length === 0) {
      setError("Choose at least one item.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onAdd(picked);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those reminders. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogShell
      title={`Maintenance plan for ${vehicleName}`}
      description="Each item you keep becomes a reminder on its day."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        void save(close);
      }}
      submitLabel={
        picked.length > 0
          ? `Add ${picked.length} ${picked.length === 1 ? "reminder" : "reminders"}`
          : "Add"
      }
    >
      {plan.status === "pending" || plan.status === "idle" ? (
        <div className="space-y-2">
          <span className="sr-only">Planning maintenance…</span>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : plan.status === "error" ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{describeApiError(plan.error, "Couldn’t plan maintenance. Try again.")}</p>
          <Button variant="outline" size="sm" onClick={plan.run}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <fieldset>
            <legend className="sr-only">Plan</legend>
            <ol className="max-h-80 divide-y overflow-y-auto rounded-xl border">
              {items.map((item) => (
                <li key={itemKey(item)}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                    <Checkbox
                      className="mt-0.5"
                      checked={!skipped.has(itemKey(item))}
                      onChange={(event) => toggle(item, event.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{item.title}</span>
                      {item.reason ? (
                        <span className="block text-xs text-muted-foreground">{item.reason}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-right text-xs text-muted-foreground tabular-nums">
                      {formatCalendarDate(item.due_on)}
                      {item.due_km !== null ? (
                        <span className="block">or {item.due_km.toLocaleString()} km</span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ol>
          </fieldset>
          {plan.data ? <Provenance by={plan.data} /> : null}
        </>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
