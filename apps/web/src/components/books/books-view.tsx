"use client";

import type {
  Book,
  BookFormat,
  BookHighlight,
  BookStatus,
  CreateBookHighlightRequest,
  CreateBookRequest,
  UpdateBookRequest,
} from "@orbit/contracts";
import { BookOpen, Library, Plus } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { useConfirm } from "@/components/confirm-dialog";
import { EmptyState } from "@/components/empty-state";
import { FormAlert } from "@/components/form-field";
import { useCelebration } from "@/components/habits/celebration";
import { PageHeader } from "@/components/page-header";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Select } from "@/components/ui/select";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { ChoiceChips } from "@/components/watchlist/choice-chips";
import {
  useBookMutations,
  useBooks,
  useHighlightMutations,
  useHighlights,
} from "@/hooks/use-books";
import {
  BOOK_VIEWS,
  booksHref,
  booksIn,
  type BookSort,
  type BookView,
  countByStatus,
  finishedCheer,
  FORMAT_LABELS,
  FORMATS,
  nudgedProgress,
  parseBookView,
  sortOptions,
  STATUS_LABELS,
} from "@/lib/books";
import { useWorkspaces } from "@/providers/workspace";
import { isEditableTarget } from "@/utils/keyboard";

import { AddBookDialog } from "./add-book-dialog";
import { type BookActions, BookCard, ContinueCard } from "./book-card";
import { BookSheet } from "./book-sheet";
import { BooksHero } from "./books-hero";
import { BooksNav, VIEW_ICONS } from "./books-nav";
import type { HighlightActions } from "./highlights";
import { HighlightsSkeleton, HighlightsView } from "./highlights-view";
import { SuggestionsSkeleton, SuggestionsView } from "./suggestions-view";

const ALL_FORMATS = "all";
type FormatFilter = BookFormat | typeof ALL_FORMATS;

const FORMAT_FILTERS: readonly { value: FormatFilter; label: string }[] = [
  { value: ALL_FORMATS, label: "All" },
  ...FORMATS.map((format) => ({ value: format, label: FORMAT_LABELS[format] })),
];

const EMPTY_VIEWS: Record<BookStatus, { title: string; description: string }> = {
  want: {
    title: "Nothing on the shelf",
    description: "Add the next book you want to read, and it waits here until you’re ready.",
  },
  reading: {
    title: "Nothing on the go",
    description: "Start something from Want to read, and log pages as you go.",
  },
  read: {
    title: "Nothing finished yet",
    description: "Books you finish land here with your rating, notes, and highlights.",
  },
  dropped: {
    title: "Nothing dropped",
    description: "Books you put down partway rest here until you pick them back up.",
  },
};

const DESCRIPTION = "Books to read, the ones you’re in the middle of, and the lines worth keeping.";

/** The Books page for the active workspace. Remounts (and resets) when the workspace changes. */
export function BooksPanel() {
  const { state, refresh } = useWorkspaces();
  const view = parseBookView(useSearchParams());

  if (state.status === "error") {
    return (
      <Shell>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") {
    return (
      <Shell view={view} actions={<Skeleton aria-hidden="true" className="h-9 w-28" />}>
        <ViewSkeleton view={view} />
      </Shell>
    );
  }
  return <BooksView key={state.active.id} workspaceId={state.active.id} />;
}

type Dialog = { kind: "add" } | { kind: "book"; id: string };

function BooksView({ workspaceId }: { workspaceId: string }) {
  const { books, reload } = useBooks(workspaceId);
  const { highlights, reload: reloadHighlights } = useHighlights(workspaceId);
  const mutations = useBookMutations(workspaceId);
  const highlightMutations = useHighlightMutations(workspaceId);
  const { celebrate, celebration } = useCelebration();
  const { confirm, confirmDialog } = useConfirm();
  const params = useSearchParams();
  const router = useRouter();
  const view = parseBookView(params);
  // Format and sort carry across views.
  const [format, setFormat] = useState<FormatFilter>(ALL_FORMATS);
  const [sort, setSort] = useState<BookSort>("default");
  const [dialog, setDialog] = useState<Dialog | null>(null);
  // `?book=<id>` (from search) opens that book's sheet, once per link.
  const linked = params.get("book");
  const [openedLink, setOpenedLink] = useState<string | null>(null);
  if (linked !== openedLink) {
    setOpenedLink(linked);
    if (linked) setDialog({ kind: "book", id: linked });
  }
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  // N opens "Add book", unless the user is typing somewhere.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (isEditableTarget(event.target) || document.querySelector("dialog[open]")) return;
      if (event.key.toLowerCase() !== "n") return;
      event.preventDefault();
      setDialog({ kind: "add" });
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  function markPending(bookId: string, isPending: boolean) {
    setPending((current) => {
      const next = new Set(current);
      if (isPending) next.add(bookId);
      else next.delete(bookId);
      return next;
    });
  }

  /** Change one book, announcing it and cheering when it finishes the book. */
  async function update(book: Book, changes: UpdateBookRequest): Promise<Book> {
    setError(null);
    markPending(book.id, true);
    try {
      const updated = await mutations.update.mutateAsync({ book, changes });
      setAnnouncement(
        changes.status
          ? `Moved “${updated.title}” to ${STATUS_LABELS[updated.status]}.`
          : changes.progress !== undefined
            ? `Saved your place in “${updated.title}”.`
            : `Saved “${updated.title}”.`,
      );
      if (updated.status === "read" && book.status !== "read") celebrate(finishedCheer(updated));
      return updated;
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t update the book. Try again."));
      throw reason;
    } finally {
      markPending(book.id, false);
    }
  }

  function remove(book: Book) {
    void confirm({
      title: `Remove “${book.title}”?`,
      description: "Its rating, notes, progress, and highlights go with it.",
      confirmLabel: "Remove",
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      setError(null);
      markPending(book.id, true);
      try {
        await mutations.remove.mutateAsync(book);
        setDialog((current) =>
          current?.kind === "book" && current.id === book.id ? null : current,
        );
        setAnnouncement(`Removed “${book.title}”.`);
      } catch (reason) {
        setError(describeApiError(reason, "Couldn’t remove the book. Try again."));
      }
      markPending(book.id, false);
    });
  }

  const actions: BookActions = {
    open: (book) => setDialog({ kind: "book", id: book.id }),
    setStatus: (book, status) => void update(book, { status }).catch(() => undefined),
    nudge: (book) => void update(book, { progress: nudgedProgress(book) }).catch(() => undefined),
    moveToTop: (book) => {
      setError(null);
      markPending(book.id, true);
      mutations.moveToTop
        .mutateAsync(book)
        .then((updated) => setAnnouncement(`“${updated.title}” is up next.`))
        .catch((reason: unknown) =>
          setError(describeApiError(reason, "Couldn’t move the book. Try again.")),
        )
        .finally(() => markPending(book.id, false));
    },
    remove,
  };

  const highlightActions: HighlightActions = {
    update: async (highlight, changes) => {
      await highlightMutations.update.mutateAsync({ id: highlight.id, changes });
      setAnnouncement("Saved the highlight.");
    },
    remove: (highlight: BookHighlight) => {
      void confirm({
        title: "Delete this highlight?",
        description: "The passage and your note are removed from the book.",
        confirmLabel: "Delete",
        destructive: true,
      }).then(async (ok) => {
        if (!ok) return;
        setError(null);
        try {
          await highlightMutations.remove.mutateAsync(highlight);
          setAnnouncement("Deleted the highlight.");
        } catch (reason) {
          setError(describeApiError(reason, "Couldn’t delete the highlight. Try again."));
        }
      });
    },
  };

  async function addHighlight(book: Book, body: CreateBookHighlightRequest) {
    await highlightMutations.add.mutateAsync({ bookId: book.id, body });
    setAnnouncement(`Added a highlight to “${book.title}”.`);
  }

  async function add(body: CreateBookRequest) {
    const book = await mutations.add.mutateAsync(body);
    setAnnouncement(`Added “${book.title}” to ${STATUS_LABELS[book.status]}.`);
    return book;
  }

  const headerActions = (
    <Button onClick={() => setDialog({ kind: "add" })}>
      <Plus aria-hidden="true" />
      Add book
    </Button>
  );

  const formatFilter = (
    <ChoiceChips
      label="Format"
      hideLabel
      size="sm"
      value={format}
      options={FORMAT_FILTERS}
      onChange={setFormat}
    />
  );
  const formatValue = format === ALL_FORMATS ? null : format;

  let body;
  if (books.status === "loading") {
    body = <ViewSkeleton view={view} />;
  } else if (books.status === "error") {
    body = <LoadError message={books.message} onRetry={() => void reload()} />;
  } else if (books.data.length === 0) {
    body = (
      <EmptyState
        icon={Library}
        title="Start your reading list"
        description="Save the books people recommend, track your page as you read, and keep the lines worth remembering."
      >
        <Button onClick={() => setDialog({ kind: "add" })}>
          <Plus aria-hidden="true" />
          Add your first book
        </Button>
      </EmptyState>
    );
  } else if (view === "overview") {
    body = (
      <Overview
        workspaceId={workspaceId}
        books={books.data}
        format={formatValue}
        formatFilter={formatFilter}
        actions={actions}
        pending={pending}
      />
    );
  } else if (view === "suggestions") {
    body = (
      <SuggestionsView
        workspaceId={workspaceId}
        onAdd={add}
        onOpen={(bookId) => setDialog({ kind: "book", id: bookId })}
      />
    );
  } else if (view === "highlights") {
    body = (
      <HighlightsView
        workspaceId={workspaceId}
        books={books.data}
        highlights={highlights}
        actions={highlightActions}
        onOpen={actions.open}
        onRetry={() => void reloadHighlights()}
      />
    );
  } else {
    const shown = booksIn(books.data, view, { format: formatValue, sort });
    const filtered = formatValue !== null;
    body = (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          {formatFilter}
          <Select
            aria-label="Sort books"
            variant="ghost"
            className="ml-auto w-auto"
            value={sort}
            onValueChange={setSort}
            options={sortOptions(view)}
          />
        </div>
        {shown.length === 0 ? (
          <div className="rounded-xl border border-dashed px-4 py-10 text-center">
            <p className="text-sm font-medium">
              {filtered ? "No books in this format" : EMPTY_VIEWS[view].title}
            </p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-pretty text-muted-foreground">
              {filtered ? "Try another format." : EMPTY_VIEWS[view].description}
            </p>
          </div>
        ) : (
          <CoverGrid
            label={STATUS_LABELS[view]}
            workspaceId={workspaceId}
            books={shown}
            actions={actions}
            pending={pending}
            markFirst={view === "want" && !filtered && sort === "default"}
          />
        )}
      </div>
    );
  }

  const openBook =
    dialog?.kind === "book" && books.status === "success"
      ? (books.data.find((book) => book.id === dialog.id) ?? null)
      : null;
  const openHighlights =
    openBook && highlights.status === "success"
      ? highlights.data.filter((highlight) => highlight.book_id === openBook.id)
      : [];

  return (
    <Shell
      view={view}
      counts={books.status === "success" ? countByStatus(books.data) : null}
      highlightCount={highlights.status === "success" ? highlights.data.length : null}
      actions={headerActions}
    >
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      <FormAlert message={error} />
      {body}

      {dialog?.kind === "add" ? (
        <AddBookDialog
          workspaceId={workspaceId}
          onAdd={add}
          onOpen={(bookId) => setDialog({ kind: "book", id: bookId })}
          onClose={() => setDialog((current) => (current?.kind === "add" ? null : current))}
        />
      ) : null}
      {openBook ? (
        <BookSheet
          key={openBook.id}
          workspaceId={workspaceId}
          book={openBook}
          highlights={openHighlights}
          onUpdate={update}
          onAddHighlight={addHighlight}
          highlightActions={highlightActions}
          onRemove={remove}
          onClose={() => {
            setDialog((current) => (current?.kind === "book" ? null : current));
            if (linked) router.replace(booksHref(view));
          }}
        />
      ) : null}
      {confirmDialog}
      {celebration}
    </Shell>
  );
}

function Shell({
  view = "overview",
  counts = null,
  highlightCount = null,
  actions,
  children,
}: {
  view?: BookView;
  counts?: Record<BookStatus, number> | null;
  highlightCount?: number | null;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  return (
    <div className="space-y-8">
      <PageHeader title="Books" description={DESCRIPTION} actions={actions} />
      {/* Layout follows the space the page gets (which depends on the app sidebar), not the screen. */}
      <div className="@container/books">
        <div className="grid gap-6 @5xl/books:grid-cols-[13rem_minmax(0,1fr)] @5xl/books:gap-8 @7xl/books:grid-cols-[15rem_minmax(0,1fr)] @7xl/books:gap-12">
          <aside className="min-w-0 @5xl/books:sticky @5xl/books:top-6 @5xl/books:self-start">
            <BooksNav view={view} counts={counts} highlightCount={highlightCount} />
          </aside>
          <div key={view} className="@container/view min-w-0 animate-page-in space-y-5">
            <h2 className="flex items-center gap-2.5 text-lg font-semibold tracking-tight">
              <IconChip icon={Icon} tone="amber" />
              {BOOK_VIEWS.find((option) => option.value === view)?.label}
            </h2>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/** A grid of cover cards; `markFirst` labels the front of the queue "Up next". */
function CoverGrid({
  label,
  workspaceId,
  books,
  actions,
  pending,
  markFirst,
}: {
  label: string;
  workspaceId: string;
  books: readonly Book[];
  actions: BookActions;
  pending: ReadonlySet<string>;
  markFirst: boolean;
}) {
  return (
    <ul
      aria-label={label}
      className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-6 @3xl/view:grid-cols-[repeat(auto-fill,minmax(10rem,1fr))]"
    >
      {books.map((book, index) => (
        <BookCard
          key={book.id}
          workspaceId={workspaceId}
          book={book}
          actions={actions}
          first={markFirst && index === 0}
          pending={pending.has(book.id)}
        />
      ))}
    </ul>
  );
}

const OVERVIEW_LIMIT = 6;

/** "Up next": what's being read, the front of the queue, and what was finished lately. */
function Overview({
  workspaceId,
  books,
  format,
  formatFilter,
  actions,
  pending,
}: {
  workspaceId: string;
  books: readonly Book[];
  format: BookFormat | null;
  formatFilter: ReactNode;
  actions: BookActions;
  pending: ReadonlySet<string>;
}) {
  const id = useId();
  const reading = booksIn(books, "reading", { format });
  const queue = booksIn(books, "want", { format });
  const recent = booksIn(books, "read", { format });

  function heading(key: string, title: string, view: BookStatus, total: number) {
    return (
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${id}-${key}`} className="flex items-center gap-2.5 text-sm font-semibold">
          <IconChip icon={VIEW_ICONS[view]} tone={view === "read" ? "green" : "brand"} />
          {title}
        </h3>
        {total > OVERVIEW_LIMIT ? (
          <Link
            href={booksHref(view)}
            className="rounded-md text-sm font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            See all {total}
          </Link>
        ) : null}
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <BooksHero books={books} />
      {formatFilter}
      <section aria-labelledby={`${id}-continue`} className="space-y-3">
        <h3 id={`${id}-continue`} className="flex items-center gap-2.5 text-sm font-semibold">
          <IconChip icon={BookOpen} tone="amber" />
          Continue reading
        </h3>
        {reading.length > 0 ? (
          <ul className="-mx-1 flex snap-x gap-3 overflow-x-auto px-1 pb-2">
            {reading.map((book) => (
              <ContinueCard
                key={book.id}
                workspaceId={workspaceId}
                book={book}
                actions={actions}
                pending={pending.has(book.id)}
              />
            ))}
          </ul>
        ) : (
          <p className="rounded-2xl border border-dashed px-4 py-5 text-sm text-pretty text-muted-foreground">
            {format === null
              ? "Nothing on the go. Start something from your shelf."
              : `No ${FORMAT_LABELS[format].toLowerCase()}s on the go.`}
          </p>
        )}
      </section>

      {queue.length > 0 ? (
        <section aria-labelledby={`${id}-queue`} className="space-y-3">
          {heading("queue", "Next on your shelf", "want", queue.length)}
          <CoverGrid
            label="Next on your shelf"
            workspaceId={workspaceId}
            books={queue.slice(0, OVERVIEW_LIMIT)}
            actions={actions}
            pending={pending}
            markFirst
          />
        </section>
      ) : null}

      {recent.length > 0 ? (
        <section aria-labelledby={`${id}-recent`} className="space-y-3">
          {heading("recent", "Recently finished", "read", recent.length)}
          <CoverGrid
            label="Recently finished"
            workspaceId={workspaceId}
            books={recent.slice(0, OVERVIEW_LIMIT)}
            actions={actions}
            pending={pending}
            markFirst={false}
          />
        </section>
      ) : null}
    </div>
  );
}

function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div role="alert" className="space-y-3 rounded-xl border bg-card p-4 text-sm">
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

function ViewSkeleton({ view }: { view: BookView }) {
  if (view === "highlights") return <HighlightsSkeleton />;
  if (view === "suggestions") return <SuggestionsSkeleton />;
  return <GridSkeleton />;
}

function GridSkeleton() {
  return (
    <div className="space-y-4">
      <span className="sr-only">Loading your books…</span>
      <div className="flex gap-2">
        <Skeleton className="h-9 w-32" />
        <Skeleton className="h-9 w-24" />
        <Skeleton className="h-9 w-24" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(8.5rem,1fr))] gap-x-4 gap-y-6">
        {[0, 1, 2, 3, 4, 5].map((card) => (
          <div key={card} className="space-y-2">
            <Skeleton className="aspect-[2/3] w-full rounded-xl" />
            <SkeletonText className="w-3/4 text-sm" />
          </div>
        ))}
      </div>
    </div>
  );
}
