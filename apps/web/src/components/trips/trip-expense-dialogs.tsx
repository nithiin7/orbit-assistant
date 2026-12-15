"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { RecordTripExpenseRequest } from "@orbit/contracts";
import { useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { AmountField, DateField, FormAlert, FormField, SelectField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { useFinanceSetup } from "@/hooks/use-finance";
import { useExpenseSuggestions } from "@/hooks/use-trips";
import {
  DEFAULT_CURRENCY,
  DESCRIPTION_MAX_LENGTH,
  formatMoney,
  NOTES_MAX_LENGTH,
} from "@/lib/finance";
import {
  AMOUNT_HINT,
  expenseRequestOf,
  expenseSchema,
  type ExpenseValues,
  signedAmount,
} from "@/lib/trips";
import { formatCalendarDate } from "@/utils/dates";

function serverMessage(reason: unknown): string {
  return describeApiError(reason, "Couldn’t save this. Try again.");
}

/** Record a new expense in Finance that counts towards the trip. */
export function ExpenseDialog({
  workspaceId,
  initial,
  onSave,
  onClose,
}: {
  workspaceId: string;
  initial: ExpenseValues;
  /** Throws to show the API's message in the form. */
  onSave: (body: RecordTripExpenseRequest) => Promise<void>;
  onClose: () => void;
}) {
  const { accounts, categories } = useFinanceSetup(workspaceId);
  const usable =
    accounts.status === "success"
      ? accounts.data.accounts.filter((account) => !account.archived)
      : [];
  const fallback = usable.find((account) => account.is_default) ?? usable[0];
  const notesId = useId();

  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({
    resolver: yupResolver(expenseSchema),
    defaultValues: initial,
  });
  const chosen = useWatch({ control, name: "accountId" });
  // Until the accounts load, or when none is chosen yet, the default account is used.
  const accountId = chosen || fallback?.id || "";
  const currency = usable.find((account) => account.id === accountId)?.currency ?? DEFAULT_CURRENCY;

  async function save(values: ExpenseValues, close: () => void) {
    if (!accountId) {
      setError("accountId", { message: "Choose an account." });
      return;
    }
    const body = expenseRequestOf({ ...values, accountId }, currency);
    if (body === null) {
      setError("amount", { message: AMOUNT_HINT });
      return;
    }
    try {
      await onSave(body);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  const accountOptions = usable.map((account) => ({
    value: account.id,
    label: `${account.name} · ${account.currency}`,
  }));
  const categoryOptions =
    categories.status === "success"
      ? categories.data
          .filter((category) => category.type === "expense")
          .map((category) => ({ value: category.id, label: category.name }))
      : [];
  const noAccounts = accounts.status === "success" && usable.length === 0;

  return (
    <DialogShell
      title="Record an expense"
      description="It’s saved in Finance and counts towards this trip."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Record"
    >
      {noAccounts ? (
        <p className="rounded-xl border bg-muted/30 p-3 text-sm text-muted-foreground">
          Add an account in Finance first: every expense is paid from one.
        </p>
      ) : null}
      <FormField
        label="Description"
        placeholder="Ramen in Shinjuku"
        autoComplete="off"
        maxLength={DESCRIPTION_MAX_LENGTH}
        {...register("description")}
        error={errors.description?.message}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <AmountField control={control} name="amount" label="Amount" currency={currency} />
        <DateField control={control} name="occurredOn" label="Date" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField
          control={control}
          name="accountId"
          label="Paid from"
          placeholder={
            accounts.status === "loading"
              ? "Loading accounts…"
              : (fallback?.name ?? "Choose an account")
          }
          options={accountOptions}
        />
        <SelectField
          control={control}
          name="categoryId"
          label="Category"
          placeholder="Optional"
          options={categoryOptions}
        />
      </div>
      <div className="space-y-1.5">
        <label htmlFor={notesId} className="block text-sm font-medium">
          Notes <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea id={notesId} rows={2} maxLength={NOTES_MAX_LENGTH} {...register("notes")} />
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** Pick Finance expenses from around the trip's dates to count towards it. */
export function AddExpensesDialog({
  workspaceId,
  tripId,
  onSave,
  onClose,
}: {
  workspaceId: string;
  tripId: string;
  /** Throws to show the API's message in the dialog. */
  onSave: (transactionIds: string[]) => Promise<void>;
  onClose: () => void;
}) {
  const { suggestions } = useExpenseSuggestions(workspaceId, tripId, true);
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  async function save(close: () => void) {
    if (picked.size === 0) {
      setError("Choose at least one expense.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onSave([...picked]);
      close();
    } catch (reason) {
      setError(serverMessage(reason));
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogShell
      title="Add from Finance"
      description="Expenses from the day before the trip to the day after it."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        void save(close);
      }}
      submitLabel={picked.size > 0 ? `Add ${picked.size}` : "Add"}
    >
      {suggestions.status === "loading" ? (
        <div aria-label="Loading expenses…" className="space-y-2">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : suggestions.status === "error" ? (
        <p role="alert" className="text-sm">
          {suggestions.message}
        </p>
      ) : suggestions.data.length === 0 ? (
        <p className="rounded-xl border bg-muted/30 p-4 text-sm text-muted-foreground">
          Nothing to add: there are no other expenses in Finance around the trip’s dates.
        </p>
      ) : (
        <fieldset>
          <legend className="sr-only">Expenses</legend>
          <ul className="max-h-80 divide-y overflow-y-auto rounded-xl border">
            {suggestions.data.map((expense) => (
              <li key={expense.transaction_id}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                  <Checkbox
                    checked={picked.has(expense.transaction_id)}
                    onChange={(event) => toggle(expense.transaction_id, event.target.checked)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium">{expense.description}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {formatCalendarDate(expense.occurred_on)} ·{" "}
                      {expense.category_name ?? "Uncategorized"}
                      {expense.type === "refund" ? " · Refund" : ""}
                    </span>
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {formatMoney(signedAmount(expense), expense.currency)}
                  </span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
