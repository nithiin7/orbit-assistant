"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { BookHighlight, CreateBookHighlightRequest } from "@orbit/contracts";
import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";
import type { InferType } from "yup";

import { describeApiError } from "@/api/client";
import { FormAlert, FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Menu } from "@/components/ui/menu";
import { Textarea } from "@/components/ui/textarea";
import { highlightSchema, optionalNumber } from "@/lib/books";
import { cn } from "@/utils/common";

export type HighlightActions = {
  /** Save changes to a highlight; rejects with the API's error. */
  update: (highlight: BookHighlight, changes: CreateBookHighlightRequest) => Promise<void>;
  remove: (highlight: BookHighlight) => void;
};

/** A form for a new highlight, or for editing one. */
export function HighlightForm({
  initial,
  submitLabel,
  onSubmit,
  onCancel,
}: {
  initial?: BookHighlight;
  submitLabel: string;
  /** Rejects with the API's error, shown in the form. */
  onSubmit: (body: CreateBookHighlightRequest) => Promise<void>;
  onCancel?: () => void;
}) {
  const id = useId();
  const {
    register,
    handleSubmit,
    reset,
    setError,
    formState: { errors, isSubmitting },
  } = useForm({
    resolver: yupResolver(highlightSchema),
    defaultValues: {
      text: initial?.text ?? "",
      page: initial?.page ? String(initial.page) : "",
      note: initial?.note ?? "",
    },
  });

  async function save(values: InferType<typeof highlightSchema>) {
    try {
      await onSubmit({ text: values.text, page: optionalNumber(values.page), note: values.note });
      if (!initial) reset();
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t save the highlight. Try again."),
      });
    }
  }

  return (
    <form
      noValidate
      aria-label={initial ? "Edit highlight" : "New highlight"}
      onSubmit={(event) => void handleSubmit(save)(event)}
      className="space-y-3"
    >
      <div className="space-y-1.5">
        <label htmlFor={`${id}-text`} className="block text-sm font-medium">
          Passage
        </label>
        <Textarea
          id={`${id}-text`}
          rows={3}
          placeholder="A line worth keeping…"
          className="font-serif"
          {...register("text")}
          aria-invalid={errors.text ? true : undefined}
          aria-describedby={errors.text ? `${id}-text-error` : undefined}
        />
        {errors.text?.message ? (
          <p id={`${id}-text-error`} className="text-xs font-medium text-destructive">
            {errors.text.message}
          </p>
        ) : null}
      </div>
      <div className="grid gap-3 sm:grid-cols-[6rem_1fr]">
        <FormField
          label="Page"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Optional"
          {...register("page")}
          error={errors.page?.message}
        />
        <FormField
          label="Your note"
          autoComplete="off"
          placeholder="Why it stood out (optional)"
          {...register("note")}
          error={errors.note?.message}
        />
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
      <div className="flex justify-end gap-2">
        {onCancel ? (
          <Button variant="ghost" size="sm" disabled={isSubmitting} onClick={onCancel}>
            Cancel
          </Button>
        ) : null}
        <Button type="submit" size="sm" disabled={isSubmitting}>
          {isSubmitting ? "Saving…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

/** One highlight as a quote, with its page and note. Editing happens in place. */
export function HighlightItem({
  highlight,
  actions,
  source,
}: {
  highlight: BookHighlight;
  actions: HighlightActions;
  /** The book, for lists that mix books. */
  source?: React.ReactNode;
}) {
  const [editing, setEditing] = useState(false);
  const preview = highlight.text.length > 40 ? `${highlight.text.slice(0, 40)}…` : highlight.text;

  if (editing) {
    return (
      <li className="rounded-xl border bg-card p-3.5">
        <HighlightForm
          initial={highlight}
          submitLabel="Save"
          onSubmit={async (body) => {
            await actions.update(highlight, body);
            setEditing(false);
          }}
          onCancel={() => setEditing(false)}
        />
      </li>
    );
  }

  return (
    <li className="group relative rounded-xl border bg-card py-3 pr-11 pl-4">
      <span
        aria-hidden="true"
        className="absolute inset-y-3 left-0 w-1 rounded-r-full bg-event-amber/70"
      />
      <blockquote className="font-serif text-[15px] leading-relaxed text-pretty whitespace-pre-line">
        {highlight.text}
      </blockquote>
      {highlight.note ? (
        <p className="mt-1.5 text-sm text-pretty text-muted-foreground">{highlight.note}</p>
      ) : null}
      {source || highlight.page ? (
        <p
          className={cn("mt-2 flex flex-wrap items-center gap-x-1.5 text-xs text-muted-foreground")}
        >
          {source}
          {source && highlight.page ? <span aria-hidden="true">·</span> : null}
          {highlight.page ? <span>Page {highlight.page}</span> : null}
        </p>
      ) : null}
      <div className="absolute top-2 right-2">
        <Menu
          variant="ghost"
          size="icon"
          chevron={false}
          align="end"
          aria-label={`Actions for highlight “${preview}”`}
          className="size-7"
          items={[
            { id: "edit", label: "Edit", icon: Pencil, onSelect: () => setEditing(true) },
            {
              id: "delete",
              label: "Delete",
              icon: Trash2,
              destructive: true,
              group: "danger",
              onSelect: () => actions.remove(highlight),
            },
          ]}
        >
          <MoreHorizontal aria-hidden="true" />
        </Menu>
      </div>
    </li>
  );
}
