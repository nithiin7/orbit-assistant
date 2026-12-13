"use client";

import type { AiCategorySuggestion, FinanceCategory, FinanceTransaction } from "@orbit/contracts";
import { Sparkles } from "lucide-react";
import { useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogFooter, DialogHeader } from "@/components/ui/dialog";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCategorizeTransactions } from "@/hooks/use-ai";
import { useFinanceMutations, useTransactionHistory } from "@/hooks/use-finance";
import { useModalDialog } from "@/hooks/use-modal-dialog";
import {
  CATEGORIZE_BATCH,
  categorizeItemFor,
  categoryTypeFor,
  formatMoney,
  PRESELECT_CONFIDENCE,
  type SuggestionNote,
  UNCATEGORIZED_QUERY,
} from "@/lib/finance";
import { cn } from "@/utils/common";

import { IncludeAmounts, suggestedBy, SuggestionBadge } from "./categorize-parts";
import { LoadError } from "./panel";

type Entry = {
  transaction: FinanceTransaction;
  categoryId: string;
  /** Set while `categoryId` is the suggestion, unchanged. */
  note: SuggestionNote | null;
  selected: boolean;
};

type Review = { entries: Entry[]; unplaced: number; by: string };

type CategorizeDialogProps = {
  workspaceId: string;
  categories: readonly FinanceCategory[];
  /** Called with a message to announce once categories are applied. */
  onAnnounce: (message: string) => void;
  onClose: () => void;
};

function toReview(
  transactions: readonly FinanceTransaction[],
  suggestions: readonly AiCategorySuggestion[],
  by: string,
): Review {
  const byKey = new Map(suggestions.map((suggestion) => [suggestion.key, suggestion]));
  const entries: Entry[] = [];
  for (const transaction of transactions) {
    const suggestion = byKey.get(transaction.id);
    if (!suggestion) continue;
    entries.push({
      transaction,
      categoryId: suggestion.category_id,
      note: { confidence: suggestion.confidence, source: suggestion.source },
      selected: suggestion.confidence >= PRESELECT_CONFIDENCE,
    });
  }
  return { entries, unplaced: transactions.length - entries.length, by };
}

/**
 * Suggest categories for uncategorized transactions, review them, and apply the ones ticked.
 * Nothing changes until the person applies.
 */
export function CategorizeDialog({
  workspaceId,
  categories,
  onAnnounce,
  onClose,
}: CategorizeDialogProps) {
  const id = useId();
  const { state, reload } = useTransactionHistory(workspaceId, UNCATEGORIZED_QUERY);
  const categorize = useCategorizeTransactions(workspaceId);
  const { setCategories } = useFinanceMutations(workspaceId);
  const [includeAmounts, setIncludeAmounts] = useState(true);
  const [review, setReview] = useState<Review | null>(null);
  const busy = categorize.isPending || setCategories.isPending;
  const { close, dialogProps } = useModalDialog({ onClose, dismissible: !busy });

  async function suggest(transactions: readonly FinanceTransaction[]) {
    const items = transactions.flatMap((transaction) => categorizeItemFor(transaction) ?? []);
    try {
      const result = await categorize.mutateAsync({ items, include_amounts: includeAmounts });
      setReview(toReview(transactions, result.suggestions, suggestedBy(result)));
    } catch {
      // The error shows in the dialog.
    }
  }

  async function apply(entries: readonly Entry[]) {
    const chosen = entries.filter((entry) => entry.selected && entry.categoryId !== "");
    try {
      await setCategories.mutateAsync({
        items: chosen.map((entry) => ({
          transaction_id: entry.transaction.id,
          category_id: entry.categoryId,
        })),
      });
      onAnnounce(
        chosen.length === 1 ? "Filed 1 transaction." : `Filed ${chosen.length} transactions.`,
      );
      close();
    } catch {
      // The error shows in the dialog; nothing was saved.
    }
  }

  const change = (index: number, update: Partial<Entry>) =>
    setReview((current) =>
      current
        ? {
            ...current,
            entries: current.entries.map((entry, at) =>
              at === index ? { ...entry, ...update } : entry,
            ),
          }
        : current,
    );

  const error = categorize.isError
    ? describeApiError(categorize.error, "Couldn’t suggest categories. Try again.")
    : setCategories.isError
      ? describeApiError(setCategories.error, "Couldn’t apply the categories. Nothing changed.")
      : null;

  return (
    <Dialog
      {...dialogProps}
      aria-labelledby={`${id}-heading`}
      className="mt-[6vh] max-h-[88vh] max-w-2xl overflow-y-auto"
    >
      <div className="space-y-4 p-5">
        <DialogHeader
          titleId={`${id}-heading`}
          title="Categorize transactions"
          description={
            <p className="text-xs text-muted-foreground">
              Suggestions for transactions without a category. Nothing changes until you apply.
            </p>
          }
          onClose={close}
        />

        {state.status === "loading" ? (
          <div className="space-y-2" aria-busy="true" aria-label="Loading transactions">
            <Skeleton className="h-4 w-2/3" />
            <Skeleton className="h-9 w-44" />
          </div>
        ) : state.status === "error" ? (
          <LoadError message={state.message} onRetry={reload} />
        ) : review ? (
          <ReviewStep
            review={review}
            categories={categories}
            busy={busy}
            error={error}
            onChange={change}
            onCancel={close}
            onApply={(entries) => void apply(entries)}
          />
        ) : state.data.transactions.length === 0 ? (
          <div className="space-y-4">
            <p className="text-sm">Every transaction has a category.</p>
            <DialogFooter>
              <Button onClick={close}>Done</Button>
            </DialogFooter>
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm">
              {state.data.total > CATEGORIZE_BATCH
                ? `${state.data.total} transactions have no category. Orbit will suggest for the newest ${CATEGORIZE_BATCH}.`
                : `${state.data.total} ${state.data.total === 1 ? "transaction has" : "transactions have"} no category.`}
            </p>
            <p className="text-xs text-muted-foreground">
              Merchants you’ve filed before are matched in Orbit first. The rest go to AI with their
              description, notes, date, account, and, if you choose, amount.
            </p>
            <IncludeAmounts checked={includeAmounts} disabled={busy} onChange={setIncludeAmounts} />
            <FormAlert message={error} />
            <DialogFooter>
              <Button variant="ghost" disabled={busy} onClick={close}>
                Cancel
              </Button>
              <Button disabled={busy} onClick={() => void suggest(state.data.transactions)}>
                <Sparkles aria-hidden="true" />
                {categorize.isPending ? "Suggesting…" : "Suggest categories"}
              </Button>
            </DialogFooter>
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ReviewStep({
  review,
  categories,
  busy,
  error,
  onChange,
  onCancel,
  onApply,
}: {
  review: Review;
  categories: readonly FinanceCategory[];
  busy: boolean;
  error: string | null;
  onChange: (index: number, update: Partial<Entry>) => void;
  onCancel: () => void;
  onApply: (entries: readonly Entry[]) => void;
}) {
  const chosen = review.entries.filter((entry) => entry.selected && entry.categoryId !== "");
  return (
    <div className="space-y-4">
      <p role="status" className="text-sm text-muted-foreground">
        {review.entries.length === 0
          ? "No confident suggestions this time. "
          : `Suggestions for ${review.entries.length} transactions` +
            (review.unplaced ? `; ${review.unplaced} left for you. ` : ". ")}
        {review.by}
      </p>
      {review.entries.length > 0 ? (
        <ul aria-label="Suggested categories" className="divide-y rounded-lg border">
          {review.entries.map((entry, index) => {
            const { transaction } = entry;
            const type = categoryTypeFor(transaction.type);
            const label = `${transaction.occurred_on} ${transaction.description}`;
            return (
              <li
                key={transaction.id}
                className={cn(
                  "grid gap-2 p-3 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center",
                  !entry.selected && "bg-muted/40",
                )}
              >
                <Checkbox
                  aria-label={`Apply to ${label}`}
                  checked={entry.selected}
                  disabled={busy}
                  onChange={(event) => onChange(index, { selected: event.target.checked })}
                />
                <div className="min-w-0 space-y-1">
                  <p className="truncate text-sm font-medium" title={transaction.description}>
                    {transaction.description}
                  </p>
                  <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span>{transaction.occurred_on}</span>
                    <span className="tabular-nums">
                      {formatMoney(transaction.amount, transaction.currency)}
                    </span>
                    {entry.note ? <SuggestionBadge note={entry.note} /> : null}
                  </p>
                </div>
                <Select
                  aria-label={`Category for ${label}`}
                  className="sm:w-52"
                  value={entry.categoryId}
                  disabled={busy}
                  onValueChange={(value) =>
                    onChange(index, { categoryId: value, note: null, selected: true })
                  }
                  options={categories
                    .filter((category) => category.type === type)
                    .map((category) => ({ value: category.id, label: category.name }))}
                />
              </li>
            );
          })}
        </ul>
      ) : null}
      <FormAlert message={error} />
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {review.entries.length === 0 ? "Close" : "Cancel"}
        </Button>
        {review.entries.length > 0 ? (
          <Button disabled={busy || chosen.length === 0} onClick={() => onApply(review.entries)}>
            {busy ? "Applying…" : `Apply ${chosen.length}`}
          </Button>
        ) : null}
      </DialogFooter>
    </div>
  );
}
