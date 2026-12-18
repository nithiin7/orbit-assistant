import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { markdownToDocument } from "@/lib/note-content";
import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { aiSettings } from "@/test/briefing";
import { project, projectRemote } from "@/test/projects";
import { renderSignedIn } from "@/test/session";

import { ProjectPanel } from "./project-view";

const push = vi.fn();
let search = new URLSearchParams("view=docs");
const render = vi.fn(async (_id: string, code: string) => {
  if (code.includes("broken")) throw new Error("Parse error");
  return { svg: `<svg data-testid="diagram"><text>${code.split("\n")[0]}</text></svg>` };
});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push }),
  usePathname: () => "/projects/p1",
  useSearchParams: () => search,
}));

vi.mock("mermaid", () => ({ default: { initialize: vi.fn(), render } }));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const WS = `/api/v1/workspaces/${personal.id}`;
const PROJECT = `${WS}/projects/p1`;
const LINKS = `${WS}/links/project/p1`;
const NOTE_ID = "11111111-1111-4111-8111-111111111111";

function linkedNote(id: string, title: string) {
  return {
    kind: "note",
    id,
    title,
    status: "active",
    active: true,
    details: [],
    linked_at: "2026-12-01T00:00:00Z",
  };
}

afterEach(() => {
  push.mockReset();
  render.mockClear();
  search = new URLSearchParams("view=docs");
});

describe("Project docs", () => {
  it("shows the README from the folder and draws its diagrams", async () => {
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project({ local_path: "/Users/ada/code/orbit" })),
      [`GET ${LINKS}`]: json({ records: [] }),
      [`GET ${PROJECT}/readme`]: json({
        source: "folder",
        name: "README.md",
        content: "# Orbit\n\nA calm assistant.\n\n```mermaid\nflowchart LR\n  a --> b\n```\n",
        truncated: false,
        html_url: null,
      }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const readme = await screen.findByRole("region", { name: "README" });
    expect(await within(readme).findByText("A calm assistant.")).toBeInTheDocument();
    expect(within(readme).getByText("README.md in the project’s folder")).toBeInTheDocument();
    expect(await within(readme).findByTestId("diagram")).toHaveTextContent("flowchart LR");
    expect(
      within(screen.getByRole("region", { name: "Docs" })).getByText(/No docs yet/),
    ).toBeInTheDocument();
  });

  it("says where the README would come from when there's none", async () => {
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project({ remote: projectRemote() })),
      [`GET ${LINKS}`]: json({ records: [] }),
      [`GET ${PROJECT}/readme`]: json({ detail: "No README found." }, 404),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    expect(
      await screen.findByText("No README in the project’s folder or repository."),
    ).toBeInTheDocument();
  });

  it("reads linked docs, showing broken diagrams as their source", async () => {
    const user = userEvent.setup();
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project()),
      [`GET ${PROJECT}/readme`]: json({ detail: "No README found." }, 404),
      [`GET ${LINKS}`]: json({
        records: [linkedNote(NOTE_ID, "Orbit: architecture"), linkedNote("n2", "Runbook")],
      }),
      [`GET ${WS}/notes/${NOTE_ID}`]: json({
        id: NOTE_ID,
        title: "Orbit: architecture",
        content: markdownToDocument("## Diagram\n\n```mermaid\nbroken diagram\n```\n"),
      }),
      [`GET ${WS}/notes/n2`]: json({
        id: "n2",
        title: "Runbook",
        content: markdownToDocument("## Deploy\n\nRun the script.\n"),
      }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    const doc = await screen.findByRole("article", { name: "Orbit: architecture" });
    expect(await within(doc).findByText(/couldn’t be drawn/)).toBeInTheDocument();
    expect(within(doc).getByRole("figure")).toHaveTextContent("broken diagram");
    // The editor's own copy of the source stays hidden.
    expect(
      within(doc)
        .getAllByText("broken diagram")
        .filter((el) => !el.closest("[hidden]")),
    ).toHaveLength(1);
    expect(within(doc).getByRole("link", { name: "Edit in Notes" })).toHaveAttribute(
      "href",
      `/notes?note=${NOTE_ID}`,
    );

    await user.click(screen.getByRole("button", { name: "Runbook" }));
    const runbook = await screen.findByRole("article", { name: "Runbook" });
    expect(await within(runbook).findByText("Run the script.")).toBeInTheDocument();
  });

  it("starts a doc from a template, linked to the project", async () => {
    const user = userEvent.setup();
    const created: unknown[] = [];
    const linked: string[] = [];
    mockApi({
      ...session,
      [`GET ${PROJECT}`]: json(project()),
      [`GET ${PROJECT}/readme`]: json({ detail: "No README found." }, 404),
      [`GET ${LINKS}`]: json({ records: [] }),
      [`POST ${WS}/notes`]: (request: MockRequest) => {
        created.push(request.body);
        return Response.json({ id: NOTE_ID, title: "Orbit: architecture" }, { status: 201 });
      },
      [`PUT ${LINKS}/note/${NOTE_ID}`]: (request: MockRequest) => {
        linked.push(request.path);
        return new Response(null, { status: 204 });
      },
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "New doc" }));
    await user.click(screen.getByRole("menuitem", { name: /Architecture/ }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`/notes?note=${NOTE_ID}`));
    expect(created).toEqual([
      expect.objectContaining({ title: "Orbit: architecture", note_type: "note" }),
    ]);
    expect(JSON.stringify(created[0])).toContain("mermaid");
    expect(linked).toHaveLength(1);
  });
  it("drafts a doc with AI from a template and keeps it", async () => {
    const user = userEvent.setup();
    const created: unknown[] = [];
    let asked: unknown = null;
    mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json({ ...aiSettings(true), modules: ["projects"] }),
      [`GET ${PROJECT}`]: json(project()),
      [`GET ${PROJECT}/readme`]: json({ detail: "No README found." }, 404),
      [`GET ${LINKS}`]: json({ records: [] }),
      [`POST ${WS}/ai/projects/p1/doc-draft`]: (request: MockRequest) => {
        asked = request.body;
        return Response.json({
          title: "Orbit: architecture",
          markdown: "## Overview\n\nA personal assistant.",
          provider_name: "Local",
          model: "llama3",
          processing: "local",
        });
      },
      [`POST ${WS}/notes`]: (request: MockRequest) => {
        created.push(request.body);
        return Response.json({ id: NOTE_ID, title: "Orbit: architecture" }, { status: 201 });
      },
      [`PUT ${LINKS}/note/${NOTE_ID}`]: () => new Response(null, { status: 204 }),
    });

    await renderSignedIn(<ProjectPanel projectId="p1" />);

    await user.click(await screen.findByRole("button", { name: "New doc" }));
    await user.click(screen.getByRole("menuitem", { name: /Draft with AI/ }));
    const dialog = await screen.findByRole("dialog", { name: "Draft a doc with AI" });
    await user.click(within(dialog).getByRole("button", { name: "Draft it" }));
    expect(await within(dialog).findByText("A personal assistant.")).toBeInTheDocument();
    expect(asked).toMatchObject({ title: "Orbit: architecture", focus: "" });
    await user.click(within(dialog).getByRole("button", { name: "Save as doc" }));

    await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`/notes?note=${NOTE_ID}`));
    expect(created).toEqual([expect.objectContaining({ title: "Orbit: architecture" })]);
  });
});
