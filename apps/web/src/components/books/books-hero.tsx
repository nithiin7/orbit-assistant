import type { Book, BookStatus } from "@orbit/contracts";
import { BookOpen } from "lucide-react";
import Link from "next/link";

import { booksHref, countByStatus, finishedIn, STATUS_LABELS } from "@/lib/books";
import { cn } from "@/utils/common";

import { VIEW_ICONS } from "./books-nav";

/** Colours for Books. Classes are written out in full so Tailwind sees them. */
const TONES = {
  amber: "bg-event-amber/12 text-event-amber",
  brand: "bg-brand-subtle text-brand",
  green: "bg-event-green/12 text-event-green",
} as const;

const TILES: readonly { status: BookStatus; tone: keyof typeof TONES }[] = [
  { status: "reading", tone: "amber" },
  { status: "want", tone: "brand" },
  { status: "read", tone: "green" },
];

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

/** What the shelf holds right now, in a few words. */
function headline(counts: Record<BookStatus, number>): string {
  if (counts.reading > 0) return `${plural(counts.reading, "book")} on the go`;
  if (counts.want > 0) return `${plural(counts.want, "book")} waiting on your shelf`;
  if (counts.read > 0) return "All caught up. Time to pick the next one";
  return "Your reading list is ready";
}

/** The reading list at a glance, with a way into each list. */
export function BooksHero({ books, now = new Date() }: { books: readonly Book[]; now?: Date }) {
  const counts = countByStatus(books);
  const thisYear = finishedIn(books, now.getFullYear());
  return (
    <section
      aria-labelledby="books-hero-heading"
      className="relative overflow-hidden rounded-2xl border bg-linear-to-br from-event-amber/15 via-card to-card p-5 shadow-elevation-1 @3xl/view:p-6"
    >
      <BookOpen
        aria-hidden="true"
        className="pointer-events-none absolute -top-6 -right-6 size-40 -rotate-12 text-event-amber opacity-[0.08]"
      />
      <div className="relative space-y-5">
        <div className="space-y-1">
          <p className="text-xs font-medium tracking-wide text-event-amber uppercase">
            Your reading
          </p>
          <h3
            id="books-hero-heading"
            className="text-xl font-semibold tracking-tight @3xl/view:text-2xl"
          >
            {headline(counts)}
          </h3>
          <p className="text-sm text-muted-foreground">
            {plural(thisYear, "book")} finished in {now.getFullYear()}
            {counts.dropped > 0 ? ` · ${counts.dropped} dropped` : ""}
          </p>
        </div>
        <ul aria-label="Your lists" className="grid grid-cols-3 gap-3">
          {TILES.map(({ status, tone }) => {
            const Icon = VIEW_ICONS[status];
            return (
              <li key={status}>
                <Link
                  href={booksHref(status)}
                  className="relative flex min-w-0 flex-col gap-1 rounded-xl border bg-card/80 p-4 backdrop-blur-sm transition-[border-color,translate] duration-150 outline-none hover:-translate-y-0.5 hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
                >
                  <span
                    aria-hidden="true"
                    className={cn(
                      "absolute top-3.5 right-3.5 hidden size-8 items-center justify-center rounded-lg @xl/view:flex",
                      TONES[tone],
                    )}
                  >
                    <Icon className="size-4" />
                  </span>
                  <span className="truncate text-xs text-muted-foreground @xl/view:pr-10">
                    {STATUS_LABELS[status]}
                  </span>
                  <span className="text-2xl leading-tight font-semibold tabular-nums">
                    {counts[status]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
