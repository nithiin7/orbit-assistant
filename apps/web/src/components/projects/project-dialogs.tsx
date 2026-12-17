"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import { useId } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { DateField, FormAlert, FormField, SelectField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import {
  DESCRIPTION_MAX_LENGTH,
  LINK_LABEL_MAX_LENGTH,
  MILESTONE_TITLE_MAX_LENGTH,
  milestoneSchema,
  type MilestoneValues,
  NAME_MAX_LENGTH,
  PATH_MAX_LENGTH,
  PROJECT_COLORS,
  PROJECT_STATUSES,
  projectLinkSchema,
  type ProjectLinkValues,
  projectSchema,
  type ProjectValues,
  SUGGESTED_LINK_LABELS,
  URL_MAX_LENGTH,
} from "@/lib/projects";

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

/** Add or edit a project: what it is, where its code lives, and where it runs. */
export function ProjectDialog({ title, initial, onSave, onClose }: DialogProps<ProjectValues>) {
  const descriptionId = useId();
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(projectSchema), defaultValues: initial });

  async function save(values: ProjectValues, close: () => void) {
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
        placeholder="Portfolio site"
        autoComplete="off"
        maxLength={NAME_MAX_LENGTH}
        {...register("name")}
        error={errors.name?.message}
      />
      <div className="space-y-1.5">
        <label htmlFor={descriptionId} className="block text-sm font-medium">
          Description <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <Textarea
          id={descriptionId}
          rows={3}
          maxLength={DESCRIPTION_MAX_LENGTH}
          aria-invalid={errors.description ? true : undefined}
          {...register("description")}
        />
        {errors.description ? (
          <p className="text-xs font-medium text-destructive">{errors.description.message}</p>
        ) : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField control={control} name="status" label="Status" options={PROJECT_STATUSES} />
        <SelectField control={control} name="color" label="Colour" options={PROJECT_COLORS} />
      </div>
      <FormField
        label="Tags"
        hint="Separate with commas, such as web, python"
        autoComplete="off"
        {...register("tags")}
        error={errors.tags?.message}
      />
      <FormField
        label="Repository"
        hint="Optional. A web address or an SSH remote"
        placeholder="https://github.com/you/app"
        autoComplete="off"
        spellCheck={false}
        maxLength={URL_MAX_LENGTH}
        {...register("repoUrl")}
        error={errors.repoUrl?.message}
      />
      <FormField
        label="Folder on this computer"
        hint="Optional. Used to open the project in VS Code or Cursor"
        placeholder="/Users/you/code/app"
        autoComplete="off"
        spellCheck={false}
        maxLength={PATH_MAX_LENGTH}
        {...register("localPath")}
        error={errors.localPath?.message}
      />
      <FormField
        label="Live site"
        hint="Optional"
        placeholder="https://app.example.com"
        type="url"
        autoComplete="off"
        maxLength={URL_MAX_LENGTH}
        {...register("homepageUrl")}
        error={errors.homepageUrl?.message}
      />
      <label className="flex items-center gap-2.5 text-sm">
        <Checkbox {...register("favorite")} />
        Favourite
      </label>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** Add or edit a quick link, such as the project's deployments or analytics. */
export function ProjectLinkDialog({
  title,
  initial,
  onSave,
  onClose,
}: DialogProps<ProjectLinkValues>) {
  const {
    register,
    handleSubmit,
    setError,
    setValue,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(projectLinkSchema), defaultValues: initial });

  async function save(values: ProjectLinkValues, close: () => void) {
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
        label="Link"
        placeholder="https://vercel.com/you/app"
        type="url"
        autoComplete="off"
        maxLength={URL_MAX_LENGTH}
        {...register("url")}
        error={errors.url?.message}
      />
      <FormField
        label="Label"
        placeholder="Deployments"
        autoComplete="off"
        maxLength={LINK_LABEL_MAX_LENGTH}
        {...register("label")}
        error={errors.label?.message}
      />
      <div className="flex flex-wrap gap-1.5" role="group" aria-label="Suggested labels">
        {SUGGESTED_LINK_LABELS.map((label) => (
          <button
            key={label}
            type="button"
            onClick={() => setValue("label", label, { shouldValidate: true })}
            className="rounded-full border bg-card px-2.5 py-1 text-xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {label}
          </button>
        ))}
      </div>
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

/** Add or edit a milestone. */
export function MilestoneDialog({ title, initial, onSave, onClose }: DialogProps<MilestoneValues>) {
  const {
    register,
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting: saving },
  } = useForm({ resolver: yupResolver(milestoneSchema), defaultValues: initial });

  async function save(values: MilestoneValues, close: () => void) {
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
        label="Milestone"
        placeholder="Public beta"
        autoComplete="off"
        maxLength={MILESTONE_TITLE_MAX_LENGTH}
        {...register("title")}
        error={errors.title?.message}
      />
      <DateField control={control} name="dueOn" label="Due" hint="Optional" clearable />
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
