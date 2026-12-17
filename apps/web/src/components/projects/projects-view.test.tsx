import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { project, projectLink } from "@/test/projects";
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

  it("offers a retry when the projects can't load", async () => {
    mockApi({ ...session, [`GET ${PROJECTS}`]: status(500) });

    await renderSignedIn(<ProjectsPanel />);

    expect(await screen.findByRole("button", { name: "Try again" })).toBeInTheDocument();
  });
});
