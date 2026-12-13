"use client";

import type { AiCategorizeResult } from "@orbit/contracts";

import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import { processingLabel } from "@/lib/ai";
import { suggestionLabel, type SuggestionNote } from "@/lib/finance";

/** Whether amounts go to the AI provider with the rest of each transaction. */
export function IncludeAmounts({
  checked,
  disabled,
  onChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
      <Checkbox
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
      />
      Include amounts
    </label>
  );
}

/** Where a suggested category came from, and how sure it is. */
export function SuggestionBadge({ note }: { note: SuggestionNote }) {
  return (
    <Badge variant="outline" title="Suggested category: check it before saving">
      {suggestionLabel(note)}
    </Badge>
  );
}

/** "Learned from your history", or which provider suggested and where it ran. */
export function suggestedBy(result: AiCategorizeResult): string {
  if (result.provider_name === null || result.processing === null) {
    return "Learned from your history; nothing was sent to AI.";
  }
  return `Suggested by ${result.provider_name} (${processingLabel(result.processing)}).`;
}
