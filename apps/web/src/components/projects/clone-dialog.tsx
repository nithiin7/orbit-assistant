"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { Project } from "@orbit/contracts";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, FormField } from "@/components/form-field";
import { Skeleton } from "@/components/ui/skeleton";
import { useCloneProject, useLocalStatus } from "@/hooks/use-projects";
import { cloneSchema, type CloneValues, PATH_MAX_LENGTH, repoName } from "@/lib/projects";

/**
 * Clone the project's repository into a new folder on the computer Orbit runs on, with the
 * person's own git credentials (SSH keys or saved logins), then open it from there.
 */
export function CloneDialog({
  workspaceId,
  project,
  onCloned,
  onClose,
}: {
  workspaceId: string;
  project: Project;
  onCloned: (project: Project) => void;
  onClose: () => void;
}) {
  const { status } = useLocalStatus(workspaceId);
  const clone = useCloneProject(workspaceId, project.id);
  const [defaulted, setDefaulted] = useState(false);
  const fallbackName = (project.repo_url ? repoName(project.repo_url) : project.name)
    .split("/")
    .pop()
    ?.replace(/\.git$/, "");
  const {
    register,
    handleSubmit,
    setValue,
    setError,
    formState: { errors },
  } = useForm<CloneValues>({
    resolver: yupResolver(cloneSchema),
    defaultValues: { folder: "", name: fallbackName ?? "" },
  });

  // Start from the first allowed folder once the server says which they are.
  if (!defaulted && status.status === "success") {
    setDefaulted(true);
    const first = status.data.roots[0];
    if (first) setValue("folder", first);
  }

  const save = handleSubmit(async (values) => {
    try {
      onCloned(await clone.mutateAsync({ folder: values.folder.trim(), name: values.name.trim() }));
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, "Couldn’t clone the repository. Try again."),
      });
    }
  });

  let body;
  if (status.status === "loading") {
    body = <Skeleton aria-hidden="true" className="h-24 rounded-xl" />;
  } else if (status.status === "error") {
    body = <FormAlert message={status.message} />;
  } else if (!status.data.enabled || !status.data.git_available) {
    body = (
      <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        {status.data.enabled
          ? "Git isn’t installed on the computer Orbit runs on."
          : "This server doesn’t let Projects use folders. Set ORBIT_PROJECTS_ROOTS in the API’s settings to allow some."}
      </p>
    );
  } else {
    body = (
      <>
        <FormField
          label="Into folder"
          hint={`Allowed: ${status.data.roots.join(", ")}`}
          autoComplete="off"
          spellCheck={false}
          maxLength={PATH_MAX_LENGTH}
          {...register("folder")}
          error={errors.folder?.message}
        />
        <FormField
          label="New folder name"
          autoComplete="off"
          spellCheck={false}
          {...register("name")}
          error={errors.name?.message}
        />
        <p className="text-xs text-muted-foreground">
          Git uses your own SSH key or saved credentials, as it does in a terminal. Large
          repositories can take a few minutes.
        </p>
      </>
    );
  }

  const ready = status.status === "success" && status.data.enabled && status.data.git_available;
  return (
    <DialogShell
      title="Clone to this computer"
      description={project.repo_url ?? undefined}
      busy={clone.isPending}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (ready) void save(event);
      }}
      submitLabel={clone.isPending ? "Cloning…" : "Clone"}
    >
      {body}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}
