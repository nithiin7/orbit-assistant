"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { Book, BookFormat, BookMatch, BookStatus, CreateBookRequest } from "@orbit/contracts";
import {
  ArrowLeft,
  Check,
  ChevronRight,
  Loader2,
  PenLine,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import Link from "next/link";
import { type KeyboardEvent, useId, useState } from "react";
import { useForm } from "react-hook-form";
import type { InferType } from "yup";

import { describeApiError } from "@/api/client";
import { FormAlert, FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogFormActions } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { ChoiceChips } from "@/components/watchlist/choice-chips";
import { useBookLookup, useBookSearch } from "@/hooks/use-books";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import {
  FORMAT_LABELS,
  FORMATS,
  manualBookSchema,
  metaLine,
  optionalNumber,
  splitAuthors,
  STATUS_LABELS,
} from "@/lib/books";
import { cn } from "@/utils/common";

import { SearchCover } from "./book-cover";

const ADD_AS: readonly { value: BookStatus; label: string }[] = [
  { value: "want", label: STATUS_LABELS.want },
  { value: "reading", label: STATUS_LABELS.reading },
  { value: "read", label: STATUS_LABELS.read },
];

const FORMAT_OPTIONS = FORMATS.map((format) => ({ value: format, label: FORMAT_LABELS[format] }));

type AddBookDialogProps = {
  workspaceId: string;
  /** Add a book; resolves with the new book. */
  onAdd: (body: CreateBookRequest) => Promise<Book>;
  /** Open a book that's already on the list. */
  onOpen: (bookId: string) => void;
  /** Called once the dialog has closed. */
  onClose: () => void;
};

/**
 * Adds books. With lookup on, it starts with a search: type, then Enter adds the highlighted
 * match, and the dialog stays open for more. Without lookup, or when nothing fits, a book is
 * entered by hand, starting from what was typed.
 */
export function AddBookDialog({ workspaceId, onAdd, onOpen, onClose }: AddBookDialogProps) {
  const id = useId();
  const { lookup } = useBookLookup(workspaceId);
  // The title to enter by hand, or `null` while searching.
  const [manual, setManual] = useState<string | null>(null);
  const [addAs, setAddAs] = useState<BookStatus>("want");
  const [busy, setBusy] = useState(false);
  const { close, dialogProps } = useModalDialog({ onClose, dismissible: !busy });

  const canSearch = lookup?.enabled === true;
  const searching = canSearch && manual === null;

  async function add(body: CreateBookRequest) {
    setBusy(true);
    try {
      return await onAdd(body);
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog
      {...dialogProps}
      aria-labelledby={`${id}-heading`}
      className="mt-[8vh] max-w-xl overflow-hidden rounded-2xl"
    >
      <div className="flex items-center justify-between gap-4 border-b px-5 py-4">
        <h2 id={`${id}-heading`} className="text-base font-semibold">
          Add a book
        </h2>
        <Button
          variant="ghost"
          size="icon"
          className="-mr-1.5 size-8"
          aria-label="Close"
          onClick={close}
        >
          <X aria-hidden="true" />
        </Button>
      </div>

      {lookup === null ? (
        <div className="space-y-3 p-5">
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-8 w-2/3" />
        </div>
      ) : searching ? (
        <BookSearch
          workspaceId={workspaceId}
          addAs={addAs}
          onAddAs={setAddAs}
          onAdd={add}
          onOpen={(bookId) => {
            onOpen(bookId);
            close();
          }}
          onManual={(title) => setManual(title)}
        />
      ) : (
        <div className="space-y-5 p-5">
          {canSearch ? (
            <button
              type="button"
              onClick={() => setManual(null)}
              className="-mt-1 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              <ArrowLeft aria-hidden="true" className="size-4" />
              Back to search
            </button>
          ) : (
            <LookupHint />
          )}
          <ManualBookForm
            initialTitle={manual ?? ""}
            addAs={addAs}
            onAddAs={setAddAs}
            onAdd={async (body) => {
              await add(body);
              close();
            }}
            onCancel={close}
          />
        </div>
      )}
    </Dialog>
  );
}

function BookSearch({
  workspaceId,
  addAs,
  onAddAs,
  onAdd,
  onOpen,
  onManual,
}: {
  workspaceId: string;
  addAs: BookStatus;
  onAddAs: (status: BookStatus) => void;
  onAdd: (body: CreateBookRequest) => Promise<Book>;
  onOpen: (bookId: string) => void;
  onManual: (title: string) => void;
}) {
  const id = useId();
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  // Books added while the dialog is open, by Open Library key.
  const [added, setAdded] = useState<ReadonlyMap<string, string>>(new Map());
  const [adding, setAdding] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = useBookSearch(workspaceId, query, true);
  const results = search.data ?? [];
  const phrase = query.trim();

  const existingId = (match: BookMatch) => added.get(match.source_id) ?? match.existing_id;

  async function choose(match: BookMatch) {
    const existing = existingId(match);
    if (existing) {
      onOpen(existing);
      return;
    }
    setError(null);
    setAdding(match.source_id);
    try {
      const book = await onAdd({
        source_id: match.source_id,
        authors: match.authors,
        published_year: match.published_year,
        page_count: match.page_count,
        format: "print",
        status: addAs,
        notes: "",
      });
      setAdded((current) => new Map(current).set(match.source_id, book.id));
    } catch (reason) {
      setError(describeApiError(reason, `Couldn’t add “${match.title}”. Try again.`));
    }
    setAdding(null);
  }

  function onKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (results.length === 0) return;
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const step = event.key === "ArrowDown" ? 1 : -1;
      setActive((current) => (current + step + results.length) % results.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const match = results[Math.min(active, results.length - 1)];
      if (match && adding === null) void choose(match);
    }
  }

  const activeIndex = Math.min(active, Math.max(results.length - 1, 0));

  return (
    <>
      <div className="space-y-3 px-5 pt-4 pb-3">
        <div className="relative">
          <Search
            aria-hidden="true"
            className="pointer-events-none absolute top-1/2 left-3.5 size-4.5 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            role="combobox"
            aria-label="Search books"
            aria-expanded={results.length > 0}
            aria-controls={`${id}-results`}
            aria-activedescendant={results.length > 0 ? `${id}-result-${activeIndex}` : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            autoFocus
            placeholder="Search by title or author"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setActive(0);
            }}
            onKeyDown={onKeyDown}
            className="h-12 rounded-xl pl-10 text-base"
          />
        </div>
        <AddAsChips value={addAs} onChange={onAddAs} />
        <FormAlert message={error} />
      </div>

      <div className="max-h-[min(26rem,52vh)] overflow-y-auto border-t px-2 py-2">
        {!phrase ? (
          <div className="flex flex-col items-center gap-2 px-6 py-8 text-center">
            <span className="flex size-10 items-center justify-center rounded-full bg-brand-subtle text-brand">
              <Search aria-hidden="true" className="size-4.5" />
            </span>
            <p className="text-sm font-medium">Find a book</p>
            <p className="max-w-xs text-xs text-pretty text-muted-foreground">
              Covers, authors, and page counts fill in for you. ↑ ↓ to move, Enter to add.
            </p>
          </div>
        ) : search.isPending ? (
          <ul aria-label="Searching" className="space-y-1">
            {[0, 1, 2].map((row) => (
              <li key={row} className="flex items-center gap-3 px-2.5 py-2">
                <Skeleton className="aspect-[2/3] w-11 rounded-md" />
                <div className="flex-1 space-y-1.5">
                  <Skeleton className="h-4 w-1/2" />
                  <Skeleton className="h-3 w-3/4" />
                </div>
              </li>
            ))}
          </ul>
        ) : search.isError ? (
          <p role="alert" className="px-4 py-8 text-center text-sm text-destructive">
            {describeApiError(search.error, "Couldn’t search right now. Try again.")}
          </p>
        ) : (
          <>
            {results.length === 0 ? (
              <p className="px-4 pt-6 pb-2 text-center text-sm text-muted-foreground">
                No matches for “{phrase}”.
              </p>
            ) : (
              <ul id={`${id}-results`} role="listbox" aria-label="Matches" className="space-y-0.5">
                {results.map((match, index) => (
                  <ResultRow
                    key={match.source_id}
                    id={`${id}-result-${index}`}
                    workspaceId={workspaceId}
                    match={match}
                    active={index === activeIndex}
                    added={existingId(match) !== null}
                    adding={adding === match.source_id}
                    onHover={() => setActive(index)}
                    onChoose={() => adding === null && void choose(match)}
                  />
                ))}
              </ul>
            )}
            <button
              type="button"
              onClick={() => onManual(phrase)}
              className="mt-1 flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-left transition-colors outline-none hover:bg-accent/60 focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex aspect-[2/3] w-11 shrink-0 items-center justify-center rounded-md border border-dashed text-muted-foreground">
                <PenLine aria-hidden="true" className="size-4" />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">Add “{phrase}” by hand</span>
                <span className="block text-xs text-muted-foreground">
                  Not on Open Library? Enter the details yourself.
                </span>
              </span>
              <ChevronRight aria-hidden="true" className="size-4 text-muted-foreground" />
            </button>
          </>
        )}
      </div>

      <p className="border-t bg-muted/30 px-5 py-2.5 text-center text-[11px] text-muted-foreground">
        Details and covers from Open Library.
      </p>
    </>
  );
}

function ResultRow({
  id,
  workspaceId,
  match,
  active,
  added,
  adding,
  onHover,
  onChoose,
}: {
  id: string;
  workspaceId: string;
  match: BookMatch;
  active: boolean;
  added: boolean;
  adding: boolean;
  onHover: () => void;
  onChoose: () => void;
}) {
  const meta = metaLine(match);
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      onMouseEnter={onHover}
      onClick={onChoose}
      className={cn(
        "flex cursor-pointer items-center gap-3 rounded-lg px-2.5 py-2 transition-colors",
        active ? "bg-accent" : "hover:bg-accent/60",
      )}
    >
      <SearchCover workspaceId={workspaceId} coverId={match.cover_id} title={match.title} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{match.title}</p>
        {meta ? <p className="truncate text-xs text-muted-foreground">{meta}</p> : null}
        {match.page_count ? (
          <p className="text-xs text-muted-foreground/80">About {match.page_count} pages</p>
        ) : null}
      </div>
      {/* The whole row is the control; this shows its state. */}
      <span
        className={cn(
          "flex size-8 shrink-0 items-center justify-center rounded-full transition-colors",
          added
            ? "bg-success/15 text-success"
            : active
              ? "bg-brand text-brand-foreground"
              : "bg-brand-subtle text-brand",
        )}
      >
        {added ? (
          <Check aria-hidden="true" className="size-4" />
        ) : adding ? (
          <Loader2 aria-hidden="true" className="size-4 animate-spin" />
        ) : (
          <Plus aria-hidden="true" className="size-4" />
        )}
        <span className="sr-only">{added ? "Added" : adding ? "Adding" : "Add"}</span>
      </span>
    </li>
  );
}

function AddAsChips({
  value,
  onChange,
}: {
  value: BookStatus;
  onChange: (status: BookStatus) => void;
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
      <span className="text-xs font-medium text-muted-foreground" aria-hidden="true">
        Add to
      </span>
      <ChoiceChips
        label="Add to"
        hideLabel
        size="sm"
        value={value}
        options={ADD_AS}
        onChange={onChange}
      />
    </div>
  );
}

export function LookupHint() {
  return (
    <Link
      href="/settings/books"
      className="group flex items-center gap-3 rounded-xl border bg-brand-subtle/40 p-3 outline-none hover:bg-brand-subtle/70 focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand">
        <Sparkles aria-hidden="true" className="size-4" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">Get covers and details automatically</span>
        <span className="block text-xs text-pretty text-muted-foreground">
          Turn on Open Library lookup in Settings → Books. No account needed.
        </span>
      </span>
      <ChevronRight
        aria-hidden="true"
        className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
      />
    </Link>
  );
}

function ManualBookForm({
  initialTitle,
  addAs,
  onAddAs,
  onAdd,
  onCancel,
}: {
  initialTitle: string;
  addAs: BookStatus;
  onAddAs: (status: BookStatus) => void;
  onAdd: (body: CreateBookRequest) => Promise<void>;
  onCancel: () => void;
}) {
  const [format, setFormat] = useState<BookFormat>("print");
  const {
    register,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: yupResolver(manualBookSchema),
    defaultValues: { title: initialTitle, authors: "", year: "", pages: "" },
  });

  async function submit(values: InferType<typeof manualBookSchema>) {
    try {
      await onAdd({
        title: values.title,
        authors: splitAuthors(values.authors),
        published_year: optionalNumber(values.year),
        page_count: optionalNumber(values.pages),
        format,
        status: addAs,
        notes: "",
      });
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t add the book. Try again."),
      });
    }
  }

  return (
    <form noValidate onSubmit={(event) => void handleSubmit(submit)(event)} className="space-y-4">
      <FormField
        label="Title"
        autoComplete="off"
        autoFocus
        {...register("title")}
        error={errors.title?.message}
      />
      <FormField
        label="Authors"
        autoComplete="off"
        placeholder="Separate names with commas"
        {...register("authors")}
        error={errors.authors?.message}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Year"
          inputMode="numeric"
          autoComplete="off"
          placeholder="1965"
          {...register("year")}
          error={errors.year?.message}
        />
        <FormField
          label="Pages"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Leave empty to track by percent"
          {...register("pages")}
          error={errors.pages?.message}
        />
      </div>
      <ChoiceChips label="Format" value={format} options={FORMAT_OPTIONS} onChange={setFormat} />
      <ChoiceChips label="Add to" value={addAs} options={ADD_AS} onChange={onAddAs} />
      <FormAlert message={errors.root?.server?.message ?? null} />
      <DialogFormActions
        busy={isSubmitting}
        onCancel={onCancel}
        submitLabel="Add book"
        busyLabel="Adding…"
      />
    </form>
  );
}
