"use client";

import type { AiTripBrief, AiTripRecap } from "@orbit/contracts";
import { CircleAlert, CircleCheck, Copy, NotebookPen, RefreshCw, Sparkles } from "lucide-react";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { processingLabel } from "@/lib/ai";
import { markdownToDocument } from "@/lib/note-content";

import { DocReader } from "../projects/doc-reader";

/** The state of a request started from the card. */
export type TripBriefRequest = {
  status: "idle" | "pending" | "error" | "success";
  data: AiTripBrief | undefined;
  error: Error | null;
  run: () => void;
};

/**
 * AI's read of the trip: where it stands and what needs attention. Asked for on demand, since
 * it sends the trip's plan to the AI provider. Past trips offer a written recap instead of
 * a look ahead.
 */
export function TripBriefCard({
  brief,
  past,
  onRecap,
}: {
  brief: TripBriefRequest;
  past: boolean;
  onRecap: () => void;
}) {
  return (
    <section
      aria-labelledby="trip-ai-brief"
      className="space-y-3 rounded-2xl border border-brand/20 bg-brand-subtle/30 p-4 shadow-elevation-1"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconChip icon={Sparkles} tone="brand" />
          <h3 id="trip-ai-brief" className="truncate font-semibold tracking-tight">
            {past ? "Look back" : "Trip check"}
          </h3>
        </div>
        {brief.status === "success" ? (
          <Button variant="ghost" size="sm" onClick={brief.run} aria-label="Check the trip again">
            <RefreshCw aria-hidden="true" />
          </Button>
        ) : null}
      </div>

      {brief.status === "pending" ? (
        <div aria-busy="true" aria-label="Checking the trip" className="space-y-2">
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-4/5 text-sm" />
          <Skeleton className="h-8 rounded-lg" />
        </div>
      ) : brief.status === "error" ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{describeApiError(brief.error, "Couldn’t check the trip. Try again.")}</p>
          <Button variant="outline" size="sm" onClick={brief.run}>
            Try again
          </Button>
        </div>
      ) : brief.status === "success" && brief.data ? (
        <div className="space-y-3">
          <p className="text-sm">{brief.data.summary}</p>
          {brief.data.points.length > 0 ? (
            <ul className="space-y-1.5">
              {brief.data.points.map((point) => (
                <li key={point.text} className="flex items-start gap-2 text-sm">
                  {point.tone === "good" ? (
                    <CircleCheck
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-success"
                    />
                  ) : (
                    <CircleAlert
                      aria-hidden="true"
                      className="mt-0.5 size-4 shrink-0 text-warning"
                    />
                  )}
                  <span>
                    <span className="sr-only">{point.tone === "good" ? "Done: " : "To do: "}</span>
                    {point.text}
                  </span>
                </li>
              ))}
            </ul>
          ) : null}
          <p className="text-xs text-muted-foreground">
            By {brief.data.provider_name} ({processingLabel(brief.data.processing)}). Check before
            you rely on it.
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          {past
            ? "Get a quick look back at what you planned, booked, and spent."
            : "Spot gaps before you go: nights without a stay, empty days, packing, and budget."}
        </p>
      )}

      <div className="flex flex-wrap gap-2">
        {brief.status === "idle" ? (
          <Button variant="soft" size="sm" onClick={brief.run}>
            <Sparkles aria-hidden="true" />
            {past ? "Sum it up" : "Check my trip"}
          </Button>
        ) : null}
        {past ? (
          <Button variant="ghost" size="sm" onClick={onRecap}>
            <NotebookPen aria-hidden="true" />
            Write a recap
          </Button>
        ) : null}
      </div>
    </section>
  );
}

/** AI writes a recap of a past trip; it's read, copied, or kept as a note. Nothing is saved
 * until then. */
export function TripRecapDialog({
  onWrite,
  onSave,
  onClose,
}: {
  onWrite: () => Promise<AiTripRecap>;
  /** Saves the recap as a note; throws to show the API's message. */
  onSave: (recap: AiTripRecap) => Promise<void>;
  onClose: () => void;
}) {
  const [recap, setRecap] = useState<AiTripRecap | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function write() {
    setBusy(true);
    setError(null);
    try {
      setRecap(await onWrite());
      setCopied(false);
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t write the recap. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function save(close: () => void) {
    if (!recap) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(recap);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t save the note. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!recap) return;
    await navigator.clipboard.writeText(`# ${recap.title}\n\n${recap.markdown}`);
    setCopied(true);
  }

  return (
    <DialogShell
      title="Trip recap"
      description="A look back at the trip from its plan, bookings, and spending."
      busy={busy}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        if (recap) void save(close);
        else void write();
      }}
      submitLabel={recap ? "Save as note" : busy ? "Writing…" : "Write recap"}
      wide
    >
      {recap ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">{recap.title}</h3>
              <p className="text-xs text-muted-foreground">
                By {recap.provider_name} · {processingLabel(recap.processing)}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => void write()}>
                <RefreshCw aria-hidden="true" />
                Rewrite
              </Button>
              <Button variant="soft" size="sm" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <div className="max-h-[45vh] overflow-y-auto rounded-xl border bg-card p-4">
            <DocReader content={markdownToDocument(recap.markdown)} label="Recap" />
          </div>
        </div>
      ) : busy ? (
        <div aria-busy="true" aria-label="Writing the recap" className="space-y-3">
          <Skeleton className="h-5 w-48" />
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-5/6 text-sm" />
          <SkeletonText className="w-2/3 text-sm" />
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">
          The trip’s days, places, bookings, and spending totals are sent to your AI provider.
          Booking references and notes stay in Orbit.
        </p>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
