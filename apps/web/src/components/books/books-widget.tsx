"use client";

import type { Book } from "@orbit/contracts";
import { ArrowRight, BookOpen, Plus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { WIDGET_CARD_CLASS } from "@/components/dashboard/widget-card";
import { FormAlert } from "@/components/form-field";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useBookMutations, useBooks } from "@/hooks/use-books";
import { useActiveWorkspaceId } from "@/hooks/use-calendar";
import { bookHref, booksHref, booksIn, metaLine, nudgedProgress, progressLabel } from "@/lib/books";
import { cn } from "@/utils/common";

import { BookCover } from "./book-cover";

const SHOWN = 3;

/** The dashboard's books: what's being read, with one tap to log ten more pages (or percent),
 * and what's next on the list. */
export function BooksWidget() {
  const workspaceId = useActiveWorkspaceId();
  return (
    <section aria-labelledby="books-widget-heading" className="h-full">
      <Card className={cn("h-full", WIDGET_CARD_CLASS)}>
        <div className="flex items-center justify-between gap-3 px-5 pt-4">
          <h2
            id="books-widget-heading"
            className="flex items-center gap-2.5 text-base font-semibold"
          >
            <IconChip icon={BookOpen} tone="amber" />
            Books
          </h2>
          <Link href="/books" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Open books
            <ArrowRight aria-hidden="true" />
          </Link>
        </div>
        {workspaceId === null ? (
          <WidgetSkeleton />
        ) : (
          <WidgetBody key={workspaceId} workspaceId={workspaceId} />
        )}
      </Card>
    </section>
  );
}

function WidgetBody({ workspaceId }: { workspaceId: string }) {
  const { books, reload } = useBooks(workspaceId);
  const { update } = useBookMutations(workspaceId);
  const [error, setError] = useState<string | null>(null);

  if (books.status === "loading") return <WidgetSkeleton />;
  if (books.status === "error") {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-3 p-5">
        <p className="text-sm text-muted-foreground">{books.message}</p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  }

  const reading = booksIn(books.data, "reading").slice(0, SHOWN);
  const next = booksIn(books.data, "want")[0] ?? null;

  if (reading.length === 0 && next === null) {
    return (
      <div className="flex flex-col items-start gap-3 p-5">
        <p className="text-sm text-muted-foreground">
          Nothing on your list. Save the next book you want to read.
        </p>
        <Link href="/books" className={buttonVariants({ variant: "soft", size: "sm" })}>
          <Plus aria-hidden="true" />
          Add a book
        </Link>
      </div>
    );
  }

  async function nudge(book: Book) {
    setError(null);
    try {
      await update.mutateAsync({ book, changes: { progress: nudgedProgress(book) } });
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t log your progress. Try again."));
    }
  }

  return (
    <div className="space-y-4 p-5">
      {reading.length > 0 ? (
        <ul aria-label="Reading" className="space-y-2.5">
          {reading.map((book) => {
            const done = book.progress_fraction >= 1;
            const step = "page" in nudgedProgress(book) ? "10 pages" : "10%";
            return (
              <li key={book.id} className="flex items-center gap-3">
                <BookCover
                  workspaceId={workspaceId}
                  book={book}
                  compact
                  className="w-9 shrink-0 rounded-md"
                />
                <Link
                  href={bookHref(book.id)}
                  className="min-w-0 flex-1 rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <p className="truncate text-sm font-medium">{book.title}</p>
                  <p className="truncate text-xs text-muted-foreground">
                    {progressLabel(book) ?? (metaLine(book) || "Not started yet")}
                  </p>
                </Link>
                {done ? null : (
                  <Button
                    size="sm"
                    variant="soft"
                    disabled={update.isPending}
                    onClick={() => void nudge(book)}
                    aria-label={`Read ${step} more of ${book.title}`}
                  >
                    <Plus aria-hidden="true" />
                    {step}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
      {next ? (
        <Link
          href={booksHref("want")}
          className="flex items-center gap-3 rounded-lg border border-dashed px-3 py-2 outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="text-xs font-medium tracking-wide text-brand uppercase">Up next</span>
          <span className="min-w-0 flex-1 truncate text-sm">{next.title}</span>
          <ArrowRight aria-hidden="true" className="size-4 text-muted-foreground" />
        </Link>
      ) : null}
      <FormAlert message={error} />
    </div>
  );
}

function WidgetSkeleton() {
  return (
    <div className="space-y-2 p-5">
      <span className="sr-only">Loading your books…</span>
      <Skeleton className="h-4 w-1/2" />
      <Skeleton className="h-4 w-1/3" />
    </div>
  );
}
