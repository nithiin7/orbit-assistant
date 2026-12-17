import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { milestone, project, projectLink } from "@/test/projects";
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
