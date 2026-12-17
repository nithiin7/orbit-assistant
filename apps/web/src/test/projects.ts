import type {
  CodeHostRepository,
  Project,
  ProjectLink,
  ProjectMilestone,
  ProjectRemote,
} from "@orbit/contracts";

/** Test data for the Projects views. */
export function project(overrides: Partial<Project> = {}): Project {
  return {
    id: "p1",
    name: "Orbit",
    description: "",
    status: "active",
    favorite: false,
    color: "blue",
    tags: [],
    repo_url: null,
    local_path: null,
    homepage_url: null,
    links: [],
    milestones: [],
    task_total: 0,
    task_done: 0,
    remote: null,
    created_at: "2026-12-01T00:00:00Z",
    updated_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

export function projectLink(overrides: Partial<ProjectLink> = {}): ProjectLink {
  return { id: "l1", label: "Deployments", url: "https://vercel.com/me/orbit", ...overrides };
}

export function milestone(overrides: Partial<ProjectMilestone> = {}): ProjectMilestone {
  return { id: "m1", title: "Beta", due_on: null, done_at: null, ...overrides };
}

export function projectRemote(overrides: Partial<ProjectRemote> = {}): ProjectRemote {
  return {
    host: "github",
    kind: "repository",
    full_name: "ada/orbit",
    private: false,
    html_url: "https://github.com/ada/orbit",
    default_branch: "main",
    language: "TypeScript",
    pushed_at: "2026-12-01T00:00:00Z",
    metrics: [
      { key: "stars", value: 12 },
      { key: "forks", value: 1 },
    ],
    synced_at: "2026-12-01T00:00:00Z",
    sync_error: null,
    ...overrides,
  };
}

export function hostRepository(overrides: Partial<CodeHostRepository> = {}): CodeHostRepository {
  return {
    kind: "repository",
    full_name: "ada/orbit",
    name: "orbit",
    description: "",
    private: false,
    html_url: "https://github.com/ada/orbit",
    language: "TypeScript",
    pushed_at: null,
    metrics: [],
    project_id: null,
    ...overrides,
  };
}
