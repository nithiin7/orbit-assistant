import type { TripDestination } from "@orbit/contracts";
import { ChevronRight } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";

import { CountryFlag } from "@/components/places/country-flag";
import { Button } from "@/components/ui/button";
import type { TripTone } from "@/lib/trips";
import { cn } from "@/utils/common";
import { revealWhenVisible } from "@/utils/reveal";

/** Cover washes and accents per trip colour. Written out in full so Tailwind sees them. */
export const TONE_STYLES: Record<TripTone, { cover: string; accent: string; solid: string }> = {
  blue: {
    cover: "from-event-blue/25 via-event-blue/8 to-card",
    accent: "text-event-blue",
    solid: "bg-event-blue",
  },
  teal: {
    cover: "from-event-teal/25 via-event-teal/8 to-card",
    accent: "text-event-teal",
    solid: "bg-event-teal",
  },
  violet: {
    cover: "from-event-violet/25 via-event-violet/8 to-card",
    accent: "text-event-violet",
    solid: "bg-event-violet",
  },
  amber: {
    cover: "from-event-amber/25 via-event-amber/8 to-card",
    accent: "text-event-amber",
    solid: "bg-event-amber",
  },
  rose: {
    cover: "from-event-rose/25 via-event-rose/8 to-card",
    accent: "text-event-rose",
    solid: "bg-event-rose",
  },
  green: {
    cover: "from-event-green/25 via-event-green/8 to-card",
    accent: "text-event-green",
    solid: "bg-event-green",
  },
  orange: {
    cover: "from-event-orange/25 via-event-orange/8 to-card",
    accent: "text-event-orange",
    solid: "bg-event-orange",
  },
};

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

/** A share (0–1) as a ring that sweeps in unless motion is reduced, with content inside. */
export function ProgressRing({
  value,
  label,
  done = false,
  size = "md",
  children,
}: {
  value: number;
  label: string;
  done?: boolean;
  size?: "sm" | "md" | "lg";
  children?: ReactNode;
}) {
  const percent = Math.round(Math.max(0, Math.min(1, value)) * 100);
  const offset = 100 - percent;
  const style: CSSProperties & { "--ring-offset": number } = {
    "--ring-offset": offset,
    strokeDashoffset: offset,
  };
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      className={cn(
        "relative shrink-0",
        size === "sm" && "size-14",
        size === "md" && "size-20",
        size === "lg" && "size-28",
      )}
    >
      <svg
        ref={revealWhenVisible}
        viewBox="0 0 100 100"
        aria-hidden="true"
        className={cn("size-full", done ? "text-success" : "text-brand")}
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
        className="absolute inset-0 flex flex-col items-center justify-center text-center"
      >
        {children}
      </div>
    </div>
  );
}

/** A slim labelled bar for a count out of a total. */
export function Meter({
  label,
  value,
  total,
  text,
}: {
  label: string;
  value: number;
  total: number;
  /** What the count reads as, such as "3 of 5 days". */
  text: string;
}) {
  const share = total === 0 ? 0 : Math.min(1, value / total);
  const done = total > 0 && value >= total;
  return (
    <div className="min-w-0 space-y-1.5">
      <div className="flex items-baseline justify-between gap-2 text-xs">
        <span className="font-medium text-muted-foreground">{label}</span>
        <span className="truncate tabular-nums">{text}</span>
      </div>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={Math.min(value, total)}
        aria-valuetext={text}
        className="h-1.5 overflow-hidden rounded-full bg-foreground/8"
      >
        <div
          className={cn(
            "h-full rounded-full transition-[width] duration-500 ease-out",
            done ? "bg-success" : "bg-brand",
          )}
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

/** The route as flags and names joined by arrows: "🇯🇵 Tokyo › 🇯🇵 Kyoto". */
export function RouteStrip({
  destinations,
  className,
  max = 5,
}: {
  destinations: readonly TripDestination[];
  className?: string;
  max?: number;
}) {
  if (destinations.length === 0) return null;
  const shown = destinations.slice(0, max);
  const more = destinations.length - shown.length;
  return (
    <ol
      aria-label="Route"
      className={cn("flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-sm", className)}
    >
      {shown.map((destination, index) => (
        <li key={destination.id} className="flex min-w-0 items-center gap-1.5">
          {index > 0 ? (
            <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
          ) : null}
          <CountryFlag code={destination.country_code} size="sm" />
          <span className="truncate font-medium">{destination.name}</span>
        </li>
      ))}
      {more > 0 ? <li className="text-muted-foreground">+{more} more</li> : null}
    </ol>
  );
}
