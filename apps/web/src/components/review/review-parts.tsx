import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { cn } from "@/utils/common";

/** One card of a review step: an icon chip, a heading, and its content. */
export function ReviewCard({
  icon,
  tone,
  title,
  count,
  children,
  className,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  title: string;
  /** Shown beside the heading, such as how many items there are. */
  count?: number;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-label={title}
      className={cn("rounded-2xl border bg-card p-4 shadow-elevation-1 @3xl:p-5", className)}
    >
      <div className="mb-3 flex items-center gap-2.5">
        <IconChip icon={icon} tone={tone} />
        <h3 className="font-semibold">{title}</h3>
        {count !== undefined && count > 0 ? (
          <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground tabular-nums">
            {count}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

/** A dashed box for a card with nothing in it. */
export function EmptyBox({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

/** For a part of the review that couldn't be read. */
export function Unavailable({ what }: { what: string }) {
  return <EmptyBox>Couldn’t load {what} right now.</EmptyBox>;
}

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-wrap items-center gap-3 rounded-2xl border p-5">
      <p className="text-sm text-muted-foreground">{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** "and 3 more" under a list that holds only some of its items. */
export function More({ shown, total }: { shown: number; total: number }) {
  if (total <= shown) return null;
  return <p className="mt-2 text-xs text-muted-foreground">and {total - shown} more</p>;
}
