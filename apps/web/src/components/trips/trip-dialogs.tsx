"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { AiBookingDraft, Place } from "@orbit/contracts";
import { MapPinPlus, Sparkles } from "lucide-react";
import { type ComponentProps, useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { object, string } from "yup";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { AmountField, DateField, FormAlert, FormField, SelectField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { useDocumentList } from "@/hooks/use-documents";
import { processingLabel } from "@/lib/ai";
import { CURRENCY_OPTIONS } from "@/lib/finance";
import { countryName } from "@/lib/places";
import {
  applyBookingDraft,
  BOOKING_KINDS,
  BOOKING_LOCATION_MAX_LENGTH,
  BOOKING_TITLE_MAX_LENGTH,
  bookingKind,
  bookingSchema,
  type BookingValues,
  itemSchema,
  type ItemValues,
  LABEL_MAX_LENGTH,
  LOCATION_MAX_LENGTH,
  NAME_MAX_LENGTH,
  NOTE_MAX_LENGTH,
  PACKING_CATEGORIES,
  packingSchema,
  type PackingValues,
  PROVIDER_MAX_LENGTH,
  REFERENCE_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  tripSchema,
  type TripValues,
} from "@/lib/trips";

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

function NoteField({
  label,
  error,
  ...props
}: ComponentProps<typeof Textarea> & { label: string; error?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium">
        {label} <span className="font-normal text-muted-foreground">(optional)</span>
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={NOTE_MAX_LENGTH}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        {...props}
      />
      {error ? (
        <p id={`${id}-error`} className="text-xs font-medium text-destructive">
          {error}
        </p>
      ) : null}
    </div>
  );
}

/** Add or edit a trip: its name, dates (optional while it's an idea), a note, and when to be
 * reminded. */
export function TripDialog({ title, initial, onSave, onClose }: DialogProps<TripValues>) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(tripSchema), defaultValues: initial });
  const budgetCurrency = useWatch({ control, name: "budgetCurrency" });

  async function save(values: TripValues, close: () => void) {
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
      <FormField
        label="Name"
        placeholder="Japan in spring"
        autoComplete="off"
        maxLength={NAME_MAX_LENGTH}
        {...register("name")}
        error={errors.name?.message}
      />
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField control={control} name="startOn" label="From" hint="Optional" clearable />
        <DateField control={control} name="endOn" label="To" clearable />
      </div>
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <AmountField
          control={control}
          name="budget"
          label="Budget"
          hint="Optional"
          currency={budgetCurrency}
        />
        <SelectField
          control={control}
          name="budgetCurrency"
          label="Currency"
          options={CURRENCY_OPTIONS}
        />
      </div>
      <NoteField label="Note" {...register("note")} error={errors.note?.message} />
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <label className="flex items-start gap-2.5 pb-2 text-sm">
          <Checkbox className="mt-0.5" {...register("reminders")} />
          <span>
            Remind me
            <span className="block text-xs text-muted-foreground">
              A week and a day before, on the day, and the day before each booking
            </span>
          </span>
        </label>
        <FormField
          label="At"
          type="time"
          {...register("reminderTime")}
          error={errors.reminderTime?.message}
        />
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** Plan something on a day of the trip. */
export function ItineraryItemDialog({
  title,
  initial,
  days,
  onSave,
  onClose,
}: DialogProps<ItemValues> & { days: readonly { value: string; label: string }[] }) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(itemSchema), defaultValues: initial });
  // An item left outside the trip's dates keeps its day as a choice until it's moved.
  const options = days.some((option) => option.value === initial.day)
    ? days
    : [{ value: initial.day, label: "Outside the trip’s dates" }, ...days];

  async function save(values: ItemValues, close: () => void) {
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
      <FormField
        label="What’s planned"
        placeholder="Fushimi Inari at sunrise"
        autoComplete="off"
        maxLength={TITLE_MAX_LENGTH}
        {...register("title")}
        error={errors.title?.message}
      />
      <SelectField control={control} name="day" label="Day" options={options} />
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label="Starts"
          hint="Optional"
          type="time"
          {...register("startTime")}
          error={errors.startTime?.message}
        />
        <FormField
          label="Ends"
          hint="Optional"
          type="time"
          {...register("endTime")}
          error={errors.endTime?.message}
        />
      </div>
      <FormField
        label="Where"
        hint="Optional"
        autoComplete="off"
        maxLength={LOCATION_MAX_LENGTH}
        {...register("location")}
        error={errors.location?.message}
      />
      <NoteField label="Note" {...register("note")} error={errors.note?.message} />
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

const destinationSchema = object({ placeId: string().defined().required("Choose a place.") });

/** "Kyoto, Japan". */
function placeLabel(place: Place): string {
  return `${place.name}, ${countryName(place.country_code)}`;
}

/** Add one of your places to the trip, or start a new one. */
export function DestinationDialog({
  places,
  onSave,
  onNewPlace,
  onClose,
}: {
  /** The places not on the trip yet. */
  places: readonly Place[];
  onSave: (placeId: string) => Promise<void>;
  /** Close this and open the new-place form instead. */
  onNewPlace: () => void;
  onClose: () => void;
}) {
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(destinationSchema), defaultValues: { placeId: "" } });
  const options = [...places]
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((place) => ({ value: place.id, label: placeLabel(place) }));

  async function save(placeId: string, close: () => void) {
    try {
      await onSave(placeId);
      close();
    } catch (reason) {
      setError("root.server", { message: serverMessage(reason) });
    }
  }

  return (
    <DialogShell
      title="Add a destination"
      description="Destinations come from your places, so the trip shows up on your map."
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => void handleSubmit((values) => save(values.placeId, close))(event)}
      submitLabel="Add"
    >
      {options.length > 0 ? (
        <SelectField
          control={control}
          name="placeId"
          label="Place"
          placeholder="Choose a place"
          options={options}
        />
      ) : (
        <p className="text-sm text-muted-foreground">
          Every one of your places is already on this trip.
        </p>
      )}
      <Button type="button" variant="soft" size="sm" onClick={onNewPlace}>
        <MapPinPlus aria-hidden="true" />
        Add a new place
      </Button>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** Rename something to pack, or change its category or count. */
export function PackingItemDialog({ title, initial, onSave, onClose }: DialogProps<PackingValues>) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(packingSchema), defaultValues: initial });

  async function save(values: PackingValues, close: () => void) {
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
      <FormField
        label="Name"
        autoComplete="off"
        maxLength={LABEL_MAX_LENGTH}
        {...register("label")}
        error={errors.label?.message}
      />
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_7rem]">
        <SelectField
          control={control}
          name="category"
          label="Category"
          options={PACKING_CATEGORIES}
        />
        <FormField
          label="How many"
          inputMode="numeric"
          autoComplete="off"
          {...register("quantity")}
          error={errors.quantity?.message}
        />
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

const KIND_OPTIONS = BOOKING_KINDS.map(({ value, label }) => ({ value, label }));

/** Add or edit a booking: what it is, when it starts and ends, the confirmation, and the ticket
 * kept in Documents. */
export function BookingDialog({
  title,
  workspaceId,
  initial,
  onSave,
  onDraft,
  onClose,
}: DialogProps<BookingValues> & {
  workspaceId: string;
  /** Reads a pasted confirmation with AI; only offered for a new booking. */
  onDraft?: (text: string) => Promise<AiBookingDraft>;
}) {
  const documents = useDocumentList(workspaceId, { sort: "title", order: "asc", limit: 100 });
  const {
    register,
    control,
    handleSubmit,
    setError,
    getValues,
    reset,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(bookingSchema), defaultValues: initial });
  const kind = bookingKind(useWatch({ control, name: "kind" }));
  const documentOptions =
    documents.state.status === "success"
      ? documents.state.data.documents.map((document) => ({
          value: document.id,
          label: document.title,
        }))
      : [];

  async function save(values: BookingValues, close: () => void) {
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
      {onDraft ? (
        <PasteConfirmation
          onDraft={onDraft}
          onFill={(draft) => reset(applyBookingDraft(getValues(), draft))}
        />
      ) : null}
      <div className="grid gap-4 sm:grid-cols-[12rem_minmax(0,1fr)]">
        <SelectField control={control} name="kind" label="Type" options={KIND_OPTIONS} />
        <FormField
          label="What it is"
          placeholder={kind.example}
          autoComplete="off"
          maxLength={BOOKING_TITLE_MAX_LENGTH}
          {...register("title")}
          error={errors.title?.message}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <DateField control={control} name="startsOn" label={kind.start} />
        <FormField
          label={`${kind.start} at`}
          hint="Optional"
          type="time"
          {...register("startTime")}
          error={errors.startTime?.message}
        />
        <DateField control={control} name="endsOn" label={kind.end} hint="Optional" clearable />
        <FormField
          label={`${kind.end} at`}
          hint="Optional"
          type="time"
          {...register("endTime")}
          error={errors.endTime?.message}
        />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <FormField
          label={kind.provider}
          hint="Optional"
          autoComplete="off"
          maxLength={PROVIDER_MAX_LENGTH}
          {...register("provider")}
          error={errors.provider?.message}
        />
        <FormField
          label="Confirmation code"
          hint="Optional"
          autoComplete="off"
          spellCheck={false}
          maxLength={REFERENCE_MAX_LENGTH}
          {...register("reference")}
          error={errors.reference?.message}
        />
      </div>
      <FormField
        label="Where"
        hint="Optional"
        placeholder="Terminal 3, or the address"
        autoComplete="off"
        maxLength={BOOKING_LOCATION_MAX_LENGTH}
        {...register("location")}
        error={errors.location?.message}
      />
      <SelectField
        control={control}
        name="documentId"
        label="Ticket or voucher in Documents"
        placeholder={documents.state.status === "loading" ? "Loading documents…" : "None"}
        options={[{ value: "", label: "None" }, ...documentOptions]}
      />
      <NoteField label="Note" {...register("note")} error={errors.note?.message} />
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** A pasted confirmation email or ticket, read by AI into the booking form below. */
function PasteConfirmation({
  onDraft,
  onFill,
}: {
  onDraft: (text: string) => Promise<AiBookingDraft>;
  onFill: (draft: AiBookingDraft) => void;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [filled, setFilled] = useState<AiBookingDraft | null>(null);

  async function fill() {
    if (!text.trim()) {
      setError("Paste the confirmation first.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const draft = await onDraft(text.trim());
      onFill(draft);
      setFilled(draft);
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t read that. Try again."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-2 rounded-xl border border-dashed border-brand/30 bg-brand-subtle/30 p-3">
      <label htmlFor={id} className="flex items-center gap-1.5 text-sm font-medium">
        <Sparkles aria-hidden="true" className="size-4 text-brand" />
        Paste a confirmation
      </label>
      <Textarea
        id={id}
        rows={3}
        maxLength={6000}
        value={text}
        placeholder="Paste the confirmation email or e-ticket text"
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground" aria-live="polite">
          {filled
            ? `Filled in by ${filled.provider_name} (${processingLabel(filled.processing).toLowerCase()}). Check it before saving.`
            : "AI fills in the form below; nothing is saved until you do."}
        </p>
        <Button variant="soft" size="sm" disabled={busy} onClick={() => void fill()}>
          <Sparkles aria-hidden="true" />
          {busy ? "Reading…" : "Fill in with AI"}
        </Button>
      </div>
      <FormAlert message={error} />
    </div>
  );
}
