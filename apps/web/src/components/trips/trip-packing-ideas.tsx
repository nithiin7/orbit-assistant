"use client";

import type { AiPackingIdea, AiPackingIdeas, CreateTripPackingItemRequest } from "@orbit/contracts";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { processingLabel } from "@/lib/ai";
import { PACKING_CATEGORIES } from "@/lib/trips";

/** The request for ideas, started when the dialog was opened. */
export type PackingIdeasRequest = {
  status: "idle" | "pending" | "error" | "success";
  data: AiPackingIdeas | undefined;
  error: Error | null;
  retry: () => void;
};

/** AI ideas for what to pack, all ticked; the ticked ones are added to the list. */
export function PackingIdeasDialog({
  suggest,
  onAdd,
  onClose,
}: {
  suggest: PackingIdeasRequest;
  /** Throws to show the API's message in the dialog. */
  onAdd: (items: CreateTripPackingItemRequest[]) => Promise<void>;
  onClose: () => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ideas = suggest.data?.items ?? [];
  const picked = ideas.filter((idea) => !skipped.has(idea.label));

  function toggle(idea: AiPackingIdea, on: boolean) {
    setSkipped((current) => {
      const next = new Set(current);
      if (on) next.delete(idea.label);
      else next.add(idea.label);
      return next;
    });
  }

  async function save(close: () => void) {
    if (picked.length === 0) {
      setError("Choose at least one thing to add.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onAdd(picked.map(({ label, category, quantity }) => ({ label, category, quantity })));
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogShell
      title="Packing ideas"
      description="Things that aren’t on your list yet, for where and when you’re going."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        void save(close);
      }}
      submitLabel={picked.length > 0 ? `Add ${picked.length}` : "Add"}
    >
      {suggest.status === "pending" || suggest.status === "idle" ? (
        <div className="space-y-2">
          <span className="sr-only">Thinking of things to pack…</span>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : suggest.status === "error" ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{describeApiError(suggest.error, "Couldn’t get ideas. Try again.")}</p>
          <Button type="button" variant="outline" size="sm" onClick={suggest.retry}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <fieldset>
            <legend className="sr-only">Ideas</legend>
            <ul className="max-h-80 divide-y overflow-y-auto rounded-xl border">
              {ideas.map((idea) => (
                <li key={idea.label}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                    <Checkbox
                      className="mt-0.5"
                      checked={!skipped.has(idea.label)}
                      onChange={(event) => toggle(idea, event.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">
                        {idea.quantity > 1 ? `${idea.quantity} × ` : ""}
                        {idea.label}
                      </span>
                      {idea.reason ? (
                        <span className="block text-xs text-muted-foreground">{idea.reason}</span>
                      ) : null}
                    </span>
                    <span className="shrink-0 text-xs text-muted-foreground">
                      {PACKING_CATEGORIES.find((entry) => entry.value === idea.category)?.label}
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
          {suggest.data ? (
            <p className="text-xs text-muted-foreground">
              Suggested by {suggest.data.provider_name} ({processingLabel(suggest.data.processing)}
              ). Check before you rely on it.
            </p>
          ) : null}
        </>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
