"use client";

import type { Book, BookHighlight } from "@orbit/contracts";
import { Highlighter, Search } from "lucide-react";
import { useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import type { Resource } from "@/hooks/query-resource";
import { highlightsByBook, matchHighlights } from "@/lib/books";

import { BookCover } from "./book-cover";
import { type HighlightActions, HighlightItem } from "./highlights";

/** Every highlight, grouped by book, with a filter over passages, notes, and titles. */
export function HighlightsView({
  workspaceId,
  books,
  highlights,
  actions,
  onOpen,
  onRetry,
}: {
  workspaceId: string;
  books: readonly Book[];
  highlights: Resource<BookHighlight[]>;
  actions: HighlightActions;
  onOpen: (book: Book) => void;
  onRetry: () => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");

  if (highlights.status === "loading") return <HighlightsSkeleton />;
  if (highlights.status === "error") {
    return (
      <div role="alert" className="space-y-3 rounded-xl border bg-card p-4 text-sm">
        <p>{highlights.message}</p>
        <button
          type="button"
          onClick={onRetry}
          className="rounded-md font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          Try again
        </button>
      </div>
    );
  }
  if (highlights.data.length === 0) {
    return (
      <div className="flex flex-col items-center gap-2 rounded-2xl border border-dashed px-6 py-12 text-center">
        <span className="flex size-10 items-center justify-center rounded-full bg-event-amber/12 text-event-amber">
          <Highlighter aria-hidden="true" className="size-4.5" />
        </span>
        <p className="text-sm font-medium">No highlights yet</p>
        <p className="max-w-sm text-sm text-pretty text-muted-foreground">
          Open a book and add the passages worth keeping. They all gather here.
        </p>
      </div>
    );
  }

  const byId = new Map(books.map((book) => [book.id, book]));
  const titles = new Map(books.map((book) => [book.id, book.title]));
  const shown = matchHighlights(highlights.data, titles, query);
  const groups = highlightsByBook(shown);

  return (
    <div className="space-y-6">
      <div className="relative max-w-sm">
        <Search
          aria-hidden="true"
          className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          type="search"
          aria-label="Filter highlights"
          placeholder="Filter highlights"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          className="pl-9"
        />
      </div>
      {groups.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-8 text-center text-sm text-muted-foreground">
          No highlights match “{query.trim()}”.
        </p>
      ) : (
        groups.map((group) => {
          const book = byId.get(group.bookId);
          if (!book) return null;
          return (
            <section
              key={group.bookId}
              aria-labelledby={`${id}-${group.bookId}`}
              className="grid gap-4 @2xl/view:grid-cols-[4.5rem_minmax(0,1fr)]"
            >
              <button
                type="button"
                onClick={() => onOpen(book)}
                aria-label={`Open ${book.title}`}
                className="hidden self-start rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring @2xl/view:block"
              >
                <BookCover workspaceId={workspaceId} book={book} compact className="rounded-md" />
              </button>
              <div className="min-w-0 space-y-2.5">
                <h3 id={`${id}-${group.bookId}`} className="text-sm font-semibold">
                  <button
                    type="button"
                    onClick={() => onOpen(book)}
                    className="rounded-md text-left outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {book.title}
                  </button>
                  <span className="ml-2 font-normal text-muted-foreground">
                    {group.highlights.length}
                  </span>
                </h3>
                <ul aria-label={`Highlights from ${book.title}`} className="space-y-2">
                  {group.highlights.map((highlight) => (
                    <HighlightItem key={highlight.id} highlight={highlight} actions={actions} />
                  ))}
                </ul>
              </div>
            </section>
          );
        })
      )}
    </div>
  );
}

export function HighlightsSkeleton() {
  return (
    <div className="space-y-6" aria-hidden="true">
      <Skeleton className="h-9 w-full max-w-sm" />
      {[0, 1].map((group) => (
        <div key={group} className="grid gap-4 @2xl/view:grid-cols-[4.5rem_minmax(0,1fr)]">
          <Skeleton className="hidden aspect-[2/3] w-full rounded-md @2xl/view:block" />
          <div className="space-y-2.5">
            <SkeletonText className="w-40 text-sm" />
            <Skeleton className="h-20 w-full rounded-xl" />
            <Skeleton className="h-16 w-full rounded-xl" />
          </div>
        </div>
      ))}
    </div>
  );
}
