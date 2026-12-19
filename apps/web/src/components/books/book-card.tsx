"use client";

import type { Book, BookStatus } from "@orbit/contracts";
import {
  ArrowUpToLine,
  BookOpen,
  Check,
  CirclePause,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Trash2,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import { Menu, type MenuItem } from "@/components/ui/menu";
import { Stars } from "@/components/watchlist/star-rating";
import { FORMAT_LABELS, metaLine, nudgedProgress, progressBadge, progressLabel } from "@/lib/books";
import { cn } from "@/utils/common";

import { BookCover } from "./book-cover";

export type BookActions = {
  open: (book: Book) => void;
  setStatus: (book: Book, status: BookStatus) => void;
  /** Log a little more progress: ten pages, or ten percent. */
  nudge: (book: Book) => void;
  moveToTop: (book: Book) => void;
  remove: (book: Book) => void;
};

/** The quick actions that fit a book's status, for its menu. */
function menuItems(book: Book, actions: BookActions, first: boolean): MenuItem[] {
  const items: MenuItem[] = [];
  const add = (entry: Omit<MenuItem, "id">) => items.push({ ...entry, id: entry.label });
  switch (book.status) {
    case "want":
      add({
        label: "Start reading",
        icon: BookOpen,
        onSelect: () => actions.setStatus(book, "reading"),
      });
      add({ label: "Mark read", icon: Check, onSelect: () => actions.setStatus(book, "read") });
      if (!first) {
        add({
          label: "Read next",
          description: "Move to the front of the queue",
          icon: ArrowUpToLine,
          onSelect: () => actions.moveToTop(book),
        });
      }
      break;
    case "reading":
      add({ label: "Mark read", icon: Check, onSelect: () => actions.setStatus(book, "read") });
      add({
        label: "Stop for now",
        description: "Move to Dropped",
        icon: CirclePause,
        onSelect: () => actions.setStatus(book, "dropped"),
      });
      break;
    case "read":
      add({
        label: "Read again",
        icon: RotateCcw,
        onSelect: () => actions.setStatus(book, "reading"),
      });
      break;
    case "dropped":
      add({
        label: "Pick back up",
        icon: BookOpen,
        onSelect: () => actions.setStatus(book, "reading"),
      });
      add({
        label: "Back to Want to read",
        icon: RotateCcw,
        onSelect: () => actions.setStatus(book, "want"),
      });
      break;
  }
  add({
    label: "Remove",
    icon: Trash2,
    destructive: true,
    group: "danger",
    onSelect: () => actions.remove(book),
  });
  return items;
}

/** A cover card in the grid. The card opens the book; its menu holds quick actions. */
export function BookCard({
  workspaceId,
  book,
  actions,
  first,
  pending,
}: {
  workspaceId: string;
  book: Book;
  actions: BookActions;
  /** The front of the queue, marked "Up next". */
  first: boolean;
  pending: boolean;
}) {
  const badge = book.status === "reading" ? progressBadge(book) : null;
  const meta = metaLine(book);
  return (
    <li className={cn("group relative", pending && "opacity-60")}>
      <button
        type="button"
        onClick={() => actions.open(book)}
        className="block w-full rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
      >
        <BookCover
          workspaceId={workspaceId}
          book={book}
          className="rounded-l-md rounded-r-xl shadow-elevation-1 ring-1 ring-black/5 transition-[translate,box-shadow] duration-200 group-hover:-translate-y-0.5 group-hover:shadow-elevation-2 motion-reduce:transition-none dark:ring-white/10"
        />
        <span className="mt-2 block space-y-0.5 px-0.5">
          <span className="line-clamp-2 text-sm leading-snug font-medium">{book.title}</span>
          <span className="line-clamp-1 block text-xs text-muted-foreground">
            {meta || FORMAT_LABELS[book.format]}
          </span>
          {book.rating ? <Stars rating={book.rating} className="pt-0.5" /> : null}
        </span>
      </button>

      {/* Badges sit on the cover without taking focus. */}
      <span className="pointer-events-none absolute inset-x-2 top-2 flex flex-wrap items-start gap-1">
        {first && book.status === "want" ? (
          <span className="rounded-full bg-brand px-2 py-0.5 text-[11px] font-semibold text-brand-foreground shadow-elevation-1">
            Up next
          </span>
        ) : null}
        {badge ? (
          <span className="rounded-full bg-black/65 px-2 py-0.5 text-[11px] font-semibold text-white tabular-nums backdrop-blur-sm">
            {badge}
          </span>
        ) : null}
      </span>
      <div className="absolute top-1.5 right-1.5 transition-opacity duration-150 group-focus-within:opacity-100 group-hover:opacity-100 motion-reduce:transition-none [@media(hover:hover)]:opacity-0">
        <Menu
          items={menuItems(book, actions, first)}
          variant="ghost"
          size="icon"
          chevron={false}
          align="end"
          aria-label={`Actions for ${book.title}`}
          className="size-7 rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/70 hover:text-white"
        >
          <MoreHorizontal aria-hidden="true" />
        </Menu>
      </div>
    </li>
  );
}

/** A wide card on the "Continue reading" shelf, with progress and one quick step. */
export function ContinueCard({
  workspaceId,
  book,
  actions,
  pending,
}: {
  workspaceId: string;
  book: Book;
  actions: BookActions;
  pending: boolean;
}) {
  const label = progressLabel(book) ?? "Not started yet";
  const percent = Math.round(book.progress_fraction * 100);
  const step = nudgedProgress(book);
  const stepLabel = "page" in step ? "+10 pages" : "+10%";

  return (
    <li className="w-[17.5rem] shrink-0 snap-start">
      <div className="flex h-full gap-3 rounded-xl border bg-card p-2.5 shadow-elevation-1">
        <button
          type="button"
          onClick={() => actions.open(book)}
          className="w-16 shrink-0 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
          aria-label={`Open ${book.title}`}
        >
          <BookCover workspaceId={workspaceId} book={book} compact className="rounded-md" />
        </button>
        <div className="flex min-w-0 flex-1 flex-col">
          <p className="truncate text-sm font-semibold">{book.title}</p>
          <p className="truncate text-xs text-muted-foreground">{label}</p>
          <div
            className="mt-2 h-1.5 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label={`${book.title} progress`}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
          >
            <div
              className="h-full rounded-full bg-brand transition-[width] duration-300 motion-reduce:transition-none"
              style={{ width: `${percent}%` }}
            />
          </div>
          <div className="mt-auto flex gap-1.5 pt-2">
            <Button
              size="sm"
              variant="soft"
              className="flex-1"
              disabled={pending}
              onClick={() => actions.nudge(book)}
              aria-label={`Read ${"page" in step ? "10 more pages" : "10% more"} of ${book.title}`}
            >
              <Plus aria-hidden="true" />
              {stepLabel.slice(1)}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending}
              onClick={() => actions.setStatus(book, "read")}
              aria-label={`Mark ${book.title} read`}
            >
              <Check aria-hidden="true" />
              Done
            </Button>
          </div>
        </div>
      </div>
    </li>
  );
}
