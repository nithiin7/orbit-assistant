"use client";

import type {
  AiItineraryIdea,
  AiItineraryIdeas,
  AiItineraryRequest,
  CreateTripItineraryItemRequest,
} from "@orbit/contracts";
import { useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { processingLabel } from "@/lib/ai";
import { formatDayHeading, ideaKey, itemTimeText, ITINERARY_PACES } from "@/lib/trips";
import { cn } from "@/utils/common";

type Pace = AiItineraryRequest["pace"];

/** Asks for a pace and what matters, then lists AI's plan by day; the ticked ones are added. */
export function ItineraryIdeasDialog({
  onSuggest,
  onAdd,
  onClose,
}: {
  onSuggest: (body: AiItineraryRequest) => Promise<AiItineraryIdeas>;
  /** Throws to show the API's message in the dialog. */
  onAdd: (items: CreateTripItineraryItemRequest[]) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [pace, setPace] = useState<Pace>("balanced");
  const [focus, setFocus] = useState("");
  const [ideas, setIdeas] = useState<AiItineraryIdeas | null>(null);
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const items = ideas?.items ?? [];
  const picked = items.filter((idea) => !skipped.has(ideaKey(idea)));
  const days = [...new Set(items.map((idea) => idea.day))];

  function toggle(idea: AiItineraryIdea, on: boolean) {
    setSkipped((current) => {
      const next = new Set(current);
      if (on) next.delete(ideaKey(idea));
      else next.add(ideaKey(idea));
      return next;
    });
  }

  async function suggest() {
    setBusy(true);
    setError(null);
    try {
      const result = await onSuggest({ pace, focus: focus.trim() });
      setIdeas(result);
      setSkipped(new Set());
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t plan the trip. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function add(close: () => void) {
    if (picked.length === 0) {
      setError("Choose at least one thing to add.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onAdd(
        picked.map(({ day, title, start_time, end_time, location, note }) => ({
          day,
          title,
          start_time,
          end_time,
          location,
          note,
        })),
      );
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those. Try again."));
    } finally {
      setBusy(false);
    }
  }

  const planning = ideas === null;

  return (
    <DialogShell
      title="Plan with AI"
      description={
        planning
          ? "A day-by-day plan for the trip’s dates, around what’s already planned and booked."
          : "Untick what you don’t want, then add the rest to the itinerary."
      }
      busy={busy}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        if (planning) void suggest();
        else void add(close);
      }}
      submitLabel={
        planning
          ? busy
            ? "Planning…"
            : "Suggest a plan"
          : picked.length > 0
            ? `Add ${picked.length}`
            : "Add"
      }
    >
      {planning ? (
        <>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Pace</legend>
            <div className="grid grid-cols-3 gap-2">
              {ITINERARY_PACES.map((option) => (
                <label
                  key={option.value}
                  className={cn(
                    "flex cursor-pointer flex-col rounded-xl border px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
                    pace === option.value
                      ? "border-brand bg-brand-subtle text-brand"
                      : "hover:bg-muted",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-pace`}
                    value={option.value}
                    checked={pace === option.value}
                    onChange={() => setPace(option.value)}
                    className="sr-only"
                  />
                  <span className="font-medium">{option.label}</span>
                  <span className="text-xs opacity-75">{option.hint}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-2">
            <label htmlFor={`${id}-focus`} className="text-sm font-medium">
              What matters on this trip? <span className="text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id={`${id}-focus`}
              rows={3}
              maxLength={500}
              value={focus}
              placeholder="Food markets, a slow morning each day, nothing too touristy"
              onChange={(event) => setFocus(event.target.value)}
            />
          </div>
          {busy ? (
            <div className="space-y-2">
              <span className="sr-only">Planning the trip…</span>
              {[0, 1, 2].map((key) => (
                <Skeleton key={key} className="h-12 rounded-xl" />
              ))}
            </div>
          ) : null}
        </>
      ) : items.length === 0 ? (
        <div className="space-y-3 text-sm">
          <p>Nothing new to suggest for these days. Try a different pace or focus.</p>
          <Button type="button" variant="outline" size="sm" onClick={() => setIdeas(null)}>
            Change the request
          </Button>
        </div>
      ) : (
        <>
          <div className="max-h-96 space-y-4 overflow-y-auto">
            {days.map((day) => (
              <fieldset key={day}>
                <legend className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                  {formatDayHeading(day)}
                </legend>
                <ul className="divide-y rounded-xl border">
                  {items
                    .filter((idea) => idea.day === day)
                    .map((idea) => (
                      <li key={ideaKey(idea)}>
                        <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                          <Checkbox
                            className="mt-0.5"
                            checked={!skipped.has(ideaKey(idea))}
                            onChange={(event) => toggle(idea, event.target.checked)}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block font-medium">{idea.title}</span>
                            {idea.location || idea.note ? (
                              <span className="block text-xs text-muted-foreground">
                                {[idea.location, idea.note].filter(Boolean).join(" · ")}
                              </span>
                            ) : null}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {itemTimeText(idea)}
                          </span>
                        </label>
                      </li>
                    ))}
                </ul>
              </fieldset>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">
              Suggested by {ideas.provider_name} ({processingLabel(ideas.processing)}). Check
              opening hours before you rely on it.
            </p>
            <Button type="button" variant="ghost" size="sm" onClick={() => setIdeas(null)}>
              Change the request
            </Button>
          </div>
        </>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
