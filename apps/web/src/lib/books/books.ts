/** Books grouping, labels, reading progress, highlights, and form schemas. */

import type { Book, BookFormat, BookHighlight, BookStatus, BookSuggestion } from "@orbit/contracts";
import { object, string } from "yup";

import type { Cheer } from "@/lib/habits";
import { becauseLine } from "@/lib/watchlist";
import { multiLineText, singleLineText } from "@/utils/validation";

export const TITLE_MAX_LENGTH = 300;
export const AUTHOR_MAX_LENGTH = 120;
export const MAX_AUTHORS = 10;
export const RECOMMENDED_BY_MAX_LENGTH = 100;
export const NOTES_MAX_LENGTH = 2000;
export const HIGHLIGHT_MAX_LENGTH = 2000;
export const HIGHLIGHT_NOTE_MAX_LENGTH = 1000;
export const MAX_PAGES = 100_000;

export const STATUSES: readonly BookStatus[] = ["want", "reading", "read", "dropped"];

export const STATUS_LABELS: Record<BookStatus, string> = {
  want: "Want to read",
  reading: "Reading",
  read: "Read",
  dropped: "Dropped",
};

export const FORMATS: readonly BookFormat[] = ["print", "ebook", "audiobook"];

export const FORMAT_LABELS: Record<BookFormat, string> = {
  print: "Print",
  ebook: "Ebook",
  audiobook: "Audiobook",
};

/** The Books sections: an overview, suggestions, one per status, then every highlight. */
export type BookView = "overview" | "suggestions" | BookStatus | "highlights";

export const BOOK_VIEWS: readonly { value: BookView; label: string }[] = [
  { value: "overview", label: "Up next" },
  { value: "suggestions", label: "For you" },
  { value: "want", label: STATUS_LABELS.want },
  { value: "reading", label: STATUS_LABELS.reading },
  { value: "read", label: STATUS_LABELS.read },
  { value: "dropped", label: STATUS_LABELS.dropped },
  { value: "highlights", label: "Highlights" },
];

export function parseBookView(params: URLSearchParams): BookView {
  const view = params.get("view");
  return BOOK_VIEWS.find((option) => option.value === view)?.value ?? "overview";
}

export function isStatusView(view: BookView): view is BookStatus {
  return (STATUSES as readonly string[]).includes(view);
}

export function booksHref(view: BookView): string {
  return view === "overview" ? "/books" : `/books?view=${view}`;
}

/** The Books page with one book's sheet open, for links from search. */
export function bookHref(bookId: string): string {
  return `/books?book=${encodeURIComponent(bookId)}`;
}

/** "default" is the status's own order: queue order, or most recently finished for Read. */
export type BookSort = "default" | "title" | "author";

export function sortOptions(status: BookStatus): readonly { value: BookSort; label: string }[] {
  return [
    { value: "default", label: status === "read" ? "Recently finished" : "Queue order" },
    { value: "title", label: "Title (A–Z)" },
    { value: "author", label: "Author (A–Z)" },
  ];
}

const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/**
 * The books in one status. By default read books come most recently finished first and the rest
 * keep the queue order the API returns; `title` and `author` sort by name instead.
 */
export function booksIn(
  books: readonly Book[],
  status: BookStatus,
  { format = null, sort = "default" }: { format?: BookFormat | null; sort?: BookSort } = {},
): Book[] {
  const matching = books.filter(
    (book) => book.status === status && (format === null || book.format === format),
  );
  if (sort === "title") {
    matching.sort((a, b) => byName.compare(a.title, b.title));
  } else if (sort === "author") {
    matching.sort(
      (a, b) =>
        byName.compare(a.authors[0] ?? "￿", b.authors[0] ?? "￿") ||
        byName.compare(a.title, b.title),
    );
  } else if (status === "read") {
    matching.sort((a, b) => (b.finished_at ?? "").localeCompare(a.finished_at ?? ""));
  }
  return matching;
}

export function countByStatus(books: readonly Book[]): Record<BookStatus, number> {
  const counts: Record<BookStatus, number> = { want: 0, reading: 0, read: 0, dropped: 0 };
  for (const book of books) counts[book.status] += 1;
  return counts;
}

/** Books finished in `year` (local time), for the hero's yearly count. */
export function finishedIn(books: readonly Book[], year: number): number {
  return books.filter(
    (book) =>
      book.status === "read" &&
      book.finished_at &&
      new Date(book.finished_at).getFullYear() === year,
  ).length;
}

/** "Frank Herbert", "Neil Gaiman and Terry Pratchett", "A, B, and 2 more". */
export function authorLine(authors: readonly string[]): string {
  if (authors.length === 0) return "";
  if (authors.length === 1) return authors[0] ?? "";
  if (authors.length === 2) return `${authors[0]} and ${authors[1]}`;
  return `${authors[0]}, ${authors[1]}, and ${authors.length - 2} more`;
}

/** A short line under a title: author, then year. */
export function metaLine(book: Pick<Book, "authors" | "published_year">): string {
  return [authorLine(book.authors), book.published_year ? String(book.published_year) : null]
    .filter(Boolean)
    .join(" · ");
}

/** Why a book was suggested: "More by Frank Herbert", or "Similar to “Dune”". */
export function suggestedLine(
  suggestion: Pick<BookSuggestion, "author" | "because">,
): string | null {
  return suggestion.author ? `More by ${suggestion.author}` : becauseLine(suggestion.because);
}

/** "Page 120 of 412", "45%", or `null` before the first page. */
export function progressLabel(book: Book): string | null {
  const progress = book.progress;
  if (!progress) return null;
  if (progress.page !== null && book.page_count) {
    return `Page ${progress.page} of ${book.page_count}`;
  }
  return progress.percent !== null ? `${progress.percent}%` : null;
}

/** A short badge for a card: "p. 120" or "45%". */
export function progressBadge(book: Book): string | null {
  const progress = book.progress;
  if (!progress) return null;
  if (progress.page !== null) return `p. ${progress.page}`;
  return progress.percent !== null ? `${progress.percent}%` : null;
}

/** Whether progress is logged in pages (the page count is known) or as a percentage. */
export function tracksPages(book: Pick<Book, "page_count">): boolean {
  return book.page_count !== null;
}

/** The next step a quick "+" logs: ten pages, or ten percent, capped at the end. */
export function nudgedProgress(book: Book): { page: number } | { percent: number } {
  if (book.page_count !== null) {
    const page = book.progress?.page ?? 0;
    return { page: Math.min(book.page_count, page + 10) };
  }
  const percent = book.progress?.percent ?? 0;
  return { percent: Math.min(100, percent + 10) };
}

/** Pages left, or `null` when progress isn't in pages. */
export function pagesLeft(book: Book): number | null {
  if (book.page_count === null) return null;
  return book.page_count - (book.progress?.page ?? 0);
}

/** Ratings are half stars out of five, stored as 1 to 10. */
export function ratingLabel(rating: number): string {
  const stars = rating / 2;
  return `${stars} star${stars === 1 ? "" : "s"}`;
}

/** A cheer for finishing a book. */
export function finishedCheer(book: Book): Cheer {
  return {
    icon: "trophy",
    title: `Finished ${book.title}`,
    message: "Another one read. Give it a rating while it's fresh.",
    big: true,
  };
}

/** Highlights grouped by book, books in the order of their newest highlight. */
export function highlightsByBook(
  highlights: readonly BookHighlight[],
): { bookId: string; highlights: BookHighlight[] }[] {
  const groups = new Map<string, BookHighlight[]>();
  for (const highlight of highlights) {
    const group = groups.get(highlight.book_id);
    if (group) group.push(highlight);
    else groups.set(highlight.book_id, [highlight]);
  }
  return [...groups.entries()].map(([bookId, entries]) => ({ bookId, highlights: entries }));
}

/** The highlights whose text, note, or book title contains `query`, ignoring case. */
export function matchHighlights(
  highlights: readonly BookHighlight[],
  titles: ReadonlyMap<string, string>,
  query: string,
): BookHighlight[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...highlights];
  return highlights.filter((highlight) =>
    [highlight.text, highlight.note, titles.get(highlight.book_id) ?? ""].some((text) =>
      text.toLocaleLowerCase().includes(needle),
    ),
  );
}

// Forms

const yearField = string()
  .trim()
  .defined()
  .test("year", "Enter a year such as 1965.", (value) => {
    if (!value) return true;
    const year = Number(value);
    return /^\d{1,4}$/.test(value) && year >= 1 && year <= 2200;
  });

const pagesField = string()
  .trim()
  .defined()
  .test("pages", "Enter the number of pages.", (value) => {
    if (!value) return true;
    const pages = Number(value);
    return /^\d{1,6}$/.test(value) && pages >= 1 && pages <= MAX_PAGES;
  });

/** Authors typed as a comma-separated list. */
const authorsField = string()
  .trim()
  .defined()
  .test("authors", `List up to ${MAX_AUTHORS} authors, separated by commas.`, (value) => {
    const names = splitAuthors(value);
    return names.length <= MAX_AUTHORS && names.every((name) => name.length <= AUTHOR_MAX_LENGTH);
  });

/** "Neil Gaiman, Terry Pratchett" → both names, without blanks or repeats. */
export function splitAuthors(value: string): string[] {
  const names = value
    .split(",")
    .map((name) => name.trim().replace(/\s+/g, " "))
    .filter(Boolean);
  return [...new Set(names)];
}

/** A book entered by hand. */
export const manualBookSchema = object({
  title: singleLineText(TITLE_MAX_LENGTH).required("Enter a title."),
  authors: authorsField,
  year: yearField,
  pages: pagesField,
});

/** The details a person edits on any book. */
export const bookDetailsSchema = object({
  title: singleLineText(TITLE_MAX_LENGTH).required("Enter a title."),
  authors: authorsField,
  year: yearField,
  pages: pagesField,
  recommendedBy: singleLineText(RECOMMENDED_BY_MAX_LENGTH),
  notes: multiLineText(NOTES_MAX_LENGTH),
});

export const highlightSchema = object({
  text: multiLineText(HIGHLIGHT_MAX_LENGTH).required("Enter the passage."),
  page: pagesField,
  note: multiLineText(HIGHLIGHT_NOTE_MAX_LENGTH),
});

export function optionalNumber(value: string): number | null {
  return value.trim() ? Number(value) : null;
}
