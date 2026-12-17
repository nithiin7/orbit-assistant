import type {
  CodeHost,
  CreateCodeHostRepositoryRequest,
  CreateProjectRequest,
  Project,
  ProjectColor,
  ProjectMilestone,
  ProjectRemote,
  ProjectStatus,
  RemoteKind,
  RemoteMetric,
  SpaceSdk,
  UpdateProjectRequest,
} from "@orbit/contracts";
import { boolean, type InferType, mixed, object, string } from "yup";

import { hostOf, isWebUrl, parseTags } from "@/lib/bookmarks";
import { type Option } from "@/utils/common";
import { multiLineText, singleLineText } from "@/utils/validation";

// Limits, matching the API.
export const NAME_MAX_LENGTH = 120;
export const DESCRIPTION_MAX_LENGTH = 2000;
export const URL_MAX_LENGTH = 2048;
export const PATH_MAX_LENGTH = 1024;
export const MAX_TAGS = 10;
export const TAG_MAX_LENGTH = 30;
export const LINK_LABEL_MAX_LENGTH = 60;
export const MILESTONE_TITLE_MAX_LENGTH = 200;

// Views

export type ProjectsView = "overview" | "all" | "favorites" | "active" | "paused" | "archived";

export const PROJECTS_VIEWS: readonly Option<ProjectsView>[] = [
  { value: "overview", label: "Overview" },
  { value: "all", label: "All projects" },
  { value: "favorites", label: "Favourites" },
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "archived", label: "Archived" },
];

export function parseProjectsView(params: URLSearchParams): ProjectsView {
  const view = params.get("view");
  return PROJECTS_VIEWS.find((option) => option.value === view)?.value ?? "overview";
}

/** The list page's address for a view; the overview is the page itself. */
export function projectsViewHref(view: ProjectsView): string {
  return view === "overview" ? "/projects" : `/projects?view=${view}`;
}

/**
 * The projects a view shows. "All" (and the overview) leave out archived ones, which have their
 * own view.
 */
export function projectsInView(projects: readonly Project[], view: ProjectsView): Project[] {
  switch (view) {
    case "overview":
    case "all":
      return projects.filter((project) => project.status !== "archived");
    case "favorites":
      return projects.filter((project) => project.favorite);
    default:
      return projects.filter((project) => project.status === view);
  }
}

export type ProjectSort = "name" | "name-desc" | "favorites" | "newest";

export const PROJECT_SORTS: readonly Option<ProjectSort>[] = [
  { value: "name", label: "Name (A–Z)" },
  { value: "name-desc", label: "Name (Z–A)" },
  { value: "favorites", label: "Favourites first" },
  { value: "newest", label: "Newest first" },
];

const byName = new Intl.Collator(undefined, { sensitivity: "base", numeric: true });

/** The projects in `sort` order; names compare ignoring case and accents, numbers by value. */
export function sortProjects(projects: readonly Project[], sort: ProjectSort): Project[] {
  const named = (a: Project, b: Project) =>
    byName.compare(a.name, b.name) || a.id.localeCompare(b.id);
  return [...projects].sort((a, b) => {
    switch (sort) {
      case "name-desc":
        return named(b, a);
      case "favorites":
        return Number(b.favorite) - Number(a.favorite) || named(a, b);
      case "newest":
        return b.created_at.localeCompare(a.created_at) || named(a, b);
      default:
        return named(a, b);
    }
  });
}

/** Projects whose name, description, or tags contain `query`, ignoring case. */
export function searchProjects(projects: readonly Project[], query: string): Project[] {
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return [...projects];
  return projects.filter((project) =>
    [project.name, project.description, ...project.tags].some((text) =>
      text.toLocaleLowerCase().includes(needle),
    ),
  );
}

export type ProjectView = "overview" | "docs" | "milestones" | "related";

export const PROJECT_VIEWS: readonly Option<ProjectView>[] = [
  { value: "overview", label: "Overview" },
  { value: "docs", label: "Docs" },
  { value: "milestones", label: "Milestones" },
  { value: "related", label: "Linked" },
];

export function parseProjectView(params: URLSearchParams): ProjectView {
  const view = params.get("view");
  return PROJECT_VIEWS.find((option) => option.value === view)?.value ?? "overview";
}

/** A link to the projects page, or to one project's view. */
export function projectsHref(projectId?: string, view: ProjectView = "overview"): string {
  if (!projectId) return "/projects";
  const base = `/projects/${encodeURIComponent(projectId)}`;
  return view === "overview" ? base : `${base}?view=${view}`;
}

// Status and colour

export const PROJECT_STATUSES: readonly Option<ProjectStatus>[] = [
  { value: "active", label: "Active" },
  { value: "paused", label: "Paused" },
  { value: "archived", label: "Archived" },
];

export function statusLabel(status: ProjectStatus): string {
  return PROJECT_STATUSES.find((option) => option.value === status)?.label ?? status;
}

export const PROJECT_COLORS: readonly Option<ProjectColor>[] = [
  { value: "blue", label: "Blue" },
  { value: "green", label: "Green" },
  { value: "amber", label: "Amber" },
  { value: "rose", label: "Rose" },
  { value: "violet", label: "Violet" },
  { value: "teal", label: "Teal" },
  { value: "orange", label: "Orange" },
  { value: "slate", label: "Slate" },
];

/**
 * Classes for each project colour: a solid dot, a soft tile, a logo gradient, and a cover wash.
 * Written out in full so Tailwind sees them.
 */
export const PROJECT_STYLES: Record<
  ProjectColor,
  { dot: string; tile: string; logo: string; cover: string }
> = {
  blue: {
    dot: "bg-event-blue",
    tile: "bg-event-blue/12 text-event-blue",
    logo: "from-event-blue to-event-blue/65 text-white",
    cover: "from-event-blue/25 via-event-blue/8 to-card",
  },
  green: {
    dot: "bg-event-green",
    tile: "bg-event-green/12 text-event-green",
    logo: "from-event-green to-event-green/65 text-white",
    cover: "from-event-green/25 via-event-green/8 to-card",
  },
  amber: {
    dot: "bg-event-amber",
    tile: "bg-event-amber/15 text-event-amber",
    logo: "from-event-amber to-event-amber/65 text-black/75",
    cover: "from-event-amber/25 via-event-amber/8 to-card",
  },
  rose: {
    dot: "bg-event-rose",
    tile: "bg-event-rose/12 text-event-rose",
    logo: "from-event-rose to-event-rose/65 text-white",
    cover: "from-event-rose/25 via-event-rose/8 to-card",
  },
  violet: {
    dot: "bg-event-violet",
    tile: "bg-event-violet/12 text-event-violet",
    logo: "from-event-violet to-event-violet/65 text-white",
    cover: "from-event-violet/25 via-event-violet/8 to-card",
  },
  teal: {
    dot: "bg-event-teal",
    tile: "bg-event-teal/12 text-event-teal",
    logo: "from-event-teal to-event-teal/65 text-white",
    cover: "from-event-teal/25 via-event-teal/8 to-card",
  },
  orange: {
    dot: "bg-event-orange",
    tile: "bg-event-orange/12 text-event-orange",
    logo: "from-event-orange to-event-orange/65 text-white",
    cover: "from-event-orange/25 via-event-orange/8 to-card",
  },
  slate: {
    dot: "bg-event-slate",
    tile: "bg-event-slate/12 text-event-slate",
    logo: "from-event-slate to-event-slate/65 text-white",
    cover: "from-event-slate/25 via-event-slate/8 to-card",
  },
};

/** Up to two letters for a project's logo: the first letters of its first two words. */
export function projectInitials(name: string): string {
  const words = name
    .trim()
    .split(/[\s_.-]+/)
    .filter(Boolean);
  const letters = words.slice(0, 2).map((word) => Array.from(word)[0] ?? "");
  return letters.join("").toLocaleUpperCase() || "?";
}

export type ProjectSource = "repository" | "huggingface" | "folder";

/** Where a project's code lives, for the badge on its logo; null when it has none. */
export function projectSource(
  project: Pick<Project, "repo_url" | "local_path" | "remote">,
): ProjectSource | null {
  if (project.remote?.host === "huggingface") return "huggingface";
  if (project.repo_url) {
    return repoHost(project.repo_url) === "huggingface" ? "huggingface" : "repository";
  }
  return project.local_path ? "folder" : null;
}

// Overview

export type UpcomingMilestone = { project: Project; milestone: ProjectMilestone; overdue: boolean };

export type ProjectsOverview = {
  counts: { open: number; active: number; paused: number; archived: number; favorites: number };
  /** Milestones and linked tasks done, across projects that aren't archived. */
  progress: Progress;
  /** Open milestones with a due day, soonest (and overdue) first. */
  upcoming: UpcomingMilestone[];
  /** The newest projects that aren't archived. */
  recent: Project[];
  favorites: Project[];
  /** How many open projects keep their code in each place. */
  sources: Record<ProjectSource, number>;
};

const OVERVIEW_ROWS = 5;

/** Everything the overview shows, from the project list; `today` is a local `YYYY-MM-DD`. */
export function projectsOverview(projects: readonly Project[], today: string): ProjectsOverview {
  const open = projects.filter((project) => project.status !== "archived");
  const progress = open.reduce(
    (sum, project) => {
      const each = projectProgress(project);
      return { done: sum.done + each.done, total: sum.total + each.total };
    },
    { done: 0, total: 0 },
  );
  const upcoming = open
    .flatMap((project) =>
      project.milestones
        .filter((milestone) => milestone.done_at === null && milestone.due_on !== null)
        .map((milestone) => ({
          project,
          milestone,
          overdue: (milestone.due_on ?? "") < today,
        })),
    )
    .sort((a, b) => (a.milestone.due_on ?? "").localeCompare(b.milestone.due_on ?? ""));
  const sources: Record<ProjectSource, number> = { repository: 0, huggingface: 0, folder: 0 };
  for (const project of open) {
    const source = projectSource(project);
    if (source) sources[source] += 1;
  }
  return {
    counts: {
      open: open.length,
      active: open.filter((project) => project.status === "active").length,
      paused: open.filter((project) => project.status === "paused").length,
      archived: projects.length - open.length,
      favorites: projects.filter((project) => project.favorite).length,
    },
    progress: {
      ...progress,
      percent: progress.total === 0 ? 0 : Math.round((progress.done / progress.total) * 100),
    },
    upcoming: upcoming.slice(0, OVERVIEW_ROWS),
    recent: sortProjects(open, "newest").slice(0, OVERVIEW_ROWS),
    favorites: sortProjects(
      projects.filter((project) => project.favorite),
      "name",
    ).slice(0, OVERVIEW_ROWS),
    sources,
  };
}

// Progress

export type Progress = { done: number; total: number; percent: number };

/** Milestones and related tasks done, out of all of them; 0% with nothing to do. */
export function projectProgress(
  project: Pick<Project, "milestones" | "task_total" | "task_done">,
): Progress {
  const milestonesDone = project.milestones.filter((entry) => entry.done_at !== null).length;
  const done = milestonesDone + project.task_done;
  const total = project.milestones.length + project.task_total;
  return { done, total, percent: total === 0 ? 0 : Math.round((done / total) * 100) };
}

// Repositories

export type RepoHost = "github" | "gitlab" | "bitbucket" | "huggingface" | "other";

const SSH_REMOTE = /^[\w.-]+@([\w.-]+):(.+)$/;

/** The host a repository is on, from its web address or SSH remote. */
export function repoHost(repoUrl: string): RepoHost {
  const host = (SSH_REMOTE.exec(repoUrl)?.[1] ?? hostOf(repoUrl)).toLowerCase();
  if (host === "github.com") return "github";
  if (host === "gitlab.com") return "gitlab";
  if (host === "bitbucket.org") return "bitbucket";
  if (host === "huggingface.co" || host === "hf.co") return "huggingface";
  return "other";
}

export const REPO_HOST_LABELS: Record<RepoHost, string> = {
  github: "GitHub",
  gitlab: "GitLab",
  bitbucket: "Bitbucket",
  huggingface: "Hugging Face",
  other: "Repository",
};

/**
 * The repository's page in a browser: the web address itself, or one made from an SSH remote
 * (`git@github.com:me/app.git` → `https://github.com/me/app`). `null` if it can't be made.
 */
export function repoWebUrl(repoUrl: string): string | null {
  const ssh = SSH_REMOTE.exec(repoUrl);
  if (ssh) {
    const url = `https://${ssh[1]}/${(ssh[2] ?? "").replace(/\.git$/, "")}`;
    return isWebUrl(url) ? url : null;
  }
  return isWebUrl(repoUrl) ? repoUrl.replace(/\.git$/, "") : null;
}

/** The owner and name a repository is known by (`me/app`), or its address. */
export function repoName(repoUrl: string): string {
  const ssh = SSH_REMOTE.exec(repoUrl);
  const path = ssh ? (ssh[2] ?? "") : safePath(repoUrl);
  return path.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "") || repoUrl;
}

function safePath(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return url;
  }
}

/** The command that clones the repository into the current folder. */
export function cloneCommand(repoUrl: string): string {
  return `git clone ${repoUrl}`;
}

// Editors

export type Editor = "vscode" | "cursor";

export const EDITOR_LABELS: Record<Editor, string> = { vscode: "VS Code", cursor: "Cursor" };

/**
 * Opens the folder in the editor through its URL handler (`vscode://file/…`). Windows paths
 * keep their drive letter, with forward slashes.
 */
export function editorFolderUrl(editor: Editor, localPath: string): string {
  const path = localPath.replace(/\\/g, "/");
  return `${editor}://file${path.startsWith("/") ? "" : "/"}${encodeURI(path)}`;
}

/** Asks the editor to clone the repository, choosing where with its own folder picker. */
export function editorCloneUrl(editor: Editor, repoUrl: string): string {
  return `${editor}://vscode.git/clone?url=${encodeURIComponent(repoUrl)}`;
}

// Quick links

export type LinkService =
  | "vercel"
  | "netlify"
  | "cloudflare"
  | "contentful"
  | "sanity"
  | "supabase"
  | "firebase"
  | "sentry"
  | "analytics"
  | "plausible"
  | "posthog"
  | "huggingface"
  | "github"
  | "gitlab"
  | "bitbucket"
  | "figma"
  | "notion"
  | "other";

// Hosts (or host suffixes) of services people link to from a project, checked in order.
const SERVICES: readonly [LinkService, string, readonly string[]][] = [
  ["vercel", "Vercel", ["vercel.com", "vercel.app"]],
  ["netlify", "Netlify", ["netlify.com", "netlify.app"]],
  ["cloudflare", "Cloudflare", ["cloudflare.com", "pages.dev", "workers.dev"]],
  ["contentful", "Contentful", ["contentful.com"]],
  ["sanity", "Sanity", ["sanity.io", "sanity.studio"]],
  ["supabase", "Supabase", ["supabase.com", "supabase.co"]],
  ["firebase", "Firebase", ["firebase.google.com", "console.firebase.google.com"]],
  ["sentry", "Sentry", ["sentry.io"]],
  ["analytics", "Google Analytics", ["analytics.google.com"]],
  ["plausible", "Plausible", ["plausible.io"]],
  ["posthog", "PostHog", ["posthog.com"]],
  ["huggingface", "Hugging Face", ["huggingface.co", "hf.co"]],
  ["github", "GitHub", ["github.com"]],
  ["gitlab", "GitLab", ["gitlab.com"]],
  ["bitbucket", "Bitbucket", ["bitbucket.org"]],
  ["figma", "Figma", ["figma.com"]],
  ["notion", "Notion", ["notion.so", "notion.site"]],
];

/** The service a link points at, from its host, with the service's name. */
export function linkService(url: string): { service: LinkService; name: string } {
  const host = hostOf(url).toLowerCase();
  for (const [service, name, hosts] of SERVICES) {
    if (hosts.some((entry) => host === entry || host.endsWith(`.${entry}`))) {
      return { service, name };
    }
  }
  return { service: "other", name: hostOf(url) };
}

/** Links people often add, offered as one-tap labels in the link form. */
export const SUGGESTED_LINK_LABELS = [
  "Deployments",
  "Analytics",
  "CMS",
  "Database",
  "Errors",
  "Design",
  "Docs",
] as const;

// Forms

const ABSOLUTE_PATH = /^(\/|[A-Za-z]:[\\/])/;
const SSH_REMOTE_STRICT = /^[A-Za-z0-9._-]+@[A-Za-z0-9.-]+:[A-Za-z0-9._~/-]+$/;

export function isRepoUrl(text: string): boolean {
  const value = text.trim();
  return SSH_REMOTE_STRICT.test(value) || isWebUrl(value);
}

function optionalWebUrl(message: string) {
  return string()
    .trim()
    .defined()
    .max(URL_MAX_LENGTH, `Use at most ${URL_MAX_LENGTH} characters.`)
    .test("web-url", message, (value) => !value || isWebUrl(value));
}

export const projectSchema = object({
  name: singleLineText(NAME_MAX_LENGTH).required("Name the project."),
  description: multiLineText(DESCRIPTION_MAX_LENGTH),
  status: mixed<ProjectStatus>()
    .oneOf(PROJECT_STATUSES.map((option) => option.value))
    .defined(),
  color: mixed<ProjectColor>()
    .oneOf(PROJECT_COLORS.map((option) => option.value))
    .defined(),
  favorite: boolean().defined(),
  tags: string()
    .defined()
    .test(
      "tag-count",
      `Use at most ${MAX_TAGS} tags.`,
      (value) => parseTags(value).length <= MAX_TAGS,
    )
    .test("tag-length", `Keep each tag to ${TAG_MAX_LENGTH} characters.`, (value) =>
      parseTags(value).every((tag) => tag.length <= TAG_MAX_LENGTH),
    ),
  repoUrl: string()
    .trim()
    .defined()
    .max(URL_MAX_LENGTH, `Use at most ${URL_MAX_LENGTH} characters.`)
    .test(
      "repo-url",
      "Use a web address (https://…) or an SSH remote (git@host:owner/repo.git).",
      (value) => !value || isRepoUrl(value),
    ),
  localPath: string()
    .trim()
    .defined()
    .max(PATH_MAX_LENGTH, `Use at most ${PATH_MAX_LENGTH} characters.`)
    .test(
      "absolute",
      "Use the full folder path, such as /Users/you/code/app.",
      (value) => !value || ABSOLUTE_PATH.test(value),
    ),
  homepageUrl: optionalWebUrl("Use a web address starting with http:// or https://."),
});

export type ProjectValues = InferType<typeof projectSchema>;

export function projectValues(project?: Project): ProjectValues {
  return {
    name: project?.name ?? "",
    description: project?.description ?? "",
    status: project?.status ?? "active",
    color: project?.color ?? "blue",
    favorite: project?.favorite ?? false,
    tags: project?.tags.join(", ") ?? "",
    repoUrl: project?.repo_url ?? "",
    localPath: project?.local_path ?? "",
    homepageUrl: project?.homepage_url ?? "",
  };
}

/** A complete request: the API's create and update take the same fields. */
export function toProjectRequest(
  values: ProjectValues,
): CreateProjectRequest & UpdateProjectRequest {
  return {
    name: values.name,
    description: values.description,
    status: values.status,
    color: values.color,
    favorite: values.favorite,
    tags: parseTags(values.tags),
    repo_url: values.repoUrl || null,
    local_path: values.localPath || null,
    homepage_url: values.homepageUrl || null,
  };
}

export const projectLinkSchema = object({
  label: singleLineText(LINK_LABEL_MAX_LENGTH).required("Name the link."),
  url: optionalWebUrl("Use a web address starting with http:// or https://.").required(
    "Paste the link.",
  ),
});

export type ProjectLinkValues = InferType<typeof projectLinkSchema>;

export const milestoneSchema = object({
  title: singleLineText(MILESTONE_TITLE_MAX_LENGTH).required("Name the milestone."),
  dueOn: string().defined(),
});

export type MilestoneValues = InferType<typeof milestoneSchema>;

// Importing from this computer

export const localFolderSchema = object({
  folder: string()
    .trim()
    .defined()
    .required("Enter a folder.")
    .max(PATH_MAX_LENGTH, `Use at most ${PATH_MAX_LENGTH} characters.`)
    .test("absolute", "Use the full folder path, such as /Users/you/code.", (value) =>
      ABSOLUTE_PATH.test(value),
    ),
});

export type LocalFolderValues = InferType<typeof localFolderSchema>;

/** Commits per week as heights from 0 to 1 against the busiest week, for a small chart. */
export function activityHeights(weekly: readonly number[]): number[] {
  const most = Math.max(0, ...weekly);
  return weekly.map((count) => (most === 0 ? 0 : count / most));
}

/** How long ago something happened, in the largest whole unit: "3 days ago", "just now". */
export function timeAgo(iso: string, now: Date = new Date()): string {
  const seconds = Math.max(0, Math.round((now.getTime() - new Date(iso).getTime()) / 1000));
  const units: [Intl.RelativeTimeFormatUnit, number][] = [
    ["year", 31_536_000],
    ["month", 2_592_000],
    ["week", 604_800],
    ["day", 86_400],
    ["hour", 3_600],
    ["minute", 60],
  ];
  const format = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });
  for (const [unit, size] of units) {
    if (seconds >= size) return format.format(-Math.floor(seconds / size), unit);
  }
  return "just now";
}

// Code hosts

export const TOKEN_MAX_LENGTH = 1000;
export const USERNAME_MAX_LENGTH = 200;

export type CodeHostInfo = {
  label: string;
  /** Where to make a token. */
  tokenUrl: string;
  /** What the token needs, in a sentence. */
  tokenHint: string;
  /** Bitbucket tokens are used with the Atlassian account email. */
  needsUsername: boolean;
};

export const CODE_HOSTS: Readonly<Record<CodeHost, CodeHostInfo>> = {
  github: {
    label: "GitHub",
    tokenUrl: "https://github.com/settings/personal-access-tokens",
    tokenHint:
      "A fine-grained token with Metadata read access (add Administration write to create repositories from Orbit), or a classic token with repo scope.",
    needsUsername: false,
  },
  bitbucket: {
    label: "Bitbucket",
    tokenUrl: "https://id.atlassian.com/manage-profile/security/api-tokens",
    tokenHint:
      "An Atlassian API token with read scopes for account, repositories, and pull requests (and repository admin to create repositories from Orbit).",
    needsUsername: true,
  },
  huggingface: {
    label: "Hugging Face",
    tokenUrl: "https://huggingface.co/settings/tokens",
    tokenHint: "A token with the Read role, or Write to create repositories from Orbit.",
    needsUsername: false,
  },
};

export function connectHostSchema(host: CodeHost) {
  const needsUsername = CODE_HOSTS[host].needsUsername;
  return object({
    token: singleLineText(TOKEN_MAX_LENGTH).required("Paste the token."),
    username: needsUsername
      ? singleLineText(USERNAME_MAX_LENGTH)
          .required("Enter the email of your Atlassian account.")
          .email("Enter an email address.")
      : singleLineText(USERNAME_MAX_LENGTH),
  });
}

export type ConnectHostValues = InferType<ReturnType<typeof connectHostSchema>>;

const KIND_LABELS: Readonly<Record<RemoteKind, string>> = {
  repository: "Repository",
  model: "Model",
  dataset: "Dataset",
  space: "Space",
};

export function remoteKindLabel(kind: RemoteKind): string {
  return KIND_LABELS[kind];
}

const METRIC_LABELS: Readonly<Record<string, [one: string, many: string]>> = {
  stars: ["star", "stars"],
  forks: ["fork", "forks"],
  open_issues: ["open issue", "open issues"],
  open_pull_requests: ["open pull request", "open pull requests"],
  likes: ["like", "likes"],
  downloads: ["download", "downloads"],
};

/** "12 stars", "1 fork", "3.4K downloads"; unknown keys use the key itself. */
export function metricLabel({ key, value }: RemoteMetric): string {
  const [one, many] = METRIC_LABELS[key] ?? [key.replaceAll("_", " "), key.replaceAll("_", " ")];
  const count = new Intl.NumberFormat(undefined, { notation: "compact" }).format(value);
  return `${count} ${value === 1 ? one : many}`;
}

const SYNC_ERRORS: Readonly<Record<NonNullable<ProjectRemote["sync_error"]>, string>> = {
  access_denied: "The token can’t read this anymore. Connect the account again.",
  not_found: "The host no longer has this repository, or it was renamed.",
  unavailable: "The host didn’t answer last time. Showing the last numbers.",
};

export function syncErrorMessage(error: ProjectRemote["sync_error"]): string | null {
  return error === null ? null : SYNC_ERRORS[error];
}

// Creating and cloning

const REPOSITORY_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
const NAME_HINT = "Use letters, digits, “.”, “-”, or “_”.";

export const SPACE_SDKS: readonly Option<SpaceSdk>[] = [
  { value: "static", label: "Static HTML" },
  { value: "gradio", label: "Gradio" },
  { value: "streamlit", label: "Streamlit" },
  { value: "docker", label: "Docker" },
];

export const HF_KINDS: readonly Option<RemoteKind>[] = [
  { value: "model", label: "Model" },
  { value: "dataset", label: "Dataset" },
  { value: "space", label: "Space" },
];

/** A repository name from a project name: `My App!` → `My-App`. */
export function suggestRepositoryName(name: string): string {
  return (
    name
      .trim()
      .replace(/[^A-Za-z0-9_.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "project"
  );
}

export function createRepositorySchema(host: CodeHost) {
  return object({
    kind: mixed<RemoteKind>()
      .oneOf(["repository", "model", "dataset", "space"])
      .defined()
      .required(),
    name: string()
      .trim()
      .defined()
      .required("Name the repository.")
      .matches(REPOSITORY_NAME, NAME_HINT),
    description: singleLineText(DESCRIPTION_MAX_LENGTH),
    private: boolean().defined(),
    owner:
      host === "bitbucket"
        ? string()
            .trim()
            .defined()
            .required("Name the workspace to create it in.")
            .matches(REPOSITORY_NAME, NAME_HINT)
        : string()
            .trim()
            .defined()
            .test("name", NAME_HINT, (value) => value === "" || REPOSITORY_NAME.test(value)),
    sdk: mixed<SpaceSdk>().oneOf(["static", "gradio", "streamlit", "docker"]).defined().required(),
  });
}

export type CreateRepositoryValues = InferType<ReturnType<typeof createRepositorySchema>>;

export function toCreateRepositoryRequest(
  values: CreateRepositoryValues,
  projectId: string | null,
): CreateCodeHostRepositoryRequest {
  return {
    kind: values.kind,
    name: values.name.trim(),
    description: values.description.trim(),
    private: values.private,
    owner: values.owner.trim() || null,
    sdk: values.kind === "space" ? values.sdk : null,
    project_id: projectId,
  };
}

export const cloneSchema = localFolderSchema.shape({
  name: string()
    .trim()
    .defined()
    .required("Name the new folder.")
    .matches(REPOSITORY_NAME, NAME_HINT),
});

export type CloneValues = InferType<typeof cloneSchema>;
