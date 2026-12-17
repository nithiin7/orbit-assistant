"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { CodeHost, Project } from "@orbit/contracts";
import { useState } from "react";
import { useForm, useWatch } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, FormField, SelectField } from "@/components/form-field";
import { Checkbox } from "@/components/ui/checkbox";
import { Select } from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCodeHosts, useCreateRepository } from "@/hooks/use-projects";
import {
  CODE_HOSTS,
  createRepositorySchema,
  type CreateRepositoryValues,
  DESCRIPTION_MAX_LENGTH,
  HF_KINDS,
  SPACE_SDKS,
  suggestRepositoryName,
  toCreateRepositoryRequest,
} from "@/lib/projects";

const HOST_OPTIONS = (["github", "bitbucket", "huggingface"] as const).map((host) => ({
  value: host,
  label: CODE_HOSTS[host].label,
}));

/**
 * Create an empty repository on GitHub, Bitbucket, or Hugging Face with the connected account,
 * as a new project or for `project` (which has no repository on a host yet).
 */
export function CreateRepositoryDialog({
  workspaceId,
  project = null,
  onCreated,
  onClose,
}: {
  workspaceId: string;
  project?: Project | null;
  onCreated: (project: Project) => void;
  onClose: () => void;
}) {
  const [host, setHost] = useState<CodeHost>("github");
  const { accounts } = useCodeHosts(workspaceId);
  const connected =
    accounts.status === "success" && accounts.data.accounts.some((entry) => entry.host === host);
  const connection = accounts.status === "success" ? (connected ? "yes" : "no") : accounts.status;
  const info = CODE_HOSTS[host];
  const create = useCreateRepository(workspaceId);
  const {
    register,
    control,
    handleSubmit,
    reset,
    setError,
    formState: { errors },
  } = useForm<CreateRepositoryValues>({
    // Each host has its own rules (Bitbucket's workspace); the context carries the current one.
    resolver: (values, context, options) =>
      yupResolver(createRepositorySchema(hostOf(context)))(values, context, options),
    context: { host },
    defaultValues: defaultsFor("github", project),
  });

  function changeHost(next: CodeHost) {
    setHost(next);
    reset(defaultsFor(next, project));
  }
  const kind = useWatch({ control, name: "kind" });

  const save = handleSubmit(async (values, event) => {
    event?.preventDefault();
    try {
      const created = await create.mutateAsync({
        host,
        body: toCreateRepositoryRequest(values, project?.id ?? null),
      });
      onCreated(created);
    } catch (reason) {
      setError("root.server", {
        message: describeApiError(reason, `Couldn’t create it on ${info.label}. Try again.`),
      });
    }
  });

  let body;
  if (connection === "loading") {
    body = <Skeleton aria-hidden="true" className="h-40 rounded-xl" />;
  } else if (connection === "error") {
    body = <FormAlert message="Couldn’t load the connected accounts." />;
  } else if (connection === "no") {
    body = (
      <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        Connect your {info.label} account first: New project → From {info.label}. Its token needs
        permission to create repositories.
      </p>
    );
  } else {
    body = (
      <>
        {host === "huggingface" ? (
          <SelectField control={control} name="kind" label="Type" options={HF_KINDS} />
        ) : null}
        <FormField
          label="Name"
          autoComplete="off"
          spellCheck={false}
          {...register("name")}
          error={errors.name?.message}
        />
        <FormField
          label={host === "bitbucket" ? "Workspace" : "Organization"}
          hint={host === "bitbucket" ? undefined : "Leave empty to create it in your account."}
          autoComplete="off"
          spellCheck={false}
          {...register("owner")}
          error={errors.owner?.message}
        />
        {host === "huggingface" ? null : (
          <FormField
            label="Description"
            maxLength={DESCRIPTION_MAX_LENGTH}
            {...register("description")}
            error={errors.description?.message}
          />
        )}
        {host === "huggingface" && kind === "space" ? (
          <SelectField control={control} name="sdk" label="Space SDK" options={SPACE_SDKS} />
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <Checkbox {...register("private")} />
          Private
        </label>
      </>
    );
  }

  return (
    <DialogShell
      title={project ? "Create a repository for this project" : "Create a repository"}
      description="An empty repository on the host, linked to the project with its numbers."
      busy={create.isPending}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        if (connection === "yes") void save(event);
      }}
      submitLabel={create.isPending ? "Creating…" : "Create"}
    >
      <div className="space-y-1.5">
        <span id="repository-host" className="text-sm font-medium">
          Host
        </span>
        <Select
          aria-labelledby="repository-host"
          value={host}
          options={HOST_OPTIONS}
          onValueChange={changeHost}
        />
      </div>
      {body}
      <FormAlert message={errors.root?.server?.message ?? null} />
    </DialogShell>
  );
}

function defaultsFor(host: CodeHost, project: Project | null): CreateRepositoryValues {
  return {
    kind: host === "huggingface" ? "model" : "repository",
    name: project ? suggestRepositoryName(project.name) : "",
    description: project?.description.split("\n")[0]?.slice(0, DESCRIPTION_MAX_LENGTH) ?? "",
    private: true,
    owner: "",
    sdk: "static",
  };
}

/** The host in the form's context (see `useForm`'s `context` above). */
function hostOf(context: unknown): CodeHost {
  if (typeof context !== "object" || context === null || !("host" in context)) return "github";
  return context.host === "bitbucket" || context.host === "huggingface" ? context.host : "github";
}
