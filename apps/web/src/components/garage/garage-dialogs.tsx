"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { Currency } from "@orbit/contracts";
import { BellRing, Landmark } from "lucide-react";
import { useId } from "react";
import {
  type Control,
  type FieldValues,
  type Path,
  useForm,
  type UseFormRegister,
  useWatch,
} from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { AmountField, DateField, FormAlert, FormField, SelectField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useDocumentList } from "@/hooks/use-documents";
import { useFinanceSetup } from "@/hooks/use-finance";
import { CURRENCY_OPTIONS } from "@/lib/finance";
import {
  BODY_STYLE_OPTIONS,
  FUEL_TYPE_OPTIONS,
  FUEL_UNIT_OPTIONS,
  fuelSchema,
  type FuelValues,
  INSURANCE_TYPE_OPTIONS,
  NOTES_MAX_LENGTH,
  PAINT_COLOURS,
  PAPER_KIND_OPTIONS,
  paperSchema,
  type PaperValues,
  serviceSchema,
  type ServiceValues,
  vehicleSchema,
  type VehicleValues,
} from "@/lib/garage";
import { cn } from "@/utils/common";

import { VehicleSilhouette } from "./vehicle-silhouette";

type DialogProps<V> = {
  title: string;
  initial: V;
  /** Throws to show the API's message in the form. */
  onSave: (values: V) => Promise<void>;
  /** Called once the dialog has closed, whether saved or cancelled. */
  onClose: () => void;
};

function serverMessage(reason: unknown): string {
  return describeApiError(reason, "Couldn’t save this. Try again.");
}

// Shared fields

function NotesField<F extends FieldValues>({
  register,
  name,
  label,
  placeholder,
  error,
  rows = 2,
}: {
  register: UseFormRegister<F>;
  name: Path<F>;
  label: string;
  placeholder?: string;
  error?: string;
  rows?: number;
}) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label}
      </label>
      <Textarea
        id={id}
        rows={rows}
        placeholder={placeholder}
        maxLength={NOTES_MAX_LENGTH}
        {...register(name)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
      />
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

type FinanceFieldValues = { record: boolean; accountId: string; categoryId: string };

/** "Also record it in Finance": an expense from one of your accounts in the entry's currency. */
function FinanceFields<F extends FieldValues & FinanceFieldValues>({
  workspaceId,
  control,
  register,
  currency,
  hint,
}: {
  workspaceId: string;
  control: Control<F>;
  register: UseFormRegister<F>;
  currency: Currency;
  hint: string;
}) {
  const { accounts, categories } = useFinanceSetup(workspaceId);
  const record = useWatch({ control, name: "record" as Path<F> }) as boolean;
  const accountOptions =
    accounts.status === "success"
      ? accounts.data.accounts
          .filter((account) => !account.archived && account.currency === currency)
          .map((account) => ({ value: account.id, label: account.name }))
      : [];
  const categoryOptions =
    categories.status === "success"
      ? categories.data
          .filter((category) => category.type === "expense")
          .map((category) => ({ value: category.id, label: category.name }))
      : [];
  return (
    <div className="space-y-3 rounded-xl border bg-muted/30 p-4">
      <label className="flex items-start gap-2.5 text-sm">
        <Checkbox {...register("record" as Path<F>)} className="mt-0.5" />
        <span>
          <span className="flex items-center gap-1.5 font-medium">
            <Landmark className="size-3.5 text-muted-foreground" aria-hidden="true" />
            Also record it in Finance
          </span>
          <span className="block text-xs text-muted-foreground">{hint}</span>
        </span>
      </label>
      {record ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            control={control}
            name={"accountId" as Path<F>}
            label="Paid from"
            placeholder={accounts.status === "loading" ? "Loading accounts…" : "Choose an account"}
            options={accountOptions}
          />
          <SelectField
            control={control}
            name={"categoryId" as Path<F>}
            label="Category"
            placeholder="Optional"
            options={categoryOptions}
          />
        </div>
      ) : null}
    </div>
  );
}

function ColourPicker({ value, onChange }: { value: string; onChange: (colour: string) => void }) {
  const customId = useId();
  const preset = PAINT_COLOURS.some((option) => option.value === value.toLowerCase());
  return (
    <fieldset className="space-y-1.5">
      <legend className="text-sm font-medium">Colour</legend>
      <div className="flex flex-wrap items-center gap-1.5">
        {PAINT_COLOURS.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={value.toLowerCase() === option.value}
            aria-label={option.label}
            title={option.label}
            onClick={() => onChange(option.value)}
            style={{ backgroundColor: option.value }}
            className={cn(
              "size-7 rounded-full border outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2",
              value.toLowerCase() === option.value &&
                "ring-2 ring-foreground ring-offset-2 ring-offset-popover",
            )}
          />
        ))}
        <label
          htmlFor={customId}
          className={cn(
            "relative flex size-7 cursor-pointer items-center justify-center overflow-hidden rounded-full border bg-[conic-gradient(red,yellow,lime,cyan,blue,magenta,red)] focus-within:ring-2 focus-within:ring-ring",
            !preset && "ring-2 ring-foreground ring-offset-2 ring-offset-popover",
          )}
          title="Another colour"
        >
          <span className="sr-only">Another colour</span>
          <input
            id={customId}
            type="color"
            value={value}
            onChange={(event) => onChange(event.target.value)}
            className="absolute inset-0 cursor-pointer opacity-0"
          />
        </label>
      </div>
    </fieldset>
  );
}

// Vehicles

export function VehicleDialog({ title, initial, onSave, onClose }: DialogProps<VehicleValues>) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(vehicleSchema), defaultValues: initial });
  const [bodyStyle, colour, currency] = useWatch({
    control,
    name: ["bodyStyle", "colour", "currency"],
  });

  async function save(values: VehicleValues, close: () => void) {
    try {
      await onSave(values);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  return (
    <DialogShell
      title={title}
      description="Only you see your vehicles. Nothing is looked up online."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Save"
      wide
    >
      <div className="flex items-center gap-4 rounded-xl border bg-muted/30 px-4 py-3">
        <VehicleSilhouette bodyStyle={bodyStyle} colour={colour} className="w-32" />
        <ColourPicker
          value={colour}
          onChange={(value) => setValue("colour", value, { shouldDirty: true })}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Make"
          placeholder="Maruti, Honda, Tata…"
          autoComplete="off"
          autoFocus
          {...register("make")}
          error={errors.make?.message}
        />
        <FormField
          label="Model"
          placeholder="Swift, City, Nexon…"
          autoComplete="off"
          {...register("model")}
          error={errors.model?.message}
        />
        <FormField
          label="Variant"
          hint="Optional"
          placeholder="VXi, ZX…"
          autoComplete="off"
          {...register("variant")}
          error={errors.variant?.message}
        />
        <FormField
          label="Nickname"
          hint="Optional"
          placeholder="The red one"
          autoComplete="off"
          {...register("nickname")}
          error={errors.nickname?.message}
        />
        <SelectField control={control} name="bodyStyle" label="Body" options={BODY_STYLE_OPTIONS} />
        <SelectField control={control} name="fuelType" label="Fuel" options={FUEL_TYPE_OPTIONS} />
        <FormField
          label="Registration number"
          hint="Optional"
          placeholder="KA 01 AB 1234"
          autoComplete="off"
          className="uppercase"
          {...register("registration")}
          error={errors.registration?.message}
        />
        <FormField
          label="Year"
          hint="Optional"
          inputMode="numeric"
          placeholder="2022"
          autoComplete="off"
          {...register("year")}
          error={errors.year?.message}
        />
        <FormField
          label="Odometer (km)"
          hint="Optional"
          inputMode="numeric"
          placeholder="45,210"
          autoComplete="off"
          {...register("odometer")}
          error={errors.odometer?.message}
        />
        <DateField control={control} name="purchasedOn" label="Bought on" clearable />
      </div>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <AmountField
          control={control}
          name="purchasePrice"
          label="Price paid"
          hint="Optional"
          currency={currency}
        />
        <SelectField
          control={control}
          name="currency"
          label="Currency"
          options={CURRENCY_OPTIONS}
        />
      </div>
      <details className="group rounded-xl border px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring">
          Chassis, engine, and notes
        </summary>
        <div className="mt-4 space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Chassis number"
              hint="Shown masked"
              autoComplete="off"
              {...register("chassis")}
              error={errors.chassis?.message}
            />
            <FormField
              label="Engine number"
              hint="Shown masked"
              autoComplete="off"
              {...register("engine")}
              error={errors.engine?.message}
            />
          </div>
          <NotesField
            register={register}
            name="notes"
            label="Notes"
            placeholder="Tyre sizes, the key code, who services it…"
            error={errors.notes?.message}
          />
        </div>
      </details>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

// Papers

export function PaperDialog({
  workspaceId,
  title,
  initial,
  adding,
  onSave,
  onClose,
}: DialogProps<PaperValues> & {
  workspaceId: string;
  /** Only new papers can pick a kind or be recorded in Finance. */
  adding: boolean;
}) {
  const documents = useDocumentList(workspaceId, { sort: "title", order: "asc", limit: 100 });
  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(paperSchema), defaultValues: initial });
  const [kind, currency, remind] = useWatch({ control, name: ["kind", "currency", "remind"] });
  const insurance = kind === "insurance";
  const documentOptions =
    documents.state.status === "success"
      ? documents.state.data.documents.map((document) => ({
          value: document.id,
          label: document.title,
        }))
      : [];

  async function save(values: PaperValues, close: () => void) {
    try {
      await onSave(values);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  return (
    <DialogShell
      title={title}
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Save"
      wide
    >
      {adding ? (
        <div className={cn("grid gap-4", kind === "other" && "sm:grid-cols-2")}>
          <SelectField
            control={control}
            name="kind"
            label="Paper"
            options={PAPER_KIND_OPTIONS}
            onValueChange={(value) => {
              if (value !== "other") setValue("label", "");
            }}
          />
          {kind === "other" ? (
            <FormField
              label="Name"
              placeholder="FASTag, parking pass…"
              autoComplete="off"
              {...register("label")}
              error={errors.label?.message}
            />
          ) : null}
        </div>
      ) : kind === "other" ? (
        <FormField
          label="Name"
          placeholder="FASTag, parking pass…"
          autoComplete="off"
          {...register("label")}
          error={errors.label?.message}
        />
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={insurance ? "Insurer" : "Issued by"}
          hint="Optional"
          autoComplete="off"
          {...register("provider")}
          error={errors.provider?.message}
        />
        <FormField
          label={insurance ? "Policy number" : "Number"}
          hint="Optional"
          autoComplete="off"
          {...register("number")}
          error={errors.number?.message}
        />
        <DateField control={control} name="startsOn" label="Valid from" clearable />
        <div className="space-y-1.5">
          <DateField
            control={control}
            name="expiresOn"
            label="Valid until"
            clearable
            placeholder="Never lapses"
          />
          {errors.expiresOn?.message ? (
            <p className="text-xs font-medium text-destructive">{errors.expiresOn.message}</p>
          ) : null}
        </div>
      </div>

      {insurance ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectField
            control={control}
            name="insuranceType"
            label="Cover"
            placeholder="Optional"
            options={INSURANCE_TYPE_OPTIONS}
          />
          <FormField
            label="No-claim bonus %"
            hint="Optional"
            inputMode="numeric"
            placeholder="20"
            autoComplete="off"
            {...register("noClaimBonus")}
            error={errors.noClaimBonus?.message}
          />
        </div>
      ) : null}

      <div
        className={cn(
          "grid gap-4",
          insurance
            ? "sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_7rem]"
            : "sm:grid-cols-[minmax(0,1fr)_7rem]",
        )}
      >
        <AmountField
          control={control}
          name="cost"
          label={insurance ? "Premium" : "Cost"}
          hint="Optional"
          currency={currency}
        />
        {insurance ? (
          <AmountField
            control={control}
            name="insuredValue"
            label="Insured value (IDV)"
            hint="Optional"
            currency={currency}
          />
        ) : null}
        <SelectField
          control={control}
          name="currency"
          label="Currency"
          options={CURRENCY_OPTIONS}
        />
      </div>

      <SelectField
        control={control}
        name="documentId"
        label="Copy in Documents"
        placeholder={documents.state.status === "loading" ? "Loading documents…" : "None"}
        options={[{ value: "", label: "None" }, ...documentOptions]}
      />

      <div className="space-y-3 rounded-xl border bg-muted/30 p-4">
        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox {...register("remind")} className="mt-0.5" />
          <span>
            <span className="flex items-center gap-1.5 font-medium">
              <BellRing className="size-3.5 text-muted-foreground" aria-hidden="true" />
              Remind me before it expires
            </span>
            <span className="block text-xs text-muted-foreground">
              Part of this vehicle’s reminder, with nudges a week and a day before.
            </span>
          </span>
        </label>
        {remind ? (
          <div className="grid gap-4 sm:grid-cols-2">
            <FormField
              label="Days before"
              inputMode="numeric"
              autoComplete="off"
              {...register("remindDays")}
              error={errors.remindDays?.message}
            />
          </div>
        ) : null}
      </div>

      <NotesField register={register} name="notes" label="Notes" error={errors.notes?.message} />

      {adding ? (
        <FinanceFields
          workspaceId={workspaceId}
          control={control}
          register={register}
          currency={currency}
          hint="Adds the cost as an expense from one of your accounts."
        />
      ) : null}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

// Services

export function ServiceDialog({
  workspaceId,
  title,
  initial,
  adding,
  onSave,
  onClose,
}: DialogProps<ServiceValues> & { workspaceId: string; adding: boolean }) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(serviceSchema), defaultValues: initial });
  const currency = useWatch({ control, name: "currency" });

  async function save(values: ServiceValues, close: () => void) {
    try {
      await onSave(values);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  return (
    <DialogShell
      title={title}
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Save"
      wide
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField control={control} name="servicedOn" label="Date" />
        <FormField
          label="Odometer (km)"
          hint="Optional"
          inputMode="numeric"
          autoComplete="off"
          {...register("odometer")}
          error={errors.odometer?.message}
        />
      </div>
      <NotesField
        register={register}
        name="workDone"
        label="Work done"
        placeholder="Oil and filter change, wheel alignment…"
        error={errors.workDone?.message}
        rows={3}
      />
      <FormField
        label="Garage"
        hint="Optional"
        autoComplete="off"
        {...register("garage")}
        error={errors.garage?.message}
      />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <AmountField
          control={control}
          name="cost"
          label="Cost"
          hint="Optional"
          currency={currency}
        />
        <SelectField
          control={control}
          name="currency"
          label="Currency"
          options={CURRENCY_OPTIONS}
        />
      </div>
      <fieldset className="space-y-3 rounded-xl border px-4 py-3">
        <legend className="px-1 text-sm font-medium">Next service</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <DateField control={control} name="nextDueOn" label="Due on" clearable />
          <FormField
            label="Or at (km)"
            inputMode="numeric"
            autoComplete="off"
            {...register("nextDueKm")}
            error={errors.nextDueKm?.message}
          />
        </div>
      </fieldset>
      {adding ? (
        <FinanceFields
          workspaceId={workspaceId}
          control={control}
          register={register}
          currency={currency}
          hint="Adds the bill as an expense from one of your accounts."
        />
      ) : null}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

// Fuel

export function FuelDialog({
  workspaceId,
  title,
  initial,
  adding,
  onSave,
  onClose,
}: DialogProps<FuelValues> & { workspaceId: string; adding: boolean }) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(fuelSchema), defaultValues: initial });
  const [currency, unit] = useWatch({ control, name: ["currency", "unit"] });
  const charging = unit === "kwh";

  async function save(values: FuelValues, close: () => void) {
    try {
      await onSave(values);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  return (
    <DialogShell
      title={title}
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values, close))(event)}
      submitLabel="Save"
    >
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_9rem]">
        <FormField
          label={charging ? "Charged" : "Filled"}
          inputMode="decimal"
          placeholder="32.5"
          autoComplete="off"
          autoFocus
          {...register("quantity")}
          error={errors.quantity?.message}
        />
        <SelectField control={control} name="unit" label="Unit" options={FUEL_UNIT_OPTIONS} />
      </div>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <AmountField
          control={control}
          name="cost"
          label="Cost"
          hint="Optional"
          currency={currency}
        />
        <SelectField
          control={control}
          name="currency"
          label="Currency"
          options={CURRENCY_OPTIONS}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField control={control} name="filledOn" label="Date" />
        <FormField
          label="Odometer (km)"
          hint="For mileage"
          inputMode="numeric"
          autoComplete="off"
          {...register("odometer")}
          error={errors.odometer?.message}
        />
      </div>
      <FormField
        label={charging ? "Charger" : "Station"}
        hint="Optional"
        autoComplete="off"
        {...register("station")}
        error={errors.station?.message}
      />
      <label className="flex items-start gap-2.5 text-sm">
        <Checkbox {...register("fullTank")} className="mt-0.5" />
        <span>
          <span className="font-medium">{charging ? "Charged to full" : "Filled to the top"}</span>
          <span className="block text-xs text-muted-foreground">
            Mileage is worked out between full fills.
          </span>
        </span>
      </label>
      {adding ? (
        <FinanceFields
          workspaceId={workspaceId}
          control={control}
          register={register}
          currency={currency}
          hint="Adds the cost as an expense from one of your accounts."
        />
      ) : null}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
