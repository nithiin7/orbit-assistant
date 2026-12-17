import { describe, expect, it } from "vitest";

import { milestone, project } from "@/test/projects";

import {
  activityHeights,
  connectHostSchema,
  createRepositorySchema,
  editorCloneUrl,
  editorFolderUrl,
  isRepoUrl,
  linkService,
  metricLabel,
  projectInitials,
  projectProgress,
  projectsHref,
  projectsInView,
  projectSource,
  projectsOverview,
  projectsViewHref,
  projectValues,
  repoHost,
  repoName,
  repoWebUrl,
  searchProjects,
  sortProjects,
  suggestRepositoryName,
  syncErrorMessage,
  timeAgo,
  toProjectRequest,
} from "./projects";

describe("projects", () => {
  it("links to the page and its views", () => {
    expect(projectsHref()).toBe("/projects");
    expect(projectsHref("a b")).toBe("/projects/a%20b");
    expect(projectsHref("p1", "milestones")).toBe("/projects/p1?view=milestones");
  });

  it("shows each view's projects, archived ones apart", () => {
    const projects = [
      project({ id: "a", status: "active", favorite: true }),
      project({ id: "p", status: "paused" }),
      project({ id: "x", status: "archived", favorite: true }),
    ];
    const ids = (list: { id: string }[]) => list.map((entry) => entry.id);

    expect(ids(projectsInView(projects, "all"))).toEqual(["a", "p"]);
    expect(ids(projectsInView(projects, "favorites"))).toEqual(["a", "x"]);
    expect(ids(projectsInView(projects, "archived"))).toEqual(["x"]);
  });

  it("searches names, descriptions, and tags", () => {
    const projects = [
      project({ id: "a", name: "Blog", tags: ["nextjs"] }),
      project({ id: "b", name: "Model", description: "Fine-tuned LLM" }),
    ];

    expect(searchProjects(projects, "NEXT").map((entry) => entry.id)).toEqual(["a"]);
    expect(searchProjects(projects, "llm").map((entry) => entry.id)).toEqual(["b"]);
    expect(searchProjects(projects, "  ")).toHaveLength(2);
  });

  it("counts milestones and related tasks towards progress", () => {
    expect(projectProgress(project())).toEqual({ done: 0, total: 0, percent: 0 });
    expect(
      projectProgress(
        project({
          milestones: [milestone({ done_at: "2026-12-01T00:00:00Z" }), milestone({ id: "m2" })],
          task_total: 2,
          task_done: 1,
        }),
      ),
    ).toEqual({ done: 2, total: 4, percent: 50 });
  });

  it("reads repositories from web addresses and SSH remotes", () => {
    expect(repoHost("git@github.com:me/app.git")).toBe("github");
    expect(repoHost("https://bitbucket.org/team/app")).toBe("bitbucket");
    expect(repoHost("https://huggingface.co/me/model")).toBe("huggingface");
    expect(repoHost("https://git.example.com/app")).toBe("other");
    expect(repoWebUrl("git@github.com:me/app.git")).toBe("https://github.com/me/app");
    expect(repoWebUrl("https://gitlab.com/me/app.git")).toBe("https://gitlab.com/me/app");
    expect(repoName("git@github.com:me/app.git")).toBe("me/app");
    expect(repoName("https://github.com/me/app/")).toBe("me/app");
    expect(isRepoUrl("git@github.com:me/app.git")).toBe(true);
    expect(isRepoUrl("javascript:alert(1)")).toBe(false);
  });

  it("opens folders and clones in editors through their link handlers", () => {
    expect(editorFolderUrl("vscode", "/Users/me/My App")).toBe("vscode://file/Users/me/My%20App");
    expect(editorFolderUrl("cursor", "C:\\code\\app")).toBe("cursor://file/C:/code/app");
    expect(editorCloneUrl("vscode", "https://github.com/me/app")).toBe(
      "vscode://vscode.git/clone?url=https%3A%2F%2Fgithub.com%2Fme%2Fapp",
    );
  });

  it("recognises the services links point at", () => {
    expect(linkService("https://vercel.com/me/app/deployments")).toEqual({
      service: "vercel",
      name: "Vercel",
    });
    expect(linkService("https://app.contentful.com/spaces/x").service).toBe("contentful");
    expect(linkService("https://analytics.google.com/analytics/web").service).toBe("analytics");
    expect(linkService("https://example.com/admin")).toEqual({
      service: "other",
      name: "example.com",
    });
  });

  it("turns the form into a complete request", () => {
    const values = {
      ...projectValues(),
      name: "Orbit",
      tags: "web, Web, python",
      repoUrl: "https://github.com/me/orbit",
    };

    expect(toProjectRequest(values)).toEqual({
      name: "Orbit",
      description: "",
      status: "active",
      color: "blue",
      favorite: false,
      tags: ["web", "python"],
      repo_url: "https://github.com/me/orbit",
      local_path: null,
      homepage_url: null,
    });
  });

  it("scales weekly commits against the busiest week", () => {
    expect(activityHeights([0, 2, 4])).toEqual([0, 0.5, 1]);
    expect(activityHeights([0, 0])).toEqual([0, 0]);
  });

  it("says how long ago something happened", () => {
    const now = new Date("2026-12-17T12:00:00Z");
    expect(timeAgo("2026-12-17T11:59:30Z", now)).toBe("just now");
    expect(timeAgo("2026-12-17T09:00:00Z", now)).toBe("3 hours ago");
    expect(timeAgo("2026-12-14T12:00:00Z", now)).toBe("3 days ago");
  });
});

describe("code hosts", () => {
  it("labels the host's numbers", () => {
    expect(metricLabel({ key: "stars", value: 1 })).toBe("1 star");
    expect(metricLabel({ key: "open_issues", value: 3 })).toBe("3 open issues");
    expect(metricLabel({ key: "downloads", value: 12_400 })).toBe("12K downloads");
    expect(metricLabel({ key: "new_thing", value: 2 })).toBe("2 new thing");
  });

  it("explains a failed refresh", () => {
    expect(syncErrorMessage(null)).toBeNull();
    expect(syncErrorMessage("access_denied")).toMatch(/Connect the account again/);
  });

  it("needs an email for Bitbucket only", () => {
    expect(connectHostSchema("github").isValidSync({ token: "t", username: "" })).toBe(true);
    expect(connectHostSchema("bitbucket").isValidSync({ token: "t", username: "" })).toBe(false);
    expect(
      connectHostSchema("bitbucket").isValidSync({ token: "t", username: "ada@example.com" }),
    ).toBe(true);
    expect(connectHostSchema("github").isValidSync({ token: " ", username: "" })).toBe(false);
  });
});

describe("creating repositories", () => {
  it("suggests a host-safe name", () => {
    expect(suggestRepositoryName("  My App: v2! ")).toBe("My-App-v2");
    expect(suggestRepositoryName("???")).toBe("project");
  });

  it("needs a Bitbucket workspace and refuses path-like names", async () => {
    const values = {
      kind: "repository",
      name: "app",
      description: "",
      private: true,
      owner: "",
      sdk: "static",
    };
    await expect(createRepositorySchema("github").isValid(values)).resolves.toBe(true);
    await expect(createRepositorySchema("bitbucket").isValid(values)).resolves.toBe(false);
    await expect(
      createRepositorySchema("bitbucket").isValid({ ...values, owner: "team" }),
    ).resolves.toBe(true);
    await expect(createRepositorySchema("github").isValid({ ...values, name: ".." })).resolves.toBe(
      false,
    );
    await expect(
      createRepositorySchema("github").isValid({ ...values, name: "a/b" }),
    ).resolves.toBe(false);
  });
});

describe("sortProjects", () => {
  const list = [
    project({ id: "1", name: "project 10", created_at: "2026-12-01T00:00:00Z" }),
    project({ id: "2", name: "Éclair", favorite: true, created_at: "2026-12-03T00:00:00Z" }),
    project({ id: "3", name: "project 9", created_at: "2026-12-02T00:00:00Z" }),
    project({ id: "4", name: "apple", created_at: "2026-12-01T00:00:00Z" }),
  ];
  const names = (sorted: ReturnType<typeof sortProjects>) => sorted.map((entry) => entry.name);

  it("orders by name ignoring case and accents, numbers by value", () => {
    expect(names(sortProjects(list, "name"))).toEqual([
      "apple",
      "Éclair",
      "project 9",
      "project 10",
    ]);
    expect(names(sortProjects(list, "name-desc"))).toEqual([
      "project 10",
      "project 9",
      "Éclair",
      "apple",
    ]);
  });

  it("puts favourites or the newest first, then by name", () => {
    expect(names(sortProjects(list, "favorites"))).toEqual([
      "Éclair",
      "apple",
      "project 9",
      "project 10",
    ]);
    expect(names(sortProjects(list, "newest"))).toEqual([
      "Éclair",
      "project 9",
      "apple",
      "project 10",
    ]);
  });
});

describe("project logos", () => {
  it("uses the first letters of the first two words", () => {
    expect(projectInitials("orbit assistant app")).toBe("OA");
    expect(projectInitials("my-next_site")).toBe("MN");
    expect(projectInitials("Orbit")).toBe("O");
    expect(projectInitials("   ")).toBe("?");
  });

  it("badges where the code lives", () => {
    expect(projectSource(project({ repo_url: "git@github.com:me/app.git" }))).toBe("repository");
    expect(projectSource(project({ repo_url: "https://huggingface.co/me/model" }))).toBe(
      "huggingface",
    );
    expect(projectSource(project({ local_path: "/Users/me/app" }))).toBe("folder");
    expect(projectSource(project())).toBeNull();
  });
});

describe("projectsOverview", () => {
  it("counts, sums progress, and lists what's coming up", () => {
    const overview = projectsOverview(
      [
        project({
          id: "a",
          name: "B",
          favorite: true,
          task_total: 2,
          task_done: 1,
          milestones: [
            milestone({ id: "m1", due_on: "2026-12-20" }),
            milestone({ id: "m2", due_on: "2026-12-10" }),
            milestone({ id: "m3", due_on: null }),
          ],
        }),
        project({ id: "b", name: "A", status: "paused" }),
        project({ id: "c", name: "C", status: "archived", favorite: true }),
      ],
      "2026-12-17",
    );
    expect(overview.counts).toEqual({ open: 2, active: 1, paused: 1, archived: 1, favorites: 2 });
    expect(overview.progress).toEqual({ done: 1, total: 5, percent: 20 });
    expect(overview.upcoming.map((entry) => [entry.milestone.id, entry.overdue])).toEqual([
      ["m2", true],
      ["m1", false],
    ]);
    expect(overview.favorites.map((entry) => entry.name)).toEqual(["B", "C"]);
    expect(projectsViewHref("overview")).toBe("/projects");
    expect(projectsViewHref("paused")).toBe("/projects?view=paused");
  });
});
