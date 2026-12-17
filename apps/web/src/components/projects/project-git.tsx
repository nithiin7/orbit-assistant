"use client";

import type { ProjectGitStats } from "@orbit/contracts";
import { GitBranch, GitCommitHorizontal, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton } from "@/components/ui/skeleton";
import { useGitStats } from "@/hooks/use-projects";
import { activityHeights, timeAgo } from "@/lib/projects";
import { cn } from "@/utils/common";

// Language bar colours, in order of size. Written out so Tailwind sees them.
const LANGUAGE_COLORS = [
  "bg-event-blue",
  "bg-event-teal",
  "bg-event-violet",
  "bg-event-amber",
  "bg-event-rose",
  "bg-event-green",
  "bg-event-orange",
  "bg-event-slate",
] as const;

/** The project's repository as git sees it now, read from its folder on this computer. */
export function GitCard({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const { stats, reload } = useGitStats(workspaceId, projectId, true);
  return (
    <section
      aria-labelledby="project-git"
      className="space-y-4 rounded-2xl border bg-card p-5 shadow-elevation-1"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id="project-git" className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={GitBranch} tone="orange" />
          Git
        </h3>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Refresh git stats"
          onClick={() => void reload()}
        >
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      {stats.status === "loading" ? (
        <div className="space-y-3">
          <span className="sr-only">Reading the repository…</span>
          <Skeleton aria-hidden="true" className="h-14 rounded-xl" />
          <Skeleton aria-hidden="true" className="h-16 rounded-xl" />
        </div>
      ) : stats.status === "error" ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {stats.message}
        </p>
      ) : (
        <GitDetails stats={stats.data} />
      )}
    </section>
  );
}

function GitDetails({ stats }: { stats: ProjectGitStats }) {
  const recent = stats.weekly_commits.reduce((sum, count) => sum + count, 0);
  const languageFiles = stats.languages.reduce((sum, entry) => sum + entry.files, 0);
  return (
    <div className="space-y-5">
      <dl className="grid grid-cols-2 gap-3 @2xl/project:grid-cols-4">
        <Fact label="Branch">
          <span className="inline-flex min-w-0 items-center gap-1">
            <GitBranch className="size-3.5 shrink-0" aria-hidden="true" />
            <span className="truncate">{stats.branch ?? "Detached"}</span>
          </span>
        </Fact>
        <Fact label="Commits">{stats.commit_count.toLocaleString()}</Fact>
        <Fact label="Uncommitted">
          <span className={cn(stats.uncommitted > 0 && "text-event-amber")}>
            {stats.uncommitted === 0
              ? "Clean"
              : `${stats.uncommitted} ${stats.uncommitted === 1 ? "file" : "files"}`}
          </span>
        </Fact>
        <Fact label="Upstream">
          {stats.ahead === null || stats.behind === null
            ? "None"
            : stats.ahead === 0 && stats.behind === 0
              ? "Up to date"
              : `${stats.ahead} ahead, ${stats.behind} behind`}
        </Fact>
      </dl>

      {stats.last_commit ? (
        <div className="flex min-w-0 items-start gap-2 text-sm">
          <GitCommitHorizontal
            className="mt-0.5 size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <p className="min-w-0">
            <span className="block truncate">{stats.last_commit.subject}</span>
            <span className="text-xs text-muted-foreground">
              <code className="font-mono">{stats.last_commit.sha.slice(0, 7)}</code> ·{" "}
              {timeAgo(stats.last_commit.committed_at)}
            </span>
          </p>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No commits yet.</p>
      )}

      <div className="space-y-2">
        <p className="text-xs text-muted-foreground">
          {recent} {recent === 1 ? "commit" : "commits"} in the last {stats.weekly_commits.length}{" "}
          weeks
        </p>
        <div aria-hidden="true" className="flex h-12 items-end gap-1">
          {activityHeights(stats.weekly_commits).map((height, index) => (
            <span
              key={index}
              className={cn("flex-1 rounded-sm", height === 0 ? "h-1 bg-muted" : "bg-brand/70")}
              style={height === 0 ? undefined : { height: `${Math.max(8, height * 100)}%` }}
            />
          ))}
        </div>
      </div>

      {stats.languages.length > 0 ? (
        <div className="space-y-2">
          <div aria-hidden="true" className="flex h-2 overflow-hidden rounded-full bg-muted">
            {stats.languages.map((entry, index) => (
              <span
                key={entry.language}
                className={LANGUAGE_COLORS[index % LANGUAGE_COLORS.length]}
                style={{ width: `${(entry.files / languageFiles) * 100}%` }}
              />
            ))}
          </div>
          <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs" aria-label="Languages">
            {stats.languages.map((entry, index) => (
              <li key={entry.language} className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className={cn(
                    "size-2 rounded-full",
                    LANGUAGE_COLORS[index % LANGUAGE_COLORS.length],
                  )}
                />
                {entry.language}
                <span className="text-muted-foreground">
                  {Math.round((entry.files / languageFiles) * 100)}%
                </span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            {stats.file_count.toLocaleString()} tracked files
          </p>
        </div>
      ) : null}
    </div>
  );
}

export function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0 rounded-xl bg-muted/50 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="truncate text-sm font-medium">{children}</dd>
    </div>
  );
}
