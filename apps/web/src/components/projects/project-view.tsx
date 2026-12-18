"use client";

import type { Project, ProjectLink, ProjectMilestone } from "@orbit/contracts";
import {
  ArrowLeft,
  BookOpen,
  Check,
  CloudUpload,
  Copy,
  ExternalLink,
  FolderDown,
  FolderGit2,
  Globe,
  Info,
  LayoutGrid,
  Link2,
  type LucideIcon,
  Milestone as MilestoneIcon,
  MoreHorizontal,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  TrendingUp,
} from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";

import { describeApiError } from "@/api/client";
import { useConfirm } from "@/components/confirm-dialog";
import { FormAlert } from "@/components/form-field";
import { RelatedRecords } from "@/components/links/related-records";
import { Button, buttonVariants } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import { Menu } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiReady, useCheckProject, useSuggestMilestoneTasks } from "@/hooks/use-ai";
import { useAddProjectTasks, useProject, useProjectMutations } from "@/hooks/use-projects";
import {
  cloneCommand,
  linkService,
  type MilestoneValues,
  parseProjectView,
  PROJECT_STYLES,
  PROJECT_VIEWS,
  type ProjectLinkValues,
  projectProgress,
  projectsHref,
  type ProjectValues,
  projectValues,
  type ProjectView,
  REPO_HOST_LABELS,
  repoHost,
  repoName,
  repoWebUrl,
  statusLabel,
  toProjectRequest,
} from "@/lib/projects";
import { useWorkspaces } from "@/providers/workspace";
import { cn } from "@/utils/common";
import { formatCalendarDate, localDateString } from "@/utils/dates";

import { CloneDialog } from "./clone-dialog";
import { CreateRepositoryDialog } from "./create-repository-dialog";
import { MilestoneTasksDialog, ProjectCheckCard } from "./project-ai";
import { MilestoneDialog, ProjectDialog, ProjectLinkDialog } from "./project-dialogs";
import { DocsView } from "./project-docs";
import { GitCard } from "./project-git";
import {
  CloneInEditor,
  FavoriteButton,
  LoadError,
  OpenInEditor,
  ProgressBar,
  ProjectTile,
  type ProjectTone,
  SERVICE_ICONS,
  SERVICE_TONES,
  TONE_TEXT,
} from "./project-parts";
import { RemoteCard } from "./project-remote";

const VIEW_ICONS: Record<ProjectView, LucideIcon> = {
  overview: LayoutGrid,
  docs: BookOpen,
  milestones: MilestoneIcon,
  related: Link2,
};

const VIEW_TONES: Record<ProjectView, ProjectTone> = {
  overview: "blue",
  docs: "teal",
  milestones: "amber",
  related: "violet",
};

/** One project's page for the active workspace. */
export function ProjectPanel({ projectId }: { projectId: string }) {
  const { state, refresh } = useWorkspaces();
  const view = parseProjectView(useSearchParams());
  if (state.status === "error") {
    return (
      <Shell projectId={projectId} view={view} cover={<PlainCover />}>
        <LoadError message={state.message} onRetry={refresh} />
      </Shell>
    );
  }
  if (state.status === "loading") return <ProjectSkeleton projectId={projectId} view={view} />;
  return (
    <ProjectPage
      key={state.active.id}
      workspaceId={state.active.id}
      projectId={projectId}
      view={view}
    />
  );
}

type Dialog =
  | { kind: "project" }
  | { kind: "create-repository" }
  | { kind: "clone" }
  | { kind: "link"; editing: ProjectLink | null }
  | { kind: "milestone"; editing: ProjectMilestone | null }
  | { kind: "milestone-tasks"; milestone: ProjectMilestone };

function ProjectPage({
  workspaceId,
  projectId,
  view,
}: {
  workspaceId: string;
  projectId: string;
  view: ProjectView;
}) {
  const router = useRouter();
  const { project: resource, reload } = useProject(workspaceId, projectId);
  const mutations = useProjectMutations(workspaceId);
  const aiReady = useAiReady("projects");
  const check = useCheckProject(workspaceId, projectId);
  const milestoneTasks = useSuggestMilestoneTasks(workspaceId, projectId);
  const addTasks = useAddProjectTasks(workspaceId, projectId);
  const { confirm, confirmDialog } = useConfirm();
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState("");

  if (resource.status === "loading") return <ProjectSkeleton projectId={projectId} view={view} />;
  if (resource.status === "error") {
    return (
      <Shell projectId={projectId} view={view} cover={<PlainCover />}>
        <LoadError message={resource.message} onRetry={() => void reload()} />
      </Shell>
    );
  }
  const project = resource.data;

  function run(action: Promise<unknown>, done: string, failed: string) {
    setError(null);
    action
      .then(() => setAnnouncement(done))
      .catch((reason: unknown) => setError(describeApiError(reason, failed)));
  }

  async function saveProject(values: ProjectValues) {
    await mutations.update.mutateAsync({ projectId, changes: toProjectRequest(values) });
    setAnnouncement(`Saved ${values.name.trim()}.`);
  }

  async function saveLink(values: ProjectLinkValues, editing: ProjectLink | null) {
    const body = { label: values.label, url: values.url };
    if (editing) {
      await mutations.updateLink.mutateAsync({ projectId, linkId: editing.id, changes: body });
    } else {
      await mutations.addLink.mutateAsync({ projectId, body });
    }
    setAnnouncement(`Saved ${values.label}.`);
  }

  async function saveMilestone(values: MilestoneValues, editing: ProjectMilestone | null) {
    const body = { title: values.title, due_on: values.dueOn || null };
    if (editing) {
      await mutations.updateMilestone.mutateAsync({
        projectId,
        milestoneId: editing.id,
        changes: body,
      });
    } else {
      await mutations.addMilestone.mutateAsync({ projectId, body });
    }
    setAnnouncement(`Saved ${values.title}.`);
  }

  const toggleFavorite = () =>
    run(
      mutations.update.mutateAsync({ projectId, changes: { favorite: !project.favorite } }),
      project.favorite ? "Removed from favourites." : "Added to favourites.",
      "Couldn’t update this project. Try again.",
    );

  const setArchived = (archived: boolean) =>
    run(
      mutations.update.mutateAsync({
        projectId,
        changes: { status: archived ? "archived" : "active" },
      }),
      archived ? `Archived ${project.name}.` : `Restored ${project.name}.`,
      "Couldn’t update this project. Try again.",
    );

  function remove() {
    void confirm({
      title: `Delete ${project.name}?`,
      description:
        "Its quick links and milestones are deleted too. Related tasks, notes, and documents stay where they are.",
      confirmLabel: "Delete",
      destructive: true,
    }).then(async (ok) => {
      if (!ok) return;
      setError(null);
      try {
        await mutations.remove.mutateAsync(projectId);
        router.push(projectsHref());
      } catch (reason) {
        setError(describeApiError(reason, "Couldn’t delete this project. Try again."));
      }
    });
  }

  const linkActions: LinkActions = {
    add: () => setDialog({ kind: "link", editing: null }),
    edit: (link) => setDialog({ kind: "link", editing: link }),
    remove: (link) =>
      run(
        mutations.removeLink.mutateAsync({ projectId, linkId: link.id }),
        `Removed ${link.label}.`,
        "Couldn’t remove that link. Try again.",
      ),
  };

  const milestoneActions: MilestoneActions = {
    planTasks: aiReady
      ? (milestone) => {
          milestoneTasks.mutate(milestone.id);
          setDialog({ kind: "milestone-tasks", milestone });
        }
      : undefined,
    add: () => setDialog({ kind: "milestone", editing: null }),
    edit: (milestone) => setDialog({ kind: "milestone", editing: milestone }),
    toggle: (milestone, done) =>
      run(
        mutations.updateMilestone.mutateAsync({
          projectId,
          milestoneId: milestone.id,
          changes: { done },
        }),
        done ? `Done: ${milestone.title}.` : `Reopened ${milestone.title}.`,
        "Couldn’t update that milestone. Try again.",
      ),
    remove: (milestone) => {
      void confirm({
        title: `Delete ${milestone.title}?`,
        description: "It’s removed from this project.",
        confirmLabel: "Delete",
        destructive: true,
      }).then((ok) => {
        if (!ok) return;
        run(
          mutations.removeMilestone.mutateAsync({ projectId, milestoneId: milestone.id }),
          `Deleted ${milestone.title}.`,
          "Couldn’t delete that milestone. Try again.",
        );
      });
    },
  };

  const coverActions = (
    <>
      {project.local_path ? (
        <OpenInEditor localPath={project.local_path} size="default" variant="soft" />
      ) : null}
      <FavoriteButton project={project} onToggle={toggleFavorite} />
      <Menu
        variant="ghost"
        size="icon"
        chevron={false}
        align="end"
        aria-label="Project actions"
        items={[
          {
            id: "edit",
            label: "Edit project",
            icon: Pencil,
            onSelect: () => setDialog({ kind: "project" }),
          },
          ...(project.remote
            ? []
            : [
                {
                  id: "create-repository",
                  label: "Create repository…",
                  description: "On GitHub, Bitbucket, or Hugging Face.",
                  icon: CloudUpload,
                  onSelect: () => setDialog({ kind: "create-repository" }),
                },
              ]),
          project.status === "archived"
            ? {
                id: "restore",
                label: "Restore",
                description: "Make it active again.",
                onSelect: () => setArchived(false),
              }
            : {
                id: "archive",
                label: "Archive",
                description: "Done or dropped; kept for reference.",
                onSelect: () => setArchived(true),
              },
          { id: "delete", label: "Delete", icon: Trash2, destructive: true, onSelect: remove },
        ]}
      >
        <MoreHorizontal aria-hidden="true" />
      </Menu>
    </>
  );

  let content: ReactNode;
  if (view === "milestones") {
    content = <MilestonesView project={project} actions={milestoneActions} />;
  } else if (view === "docs") {
    content = <DocsView workspaceId={workspaceId} project={project} />;
  } else if (view === "related") {
    content = (
      <section className="space-y-3 rounded-2xl border bg-card p-4 shadow-elevation-1">
        <p className="text-sm text-muted-foreground">
          Link the tasks that move the project forward, its notes, and files kept in Documents. Docs
          you start from the Docs view are linked here too.
        </p>
        <RelatedRecords
          workspaceId={workspaceId}
          kind="project"
          recordId={project.id}
          heading="Linked records"
        />
      </section>
    );
  } else {
    content = (
      <OverviewView
        workspaceId={workspaceId}
        project={project}
        linkActions={linkActions}
        onEdit={() => setDialog({ kind: "project" })}
        onClone={() => setDialog({ kind: "clone" })}
        onShowMilestones={() => router.push(projectsHref(projectId, "milestones"))}
        ai={
          aiReady ? (
            <ProjectCheckCard
              check={{
                status: check.status,
                data: check.data,
                error: check.error,
                run: () => check.mutate(),
              }}
            />
          ) : null
        }
        onCopied={() => setAnnouncement("Clone command copied.")}
      />
    );
  }

  return (
    <Shell
      projectId={projectId}
      view={view}
      counts={{ milestones: project.milestones.length }}
      cover={<Cover project={project} actions={coverActions} />}
    >
      <FormAlert message={error} />
      {content}
      <p role="status" aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {dialog?.kind === "project" ? (
        <ProjectDialog
          title="Edit project"
          initial={projectValues(project)}
          onSave={saveProject}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "link" ? (
        <ProjectLinkDialog
          title={dialog.editing ? "Edit link" : "Add a link"}
          initial={{ label: dialog.editing?.label ?? "", url: dialog.editing?.url ?? "" }}
          onSave={(values) => saveLink(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "milestone" ? (
        <MilestoneDialog
          title={dialog.editing ? "Edit milestone" : "Add a milestone"}
          initial={{ title: dialog.editing?.title ?? "", dueOn: dialog.editing?.due_on ?? "" }}
          onSave={(values) => saveMilestone(values, dialog.editing)}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "milestone-tasks" ? (
        <MilestoneTasksDialog
          milestone={dialog.milestone}
          suggest={{
            status: milestoneTasks.status,
            data: milestoneTasks.data,
            error: milestoneTasks.error,
            run: () => milestoneTasks.mutate(dialog.milestone.id),
          }}
          onAdd={async (items) => {
            await addTasks.mutateAsync(
              items.map((item) => ({
                title: item.title,
                description: item.note,
                dueDate: dialog.milestone.due_on,
              })),
            );
            setAnnouncement(`Added ${items.length} ${items.length === 1 ? "task" : "tasks"}.`);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "create-repository" ? (
        <CreateRepositoryDialog
          workspaceId={workspaceId}
          project={project}
          onCreated={(created) => {
            setDialog(null);
            setAnnouncement(`Created ${created.repo_url ?? "the repository"}.`);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {dialog?.kind === "clone" ? (
        <CloneDialog
          workspaceId={workspaceId}
          project={project}
          onCloned={(cloned) => {
            setDialog(null);
            setAnnouncement(`Cloned into ${cloned.local_path ?? "a new folder"}.`);
          }}
          onClose={() => setDialog(null)}
        />
      ) : null}
      {confirmDialog}
    </Shell>
  );
}

// Overview

type LinkActions = {
  add: () => void;
  edit: (link: ProjectLink) => void;
  remove: (link: ProjectLink) => void;
};

function OverviewView({
  workspaceId,
  project,
  linkActions,
  onEdit,
  onClone,
  onShowMilestones,
  ai,
  onCopied,
}: {
  workspaceId: string;
  project: Project;
  linkActions: LinkActions;
  onEdit: () => void;
  onClone: () => void;
  onShowMilestones: () => void;
  /** The AI project check, when AI is ready for projects. */
  ai?: ReactNode;
  onCopied: () => void;
}) {
  const progress = projectProgress(project);
  const next = project.milestones.find((milestone) => milestone.done_at === null);
  return (
    <div className="grid items-start gap-6 @4xl/project:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <div className="grid gap-6">
        <CodeCard project={project} onEdit={onEdit} onClone={onClone} onCopied={onCopied} />
        {project.remote ? <RemoteCard workspaceId={workspaceId} project={project} /> : null}
        {project.local_path ? <GitCard workspaceId={workspaceId} projectId={project.id} /> : null}
        <LinksCard project={project} actions={linkActions} />
      </div>
      <div className="grid gap-6">
        {ai}
        <Card title="Progress" icon={TrendingUp} tone="green">
          <ProgressBar progress={progress} label="Project progress" />
          <p className="text-sm text-muted-foreground">
            {next ? (
              <>
                Next: <span className="font-medium text-foreground">{next.title}</span>
                {next.due_on ? ` · due ${formatCalendarDate(next.due_on)}` : ""}
              </>
            ) : project.milestones.length > 0 ? (
              "Every milestone is done."
            ) : (
              "Add milestones to see what’s next."
            )}
          </p>
          <Button variant="ghost" size="sm" onClick={onShowMilestones} className="-ml-2">
            <MilestoneIcon aria-hidden="true" />
            Milestones
          </Button>
        </Card>
        <Card title="About" icon={Info} tone="slate">
          {project.description ? (
            <p className="text-sm whitespace-pre-line">{project.description}</p>
          ) : (
            <p className="text-sm text-muted-foreground">No description yet.</p>
          )}
          {project.tags.length > 0 ? (
            <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
              {project.tags.map((tag) => (
                <li key={tag} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                  {tag}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      </div>
    </div>
  );
}

function Card({
  title,
  icon,
  tone,
  action,
  children,
}: {
  title: string;
  icon: LucideIcon;
  tone: IconChipTone;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-2xl border bg-card p-5 shadow-elevation-1">
      <div className="flex items-center justify-between gap-3">
        <h3 className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={icon} tone={tone} />
          {title}
        </h3>
        {action}
      </div>
      {children}
    </section>
  );
}

/** Where the code lives: the repository and the folder on this computer, with ways in. */
function CodeCard({
  project,
  onEdit,
  onClone,
  onCopied,
}: {
  project: Project;
  onEdit: () => void;
  onClone: () => void;
  onCopied: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const { repo_url: repoUrl, local_path: localPath } = project;
  if (!repoUrl && !localPath) {
    return (
      <Card title="Code" icon={FolderGit2} tone="violet">
        <p className="text-sm text-muted-foreground">
          Add the repository and the folder it lives in to clone it or open it in your editor from
          here.
        </p>
        <Button variant="soft" size="sm" onClick={onEdit} className="self-start">
          <Pencil aria-hidden="true" />
          Add repository
        </Button>
      </Card>
    );
  }
  const webUrl = repoUrl ? repoWebUrl(repoUrl) : null;

  function copy(command: string) {
    void navigator.clipboard.writeText(command).then(() => {
      setCopied(true);
      onCopied();
    });
  }

  return (
    <Card title="Code" icon={FolderGit2} tone="violet">
      {repoUrl ? (
        <div className="space-y-3">
          <div className="flex min-w-0 items-center gap-2">
            <FolderGit2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="text-xs text-muted-foreground">
              {REPO_HOST_LABELS[repoHost(repoUrl)]}
            </span>
            {webUrl ? (
              <a
                href={webUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-w-0 items-center gap-1 rounded-sm text-sm font-medium outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="truncate">{repoName(repoUrl)}</span>
                <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
              </a>
            ) : (
              <span className="truncate text-sm font-medium">{repoName(repoUrl)}</span>
            )}
          </div>
          <div className="flex min-w-0 items-center gap-2 rounded-lg bg-muted px-3 py-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">
              {cloneCommand(repoUrl)}
            </code>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label="Copy clone command"
              onClick={() => copy(cloneCommand(repoUrl))}
            >
              {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
            </Button>
          </div>
          <div className="flex flex-wrap gap-2">
            <CloneInEditor repoUrl={repoUrl} />
            {localPath ? null : (
              <Button variant="soft" onClick={onClone}>
                <FolderDown aria-hidden="true" />
                Clone to this computer
              </Button>
            )}
          </div>
        </div>
      ) : null}
      {localPath ? (
        <div className={cn("space-y-2", repoUrl && "border-t pt-3")}>
          <p className="text-xs text-muted-foreground">On this computer</p>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <code className="min-w-0 flex-1 truncate font-mono text-xs">{localPath}</code>
            <OpenInEditor localPath={localPath} variant="outline" />
          </div>
        </div>
      ) : null}
    </Card>
  );
}

/** One-tap pages about the project: the live site, deployments, analytics, the CMS… */
function LinksCard({ project, actions }: { project: Project; actions: LinkActions }) {
  return (
    <Card
      title="Quick links"
      icon={Link2}
      tone="blue"
      action={
        <Button variant="ghost" size="sm" onClick={actions.add}>
          <Plus aria-hidden="true" />
          Add link
        </Button>
      }
    >
      {project.homepage_url || project.links.length > 0 ? (
        <ul className="grid gap-2 @2xl/project:grid-cols-2">
          {project.homepage_url ? (
            <li>
              <LinkRow icon={Globe} tone="teal" label="Live site" url={project.homepage_url} />
            </li>
          ) : null}
          {project.links.map((link) => (
            <li key={link.id}>
              <LinkRow
                icon={SERVICE_ICONS[linkService(link.url).service]}
                tone={SERVICE_TONES[linkService(link.url).service]}
                label={link.label}
                url={link.url}
                menu={
                  <Menu
                    variant="ghost"
                    size="icon"
                    chevron={false}
                    align="end"
                    aria-label={`${link.label} actions`}
                    className="size-8"
                    items={[
                      {
                        id: "edit",
                        label: "Edit",
                        icon: Pencil,
                        onSelect: () => actions.edit(link),
                      },
                      {
                        id: "remove",
                        label: "Remove",
                        icon: Trash2,
                        destructive: true,
                        onSelect: () => actions.remove(link),
                      },
                    ]}
                  >
                    <MoreHorizontal aria-hidden="true" />
                  </Menu>
                }
              />
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">
          Add the pages you visit for this project, such as its Vercel deployments, analytics, or
          Contentful space, to open them in one click.
        </p>
      )}
    </Card>
  );
}

function LinkRow({
  icon,
  tone,
  label,
  url,
  menu,
}: {
  icon: LucideIcon;
  tone: ProjectTone;
  label: string;
  url: string;
  menu?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-1 rounded-xl border bg-background/40 pr-1">
      <a
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-2.5 outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
      >
        <IconChip icon={icon} tone={tone} className="rounded-lg" />
        <span className="min-w-0">
          <span className="block truncate text-sm font-medium">{label}</span>
          <span className="block truncate text-xs text-muted-foreground">
            {linkService(url).name}
          </span>
        </span>
      </a>
      {menu}
    </div>
  );
}

// Milestones

type MilestoneActions = {
  /** Asks AI for the milestone's tasks; only when AI is ready for projects. */
  planTasks?: (milestone: ProjectMilestone) => void;
  add: () => void;
  edit: (milestone: ProjectMilestone) => void;
  toggle: (milestone: ProjectMilestone, done: boolean) => void;
  remove: (milestone: ProjectMilestone) => void;
};

function MilestonesView({ project, actions }: { project: Project; actions: MilestoneActions }) {
  const today = localDateString();
  if (project.milestones.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-dashed p-6 text-center">
        <p className="text-sm text-muted-foreground">
          Break the project into steps, such as a first prototype, a beta, and a launch.
        </p>
        <Button variant="soft" onClick={actions.add}>
          <Plus aria-hidden="true" />
          Add a milestone
        </Button>
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <ProgressBar progress={projectProgress(project)} label="Project progress" />
      <ol className="divide-y rounded-2xl border bg-card shadow-elevation-1">
        {project.milestones.map((milestone) => {
          const done = milestone.done_at !== null;
          const overdue = !done && milestone.due_on !== null && milestone.due_on < today;
          return (
            <li key={milestone.id} className="flex items-center gap-3 px-4 py-3">
              <Checkbox
                shape="round"
                checked={done}
                aria-label={`Done: ${milestone.title}`}
                onChange={(event) => actions.toggle(milestone, event.target.checked)}
              />
              <div className="min-w-0 flex-1">
                <p className={cn("truncate text-sm", done && "text-muted-foreground line-through")}>
                  {milestone.title}
                </p>
                {milestone.due_on ? (
                  <p
                    className={cn(
                      "text-xs",
                      overdue ? "font-medium text-destructive" : "text-muted-foreground",
                    )}
                  >
                    {overdue ? "Overdue · " : "Due "}
                    {formatCalendarDate(milestone.due_on)}
                  </p>
                ) : null}
              </div>
              <Menu
                variant="ghost"
                size="icon"
                chevron={false}
                align="end"
                aria-label={`${milestone.title} actions`}
                items={[
                  ...(actions.planTasks && !done
                    ? [
                        {
                          id: "plan",
                          label: "Plan tasks with AI",
                          icon: Sparkles,
                          onSelect: () => actions.planTasks?.(milestone),
                        },
                      ]
                    : []),
                  {
                    id: "edit",
                    label: "Edit",
                    icon: Pencil,
                    onSelect: () => actions.edit(milestone),
                  },
                  {
                    id: "delete",
                    label: "Delete",
                    icon: Trash2,
                    destructive: true,
                    onSelect: () => actions.remove(milestone),
                  },
                ]}
              >
                <MoreHorizontal aria-hidden="true" />
              </Menu>
            </li>
          );
        })}
      </ol>
      <Button variant="soft" onClick={actions.add}>
        <Plus aria-hidden="true" />
        Add a milestone
      </Button>
    </div>
  );
}

// Layout

function Cover({ project, actions }: { project: Project; actions: ReactNode }) {
  return (
    <header
      className={cn(
        "rounded-3xl border bg-linear-to-br p-5 shadow-elevation-1 @3xl/project:p-7",
        PROJECT_STYLES[project.color].cover,
      )}
    >
      <div className="flex flex-col gap-4 @3xl/project:flex-row @3xl/project:items-center">
        <div className="flex min-w-0 flex-1 items-center gap-4">
          <ProjectTile project={project} size="lg" />
          <div className="min-w-0 space-y-1">
            <h1 className="truncate text-2xl font-semibold tracking-tight @3xl/project:text-3xl">
              {project.name}
            </h1>
            <p className="text-sm text-muted-foreground">
              {statusLabel(project.status)}
              {project.repo_url ? ` · ${repoName(project.repo_url)}` : ""}
            </p>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      </div>
    </header>
  );
}

function PlainCover() {
  return (
    <header className="rounded-3xl border bg-card p-5 shadow-elevation-1">
      <h1 className="text-2xl font-semibold tracking-tight">Projects</h1>
    </header>
  );
}

function Shell({
  projectId,
  view,
  counts = null,
  cover,
  children,
}: {
  projectId: string;
  view: ProjectView;
  counts?: Partial<Record<ProjectView, number>> | null;
  cover: ReactNode;
  children: ReactNode;
}) {
  const Icon = VIEW_ICONS[view];
  const title = PROJECT_VIEWS.find((option) => option.value === view)?.label ?? "";
  return (
    // Layout follows the space the page gets (which depends on the app sidebar), not the screen.
    <div className="@container/project space-y-6">
      <Link
        href={projectsHref()}
        className={cn(
          buttonVariants({ variant: "ghost", size: "sm" }),
          "-ml-3 text-muted-foreground",
        )}
      >
        <ArrowLeft aria-hidden="true" />
        Projects
      </Link>
      {cover}
      <div className="grid gap-6 @5xl/project:grid-cols-[12rem_minmax(0,1fr)] @5xl/project:gap-8">
        <aside className="min-w-0 @5xl/project:sticky @5xl/project:top-6 @5xl/project:self-start">
          <ProjectNav projectId={projectId} view={view} counts={counts} />
        </aside>
        <div key={view} className="min-w-0 animate-page-in space-y-6">
          <h2 className="flex min-w-0 items-center gap-2 text-lg font-semibold tracking-tight">
            <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="truncate">{title}</span>
          </h2>
          {children}
        </div>
      </div>
    </div>
  );
}

/**
 * A project's sections. A sticky side rail when the page is wide; below that, a row of chips
 * that scrolls sideways.
 */
function ProjectNav({
  projectId,
  view,
  counts,
}: {
  projectId: string;
  view: ProjectView;
  counts: Partial<Record<ProjectView, number>> | null;
}) {
  return (
    <nav aria-label="Project views" className="min-w-0">
      <ul className="-mx-1 scrollbar-none flex gap-1 overflow-x-auto px-1 @5xl/project:mx-0 @5xl/project:flex-col @5xl/project:overflow-visible @5xl/project:px-0">
        {PROJECT_VIEWS.map((option) => {
          const Icon = VIEW_ICONS[option.value];
          const selected = view === option.value;
          const count = counts?.[option.value];
          return (
            <li key={option.value}>
              <Link
                href={projectsHref(projectId, option.value)}
                aria-current={selected ? "page" : undefined}
                className={cn(
                  "flex h-9 shrink-0 items-center gap-2.5 rounded-full border px-3 text-sm font-medium whitespace-nowrap transition-colors duration-150 outline-none focus-visible:ring-2 focus-visible:ring-ring @5xl/project:w-full @5xl/project:rounded-lg @5xl/project:border-transparent",
                  selected
                    ? "border-transparent bg-brand-subtle text-brand"
                    : "bg-card text-muted-foreground hover:bg-accent hover:text-foreground @5xl/project:bg-transparent",
                )}
              >
                <Icon
                  className={cn("size-4", !selected && TONE_TEXT[VIEW_TONES[option.value]])}
                  aria-hidden="true"
                />
                <span className="flex-1 text-left">{option.label}</span>
                {count !== undefined && count > 0 ? (
                  <span className="text-xs tabular-nums opacity-70">{count}</span>
                ) : null}
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** Mirrors each view's layout while the project loads. */
function ProjectSkeleton({ projectId, view }: { projectId: string; view: ProjectView }) {
  return (
    <Shell
      projectId={projectId}
      view={view}
      cover={<Skeleton aria-hidden="true" className="h-28 rounded-3xl" />}
    >
      <span className="sr-only">Loading this project…</span>
      {view === "overview" ? (
        <div className="grid items-start gap-6 @4xl/project:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
          <div className="grid gap-6">
            <Skeleton className="h-48 rounded-2xl" />
            <Skeleton className="h-40 rounded-2xl" />
          </div>
          <div className="grid gap-6">
            <Skeleton className="h-36 rounded-2xl" />
            <Skeleton className="h-32 rounded-2xl" />
          </div>
        </div>
      ) : view === "docs" ? (
        <div className="grid items-start gap-6 @4xl/project:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Skeleton className="h-48 rounded-2xl" />
          <Skeleton className="h-80 rounded-2xl" />
        </div>
      ) : (
        <div className="space-y-4">
          {[0, 1, 2].map((key) => (
            <Skeleton key={key} className="h-14 rounded-2xl" />
          ))}
        </div>
      )}
    </Shell>
  );
}
