"use client";

import type { Book } from "@orbit/contracts";
import { BookOpen } from "lucide-react";

import { Skeleton } from "@/components/ui/skeleton";
import { BlobImage } from "@/components/watchlist/poster";
import { useBookCover, useSearchCover } from "@/hooks/use-books";
import { cn } from "@/utils/common";

/** Warm cloth colours for books without a cover, picked by title so each keeps its own. */
const FALLBACKS = [
  "from-event-rose/85 to-event-amber/75",
  "from-event-violet/85 to-event-blue/75",
  "from-event-teal/85 to-event-green/75",
  "from-event-orange/85 to-event-rose/75",
  "from-event-blue/85 to-event-teal/75",
  "from-event-amber/85 to-event-orange/75",
] as const;

function fallbackFor(title: string): string {
  let hash = 0;
  for (const character of title) hash = (hash * 31 + (character.codePointAt(0) ?? 0)) | 0;
  return FALLBACKS[Math.abs(hash) % FALLBACKS.length] ?? FALLBACKS[0];
}

/** A generated cover: title and author on a cloth-like gradient with a spine. */
export function CoverFallback({
  title,
  author,
  compact = false,
  className,
}: {
  title: string;
  author?: string;
  compact?: boolean;
  className?: string;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "relative flex size-full flex-col justify-between bg-gradient-to-br p-2.5 pl-4 text-white",
        fallbackFor(title),
        className,
      )}
    >
      {/* The spine. */}
      <span className="absolute inset-y-0 left-0 w-1.5 bg-black/15" />
      <BookOpen className={cn("opacity-80", compact ? "size-3.5" : "size-4")} />
      {compact ? null : (
        <span className="space-y-1">
          <span className="line-clamp-4 block font-serif text-sm leading-tight font-semibold text-balance drop-shadow-sm">
            {title}
          </span>
          {author ? (
            <span className="line-clamp-1 block text-[11px] opacity-85">{author}</span>
          ) : null}
        </span>
      )}
    </div>
  );
}

/** A book's cover at 2:3, filling its box; a generated cover when it has none. */
export function BookCover({
  workspaceId,
  book,
  compact = false,
  className,
}: {
  workspaceId: string;
  book: Book;
  compact?: boolean;
  className?: string;
}) {
  const cover = useBookCover(workspaceId, book);
  let content;
  if (book.has_cover && cover.isPending) content = <Skeleton className="size-full rounded-none" />;
  else if (cover.data) content = <BlobImage blob={cover.data} />;
  else {
    content = <CoverFallback title={book.title} author={book.authors[0]} compact={compact} />;
  }
  return (
    <div className={cn("relative aspect-[2/3] overflow-hidden bg-muted", className)}>{content}</div>
  );
}

/** A search result's thumbnail, fetched through the API. */
export function SearchCover({
  workspaceId,
  coverId,
  title,
}: {
  workspaceId: string;
  coverId: number | null;
  title: string;
}) {
  const cover = useSearchCover(workspaceId, coverId);
  let content;
  if (coverId !== null && cover.isPending)
    content = <Skeleton className="size-full rounded-none" />;
  else if (cover.data) content = <BlobImage blob={cover.data} />;
  else content = <CoverFallback title={title} compact />;
  return (
    <div className="aspect-[2/3] w-11 shrink-0 overflow-hidden rounded-md bg-muted">{content}</div>
  );
}
