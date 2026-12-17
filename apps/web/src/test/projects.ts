import type { Project, ProjectLink, ProjectMilestone } from "@orbit/contracts";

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
