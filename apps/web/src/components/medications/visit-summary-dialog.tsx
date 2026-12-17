"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { AiVisitSummary, AiVisitSummaryRequest } from "@orbit/contracts";
import { Copy, Pencil } from "lucide-react";
import { useId, useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { processingLabel } from "@/lib/ai";
import {
  VISIT_SUMMARY_DAYS,
  type VisitSummaryFormValues,
  visitSummarySchema,
} from "@/lib/medications";
import { markdownToDocument } from "@/lib/note-content";
import { formatCalendarDate } from "@/utils/dates";

import { DocReader } from "../projects/doc-reader";

/**
 * A factual page about your medications for a doctor or pharmacist: AI writes it from what
 * Orbit counted, you read it, then copy it or keep it as a note. Nothing is saved until then.
 */
export function VisitSummaryDialog({
  onWrite,
  onSave,
  onClose,
}: {
  onWrite: (body: AiVisitSummaryRequest) => Promise<AiVisitSummary>;
  /** Saves the summary as a note; throws to show the API's message. */
  onSave: (summary: AiVisitSummary) => Promise<void>;
  onClose: () => void;
}) {
  const focusId = useId();
  const [summary, setSummary] = useState<AiVisitSummary | null>(null);
  const [copied, setCopied] = useState(false);
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: busy },
  } = useForm<VisitSummaryFormValues>({
    resolver: yupResolver(visitSummarySchema),
    defaultValues: { days: "30", focus: "" },
  });

  async function write(values: VisitSummaryFormValues) {
    try {
      setSummary(await onWrite({ days: Number(values.days), focus: values.focus.trim() }));
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t write the summary. Try again."),
      });
    }
  }

  async function save(close: () => void) {
    if (!summary) return;
    try {
      await onSave(summary);
      close();
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t save the note. Try again."),
      });
    }
  }

  async function copy() {
    if (!summary) return;
    await navigator.clipboard.writeText(`# ${summary.title}\n\n${summary.markdown}`);
    setCopied(true);
  }

  return (
    <DialogShell
      title="Summary for an appointment"
      description="Facts from your log for a doctor or pharmacist. Not medical advice."
      busy={busy}
      onClose={onClose}
      onSubmit={(event, close) => {
        if (summary) {
          event.preventDefault();
          void handleSubmit(() => save(close))(event);
        } else {
          void handleSubmit(write)(event);
        }
      }}
      submitLabel={summary ? "Save as note" : busy ? "Writing…" : "Write summary"}
      wide
    >
      {summary ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">{summary.title}</h3>
              <p className="text-xs text-muted-foreground">
                {formatCalendarDate(summary.start)} to {formatCalendarDate(summary.end)} · By{" "}
                {summary.provider_name} · {processingLabel(summary.processing)}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button variant="ghost" size="sm" onClick={() => setSummary(null)}>
                <Pencil aria-hidden="true" />
                Change
              </Button>
              <Button variant="soft" size="sm" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <div className="max-h-[45vh] overflow-y-auto rounded-xl border bg-card p-4">
            <DocReader content={markdownToDocument(summary.markdown)} label="Summary" />
          </div>
          <p className="text-xs text-muted-foreground">
            Read it through before you share it: AI can get things wrong.
          </p>
        </div>
      ) : busy ? (
        <div aria-busy="true" aria-label="Writing the summary" className="space-y-3">
          <Skeleton className="h-5 w-48" />
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-5/6 text-sm" />
          <SkeletonText className="w-2/3 text-sm" />
        </div>
      ) : (
        <>
          <SelectField
            control={control}
            name="days"
            label="Look back over"
            options={VISIT_SUMMARY_DAYS.map((days) => ({
              value: String(days),
              label: `The last ${days} days`,
            }))}
          />
          <div className="space-y-1.5">
            <label htmlFor={focusId} className="text-sm font-medium">
              Things to mention (optional)
            </label>
            <Textarea
              id={focusId}
              rows={3}
              placeholder="Dizzy in the mornings; running out of inhaler sooner"
              {...register("focus")}
            />
            {errors.focus?.message ? (
              <p className="text-xs font-medium text-destructive">{errors.focus.message}</p>
            ) : null}
          </div>
        </>
      )}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
