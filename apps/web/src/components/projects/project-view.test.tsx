import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { milestone, project, projectLink, projectRemote } from "@/test/projects";
import { renderSignedIn } from "@/test/session";

import { ProjectPanel } from "./project-view";

const push = vi.fn();
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/projects/p1",
  useSearchParams: () => search,
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;
const PROJECT = `${WS}/projects/p1`;

afterEach(() => {
  push.mockReset();
  search = new URLSearchParams();
});

describe("ProjectPanel", () => {
  it("shows the code, editor and clone actions, and quick links", async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(() => Promise.resolve());
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    mockApi({
      ...session,
      [`GET ${PROJECT}/git`]: status(503),
      [`GET ${PROJECT}`]: json(
        project({
          repo_url: "git@github.com:me/orbit.git",
          local_path: "/Users/me/code/orbit",
          homepage_url: "https://orbit.example.com",
          links: [
            projectLink(),
            projectLink({ id: "l2", label: "CMS", url: "https://app.contentful.com/s" }),
          ],
        }),
      ),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    expect(await screen.findByRole("heading", { name: "Orbit", level: 1 })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /me\/orbit/ })).toHaveAttribute(
      "href",
      "https://github.com/me/orbit",
    );
    expect(screen.getByText("git clone git@github.com:me/orbit.git")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Copy clone command" }));
    expect(writeText).toHaveBeenCalledWith("git clone git@github.com:me/orbit.git");

    expect(screen.getByRole("link", { name: /Live site/ })).toHaveAttribute(
      "href",
      "https://orbit.example.com",
    );
    expect(screen.getByRole("link", { name: /CMS\s*Contentful/ })).toHaveAttribute(
      "href",
      "https://app.contentful.com/s",
    );
    expect(screen.getAllByRole("button", { name: /Open in/ })).not.toHaveLength(0);
    expect(screen.getByRole("button", { name: /Clone/ })).toBeInTheDocument();
  });

  it("shows git stats read from the project's folder", async () => {
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project({ local_path: "/Users/me/code/orbit" })),
      [`GET ${PROJECT}/git`]: json({
        branch: "main",
        last_commit: {
          sha: "abcdef1234567890",
          subject: "Add projects",
          committed_at: "2026-12-16T10:00:00Z",
        },
        commit_count: 1234,
        uncommitted: 2,
        ahead: 1,
        behind: 0,
        weekly_commits: [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 3, 5],
        languages: [
          { language: "TypeScript", files: 30 },
          { language: "Python", files: 10 },
        ],
        file_count: 52,
      }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const git = await screen.findByRole("region", { name: "Git" });
    expect(await within(git).findByText("Add projects")).toBeInTheDocument();
    expect(within(git).getByText("main")).toBeInTheDocument();
    expect(within(git).getByText("2 files")).toBeInTheDocument();
    expect(within(git).getByText("1 ahead, 0 behind")).toBeInTheDocument();
    expect(within(git).getByText("abcdef1")).toBeInTheDocument();
    expect(within(git).getByText("9 commits in the last 12 weeks")).toBeInTheDocument();
    expect(within(git).getByRole("list", { name: "Languages" })).toHaveTextContent(
      "TypeScript75%Python25%",
    );
  });

  it("explains why git stats can't be read", async () => {
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project({ local_path: "/Users/me/code/orbit" })),
      [`GET ${PROJECT}/git`]: () =>
        Response.json({ detail: "That folder isn't a git repository." }, { status: 422 }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const git = await screen.findByRole("region", { name: "Git" });
    expect(await within(git).findByRole("alert")).toHaveTextContent(
      "That folder isn't a git repository.",
    );
  });

  it("shows the code host's numbers and refreshes them", async () => {
    const user = userEvent.setup();
    let synced = 0;
    let current = project({ remote: projectRemote() });
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: () => Response.json(current),
      [`POST ${PROJECT}/remote/sync`]: () => {
        synced += 1;
        current = project({
          remote: projectRemote({
            private: true,
            metrics: [{ key: "stars", value: 40 }],
            sync_error: "unavailable",
          }),
        });
        return Response.json(current);
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const remote = await screen.findByRole("region", { name: "GitHub" });
    expect(within(remote).getByRole("link", { name: /ada\/orbit/ })).toHaveAttribute(
      "href",
      "https://github.com/ada/orbit",
    );
    expect(within(remote).getByText("Public")).toBeInTheDocument();
    expect(within(remote).getByText("12 stars")).toBeInTheDocument();
    expect(within(remote).getByText("1 fork")).toBeInTheDocument();
    expect(within(remote).getByText("TypeScript")).toBeInTheDocument();

    await user.click(within(remote).getByRole("button", { name: "Refresh from GitHub" }));

    expect(await within(remote).findByText("40 stars")).toBeInTheDocument();
    expect(synced).toBe(1);
    expect(within(remote).getByText("Private")).toBeInTheDocument();
    expect(within(remote).getByText(/The host didn’t answer last time/)).toBeInTheDocument();
  });

  it("creates a repository for a project and links it", async () => {
    const user = userEvent.setup();
    const created: unknown[] = [];
    let current = project({ name: "My App", description: "A small app" });
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: () => Response.json(current),
      [`GET ${WS}/projects/hosts`]: json({
        accounts: [{ host: "github", account_name: "ada", connected_at: "2026-12-01T00:00:00Z" }],
      }),
      [`POST ${WS}/projects/hosts/github/create`]: (request: MockRequest) => {
        created.push(request.body);
        current = project({
          name: "My App",
          repo_url: "https://github.com/ada/My-App.git",
          remote: projectRemote({ full_name: "ada/My-App" }),
        });
        return Response.json(current, { status: 201 });
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "Project actions" }));
    await user.click(screen.getByRole("menuitem", { name: /Create repository/ }));
    const dialog = await screen.findByRole("dialog", {
      name: "Create a repository for this project",
    });
    expect(await within(dialog).findByRole("textbox", { name: "Name" })).toHaveValue("My-App");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    expect(
      await screen.findByText("Created https://github.com/ada/My-App.git."),
    ).toBeInTheDocument();
    expect(created).toEqual([
      {
        kind: "repository",
        name: "My-App",
        description: "A small app",
        private: true,
        owner: null,
        sdk: null,
        project_id: "p1",
      },
    ]);
  });

  it("clones the repository into a folder on this computer", async () => {
    const user = userEvent.setup();
    const cloned: unknown[] = [];
    let current = project({ repo_url: "git@github.com:me/orbit.git" });
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: () => Response.json(current),
      [`GET ${PROJECT}/git`]: status(503),
      [`GET ${WS}/projects/local/status`]: json({
        enabled: true,
        roots: ["/Users/me/code"],
        git_available: true,
      }),
      [`POST ${PROJECT}/clone`]: (request: MockRequest) => {
        cloned.push(request.body);
        if (cloned.length === 1) {
          return Response.json({ detail: "That folder already exists." }, { status: 409 });
        }
        current = project({
          repo_url: "git@github.com:me/orbit.git",
          local_path: "/Users/me/code/orbit-2",
        });
        return Response.json(current);
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "Clone to this computer" }));
    const dialog = await screen.findByRole("dialog", { name: "Clone to this computer" });
    expect(await within(dialog).findByRole("textbox", { name: /Into folder/ })).toHaveValue(
      "/Users/me/code",
    );
    expect(within(dialog).getByRole("textbox", { name: "New folder name" })).toHaveValue("orbit");
    await user.click(within(dialog).getByRole("button", { name: "Clone" }));
    expect(await within(dialog).findByText("That folder already exists.")).toBeInTheDocument();

    await user.clear(within(dialog).getByRole("textbox", { name: "New folder name" }));
    await user.type(within(dialog).getByRole("textbox", { name: "New folder name" }), "orbit-2");
    await user.click(within(dialog).getByRole("button", { name: "Clone" }));

    expect(await screen.findByText("Cloned into /Users/me/code/orbit-2.")).toBeInTheDocument();
    expect(cloned).toEqual([
      { folder: "/Users/me/code", name: "orbit" },
      { folder: "/Users/me/code", name: "orbit-2" },
    ]);
    expect(
      screen.queryByRole("button", { name: "Clone to this computer" }),
    ).not.toBeInTheDocument();
  });

  it("adds a quick link", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project()),
      [`POST ${PROJECT}/links`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(project({ links: [projectLink()] }), { status: 201 });
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "Add link" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a link" });
    await user.type(
      within(dialog).getByRole("textbox", { name: "Link" }),
      "https://vercel.com/me/orbit",
    );
    await user.click(within(dialog).getByRole("button", { name: "Analytics" }));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() =>
      expect(sent).toEqual([{ label: "Analytics", url: "https://vercel.com/me/orbit" }]),
    );
  });

  it("ticks off milestones", async () => {
    search = new URLSearchParams("view=milestones");
    const user = userEvent.setup();
    const changes: unknown[] = [];
    const launch = milestone({ id: "m2", title: "Launch" });
    // Every change refetches projects, so the GET follows the PATCH.
    let current = project({ milestones: [milestone(), launch] });
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: () => Response.json(current),
      [`PATCH ${PROJECT}/milestones/m1`]: (request: MockRequest) => {
        changes.push(request.body);
        current = project({
          milestones: [milestone({ done_at: "2026-12-17T00:00:00Z" }), launch],
        });
        return Response.json(current);
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("checkbox", { name: "Done: Beta" }));

    await vi.waitFor(() => expect(changes).toEqual([{ done: true }]));
    expect(await screen.findByText("1 of 2 done")).toBeInTheDocument();
  });

  it("checks the project with AI on the overview", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["projects"] }),
      [`GET ${PROJECT}`]: json(project()),
      [`POST ${WS}/ai/projects/p1/status`]: json({
        summary: "The beta is next and nothing is overdue.",
        points: [{ tone: "attention", text: "No tasks linked yet." }],
        next_steps: ["Break the beta into tasks"],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const card = await screen.findByRole("region", { name: "Project check" });
    await user.click(within(card).getByRole("button", { name: "Check the project" }));
    expect(
      await within(card).findByText("The beta is next and nothing is overdue."),
    ).toBeInTheDocument();
    expect(within(card).getByText("No tasks linked yet.")).toBeInTheDocument();
    expect(within(card).getByText("Break the beta into tasks")).toBeInTheDocument();
  });

  it("adds the tasks AI plans for a milestone, linked to the project", async () => {
    search = new URLSearchParams("view=milestones");
    const user = userEvent.setup();
    const created: unknown[] = [];
    const linked: string[] = [];
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["projects"] }),
      [`GET ${PROJECT}`]: json(project({ milestones: [milestone({ due_on: "2099-01-31" })] })),
      [`POST ${WS}/ai/projects/p1/milestones/m1/tasks`]: json({
        items: [
          { title: "Set up the beta signup", note: "A waitlist form" },
          { title: "Write release notes", note: "" },
        ],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${WS}/tasks`]: (request: MockRequest) => {
        created.push(request.body);
        return Response.json({ id: `t${created.length}` }, { status: 201 });
      },
      [`PUT ${WS}/links/project/p1/task/t1`]: (request: MockRequest) => {
        linked.push(request.path);
        return new Response(null, { status: 204 });
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "Beta actions" }));
    await user.click(screen.getByRole("menuitem", { name: "Plan tasks with AI" }));
    const dialog = await screen.findByRole("dialog", { name: "Tasks for Beta" });
    expect(await within(dialog).findByText("A waitlist form")).toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox", { name: /Write release notes/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() => expect(linked).toHaveLength(1));
    expect(created).toEqual([
      {
        title: "Set up the beta signup",
        description: "A waitlist form",
        priority: "none",
        due_date: "2099-01-31",
      },
    ]);
  });

  it("lists linked docs and tasks", async () => {
    search = new URLSearchParams("view=related");
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project()),
      [`GET ${WS}/links/project/p1`]: json({ records: [] }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    expect(
      await screen.findByText(/Link tasks, notes, or documents for this project/),
    ).toBeInTheDocument();
  });

  it("deletes the project after confirming", async () => {
    const user = userEvent.setup();
    const deleted: string[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project()),
      [`DELETE ${PROJECT}`]: () => {
        deleted.push("p1");
        return new Response(null, { status: 204 });
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "Project actions" }));
    await user.click(screen.getByRole("menuitem", { name: /Delete/ }));
    const confirm = await screen.findByRole("alertdialog", { name: "Delete Orbit?" });
    await user.click(within(confirm).getByRole("button", { name: "Delete" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/projects"));
    expect(deleted).toEqual(["p1"]);
  });
});
