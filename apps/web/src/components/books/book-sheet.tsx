"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type {
  Book,
  BookFormat,
  BookHighlight,
  BookStatus,
  CreateBookHighlightRequest,
  UpdateBookRequest,
} from "@orbit/contracts";
import { Plus, Trash2, X } from "lucide-react";
import { useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import type { InferType } from "yup";

import { describeApiError } from "@/api/client";
import { FormAlert, FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ChoiceChips } from "@/components/watchlist/choice-chips";
import { StarRating } from "@/components/watchlist/star-rating";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import {
  authorLine,
  bookDetailsSchema,
  FORMAT_LABELS,
  FORMATS,
  NOTES_MAX_LENGTH,
  nudgedProgress,
  optionalNumber,
  pagesLeft,
  progressLabel,
  splitAuthors,
  STATUS_LABELS,
  STATUSES,
} from "@/lib/books";
import { cn } from "@/utils/common";

import { BookCover } from "./book-cover";
import { type HighlightActions, HighlightForm, HighlightItem } from "./highlights";

const STATUS_OPTIONS = STATUSES.map((status) => ({ value: status, label: STATUS_LABELS[status] }));
const FORMAT_OPTIONS = FORMATS.map((format) => ({ value: format, label: FORMAT_LABELS[format] }));

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
});

type BookSheetProps = {
  workspaceId: string;
  book: Book;
  highlights: readonly BookHighlight[];
  /** Apply a change; rejects with the API's error. */
  onUpdate: (book: Book, changes: UpdateBookRequest) => Promise<Book>;
  onAddHighlight: (book: Book, body: CreateBookHighlightRequest) => Promise<void>;
  highlightActions: HighlightActions;
  onRemove: (book: Book) => void;
  onClose: () => void;
};

/**
 * Everything about one book. Status, progress, format, and rating apply at once; the details
 * below save together.
 */
export function BookSheet({
  workspaceId,
  book,
  highlights,
  onUpdate,
  onAddHighlight,
  highlightActions,
  onRemove,
  onClose,
}: BookSheetProps) {
  const id = useId();
  const { close, dialogProps } = useModalDialog({ onClose });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<unknown>, fallback: string) {
    setError(null);
    setBusy(true);
    try {
      await action();
    } catch (reason) {
      setError(describeApiError(reason, fallback));
    }
    setBusy(false);
  }

  const dates = [
    `Added ${DATE_FORMAT.format(new Date(book.created_at))}`,
    book.started_at && book.status !== "read"
      ? `Started ${DATE_FORMAT.format(new Date(book.started_at))}`
      : null,
    book.finished_at ? `Finished ${DATE_FORMAT.format(new Date(book.finished_at))}` : null,
  ].filter(Boolean);
  const meta = [
    authorLine(book.authors),
    book.published_year ? String(book.published_year) : null,
    book.page_count ? `${book.page_count} pages` : null,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <Dialog
      {...dialogProps}
      aria-labelledby={`${id}-heading`}
      className="mt-[6vh] mb-[6vh] max-w-3xl rounded-2xl"
    >
      <div className="@container/sheet">
        <div className="relative grid gap-5 p-5 @xl/sheet:grid-cols-[11rem_1fr] @xl/sheet:gap-6">
          <Button
            variant="ghost"
            size="icon"
            className="absolute top-3 right-3 size-8"
            aria-label="Close"
            onClick={close}
          >
            <X aria-hidden="true" />
          </Button>

          <div className="mx-auto w-36 @xl/sheet:mx-0 @xl/sheet:w-auto">
            <BookCover
              workspaceId={workspaceId}
              book={book}
              className="rounded-l-md rounded-r-xl shadow-elevation-2 ring-1 ring-black/5 dark:ring-white/10"
            />
            <p className="mt-3 hidden text-xs leading-relaxed text-muted-foreground @xl/sheet:block">
              {dates.join(" · ")}
            </p>
          </div>

          <div className="min-w-0 space-y-5">
            <header className="space-y-2 pr-8">
              <h2
                id={`${id}-heading`}
                className="font-serif text-xl font-semibold tracking-tight text-balance"
              >
                {book.title}
              </h2>
              {meta ? <p className="text-sm text-muted-foreground">{meta}</p> : null}
              {book.subjects.length > 0 ? (
                <ul aria-label="Subjects" className="flex flex-wrap gap-1.5">
                  {book.subjects.slice(0, 6).map((subject) => (
                    <li key={subject}>
                      <Badge variant="outline">{subject}</Badge>
                    </li>
                  ))}
                </ul>
              ) : null}
            </header>

            <ChoiceChips
              label="Status"
              value={book.status}
              options={STATUS_OPTIONS}
              disabled={busy}
              onChange={(status: BookStatus) =>
                void run(() => onUpdate(book, { status }), "Couldn’t change the status. Try again.")
              }
            />

            <ReadingProgress
              key={`${book.progress?.page ?? ""}-${book.progress?.percent ?? ""}-${book.page_count ?? ""}`}
              book={book}
              busy={busy}
              onSet={(progress) =>
                run(() => onUpdate(book, { progress }), "Couldn’t save your progress. Try again.")
              }
            />

            <div className="grid gap-5 @md/sheet:grid-cols-2">
              <div className="space-y-1.5">
                <span className="block text-sm font-medium">Your rating</span>
                <StarRating
                  value={book.rating}
                  disabled={busy}
                  onChange={(rating) =>
                    void run(
                      () => onUpdate(book, { rating }),
                      "Couldn’t save the rating. Try again.",
                    )
                  }
                />
              </div>
              <ChoiceChips
                label="Format"
                size="sm"
                value={book.format}
                options={FORMAT_OPTIONS}
                disabled={busy}
                onChange={(format: BookFormat) =>
                  void run(
                    () => onUpdate(book, { format }),
                    "Couldn’t change the format. Try again.",
                  )
                }
              />
            </div>

            <FormAlert message={error} />

            {book.description ? (
              <p className="line-clamp-6 text-sm leading-relaxed text-pretty text-muted-foreground">
                {book.description}
              </p>
            ) : null}

            <BookHighlights
              book={book}
              highlights={highlights}
              onAdd={(body) => onAddHighlight(book, body)}
              actions={highlightActions}
            />

            <BookDetailsForm key={book.id} book={book} onUpdate={onUpdate} />

            <p className="text-xs text-muted-foreground @xl/sheet:hidden">{dates.join(" · ")}</p>

            <div className="flex flex-wrap items-center gap-2 border-t pt-4">
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => onRemove(book)}
              >
                <Trash2 aria-hidden="true" />
                Remove
              </Button>
              {book.looked_up ? (
                <p className="ml-auto text-[11px] text-muted-foreground">
                  Details from Open Library
                </p>
              ) : null}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
}

/** Where the reader is: a page when the page count is known, otherwise a percentage. */
function ReadingProgress({
  book,
  busy,
  onSet,
}: {
  book: Book;
  busy: boolean;
  onSet: (progress: { page: number } | { percent: number } | null) => Promise<void>;
}) {
  const id = useId();
  const pages = book.page_count !== null;
  const current = pages ? book.progress?.page : book.progress?.percent;
  const [value, setValue] = useState(current ? String(current) : "");
  const number = Number(value);
  const max = book.page_count ?? 100;
  const valid = /^\d+$/.test(value.trim()) && number >= 1 && number <= max && number !== current;
  const percent = Math.round(book.progress_fraction * 100);
  const left = pagesLeft(book);
  const step = nudgedProgress(book);
  const atEnd = book.progress_fraction >= 1;

  let summary = progressLabel(book) ?? "Not started";
  if (left !== null && book.progress && left > 0) summary += ` · ${left} left`;

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="space-y-3 rounded-xl border bg-card p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h3 id={`${id}-heading`} className="text-sm font-medium">
            Progress
          </h3>
          <p className="text-sm text-muted-foreground">{summary}</p>
        </div>
        {atEnd ? (
          <Badge variant="brand">Finished</Badge>
        ) : (
          <Button
            variant="soft"
            size="sm"
            disabled={busy}
            onClick={() => void onSet(step)}
            aria-label={pages ? "Read 10 more pages" : "Read 10% more"}
          >
            <Plus aria-hidden="true" />
            {pages ? "10 pages" : "10%"}
          </Button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label="Reading progress"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={percent}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div className="h-full rounded-full bg-brand" style={{ width: `${percent}%` }} />
      </div>
      <form
        className="flex flex-wrap items-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          if (!valid) return;
          void onSet(pages ? { page: number } : { percent: number });
        }}
      >
        <label className="space-y-1 text-xs font-medium">
          <span className="block">{pages ? `Page (of ${book.page_count})` : "Percent read"}</span>
          <Input
            inputMode="numeric"
            value={value}
            onChange={(event) => setValue(event.target.value)}
            className="h-8 w-24"
          />
        </label>
        <Button type="submit" size="sm" variant="soft" disabled={busy || !valid}>
          Update
        </Button>
        {book.progress ? (
          <Button variant="ghost" size="sm" disabled={busy} onClick={() => void onSet(null)}>
            Start over
          </Button>
        ) : null}
        {pages ? null : (
          <p className="w-full text-xs text-muted-foreground">
            Add a page count below to track pages instead.
          </p>
        )}
      </form>
    </section>
  );
}

function BookHighlights({
  book,
  highlights,
  onAdd,
  actions,
}: {
  book: Book;
  highlights: readonly BookHighlight[];
  onAdd: (body: CreateBookHighlightRequest) => Promise<void>;
  actions: HighlightActions;
}) {
  const id = useId();
  const [adding, setAdding] = useState(false);
  return (
    <section aria-labelledby={`${id}-heading`} className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h3 id={`${id}-heading`} className="text-sm font-medium">
          Highlights
          {highlights.length > 0 ? (
            <span className="ml-1.5 font-normal text-muted-foreground">{highlights.length}</span>
          ) : null}
        </h3>
        {adding ? null : (
          <Button variant="ghost" size="sm" onClick={() => setAdding(true)}>
            <Plus aria-hidden="true" />
            Add highlight
          </Button>
        )}
      </div>
      {adding ? (
        <div className="rounded-xl border bg-muted/30 p-3.5">
          <HighlightForm
            submitLabel="Save highlight"
            onSubmit={async (body) => {
              await onAdd(body);
              setAdding(false);
            }}
            onCancel={() => setAdding(false)}
          />
        </div>
      ) : null}
      {highlights.length > 0 ? (
        <ul aria-label={`Highlights from ${book.title}`} className="space-y-2">
          {highlights.map((highlight) => (
            <HighlightItem key={highlight.id} highlight={highlight} actions={actions} />
          ))}
        </ul>
      ) : adding ? null : (
        <p className="rounded-xl border border-dashed px-4 py-3 text-sm text-pretty text-muted-foreground">
          Keep the lines that stay with you, with the page they’re on.
        </p>
      )}
    </section>
  );
}

function BookDetailsForm({
  book,
  onUpdate,
}: {
  book: Book;
  onUpdate: (book: Book, changes: UpdateBookRequest) => Promise<Book>;
}) {
  const id = useId();
  const {
    register,
    handleSubmit,
    setError,
    control,
    reset,
    formState: { errors, isSubmitting, isDirty },
  } = useForm({
    resolver: yupResolver(bookDetailsSchema),
    defaultValues: {
      title: book.title,
      authors: book.authors.join(", "),
      year: book.published_year ? String(book.published_year) : "",
      pages: book.page_count ? String(book.page_count) : "",
      recommendedBy: book.recommended_by ?? "",
      notes: book.notes,
    },
  });
  const notes = useWatch({ control, name: "notes" });

  async function save(values: InferType<typeof bookDetailsSchema>) {
    const changes: UpdateBookRequest = {};
    const year = optionalNumber(values.year);
    const pages = optionalNumber(values.pages);
    const authors = splitAuthors(values.authors);
    if (values.title !== book.title) changes.title = values.title;
    if (authors.join("\n") !== book.authors.join("\n")) changes.authors = authors;
    if (year !== book.published_year) changes.published_year = year;
    if (pages !== book.page_count) changes.page_count = pages;
    if ((values.recommendedBy || null) !== book.recommended_by) {
      changes.recommended_by = values.recommendedBy || null;
    }
    if (values.notes !== book.notes) changes.notes = values.notes;
    if (Object.keys(changes).length === 0) {
      reset(values);
      return;
    }
    try {
      await onUpdate(book, changes);
      reset(values);
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t save the details. Try again."),
      });
    }
  }

  return (
    <form
      noValidate
      onSubmit={(event) => void handleSubmit(save)(event)}
      className="space-y-4"
      aria-label="Details"
    >
      <div className="grid gap-4 @md/sheet:grid-cols-[1fr_6rem]">
        <FormField
          label="Title"
          autoComplete="off"
          {...register("title")}
          error={errors.title?.message}
        />
        <FormField
          label="Pages"
          inputMode="numeric"
          autoComplete="off"
          hint="Your edition"
          {...register("pages")}
          error={errors.pages?.message}
        />
      </div>
      <div className="grid gap-4 @md/sheet:grid-cols-[1fr_6rem]">
        <FormField
          label="Authors"
          autoComplete="off"
          placeholder="Separate names with commas"
          {...register("authors")}
          error={errors.authors?.message}
        />
        <FormField
          label="Year"
          inputMode="numeric"
          autoComplete="off"
          {...register("year")}
          error={errors.year?.message}
        />
      </div>
      <FormField
        label="Recommended by"
        autoComplete="off"
        placeholder="Who told you about it"
        {...register("recommendedBy")}
        error={errors.recommendedBy?.message}
      />
      <div className="space-y-1.5">
        <label htmlFor={`${id}-notes`} className="block text-sm font-medium">
          Notes <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id={`${id}-notes`}
          rows={3}
          placeholder="What you thought, who to lend it to…"
          {...register("notes")}
          aria-invalid={errors.notes ? true : undefined}
          aria-describedby={`${id}-notes-hint`}
        />
        <p
          id={`${id}-notes-hint`}
          className={cn(
            "text-xs",
            errors.notes ? "font-medium text-destructive" : "text-muted-foreground",
          )}
        >
          {errors.notes?.message ?? `${notes.trim().length} / ${NOTES_MAX_LENGTH} characters`}
        </p>
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
      {isDirty ? (
        <div className="flex justify-end gap-2">
          <Button variant="ghost" size="sm" disabled={isSubmitting} onClick={() => reset()}>
            Discard
          </Button>
          <Button type="submit" size="sm" disabled={isSubmitting}>
            {isSubmitting ? "Saving…" : "Save details"}
          </Button>
        </div>
      ) : null}
    </form>
  );
}
