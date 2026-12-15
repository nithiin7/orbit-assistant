import type { AiProposal, AiSettings } from "@orbit/contracts";
import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ASSIST_ACTIONS } from "@/lib/ai";
import { ada, json, mockApi, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { AssistMenu } from "./assist-menu";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/notes",
  useSearchParams: () => new URLSearchParams(),
}));

const WS = `/api/v1/workspaces/${personal.id}`;

const settings: AiSettings = {
  server_enabled: true,
  enabled: true,
  chat_provider_id: "p1",
  chat_model: "llama3",
  embedding_provider_id: null,
  embedding_model: null,
  fallback_provider_id: null,
  fallback_model: null,
  allow_cloud: false,
  modules: ["notes"],
  response_style: "balanced",
  monthly_token_limit: null,
  indexing_enabled: true,
  auto_capture: false,
};

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json({ ...ada, timezone: "UTC" }),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AssistMenu", () => {
  it("stays hidden for modules AI may not read", async () => {
    mockApi({ ...session, "GET /api/v1/me/ai/settings": json(settings) });
    await renderSignedIn(
      <>
        <AssistMenu module="finance" actions={ASSIST_ACTIONS.finance} />
        <span>loaded</span>
      </>,
    );
    await screen.findByText("loaded");
    // Give the settings query a moment to answer.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(screen.queryByRole("button", { name: "AI actions" })).not.toBeInTheDocument();
  });

  it("summarizes a note and approves its actions only when asked", async () => {
    const user = userEvent.setup();
    const proposal = (id: string, kind: AiProposal["kind"], title: string, summary: string) =>
      ({
        id,
        kind,
        payload: { title },
        summary,
        status: "pending",
        from_untrusted_context: true,
        result_kind: null,
        result_id: null,
        error: null,
        message_id: null,
        created_at: "2026-11-02T10:00:00Z",
      }) satisfies AiProposal;
    const task = proposal("pr1", "create_task", "Send the deck", "Create task “Send the deck”");
    const event = proposal("pr2", "create_event", "Dentist", "Add event “Dentist” on Fri 18 Dec");
    const approved = (p: AiProposal): AiProposal => ({
      ...p,
      status: "executed",
      result_kind: p.kind === "create_task" ? "task" : "event",
      result_id: `r-${p.id}`,
    });
    const api = mockApi({
      ...session,
      "GET /api/v1/me/ai/settings": json(settings),
      [`POST ${WS}/ai/assist`]: json({
        kind: "note_action_items",
        text: "A quick standup about the launch.",
        items: [],
        facts: [],
        citations: [],
        proposals: [task, event],
        provider_name: "Ollama",
        model: "llama3",
        processing: "local",
      }),
      [`POST ${WS}/ai/proposals/pr1/approve`]: json(approved(task)),
      [`POST ${WS}/ai/proposals/pr2/approve`]: json(approved(event)),
    });
    await renderSignedIn(<AssistMenu module="notes" actions={ASSIST_ACTIONS.note} targetId="n1" />);
    await user.click(await screen.findByRole("button", { name: "AI actions" }));
    await user.click(screen.getByRole("menuitem", { name: /Summary and actions/ }));

    const dialog = await screen.findByRole("dialog", { name: "Summary and actions" });
    expect(
      await within(dialog).findByText("A quick standup about the launch."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("region", { name: "Proposed: Create task “Send the deck”" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByRole("region", { name: "Proposed: Add event “Dentist” on Fri 18 Dec" }),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(/Ollama · llama3 · On this device or network/),
    ).toBeInTheDocument();
    const call = api.mock.calls.find(([url]) => String(url).endsWith("/ai/assist"));
    expect(JSON.parse(String(call?.[1]?.body))).toEqual({
      kind: "note_action_items",
      target_id: "n1",
      start: null,
      end: null,
      timezone: "UTC",
    });
    // Nothing is approved until the person says so.
    const approvals = () =>
      api.mock.calls.filter(([url]) => String(url).endsWith("/approve")).length;
    expect(approvals()).toBe(0);

    await user.click(within(dialog).getByRole("button", { name: "Approve all" }));
    expect(await within(dialog).findAllByRole("link", { name: "Open it" })).toHaveLength(2);
    expect(approvals()).toBe(2);
    expect(within(dialog).queryByRole("button", { name: "Approve all" })).not.toBeInTheDocument();
  });
});
