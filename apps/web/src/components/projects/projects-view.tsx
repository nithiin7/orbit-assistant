"use client";

import type { CodeHost, Project } from "@orbit/contracts";
import {
  Archive,
  CloudDownload,
  CloudUpload,
  FolderGit2,
  FolderKanban,
  Gauge,
  LayoutGrid,
  type LucideIcon,
  Pause,
  Plus,
  Search,
  Star,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { EmptyState } from "@/components/empty-state";
import { FormAlert } from "@/components/form-field";
import { PageHeader } from "@/components/page-header";
import { Input } from "@/components/ui/input";
import { Menu } from "@/components/ui/menu";
import { Select } from "@/components/ui/select";
import { HeroSkeleton, Skeleton } from "@/components/ui/skeleton";
import { useAiReady, useReviewProjects } from "@/hooks/use-ai";
import { useProjectMutations, useProjects } from "@/hooks/use-projects";
import {
  CODE_HOSTS,
  parseProjectsView,
  PROJECT_SORTS,
  projectProgress,
  PROJECTS_VIEWS,
  projectsHref,
  projectsInView,
  type ProjectSort,
  projectsOverview,
  type ProjectsView,
  projectsViewHref,
  type ProjectValues,
  projectValues,
  REPO_HOST_LABELS,
  repoHost,
  searchProjects,
  sortProjects,
  statusLabel,
  toProjectRequest,
} from "@/lib/projects";
import { useWorkspaces } from "@/providers/workspace";
import { cn } from "@/utils/common";
import { localDateString } from "@/utils/dates";

import { CreateRepositoryDialog } from "./create-repository-dialog";
import { ImportHostDialog } from "./import-host-dialog";
import { ImportLocalDialog } from "./import-local-dialog";
import { ProjectsReviewCard } from "./project-ai";
import { ProjectDialog } from "./project-dialogs";
import {
  FavoriteButton,
  LinkChip,
  LoadError,
  OpenInEditor,
  ProgressBar,
  ProjectTile,
  type ProjectTone,
  SiteChip,
  TONE_TEXT,
} from "./project-parts";
import { ProjectsOverview } from "./projects-overview";

const DESCRIPTION = "Everything you’re building, with its code, links, and progress in one place.";

const VIEW_ICONS: Record<ProjectsView, LucideIcon> = {
  overview: Gauge,
  all: LayoutGrid,
  favorites: Star,
  active: Zap,
  paused: Pause,
  archived: Archive,
};

const VIEW_TONES: Record<ProjectsView, ProjectTone> = {
  overview: "brand",
  all: "blue",
  favorites: "amber",
  active: "green",
  paused: "orange",
  archived: "slate",
};

/** A dot beside each card's status. Classes are written out in full so Tailwind sees them. */
const STATUS_DOTS: Record<Project["status"], string> = {
  active: "bg-event-green",
  paused: "bg-event-amber",
  archived: "bg-event-slate",
};

/** The Projects page for the active workspace. Remounts (and resets) when the workspace changes. */
export function ProjectsPanel() {
  const { state, refresh } = useWorkspaces();
  const view = parseProjectsView(useSearchParams());
  if (state.status === "error") {
    return (
      <Shell view={view}>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") {
    return (
      <Shell view={view} actions={<Skeleton aria-hidden="true" className="h-9 w-32" />}>
        <ProjectsSkeleton view={view} />
      </Shell>
    );
  }
  return <ProjectsPage key={state.active.id} workspaceId={state.active.id} view={view} />;
}

function ProjectsPage({ workspaceId, view }: { workspaceId: string; view: ProjectsView }) {
  const router = useRouter();
  const { projects, reload } = useProjects(workspaceId);
  const mutations = useProjectMutations(workspaceId);
  const aiReady = useAiReady("projects");
  const review = useReviewProjects(workspaceId);
  const [adding, setAdding] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importingFrom, setImportingFrom] = useState<CodeHost | null>(null);
  const [creating, setCreating] = useState(false);
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<ProjectSort>("name");
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  async function add(values: ProjectValues) {
    const project = await mutations.add.mutateAsync(toProjectRequest(values));
    router.push(projectsHref(project.id));
  }

  function toggleFavorite(project: Project) {
    setError(null);
    mutations.update
      .mutateAsync({ projectId: project.id, changes: { favorite: !project.favorite } })
      .then(() =>
        setAnnouncement(
          project.favorite
            ? `Removed ${project.name} from favourites.`
            : `Added ${project.name} to favourites.`,
        ),
      )
      .catch((reason: unknown) =>
        setError(describeApiError(reason, "Couldn’t update that project. Try again.")),
      );
  }

  const addAction = (
    <Menu
      align="end"
      items={[
        {
          id: "blank",
          label: "Blank project",
          description: "Fill in its details yourself.",
          icon: FolderKanban,
          onSelect: () => setAdding(true),
        },
        {
          id: "local",
          label: "From this computer",
          description: "Add git repositories from a folder.",
          icon: FolderGit2,
          onSelect: () => setImporting(true),
        },
        ...(["github", "bitbucket", "huggingface"] as const).map((host) => ({
          id: host,
          label: `From ${CODE_HOSTS[host].label}`,
          description:
            host === "huggingface"
              ? "Add your models, datasets, and Spaces."
              : "Add repositories from your account.",
          icon: CloudDownload,
          onSelect: () => setImportingFrom(host),
        })),
        {
          id: "create",
          label: "New repository",
          description: "Create it on GitHub, Bitbucket, or Hugging Face.",
          icon: CloudUpload,
          onSelect: () => setCreating(true),
        },
      ]}
    >
      <Plus aria-hidden="true" />
      New project
    </Menu>
  );

  let content: ReactNode;
  if (projects.status === "loading") content = <ProjectsSkeleton view={view} />;
  else if (projects.status === "error") {
    content = <LoadError message={projects.message} onRetry={() => void reload()} />;
  } else if (projects.data.length === 0) {
    content = (
      <EmptyState
        icon={FolderKanban}
        title="Add your first project"
        description="Keep its repository, the folder it lives in, and its deployment, analytics, and CMS links together, then track milestones and related tasks."
      >
        {addAction}
      </EmptyState>
    );
  } else if (view === "overview") {
    content = (
      <ProjectsOverview
        overview={projectsOverview(projects.data, localDateString())}
        ai={
          aiReady && projects.data.some((project) => project.status === "active") ? (
            <ProjectsReviewCard
              review={{
                status: review.status,
                data: review.data,
                error: review.error,
                run: () => review.mutate(),
              }}
            />
          ) : null
        }
      />
    );
  } else {
    const shown = sortProjects(searchProjects(projectsInView(projects.data, view), query), sort);
    content = (
      <div className="space-y-5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative max-w-sm min-w-48 flex-1">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
              className="pl-9"
            />
          </div>
          <Select
            aria-label="Sort by"
            value={sort}
            onValueChange={setSort}
            options={PROJECT_SORTS}
            className="w-44"
          />
        </div>
        {shown.length === 0 ? (
          <p className="rounded-2xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            {query.trim() ? "No projects match that search." : emptyViewText(view)}
          </p>
        ) : (
          <ul className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
            {shown.map((project) => (
              <li key={project.id} className="flex">
                <ProjectCard project={project} onToggleFavorite={() => toggleFavorite(project)} />
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <Shell view={view} actions={addAction}>
      <FormAlert message={error} />
      {content}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {adding ? (
        <ProjectDialog
          title="New project"
          initial={projectValues()}
          onSave={add}
          onClose={() => setAdding(false)}
        />
      ) : null}
      {importing ? (
        <ImportLocalDialog
          workspaceId={workspaceId}
          onImported={(count) =>
            setAnnouncement(
              count === 0
                ? "Those folders were already projects."
                : `Added ${count} ${count === 1 ? "project" : "projects"}.`,
            )
          }
          onClose={() => setImporting(false)}
        />
      ) : null}
      {importingFrom ? (
        <ImportHostDialog
          workspaceId={workspaceId}
          host={importingFrom}
          onImported={(count) =>
            setAnnouncement(
              count === 0
                ? "Those repositories were already projects."
                : `Added ${count} ${count === 1 ? "project" : "projects"}.`,
            )
          }
          onClose={() => setImportingFrom(null)}
        />
      ) : null}
      {creating ? (
        <CreateRepositoryDialog
          workspaceId={workspaceId}
          onCreated={(project) => router.push(projectsHref(project.id))}
          onClose={() => setCreating(false)}
        />
      ) : null}
    </Shell>
  );
}

function emptyViewText(view: ProjectsView): string {
  switch (view) {
    case "favorites":
      return "Star a project to keep it here.";
    case "archived":
      return "Projects you archive wait here.";
    case "paused":
      return "No paused projects.";
    default:
      return "No active projects.";
  }
}

function Shell({
  view,
  actions,
  children,
}: {
  view: ProjectsView;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  const title = PROJECTS_VIEWS.find((option) => option.value === view)?.label ?? "";
  return (
    <div className="space-y-8">
      <PageHeader title="Projects" description={DESCRIPTION} actions={actions} />
      {/* Layout follows the space the page gets (which depends on the app sidebar). */}
      <div className="@container/projects">
        <div className="grid gap-6 @5xl/projects:grid-cols-[13rem_minmax(0,1fr)] @5xl/projects:gap-8">
          <aside className="min-w-0 @5xl/projects:sticky @5xl/projects:top-6 @5xl/projects:self-start">
            <ProjectsNav view={view} />
          </aside>
          <div key={view} className="min-w-0 animate-page-in space-y-5">
            <h2 className="flex items-center gap-2 text-lg font-semibold tracking-tight">
              <Icon className={cn("size-4", TONE_TEXT[VIEW_TONES[view]])} aria-hidden="true" />
              {title}
            </h2>
            {children}
          </div>
        </div>
      </div>
    </div>
  );
}

/**
 * The Projects views. A sticky side rail when the page is wide; below that, a row of chips that
 * scrolls sideways.
 */
function ProjectsNav({ view }: { view: ProjectsView }) {
  return (
    <nav aria-label="Project views" className="min-w-0">
      <ul className="-mx-1 scrollbar-none flex gap-1 overflow-x-auto px-1 @5xl/projects:mx-0 @5xl/projects:flex-col @5xl/projects:overflow-visible @5xl/projects:px-0">
        {PROJECTS_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option.value];
          const selected = view === option.value;
          return (
            <li
              key={option.value}
              className={cn(
                option.value === "archived" &&
                  "@5xl/projects:mt-3 @5xl/projects:border-t @5xl/projects:pt-3",
              )}
            >
              <Link
                href={projectsViewHref(option.value)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring @5xl/projects:w-full @5xl/projects:rounded-lg @5xl/projects:border-transparent",
                  selected
                    ? "border-transparent bg-brand-subtle text-brand"
                    : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground @5xl/projects:bg-transparent",
                )}
              >
                <Icon
                  className={cn("size-4", !selected && TONE_TEXT[VIEW_TONES[option.value]])}
                  aria-hidden="true"
                />
                <span className="flex-1 text-left">{option.label}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** A project at a glance: what it is, where it stands, and one-tap ways into it. */
function ProjectCard({
  project,
  onToggleFavorite,
}: {
  project: Project;
  onToggleFavorite: () => void;
}) {
  const progress = projectProgress(project);
  return (
    <article className="flex min-w-0 flex-1 flex-col gap-4 rounded-2xl border bg-card p-5 shadow-elevation-1 transition-shadow hover:shadow-elevation-2">
      <div className="flex items-start gap-3">
        <ProjectTile project={project} />
        <div className="min-w-0 flex-1">
          <h3 className="truncate font-semibold">
            <Link
              href={projectsHref(project.id)}
              className="rounded-sm outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
            >
              {project.name}
            </Link>
          </h3>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span
              aria-hidden="true"
              className={cn("size-1.5 shrink-0 rounded-full", STATUS_DOTS[project.status])}
            />
            {statusLabel(project.status)}
            {project.repo_url ? ` · ${REPO_HOST_LABELS[repoHost(project.repo_url)]}` : ""}
          </p>
        </div>
        <FavoriteButton project={project} onToggle={onToggleFavorite} />
      </div>
      {project.description ? (
        <p className="line-clamp-2 text-sm text-muted-foreground">{project.description}</p>
      ) : null}
      {project.tags.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
          {project.tags.map((tag) => (
            <li key={tag} className="rounded-full bg-muted px-2 py-0.5 text-xs">
              {tag}
            </li>
          ))}
        </ul>
      ) : null}
      <div className="mt-auto space-y-4">
        <ProgressBar progress={progress} label={`${project.name} progress`} />
        {project.local_path || project.homepage_url || project.links.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            {project.local_path ? <OpenInEditor localPath={project.local_path} /> : null}
            {project.homepage_url ? <SiteChip url={project.homepage_url} /> : null}
            {project.links.slice(0, 3).map((link) => (
              <LinkChip key={link.id} link={link} />
            ))}
          </div>
        ) : null}
      </div>
    </article>
  );
}

/** Mirrors the page: the overview, or the search box and sort, then a grid of cards. */
function ProjectsSkeleton({ view }: { view: ProjectsView }) {
  if (view === "overview") {
    return (
      <div className="space-y-6">
        <span className="sr-only">Loading your projects…</span>
        <HeroSkeleton
          ring
          tiles={4}
          className="@3xl/projects:p-6"
          titleClassName="text-xl @3xl/projects:text-2xl"
          tilesClassName="grid-cols-2 @2xl/projects:grid-cols-4"
        />
        <div className="grid items-start gap-6 @4xl/projects:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="space-y-6">
            <Skeleton aria-hidden="true" className="h-64 rounded-2xl" />
            <Skeleton aria-hidden="true" className="h-64 rounded-2xl" />
          </div>
          <div className="space-y-6">
            <Skeleton aria-hidden="true" className="h-48 rounded-2xl" />
            <Skeleton aria-hidden="true" className="h-52 rounded-2xl" />
          </div>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <span className="sr-only">Loading your projects…</span>
      <div className="flex flex-wrap items-center gap-2">
        <Skeleton aria-hidden="true" className="h-9 max-w-sm min-w-48 flex-1 rounded-md" />
        <Skeleton aria-hidden="true" className="h-9 w-44 rounded-md" />
      </div>
      <div className="grid grid-cols-[repeat(auto-fill,minmax(19rem,1fr))] gap-4">
        {[0, 1, 2].map((key) => (
          <Skeleton key={key} aria-hidden="true" className="h-56 rounded-2xl" />
        ))}
      </div>
    </div>
  );
}
