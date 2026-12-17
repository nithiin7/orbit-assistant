"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { LocalRepository } from "@orbit/contracts";
import { FolderGit2, Search } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Skeleton } from "@/components/ui/skeleton";
import { useLocalImport, useLocalStatus } from "@/hooks/use-projects";
import { localFolderSchema, PATH_MAX_LENGTH, repoName } from "@/lib/projects";

/**
 * Find git repositories in a folder on this computer and add the chosen ones as projects. The
 * server only looks inside the folders it allows.
 */
export function ImportLocalDialog({
  workspaceId,
  onImported,
  onClose,
}: {
  workspaceId: string;
  /** Called with how many projects were added, before the dialog closes. */
  onImported: (count: number) => void;
  onClose: () => void;
}) {
  const { status } = useLocalStatus(workspaceId);
  const { scan, importFolders } = useLocalImport(workspaceId);
  const [found, setFound] = useState<LocalRepository[] | null>(null);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [defaulted, setDefaulted] = useState(false);
  const {
    register,
    trigger,
    getValues,
    setValue,
    formState: { errors },
  } = useForm({ resolver: yupResolver(localFolderSchema), defaultValues: { folder: "" } });

  // Start from the first allowed folder once the server says which they are.
  if (!defaulted && status.status === "success") {
    setDefaulted(true);
    const first = status.data.roots[0];
    if (first) setValue("folder", first);
  }

  async function find() {
    setError(null);
    if (!(await trigger("folder"))) return;
    try {
      const result = await scan.mutateAsync(getValues("folder").trim());
      setFound(result.repositories);
      // Everything not yet added starts chosen.
      setSelected(
        new Set(result.repositories.filter((repo) => !repo.project_id).map((repo) => repo.path)),
      );
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t look in that folder. Try again."));
    }
  }

  function toggle(path: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(path);
    else next.delete(path);
    setSelected(next);
  }

  async function save(close: () => void) {
    setError(null);
    if (selected.size === 0) {
      setError("Choose at least one repository to add.");
      return;
    }
    try {
      const result = await importFolders.mutateAsync([...selected]);
      onImported(result.projects.length);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those projects. Try again."));
    }
  }

  let body;
  if (status.status === "loading") {
    body = <Skeleton aria-hidden="true" className="h-24 rounded-xl" />;
  } else if (status.status === "error") {
    body = <FormAlert message={status.message} />;
  } else if (!status.data.enabled || !status.data.git_available) {
    body = (
      <p className="rounded-xl border border-dashed p-4 text-sm text-muted-foreground">
        {status.data.enabled
          ? "Git isn’t installed on the computer Orbit runs on, so it can’t read repositories."
          : "This server doesn’t let Projects read folders. Set ORBIT_PROJECTS_ROOTS in the API’s settings to allow some."}
      </p>
    );
  } else {
    const available = found?.filter((repo) => !repo.project_id) ?? [];
    body = (
      <>
        <FormField
          label="Folder"
          hint={`Orbit looks a few levels down. Allowed: ${status.data.roots.join(", ")}`}
          autoComplete="off"
          spellCheck={false}
          maxLength={PATH_MAX_LENGTH}
          {...register("folder")}
          error={errors.folder?.message}
        />
        <Button
          variant="soft"
          onClick={() => void find()}
          disabled={scan.isPending}
          className="self-start"
        >
          <Search aria-hidden="true" />
          {scan.isPending ? "Looking…" : "Find repositories"}
        </Button>
        {found === null ? null : found.length === 0 ? (
          <p className="text-sm text-muted-foreground">No git repositories in that folder.</p>
        ) : (
          <fieldset className="space-y-2">
            <legend className="mb-2 flex w-full items-center justify-between text-sm font-medium">
              <span>
                {found.length} {found.length === 1 ? "repository" : "repositories"}
              </span>
              {available.length > 1 ? (
                <button
                  type="button"
                  onClick={() =>
                    setSelected(
                      selected.size === available.length
                        ? new Set()
                        : new Set(available.map((repo) => repo.path)),
                    )
                  }
                  className="rounded-sm text-xs font-normal text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {selected.size === available.length ? "Choose none" : "Choose all"}
                </button>
              ) : null}
            </legend>
            <ul className="max-h-72 divide-y overflow-y-auto rounded-xl border">
              {found.map((repo) => (
                <li key={repo.path}>
                  <label className="flex items-start gap-3 px-3 py-2.5 text-sm">
                    <Checkbox
                      className="mt-0.5"
                      checked={repo.project_id ? true : selected.has(repo.path)}
                      disabled={repo.project_id !== null}
                      onChange={(event) => toggle(repo.path, event.target.checked)}
                    />
                    <FolderGit2
                      className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                      aria-hidden="true"
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">
                        {repo.name}
                        {repo.project_id ? (
                          <span className="ml-2 text-xs font-normal text-muted-foreground">
                            Already added
                          </span>
                        ) : null}
                      </span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {repo.repo_url ? repoName(repo.repo_url) : repo.path}
                      </span>
                    </span>
                  </label>
                </li>
              ))}
            </ul>
          </fieldset>
        )}
      </>
    );
  }

  return (
    <DialogShell
      title="Import from this computer"
      description="Add git repositories from a folder as projects, with their remote and folder filled in."
      busy={importFolders.isPending}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        // Enter in the folder field looks first; once there are results, it adds them.
        if (found === null) void find();
        else void save(close);
      }}
      submitLabel={selected.size > 0 ? `Add ${selected.size}` : "Add"}
    >
      {body}
      <FormAlert message={error} />
    </DialogShell>
  );
}
