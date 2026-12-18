"use client";

import type { Project } from "@orbit/contracts";
import {
  ArrowRight,
  Bot,
  CalendarClock,
  CircleCheck,
  FolderKanban,
  GitBranch,
  HardDrive,
  type LucideIcon,
  Pause,
  Sparkles,
  Star,
  Zap,
} from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId } from "react";

import { ProgressRing } from "@/components/trips/trip-parts";
import { buttonVariants } from "@/components/ui/button";
import { IconChip, type IconChipTone } from "@/components/ui/icon-chip";
import {
  projectsHref,
  type ProjectSource,
  type ProjectsOverview as Overview,
  projectsViewHref,
  statusLabel,
  type UpcomingMilestone,
} from "@/lib/projects";
import { cn } from "@/utils/common";
import { formatCalendarDate } from "@/utils/dates";

import { ProjectTile } from "./project-parts";

/**
 * Projects at a glance: how many are moving, overall progress, the milestones coming up, what
 * was added lately, favourites, and where the code lives.
 */
export function ProjectsOverview({
  overview,
  ai,
}: {
  overview: Overview;
  /** The AI weekly review, when AI is ready for projects. */
  ai?: ReactNode;
}) {
  return (
    <div className="space-y-6">
      <OverviewHero overview={overview} />
      <div className="grid items-start gap-6 @4xl/projects:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-6">
          <Panel
            title="Coming up"
            icon={overview.upcoming.length === 0 ? CircleCheck : CalendarClock}
            tone={overview.upcoming.length === 0 ? "success" : "amber"}
          >
            {overview.upcoming.length === 0 ? (
              <Empty>No milestones with a due day. Add some to a project to see them here.</Empty>
            ) : (
              <ul className="divide-y border-t">
                {overview.upcoming.map((entry) => (
                  <li key={entry.milestone.id}>
                    <MilestoneRow entry={entry} />
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <Panel
            title="Recently added"
            icon={Sparkles}
            tone="blue"
            action={<SeeAll href={projectsViewHref("all")} />}
          >
            <ProjectRows projects={overview.recent} />
          </Panel>
        </div>
        <div className="min-w-0 space-y-6">
          {ai}
          <Panel
            title="Favourites"
            icon={Star}
            tone="amber"
            action={
              overview.counts.favorites > overview.favorites.length ? (
                <SeeAll href={projectsViewHref("favorites")} />
              ) : null
            }
          >
            {overview.favorites.length === 0 ? (
              <Empty>Star a project to keep it close.</Empty>
            ) : (
              <ProjectRows projects={overview.favorites} />
            )}
          </Panel>
          <Panel title="Where the code lives" icon={GitBranch} tone="violet">
            <ul className="grid gap-2 px-4 pb-4">
              {SOURCES.map((source) => (
                <li key={source.value}>
                  <SourceRow
                    icon={source.icon}
                    tone={source.tone}
                    label={source.label}
                    count={overview.sources[source.value]}
                  />
                </li>
              ))}
            </ul>
          </Panel>
        </div>
      </div>
    </div>
  );
}

const SOURCES: readonly {
  value: ProjectSource;
  label: string;
  icon: LucideIcon;
  tone: IconChipTone;
}[] = [
  { value: "repository", label: "Git repositories", icon: GitBranch, tone: "slate" },
  { value: "huggingface", label: "Hugging Face", icon: Bot, tone: "amber" },
  { value: "folder", label: "Only on this computer", icon: HardDrive, tone: "teal" },
];

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? "" : "s"}`;
}

function OverviewHero({ overview }: { overview: Overview }) {
  const { counts, progress } = overview;
  const overdue = overview.upcoming.filter((entry) => entry.overdue).length;
  const allDone = progress.total > 0 && progress.done === progress.total;
  let headline = `${plural(counts.active, "active project")}`;
  if (overdue > 0) {
    headline = `${plural(overdue, "milestone")} overdue`;
  } else if (allDone) {
    headline = "Everything planned is done";
  }
  return (
    <section
      aria-labelledby="projects-overview-heading"
      className={cn(
        "relative overflow-hidden rounded-2xl border bg-linear-to-br via-card to-card p-5 shadow-elevation-1 @3xl/projects:p-6",
        allDone ? "from-success/15" : "from-brand-subtle/80",
      )}
    >
      <FolderKanban
        aria-hidden="true"
        className="pointer-events-none absolute -top-8 -right-8 size-44 -rotate-12 text-brand opacity-[0.05]"
      />
      <div className="relative space-y-5">
        <div className="flex items-center gap-4">
          <ProgressRing value={progress.percent / 100} label="Overall progress" done={allDone}>
            <span className="text-lg font-semibold tabular-nums">{progress.percent}%</span>
          </ProgressRing>
          <div className="min-w-0 space-y-1">
            <p className="text-xs font-medium tracking-wide text-brand uppercase">Your projects</p>
            <h3
              id="projects-overview-heading"
              className="text-xl font-semibold tracking-tight @3xl/projects:text-2xl"
            >
              {headline}
            </h3>
            <p className="text-sm text-muted-foreground">
              {progress.total === 0
                ? "Add milestones or link tasks to track progress."
                : `${progress.done} of ${progress.total} milestones and tasks done`}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 @2xl/projects:grid-cols-4">
          <Stat
            icon={FolderKanban}
            tone="blue"
            label="Projects"
            value={counts.open}
            detail={counts.archived > 0 ? `${counts.archived} archived` : undefined}
            href={projectsViewHref("all")}
          />
          <Stat
            icon={Zap}
            tone="green"
            label="Active"
            value={counts.active}
            href={projectsViewHref("active")}
          />
          <Stat
            icon={Pause}
            tone="orange"
            label="Paused"
            value={counts.paused}
            href={projectsViewHref("paused")}
          />
          <Stat
            icon={Star}
            tone="amber"
            label="Favourites"
            value={counts.favorites}
            href={projectsViewHref("favorites")}
          />
        </div>
      </div>
    </section>
  );
}

function Stat({
  icon,
  tone,
  label,
  value,
  detail,
  href,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  label: string;
  value: number;
  detail?: string;
  href: string;
}) {
  return (
    <Link
      href={href}
      className="group relative flex min-w-0 flex-col gap-1 rounded-xl border bg-card/80 p-4 text-left backdrop-blur-sm transition-[border-color,translate] duration-150 outline-none hover:-translate-y-0.5 hover:border-brand/40 focus-visible:ring-2 focus-visible:ring-ring motion-reduce:hover:translate-y-0"
    >
      <IconChip icon={icon} tone={tone} className="absolute top-3.5 right-3.5 rounded-lg" />
      <span className="pr-10 text-xs text-muted-foreground">{label}</span>
      <span className="text-2xl leading-tight font-semibold tabular-nums">{value}</span>
      {detail ? <span className="text-xs text-muted-foreground">{detail}</span> : null}
    </Link>
  );
}

function Panel({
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
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="overflow-hidden rounded-2xl border bg-card shadow-elevation-1"
    >
      <div className="flex min-h-14 items-center justify-between gap-2 px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <IconChip icon={icon} tone={tone} />
          <h3 id={id} className="truncate text-sm font-semibold">
            {title}
          </h3>
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="mx-4 mb-4 rounded-xl border border-dashed px-3 py-4 text-center text-sm text-muted-foreground">
      {children}
    </p>
  );
}

function SeeAll({ href }: { href: string }) {
  return (
    <Link href={href} className={buttonVariants({ variant: "ghost", size: "sm" })}>
      See all
      <ArrowRight aria-hidden="true" />
    </Link>
  );
}

const ROW =
  "flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset";

function ProjectRows({ projects }: { projects: readonly Project[] }) {
  return (
    <ul className="divide-y border-t">
      {projects.map((project) => (
        <li key={project.id}>
          <Link href={projectsHref(project.id)} className={ROW}>
            <ProjectTile project={project} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{project.name}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {statusLabel(project.status)}
                {project.description ? ` · ${project.description.split("\n")[0]}` : ""}
              </span>
            </span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function MilestoneRow({ entry }: { entry: UpcomingMilestone }) {
  const { project, milestone, overdue } = entry;
  return (
    <Link href={projectsHref(project.id, "milestones")} className={ROW}>
      <ProjectTile project={project} />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-medium">{milestone.title}</span>
        <span className="block truncate text-xs text-muted-foreground">{project.name}</span>
      </span>
      {milestone.due_on ? (
        <span
          className={cn(
            "shrink-0 rounded-full px-2 py-0.5 text-xs font-medium tabular-nums",
            overdue ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground",
          )}
        >
          {overdue ? "Overdue · " : ""}
          {formatCalendarDate(milestone.due_on)}
        </span>
      ) : null}
    </Link>
  );
}

function SourceRow({
  icon,
  tone,
  label,
  count,
}: {
  icon: LucideIcon;
  tone: IconChipTone;
  label: string;
  count: number;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border bg-background/60 px-3 py-2.5">
      <IconChip icon={icon} tone={tone} className="rounded-lg" />
      <span className="min-w-0 flex-1 truncate text-sm">{label}</span>
      <span className="text-sm font-semibold tabular-nums">{count}</span>
    </div>
  );
}
