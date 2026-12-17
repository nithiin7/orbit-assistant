"use client";

import type { Project, ProjectLink } from "@orbit/contracts";
import {
  BookOpen,
  Bot,
  Bug,
  ChartLine,
  Cloud,
  Code,
  Database,
  FolderGit2,
  GitBranch,
  Globe,
  HardDrive,
  Link as LinkIcon,
  type LucideIcon,
  Newspaper,
  Palette,
  Rocket,
  Star,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import type { IconChipTone } from "@/components/ui/icon-chip";
import { Menu } from "@/components/ui/menu";
import {
  type Editor,
  EDITOR_LABELS,
  editorCloneUrl,
  editorFolderUrl,
  type LinkService,
  linkService,
  type Progress,
  PROJECT_STYLES,
  projectInitials,
  type ProjectSource,
  projectSource,
} from "@/lib/projects";
import { cn } from "@/utils/common";

const EDITORS: readonly Editor[] = ["vscode", "cursor"];

/** Icon colours for Projects. Classes are written out in full so Tailwind sees them. */
export const TONE_TEXT = {
  brand: "text-brand",
  blue: "text-event-blue",
  green: "text-event-green",
  amber: "text-event-amber",
  violet: "text-event-violet",
  teal: "text-event-teal",
  orange: "text-event-orange",
  rose: "text-event-rose",
  slate: "text-event-slate",
} as const satisfies Partial<Record<IconChipTone, string>>;

export type ProjectTone = keyof typeof TONE_TEXT;

/** Each service's colour, so links are told apart at a glance. */
export const SERVICE_TONES: Record<LinkService, ProjectTone> = {
  vercel: "slate",
  netlify: "teal",
  cloudflare: "orange",
  contentful: "blue",
  sanity: "rose",
  supabase: "green",
  firebase: "amber",
  sentry: "violet",
  analytics: "orange",
  plausible: "blue",
  posthog: "amber",
  huggingface: "amber",
  github: "slate",
  gitlab: "orange",
  bitbucket: "blue",
  figma: "violet",
  notion: "slate",
  other: "brand",
};

export const SERVICE_ICONS: Record<LinkService, LucideIcon> = {
  vercel: Rocket,
  netlify: Rocket,
  cloudflare: Cloud,
  contentful: Newspaper,
  sanity: Newspaper,
  supabase: Database,
  firebase: Database,
  sentry: Bug,
  analytics: ChartLine,
  plausible: ChartLine,
  posthog: ChartLine,
  huggingface: Bot,
  github: FolderGit2,
  gitlab: FolderGit2,
  bitbucket: FolderGit2,
  figma: Palette,
  notion: BookOpen,
  other: LinkIcon,
};

export function LoadError({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="space-y-3 rounded-2xl border bg-card p-5 text-sm shadow-elevation-1"
    >
      <p>{message}</p>
      <Button variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

/** The project's initial on its colour, standing in for a logo. */
const SOURCE_BADGES: Record<ProjectSource, LucideIcon> = {
  repository: GitBranch,
  huggingface: Bot,
  folder: HardDrive,
};

/**
 * A project's logo: its initials on a gradient in the project's colour, with a small badge for
 * where its code lives (a repository, Hugging Face, or a folder on this computer).
 */
export function ProjectTile({
  project,
  size = "md",
}: {
  project: Pick<Project, "name" | "color" | "repo_url" | "local_path" | "remote">;
  size?: "md" | "lg";
}) {
  const source = projectSource(project);
  const Badge = source ? SOURCE_BADGES[source] : null;
  return (
    <span aria-hidden="true" className="relative shrink-0">
      <span
        className={cn(
          "grid place-items-center rounded-xl bg-linear-to-br font-semibold tracking-tight shadow-elevation-1 ring-1 ring-black/5 ring-inset",
          PROJECT_STYLES[project.color].logo,
          size === "lg" ? "size-14 rounded-2xl text-xl" : "size-10 text-sm",
        )}
      >
        {projectInitials(project.name)}
      </span>
      {Badge ? (
        <span
          className={cn(
            "absolute -right-1 -bottom-1 grid place-items-center rounded-full border-2 border-card bg-card text-muted-foreground shadow-elevation-1",
            size === "lg" ? "size-6" : "size-5",
          )}
        >
          <Badge className={size === "lg" ? "size-3.5" : "size-3"} />
        </span>
      ) : null}
    </span>
  );
}

/** A star that adds the project to favourites or takes it out. */
export function FavoriteButton({
  project,
  onToggle,
}: {
  project: Pick<Project, "name" | "favorite">;
  onToggle: () => void;
}) {
  return (
    <Button
      variant="ghost"
      size="icon"
      aria-pressed={project.favorite}
      aria-label={`Favourite ${project.name}`}
      onClick={onToggle}
    >
      <Star
        aria-hidden="true"
        className={cn(project.favorite ? "fill-event-amber text-event-amber" : "opacity-60")}
      />
    </Button>
  );
}

/** Milestones and related tasks done, as a bar with its count. */
export function ProgressBar({ progress, label }: { progress: Progress; label: string }) {
  if (progress.total === 0) {
    return <p className="text-xs text-muted-foreground">No milestones or tasks yet</p>;
  }
  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>
          {progress.done} of {progress.total} done
        </span>
        <span className="tabular-nums">{progress.percent}%</span>
      </div>
      <div
        role="progressbar"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress.percent}
        className="h-1.5 overflow-hidden rounded-full bg-muted"
      >
        <div
          className="h-full rounded-full bg-brand transition-[width] duration-500"
          style={{ width: `${progress.percent}%` }}
        />
      </div>
    </div>
  );
}

/** Opens the project's folder in VS Code or Cursor, through the editor's own link handler. */
export function OpenInEditor({
  localPath,
  size = "sm",
  variant = "soft",
}: {
  localPath: string;
  size?: "sm" | "default";
  variant?: "soft" | "outline";
}) {
  return (
    <Menu
      variant={variant}
      size={size}
      items={EDITORS.map((editor) => ({
        id: editor,
        label: EDITOR_LABELS[editor],
        description: localPath,
        onSelect: () => window.location.assign(editorFolderUrl(editor, localPath)),
      }))}
    >
      <Code aria-hidden="true" />
      Open in
    </Menu>
  );
}

/** Hands the repository to VS Code or Cursor to clone, where it asks for a folder. */
export function CloneInEditor({ repoUrl }: { repoUrl: string }) {
  return (
    <Menu
      variant="outline"
      items={EDITORS.map((editor) => ({
        id: editor,
        label: `Clone in ${EDITOR_LABELS[editor]}`,
        description: "The editor asks where to put it.",
        onSelect: () => window.location.assign(editorCloneUrl(editor, repoUrl)),
      }))}
    >
      <FolderGit2 aria-hidden="true" />
      Clone
    </Menu>
  );
}

/** A quick link as a compact chip with the service's icon, opening in a new tab. */
export function LinkChip({ link }: { link: Pick<ProjectLink, "label" | "url"> }) {
  const service = linkService(link.url).service;
  const Icon = SERVICE_ICONS[service];
  return (
    <a
      href={link.url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 max-w-full items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon
        className={cn("size-3.5 shrink-0", TONE_TEXT[SERVICE_TONES[service]])}
        aria-hidden="true"
      />
      <span className="truncate">{link.label}</span>
    </a>
  );
}

/** The live site as a link chip. */
export function SiteChip({ url }: { url: string }) {
  return <LinkChipWithIcon icon={Globe} tone="teal" label="Live site" url={url} />;
}

/** A link chip with its own icon and label, opening in a new tab. */
export function LinkChipWithIcon({
  icon: Icon,
  tone = "brand",
  label,
  url,
}: {
  icon: LucideIcon;
  tone?: ProjectTone;
  label: string;
  url: string;
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3 text-xs font-medium outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Icon className={cn("size-3.5", TONE_TEXT[tone])} aria-hidden="true" />
      {label}
    </a>
  );
}
