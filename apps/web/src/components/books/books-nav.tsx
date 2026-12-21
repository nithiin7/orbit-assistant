import type { BookStatus } from "@orbit/contracts";
import {
  BookCheck,
  BookMarked,
  BookOpen,
  CirclePause,
  Highlighter,
  Lightbulb,
  type LucideIcon,
  Sparkles,
} from "lucide-react";
import Link from "next/link";

import { BOOK_VIEWS, booksHref, type BookView, isStatusView } from "@/lib/books";
import { cn } from "@/utils/common";

export const VIEW_ICONS: Record<BookView, LucideIcon> = {
  overview: Sparkles,
  suggestions: Lightbulb,
  want: BookMarked,
  reading: BookOpen,
  read: BookCheck,
  dropped: CirclePause,
  highlights: Highlighter,
};

/**
 * The Books sections with their counts. A sticky side rail when the page is wide; below that, a
 * row of chips that scrolls sideways.
 */
export function BooksNav({
  view,
  counts,
  highlightCount,
}: {
  view: BookView;
  counts: Record<BookStatus, number> | null;
  highlightCount: number | null;
}) {
  return (
    <nav aria-label="Books views" className="min-w-0">
      <ul className="-mx-1 scrollbar-none flex gap-1 overflow-x-auto px-1 @5xl/books:mx-0 @5xl/books:flex-col @5xl/books:overflow-visible @5xl/books:px-0">
        {BOOK_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option.value];
          const selected = view === option.value;
          let count: number | null = null;
          if (isStatusView(option.value) && counts) count = counts[option.value];
          else if (option.value === "highlights") count = highlightCount;
          return (
            <li
              key={option.value}
              // The overview with suggestions, and highlights, sit apart from the status lists.
              className={cn(
                (option.value === "want" || option.value === "highlights") &&
                  "@5xl/books:mt-3 @5xl/books:border-t @5xl/books:pt-3",
              )}
            >
              <Link
                href={booksHref(option.value)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring @5xl/books:w-full @5xl/books:rounded-lg @5xl/books:border-transparent",
                  selected
                    ? "border-transparent bg-brand-subtle text-brand"
                    : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground @5xl/books:bg-transparent",
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                <span className="flex-1 text-left">{option.label}</span>
                {count !== null ? (
                  <span
                    className={cn(
                      "text-xs tabular-nums",
                      selected ? "text-brand" : "text-muted-foreground",
                    )}
                  >
                    {count}
                  </span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
