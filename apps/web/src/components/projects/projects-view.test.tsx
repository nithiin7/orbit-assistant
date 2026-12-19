import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { hostRepository, milestone, project, projectLink } from "@/test/projects";
import { renderSignedIn } from "@/test/session";

import { ProjectsPanel } from "./projects-view";

const push = vi.fn();
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/projects",
  useSearchParams: () => search,
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const PROJECTS = `/api/v1/workspaces/${personal.id}/projects`;

afterEach(() => {
  push.mockReset();
  search = new URLSearchParams();
});

describe("ProjectsPanel", () => {
  it("invites a first project and creates one", async () => {
    const user = userEvent.setup();
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [] }),
      [`POST ${PROJECTS}`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json(project({ id: "new" }), { status: 201 });
      },
    });

    await renderSignedIn(<ProjectsPanel />);

    expect(
      await screen.findByRole("heading", { name: "Add your first project" }),
    ).toBeInTheDocument();
    await user.click(screen.getAllByRole("button", { name: "New project" })[0]!);
    await user.click(screen.getByRole("menuitem", { name: /Blank project/ }));
    const dialog = await screen.findByRole("dialog", { name: "New project" });

    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("Name the project.")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Name" }), "Orbit");
    await user.type(within(dialog).getByRole("textbox", { name: /^Folder/ }), "code/orbit");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(
      await within(dialog).findByText("Use the full folder path, such as /Users/you/code/app."),
    ).toBeInTheDocument();

    await user.clear(within(dialog).getByRole("textbox", { name: /^Folder/ }));
    await user.type(within(dialog).getByRole("textbox", { name: /^Folder/ }), "/code/orbit");
    await user.type(
      within(dialog).getByRole("textbox", { name: /^Repository/ }),
      "git@github.com:me/orbit.git",
    );
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/projects/new"));
    expect(sent).toEqual([
      {
        name: "Orbit",
        description: "",
        status: "active",
        color: "blue",
        favorite: false,
        tags: [],
        repo_url: "git@github.com:me/orbit.git",
        local_path: "/code/orbit",
        homepage_url: null,
      },
    ]);
  });

  it("lists projects with their quick links, searches, and stars them", async () => {
    search = new URLSearchParams("view=all");
    const user = userEvent.setup();
    const changes: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({
        projects: [
          project({
            id: "a",
            name: "Blog",
            tags: ["nextjs"],
            homepage_url: "https://blog.example.com",
            links: [projectLink()],
          }),
          project({ id: "b", name: "Model", description: "Fine-tuned LLM" }),
          project({ id: "c", name: "Old site", status: "archived" }),
        ],
      }),
      [`PATCH ${PROJECTS}/b`]: (request: MockRequest) => {
        changes.push(request.body);
        return Response.json(project({ id: "b", name: "Model", favorite: true }));
      },
    });

    await renderSignedIn(<ProjectsPanel />);

    expect(await screen.findByRole("link", { name: "Blog" })).toHaveAttribute(
      "href",
      "/projects/a",
    );
    expect(screen.queryByRole("link", { name: "Old site" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Deployments" })).toHaveAttribute(
      "href",
      "https://vercel.com/me/orbit",
    );
    expect(screen.getByRole("link", { name: "Live site" })).toHaveAttribute("target", "_blank");

    await user.type(screen.getByRole("searchbox", { name: "Search projects" }), "llm");
    expect(screen.queryByRole("link", { name: "Blog" })).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Favourite Model" }));
    await vi.waitFor(() => expect(changes).toEqual([{ favorite: true }]));
  });

  it("opens on an overview of progress, milestones, favourites, and code", async () => {
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({
        projects: [
          project({
            id: "a",
            name: "Blog",
            favorite: true,
            repo_url: "git@github.com:me/blog.git",
            milestones: [
              milestone({ id: "m1", title: "Launch", due_on: "2020-01-01" }),
              milestone({ id: "m2", title: "Draft", done_at: "2026-12-01T00:00:00Z" }),
            ],
          }),
          project({ id: "b", name: "Model", status: "paused", local_path: "/Users/me/model" }),
          project({ id: "c", name: "Old", status: "archived" }),
        ],
      }),
    });

    await renderSignedIn(<ProjectsPanel />);

    expect(await screen.findByRole("heading", { name: "1 milestone overdue" })).toBeInTheDocument();
    expect(screen.getByRole("progressbar", { name: "Overall progress" })).toHaveAttribute(
      "aria-valuenow",
      "50",
    );
    expect(screen.getByRole("link", { name: /Paused\s*1/ })).toHaveAttribute(
      "href",
      "/projects?view=paused",
    );
    const upcoming = screen.getByRole("region", { name: "Coming up" });
    expect(within(upcoming).getByRole("link", { name: /Launch/ })).toHaveAttribute(
      "href",
      "/projects/a?view=milestones",
    );
    expect(within(upcoming).getByText(/Overdue/)).toBeInTheDocument();
    const favourites = screen.getByRole("region", { name: "Favourites" });
    expect(within(favourites).getByRole("link", { name: /Blog/ })).toHaveAttribute(
      "href",
      "/projects/a",
    );
    const code = screen.getByRole("region", { name: "Where the code lives" });
    expect(within(code).getByText("Git repositories").nextSibling).toHaveTextContent("1");
    expect(within(code).getByText("Only on this computer").nextSibling).toHaveTextContent("1");
    expect(screen.queryByRole("searchbox", { name: "Search projects" })).not.toBeInTheDocument();
  });

  it("reviews the week across projects with AI", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["projects"] }),
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`POST /api/v1/workspaces/${personal.id}/ai/projects/review`]: json({
        summary: "A steady week.",
        projects: [{ project_id: "p1", name: "Orbit", text: "The beta moved forward." }],
        focus: ["Ship the beta"],
        provider_name: "Local",
        model: "llama3",
        processing: "local",
      }),
    });

    await renderSignedIn(<ProjectsPanel />);

    const card = await screen.findByRole("region", { name: "Weekly review" });
    await user.click(within(card).getByRole("button", { name: "Review my week" }));
    expect(await within(card).findByText("A steady week.")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Orbit" })).toHaveAttribute(
      "href",
      "/projects/p1",
    );
    expect(within(card).getByText("Ship the beta")).toBeInTheDocument();
  });

  it("orders projects by name, and by the order chosen", async () => {
    search = new URLSearchParams("view=all");
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({
        projects: [
          project({ id: "z", name: "Zebra", favorite: true, created_at: "2026-12-01T00:00:00Z" }),
          project({ id: "a", name: "apple", created_at: "2026-12-03T00:00:00Z" }),
          project({ id: "m", name: "Mango", created_at: "2026-12-02T00:00:00Z" }),
        ],
      }),
    });

    await renderSignedIn(<ProjectsPanel />);

    const names = () =>
      screen.getAllByRole("heading", { level: 3 }).map((heading) => heading.textContent);
    await screen.findByRole("link", { name: "Zebra" });
    expect(names()).toEqual(["apple", "Mango", "Zebra"]);

    const sort = screen.getByRole("combobox", { name: "Sort by" });
    await user.click(sort);
    await user.click(await screen.findByRole("option", { name: "Favourites first" }));
    expect(names()).toEqual(["Zebra", "apple", "Mango"]);

    await user.click(sort);
    await user.click(await screen.findByRole("option", { name: "Newest first" }));
    expect(names()).toEqual(["apple", "Mango", "Zebra"]);
  });

  it("shows archived projects in their own view", async () => {
    search = new URLSearchParams("view=archived");
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({
        projects: [
          project({ id: "a", name: "Blog" }),
          project({ id: "c", name: "Old site", status: "archived" }),
        ],
      }),
    });

    await renderSignedIn(<ProjectsPanel />);

    expect(await screen.findByRole("link", { name: "Old site" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Blog" })).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Archived" })).toHaveAttribute("aria-current", "page");
  });

  it("imports git repositories from a folder on this computer", async () => {
    const user = userEvent.setup();
    const scanned: unknown[] = [];
    const imported: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project({ id: "old", name: "Old" })] }),
      [`GET ${PROJECTS}/local/status`]: json({
        enabled: true,
        roots: ["/Users/ada/code"],
        git_available: true,
      }),
      [`POST ${PROJECTS}/local/scan`]: (request: MockRequest) => {
        scanned.push(request.body);
        return Response.json({
          repositories: [
            {
              path: "/Users/ada/code/app",
              name: "app",
              repo_url: "git@github.com:ada/app.git",
              project_id: null,
            },
            {
              path: "/Users/ada/code/old",
              name: "old",
              repo_url: null,
              project_id: "old",
            },
            { path: "/Users/ada/code/site", name: "site", repo_url: null, project_id: null },
          ],
        });
      },
      [`POST ${PROJECTS}/local/import`]: (request: MockRequest) => {
        imported.push(request.body);
        return Response.json({ projects: [project({ id: "app", name: "app" })] }, { status: 201 });
      },
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /From this computer/ }));
    const dialog = await screen.findByRole("dialog", { name: "Import from this computer" });
    expect(await within(dialog).findByRole("textbox", { name: "Folder" })).toHaveValue(
      "/Users/ada/code",
    );

    await user.click(within(dialog).getByRole("button", { name: "Find repositories" }));
    expect(await within(dialog).findByText("ada/app")).toBeInTheDocument();
    expect(scanned).toEqual([{ folder: "/Users/ada/code" }]);
    expect(within(dialog).getByText("Already added")).toBeInTheDocument();

    const checkboxes = within(dialog).getAllByRole("checkbox");
    expect(checkboxes.map((box) => [box.matches(":checked"), box.matches(":disabled")])).toEqual([
      [true, false],
      [true, true],
      [true, false],
    ]);
    await user.click(checkboxes[2]!);
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() => expect(imported).toEqual([{ folders: ["/Users/ada/code/app"] }]));
    expect(await screen.findByText("Added 1 project.")).toBeInTheDocument();
  });

  it("explains when the server lets Projects read no folders", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`GET ${PROJECTS}/local/status`]: json({ enabled: false, roots: [], git_available: true }),
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /From this computer/ }));

    expect(await screen.findByText(/Set ORBIT_PROJECTS_ROOTS/)).toBeInTheDocument();
  });

  it("connects GitHub with a token, then imports chosen repositories", async () => {
    const user = userEvent.setup();
    const connected: unknown[] = [];
    const imported: unknown[] = [];
    let accounts: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`GET ${PROJECTS}/hosts`]: () => Response.json({ accounts }),
      [`PUT ${PROJECTS}/hosts/github`]: (request: MockRequest) => {
        connected.push(request.body);
        accounts = [{ host: "github", account_name: "ada", connected_at: "2026-12-01T00:00:00Z" }];
        return Response.json(accounts[0]);
      },
      [`GET ${PROJECTS}/hosts/github/repositories`]: json({
        repositories: [
          hostRepository({
            full_name: "ada/app",
            private: true,
            metrics: [{ key: "stars", value: 3 }],
          }),
          hostRepository({ full_name: "ada/orbit", project_id: "p1" }),
        ],
      }),
      [`POST ${PROJECTS}/hosts/github/import`]: (request: MockRequest) => {
        imported.push(request.body);
        return Response.json({ projects: [project({ id: "app", name: "app" })] }, { status: 201 });
      },
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /From GitHub/ }));
    const dialog = await screen.findByRole("dialog", { name: "Import from GitHub" });
    await user.click(await within(dialog).findByRole("button", { name: "Connect" }));
    expect(await within(dialog).findByText("Paste the token.")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Token"), "ghp_token");
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));

    expect(await within(dialog).findByText("ada/app")).toBeInTheDocument();
    expect(connected).toEqual([{ token: "ghp_token", username: null }]);
    expect(within(dialog).getByText(/Connected to GitHub as/)).toBeInTheDocument();
    expect(within(dialog).getByLabelText("Private")).toBeInTheDocument();
    expect(within(dialog).getByText(/3 stars/)).toBeInTheDocument();
    expect(within(dialog).getByText("Already added")).toBeInTheDocument();

    await user.type(within(dialog).getByRole("searchbox", { name: "Filter repositories" }), "app");
    expect(within(dialog).queryByText("ada/orbit")).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole("checkbox"));
    await user.click(within(dialog).getByRole("button", { name: "Add 1" }));

    await vi.waitFor(() =>
      expect(imported).toEqual([{ repositories: [{ kind: "repository", full_name: "ada/app" }] }]),
    );
    expect(await screen.findByText("Added 1 project.")).toBeInTheDocument();
  });

  it("asks Bitbucket for the account email and shows a refused token", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`GET ${PROJECTS}/hosts`]: json({ accounts: [] }),
      [`PUT ${PROJECTS}/hosts/bitbucket`]: json(
        { detail: "The host refused the token. Check it and its permissions, then connect again." },
        422,
      ),
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /From Bitbucket/ }));
    const dialog = await screen.findByRole("dialog", { name: "Import from Bitbucket" });
    await user.type(await within(dialog).findByLabelText("Token"), "token");
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));
    expect(
      await within(dialog).findByText("Enter the email of your Atlassian account."),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByLabelText("Atlassian account email"), "ada@example.com");
    await user.click(within(dialog).getByRole("button", { name: "Connect" }));

    expect(await within(dialog).findByText(/The host refused the token/)).toBeInTheDocument();
  });

  it("creates a repository on a connected host and opens its project", async () => {
    const user = userEvent.setup();
    const created: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`GET ${PROJECTS}/hosts`]: json({
        accounts: [
          { host: "github", account_name: "ada", connected_at: "2026-12-01T00:00:00Z" },
          { host: "bitbucket", account_name: "ada", connected_at: "2026-12-01T00:00:00Z" },
        ],
      }),
      [`POST ${PROJECTS}/hosts/bitbucket/create`]: (request: MockRequest) => {
        created.push(request.body);
        return Response.json(project({ id: "made", name: "site" }), { status: 201 });
      },
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /New repository/ }));
    const dialog = await screen.findByRole("dialog", { name: "Create a repository" });
    await user.click(within(dialog).getByRole("combobox", { name: "Host" }));
    await user.click(await screen.findByRole("option", { name: "Bitbucket" }));

    await user.type(await within(dialog).findByRole("textbox", { name: "Name" }), "site");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));
    expect(
      await within(dialog).findByText("Name the workspace to create it in."),
    ).toBeInTheDocument();

    await user.type(within(dialog).getByRole("textbox", { name: "Workspace" }), "team");
    await user.type(within(dialog).getByRole("textbox", { name: "Description" }), "Landing page");
    await user.click(within(dialog).getByRole("button", { name: "Create" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith("/projects/made"));
    expect(created).toEqual([
      {
        kind: "repository",
        name: "site",
        description: "Landing page",
        private: true,
        owner: "team",
        sdk: null,
        project_id: null,
      },
    ]);
  });

  it("asks to connect a host before creating a repository there", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${PROJECTS}`]: json({ projects: [project()] }),
      [`GET ${PROJECTS}/hosts`]: json({ accounts: [] }),
    });

    await renderSignedIn(<ProjectsPanel />);

    await user.click(await screen.findByRole("button", { name: "New project" }));
    await user.click(screen.getByRole("menuitem", { name: /New repository/ }));
    const dialog = await screen.findByRole("dialog", { name: "Create a repository" });

    expect(
      await within(dialog).findByText(/Connect your GitHub account first/),
    ).toBeInTheDocument();
    expect(within(dialog).queryByRole("textbox", { name: "Name" })).not.toBeInTheDocument();
  });

  it("offers a retry when the projects can't load", async () => {
    mockApi({ ...session, [`GET ${PROJECTS}`]: status(500) });

    await renderSignedIn(<ProjectsPanel />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
