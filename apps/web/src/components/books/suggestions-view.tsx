"use client";

import type { Book, BookSuggestion, CreateBookRequest } from "@orbit/contracts";
import { Check, Loader2, Plus, RotateCw, Sparkles } from "lucide-react";
import { useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { useAiReady, usePickBookSuggestions } from "@/hooks/use-ai";
import { useBookLookup, useBookSuggestions } from "@/hooks/use-books";
import { processingLabel } from "@/lib/ai";
import { metaLine, suggestedLine } from "@/lib/books";

import { LookupHint } from "./add-book-dialog";
import { SearchCover } from "./book-cover";

/**
 * "For you": popular books at Open Library by the authors, and on the subjects, of what's on the
 * reading list, and, with AI allowed to read it, a few of them picked out with a reason each.
 * Adding puts a book in Want to read.
 */
export function SuggestionsView({
  workspaceId,
  onAdd,
  onOpen,
}: {
  workspaceId: string;
  onAdd: (body: CreateBookRequest) => Promise<Book>;
  onOpen: (bookId: string) => void;
}) {
  const id = useId();
  const { lookup } = useBookLookup(workspaceId);
  const enabled = lookup?.enabled === true;
  const { suggestions, reload, isFetching } = useBookSuggestions(workspaceId, enabled);
  const aiReady = useAiReady("books");
  const pick = usePickBookSuggestions(workspaceId);
  // Books added from here, so their rows can open them instead.
  const [added, setAdded] = useState<ReadonlyMap<string, string>>(new Map());
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (lookup === null) return <SuggestionsSkeleton />;
  if (!enabled) {
    return (
      <div className="space-y-4">
        <p className="max-w-prose text-sm text-pretty text-muted-foreground">
          Suggestions are found at Open Library from the authors and subjects of books you’ve added
          from a search, so they need book lookup.
        </p>
        <LookupHint />
      </div>
    );
  }

  async function add(suggestion: BookSuggestion) {
    setError(null);
    setAdding(suggestion.source_id);
    try {
      const book = await onAdd({
        source_id: suggestion.source_id,
        authors: suggestion.authors,
        published_year: suggestion.published_year,
        page_count: suggestion.page_count,
        format: "print",
        status: "want",
        notes: "",
      });
      setAdded((current) => new Map(current).set(suggestion.source_id, book.id));
    } catch (reason) {
      setError(describeApiError(reason, `Couldn’t add “${suggestion.title}”. Try again.`));
    }
    setAdding(null);
  }

  function row(suggestion: BookSuggestion, reason?: string) {
    const key = suggestion.source_id;
    return (
      <SuggestionRow
        key={key}
        workspaceId={workspaceId}
        suggestion={suggestion}
        reason={reason}
        addedId={added.get(key) ?? null}
        adding={adding === key}
        onAdd={() => void add(suggestion)}
        onOpen={onOpen}
      />
    );
  }

  const picks = pick.data?.picks ?? [];
  const picked = new Set(picks.map((p) => p.suggestion.source_id));

  let list;
  if (suggestions.status === "loading") list = <ListSkeleton />;
  else if (suggestions.status === "error") {
    list = (
      <div role="alert" className="space-y-3 rounded-xl border bg-card p-4 text-sm">
        <p>{suggestions.message}</p>
        <Button variant="outline" size="sm" onClick={() => void reload()}>
          Try again
        </Button>
      </div>
    );
  } else if (suggestions.data.length === 0) {
    list = (
      <div className="rounded-xl border border-dashed px-4 py-10 text-center">
        <p className="text-sm font-medium">Nothing to suggest yet</p>
        <p className="mx-auto mt-1 max-w-sm text-sm text-pretty text-muted-foreground">
          Suggestions build on books you add from an Open Library search. Add a few, and rate the
          ones you enjoyed.
        </p>
      </div>
    );
  } else {
    const shown = suggestions.data.filter((suggestion) => !picked.has(suggestion.source_id));
    list =
      shown.length === 0 ? (
        <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
          Every suggestion is in the picks above.
        </p>
      ) : (
        <ul aria-labelledby={`${id}-more`} className="divide-y rounded-xl border bg-card">
          {shown.map((suggestion) => row(suggestion))}
        </ul>
      );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <p className="text-sm text-pretty text-muted-foreground">
          More by authors you read, and on subjects you like.
        </p>
        <div className="ml-auto flex items-center gap-2">
          <Button
            variant="ghost"
            size="sm"
            disabled={isFetching}
            onClick={() => {
              pick.reset();
              void reload();
            }}
          >
            <RotateCw aria-hidden="true" className={isFetching ? "animate-spin" : undefined} />
            Refresh
          </Button>
          {aiReady ? (
            <Button
              variant="soft"
              size="sm"
              disabled={pick.isPending || suggestions.status !== "success"}
              onClick={() => pick.mutate()}
            >
              {pick.isPending ? (
                <Loader2 aria-hidden="true" className="animate-spin" />
              ) : (
                <Sparkles aria-hidden="true" />
              )}
              {pick.data ? "Pick again" : "Pick for me"}
            </Button>
          ) : null}
        </div>
      </div>

      <FormAlert message={error} />
      <FormAlert
        message={
          pick.error ? describeApiError(pick.error, "Couldn’t pick books. Try again.") : null
        }
      />

      {pick.isPending ? (
        <section aria-busy="true" className="space-y-3">
          <h3 className="text-sm font-semibold">Picking for you…</h3>
          <ListSkeleton rows={3} />
        </section>
      ) : pick.data ? (
        <section aria-labelledby={`${id}-picks`} className="space-y-3">
          <div>
            <h3 id={`${id}-picks`} className="text-sm font-semibold">
              Picked for you
            </h3>
            <p className="text-xs text-pretty text-muted-foreground">
              Chosen by {pick.data.provider_name} ({processingLabel(pick.data.processing)}) from the
              suggestions below, by what you rated and read.
            </p>
          </div>
          {picks.length > 0 ? (
            <ul className="divide-y rounded-xl border bg-brand-subtle/30">
              {picks.map((p) => row(p.suggestion, p.reason))}
            </ul>
          ) : (
            <p className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
              Nothing to pick from yet.
            </p>
          )}
        </section>
      ) : null}

      <section aria-labelledby={`${id}-more`} className="space-y-3">
        <h3 id={`${id}-more`} className="text-sm font-semibold">
          {pick.data ? "More suggestions" : "Based on your reading list"}
        </h3>
        {list}
      </section>

      <p className="text-xs text-muted-foreground">
        Found at Open Library from author names and subjects on your list.
      </p>
    </div>
  );
}

function SuggestionRow({
  workspaceId,
  suggestion,
  reason,
  addedId,
  adding,
  onAdd,
  onOpen,
}: {
  workspaceId: string;
  suggestion: BookSuggestion;
  reason?: string;
  addedId: string | null;
  adding: boolean;
  onAdd: () => void;
  onOpen: (bookId: string) => void;
}) {
  const because = suggestedLine(suggestion);
  return (
    <li className="flex items-start gap-3 p-3">
      <SearchCover
        workspaceId={workspaceId}
        coverId={suggestion.cover_id}
        title={suggestion.title}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium">{suggestion.title}</p>
        <p className="text-xs text-muted-foreground">{metaLine(suggestion)}</p>
        {reason ? <p className="text-sm text-pretty">{reason}</p> : null}
        {!reason && because ? <p className="text-xs text-brand">{because}</p> : null}
      </div>
      {addedId ? (
        <Button
          variant="ghost"
          size="sm"
          aria-label={`Added. Open “${suggestion.title}”`}
          onClick={() => onOpen(addedId)}
        >
          <Check aria-hidden="true" className="text-success" />
          Added
        </Button>
      ) : (
        <Button
          variant="soft"
          size="sm"
          disabled={adding}
          aria-label={`Add “${suggestion.title}” to Want to read`}
          onClick={onAdd}
        >
          {adding ? (
            <Loader2 aria-hidden="true" className="animate-spin" />
          ) : (
            <Plus aria-hidden="true" />
          )}
          Add
        </Button>
      )}
    </li>
  );
}

/** The toolbar, heading, and list, while the page or the lookup setting loads. */
export function SuggestionsSkeleton() {
  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <SkeletonText className="w-64 max-w-full text-sm" />
        <Skeleton className="h-8 w-24" />
      </div>
      <div className="space-y-3">
        <SkeletonText className="w-44 text-sm" />
        <ListSkeleton />
      </div>
    </div>
  );
}

function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="divide-y rounded-xl border">
      <span className="sr-only">Loading suggestions…</span>
      {Array.from({ length: rows }, (_, index) => (
        <div key={index} className="flex gap-3 p-3">
          <Skeleton className="aspect-[2/3] w-11 rounded-md" />
          <div className="flex-1 space-y-2">
            <Skeleton className="h-4 w-1/3" />
            <Skeleton className="h-3 w-1/4" />
            <Skeleton className="h-3 w-2/3" />
          </div>
        </div>
      ))}
    </div>
  );
}
