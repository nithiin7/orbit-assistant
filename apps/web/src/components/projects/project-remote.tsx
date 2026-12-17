"use client";

import type { Project, ProjectRemote } from "@orbit/contracts";
import { CloudDownload, ExternalLink, GitBranch, Lock, RefreshCw } from "lucide-react";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { useSyncRemote } from "@/hooks/use-projects";
import {
  CODE_HOSTS,
  metricLabel,
  remoteKindLabel,
  syncErrorMessage,
  timeAgo,
} from "@/lib/projects";
import { cn } from "@/utils/common";

import { Fact } from "./project-git";

const HOST_TONES = { github: "slate", bitbucket: "blue", huggingface: "amber" } as const;

/** The code host repository the project was imported from, with the host's numbers. */
export function RemoteCard({ workspaceId, project }: { workspaceId: string; project: Project }) {
  const remote: ProjectRemote | null = project.remote;
  const sync = useSyncRemote(workspaceId);
  const [error, setError] = useState<string | null>(null);
  if (remote === null) return null;
  const host = CODE_HOSTS[remote.host].label;
  const problem = syncErrorMessage(remote.sync_error);

  function refresh() {
    setError(null);
    sync
      .mutateAsync(project.id)
      .catch((reason: unknown) =>
        setError(describeApiError(reason, "Couldn’t refresh from the host. Try again.")),
      );
  }

  return (
    <section
      aria-labelledby="project-remote"
      className="space-y-4 rounded-2xl border bg-card p-5 shadow-elevation-1"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="project-remote" className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={CloudDownload} tone={HOST_TONES[remote.host]} />
          {host}
        </h3>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label={`Refresh from ${host}`}
          onClick={refresh}
          disabled={sync.isPending}
        >
          <RefreshCw aria-hidden="true" className={cn(sync.isPending && "animate-spin")} />
        </Button>
      </div>

      <p className="flex min-w-0 items-center gap-2 text-sm">
        <a
          href={remote.html_url}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-w-0 items-center gap-1 rounded-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate">{remote.full_name}</span>
          <ExternalLink aria-hidden="true" className="size-3.5 shrink-0" />
          <span className="sr-only">(opens on {host})</span>
        </a>
        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
          {remote.private ? <Lock aria-hidden="true" className="size-3" /> : null}
          {remote.private ? "Private" : "Public"}
          {remote.kind === "repository" ? "" : ` ${remoteKindLabel(remote.kind).toLowerCase()}`}
        </span>
      </p>

      {remote.metrics.length > 0 ? (
        <ul aria-label={`${host} numbers`} className="flex flex-wrap gap-2 text-sm">
          {remote.metrics.map((metric) => (
            <li key={metric.key} className="rounded-xl bg-muted/50 px-3 py-1.5 font-medium">
              {metricLabel(metric)}
            </li>
          ))}
        </ul>
      ) : null}

      <dl className="grid grid-cols-2 gap-3 @2xl/project:grid-cols-3">
        <Fact label="Default branch">
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{remote.default_branch ?? "—"}</span>
          </span>
        </Fact>
        {remote.language ? <Fact label="Language">{remote.language}</Fact> : null}
        <Fact label="Last change">{remote.pushed_at ? timeAgo(remote.pushed_at) : "—"}</Fact>
      </dl>

      <p className="text-xs text-muted-foreground">
        {problem ? <span className="text-event-amber">{problem} </span> : null}
        Checked {timeAgo(remote.synced_at)}; Orbit checks again every few hours.
      </p>
      <FormAlert message={error} />
    </section>
  );
}
