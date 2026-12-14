import type { CurrentVehiclePaper, VehiclePaperStatus } from "@orbit/contracts";
import { AlertTriangle, CheckCircle2, CircleSlash, Clock } from "lucide-react";
import type { CSSProperties } from "react";

import { Button } from "@/components/ui/button";
import { daysLeftText, formatPlate, paperShortName } from "@/lib/garage";
import { cn } from "@/utils/common";
import { revealWhenVisible } from "@/utils/reveal";

/** A number plate, white with a dark border like the real thing. */
export function PlateBadge({ plate, className }: { plate: string; className?: string }) {
  if (!plate) return null;
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-md border-2 border-foreground/80 bg-white px-2 py-0.5 font-mono text-xs font-semibold tracking-wider text-neutral-900 shadow-elevation-1",
        className,
      )}
    >
      <span className="sr-only">Registration </span>
      {formatPlate(plate)}
    </span>
  );
}

const STATUS_STYLES: Record<VehiclePaperStatus, string> = {
  valid: "bg-success/10 text-success",
  none: "bg-success/10 text-success",
  expiring: "bg-warning/15 text-warning",
  expired: "bg-destructive/10 text-destructive",
};

const STATUS_ICONS = {
  valid: CheckCircle2,
  none: CheckCircle2,
  expiring: Clock,
  expired: AlertTriangle,
} as const;

/** One current paper: its short name and how long it has left, coloured by status. */
export function PaperChip({ current }: { current: CurrentVehiclePaper }) {
  const Icon = STATUS_ICONS[current.status];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium",
        STATUS_STYLES[current.status],
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden="true" />
      <span className="truncate">
        {paperShortName(current.paper)}
        <span className="font-normal opacity-80"> · {daysLeftText(current.days_left)}</span>
      </span>
    </span>
  );
}

/** An essential paper the vehicle has none of yet. */
export function MissingPaperChip({ name }: { name: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full border border-dashed px-2.5 py-1 text-xs text-muted-foreground">
      <CircleSlash className="size-3.5 shrink-0" aria-hidden="true" />
      {name} · not added
    </span>
  );
}

/** How many of the vehicle's papers are in order, as a ring that sweeps in. */
export function PapersRing({
  ready,
  total,
  size = "md",
}: {
  ready: number;
  total: number;
  size?: "sm" | "md";
}) {
  const percent = total === 0 ? 0 : Math.round((ready / total) * 100);
  const offset = 100 - percent;
  const style: CSSProperties & { "--ring-offset": number } = {
    "--ring-offset": offset,
    strokeDashoffset: offset,
  };
  const allGood = total > 0 && ready === total;
  return (
    <div
      role="progressbar"
      aria-label="Papers in order"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn("relative shrink-0", size === "sm" ? "size-14" : "size-24")}
    >
      <svg
        ref={revealWhenVisible}
        viewBox="0 0 100 100"
        aria-hidden="true"
        className={cn("size-full", allGood ? "text-success" : "text-warning")}
      >
        <circle
          cx="50"
          cy="50"
          r="42"
          fill="none"
          strokeWidth="9"
          stroke="currentColor"
          className="opacity-15"
        />
        {percent > 0 ? (
          <circle
            cx="50"
            cy="50"
            r="42"
            fill="none"
            strokeWidth="9"
            stroke="currentColor"
            strokeLinecap="round"
            pathLength={100}
            strokeDasharray="100"
            transform="rotate(-90 50 50)"
            style={style}
            className="progress-arc"
          />
        ) : null}
      </svg>
      <div
        aria-hidden="true"
        className="absolute inset-0 flex flex-col items-center justify-center"
      >
        <span
          className={cn(
            "leading-none font-semibold tabular-nums",
            size === "sm" ? "text-sm" : "text-lg",
          )}
        >
          {ready}/{total}
        </span>
        {size === "md" ? (
          <span className="mt-0.5 text-[0.6875rem] text-muted-foreground">papers</span>
        ) : null}
      </div>
    </div>
  );
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="space-y-3 rounded-2xl border bg-card p-5 text-sm shadow-elevation-1"
    >
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}
