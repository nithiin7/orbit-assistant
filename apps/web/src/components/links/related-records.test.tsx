import type { RelatedRecord, UniversalSearchHit, UniversalSearchResults } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { RelatedRecords } from "./related-records";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  usePathname: () => "/people",
  useSearchParams: () => new URLSearchParams(),
}));

const WS = `/api/v1/workspaces/${personal.id}`;
const PRIYA = "eeeeeeee-0000-4000-8000-000000000001";
const FLIGHTS = "aaaaaaaa-0000-4000-8000-000000000001";
const ITINERARY = "aaaaaaaa-0000-4000-8000-000000000002";
const VISA = "aaaaaaaa-0000-4000-8000-000000000003";

const SESSION = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};

function related(overrides: Partial<RelatedRecord> & Pick<RelatedRecord, "kind" | "id">) {
  const base: RelatedRecord = {
    kind: overrides.kind,
    id: overrides.id,
    title: "",
    status: "open",
    active: true,
    details: [],
    linked_at: "2026-12-01T09:00:00Z",
  };
  return { ...base, ...overrides };
}

function hit(overrides: Partial<UniversalSearchHit> & Pick<UniversalSearchHit, "id" | "title">) {
  const base: UniversalSearchHit = {
    module: "notes",
    entity_type: "note",
    id: overrides.id,
    title: overrides.title,
    snippet: "",
    matched_fields: ["title"],
    match: "title_prefix",
    score: 800,
    active: true,
    status: "note",
    details: [],
    day: null,
    starts_at: null,
    all_day: false,
    parent_id: null,
    updated_at: "2026-12-01T09:00:00Z",
  };
  return { ...base, ...overrides };
}

function results(hits: UniversalSearchHit[]): UniversalSearchResults {
  return {
    query: "it",
    sort: "relevance",
    offset: 0,
    limit: 20,
    total: hits.length,
    has_more: false,
    hits,
    facets: [],
    unavailable: [],
  };
}

afterEach(() => vi.unstubAllGlobals());

describe("RelatedRecords", () => {
  it("groups a person's related records by kind and links each to its page", async () => {
    mockApi({
      ...SESSION,
      [`GET ${WS}/links/person/${PRIYA}`]: json({
        records: [
          related({ kind: "task", id: FLIGHTS, title: "Book flights", details: [] }),
          related({ kind: "note", id: ITINERARY, title: "", status: "note" }),
          related({ kind: "document", id: VISA, title: "Visa", status: "archived", active: false }),
        ],
      }),
    });
    await renderSignedIn(
      <RelatedRecords workspaceId={personal.id} kind="person" recordId={PRIYA} />,
    );

    const section = await screen.findByRole("region", { name: "Related" });
    expect(await within(section).findByRole("link", { name: "Book flights" })).toHaveAttribute(
      "href",
      `/tasks?task=${FLIGHTS}`,
    );
    expect(within(section).getByRole("link", { name: "Untitled note" })).toHaveAttribute(
      "href",
      `/notes?note=${ITINERARY}`,
    );
    expect(within(section).getByRole("link", { name: "Visa" })).toHaveAttribute(
      "href",
      `/documents?document=${VISA}`,
    );
    expect(within(section).getByText("Archived")).toBeInTheDocument();
    for (const label of ["Tasks", "Notes", "Documents"]) {
      expect(within(section).getByText(label)).toBeInTheDocument();
    }
  });

  it("explains what can be linked when nothing is", async () => {
    mockApi({ ...SESSION, [`GET ${WS}/links/task/${FLIGHTS}`]: json({ records: [] }) });
    await renderSignedIn(
      <RelatedRecords workspaceId={personal.id} kind="task" recordId={FLIGHTS} />,
    );

    expect(
      await screen.findByText("Link this task to a person, place, savings goal, trip, or project."),
    ).toBeInTheDocument();
  });

  it("finds records with search, links one, and unlinks", async () => {
    const user = userEvent.setup();
    let records: RelatedRecord[] = [related({ kind: "task", id: FLIGHTS, title: "Book flights" })];
    const api = mockApi({
      ...SESSION,
      [`GET ${WS}/links/person/${PRIYA}`]: () => Response.json({ records }),
      [`GET ${WS}/search/results`]: json(
        results([
          hit({ id: ITINERARY, title: "Itinerary" }),
          hit({
            id: FLIGHTS,
            title: "Book flights",
            module: "tasks",
            entity_type: "task",
            status: "open",
          }),
        ]),
      ),
      [`PUT ${WS}/links/person/${PRIYA}/note/${ITINERARY}`]: () => {
        records = [...records, related({ kind: "note", id: ITINERARY, title: "Itinerary" })];
        return new Response(null, { status: 204 });
      },
      [`DELETE ${WS}/links/person/${PRIYA}/task/${FLIGHTS}`]: () => {
        records = records.filter((record) => record.id !== FLIGHTS);
        return new Response(null, { status: 204 });
      },
    });
    await renderSignedIn(
      <RelatedRecords workspaceId={personal.id} kind="person" recordId={PRIYA} />,
    );
    await screen.findByRole("link", { name: "Book flights" });

    await user.click(screen.getByRole("button", { name: "Link" }));
    const dialog = await screen.findByRole("dialog", { name: "Link a related record" });
    expect(within(dialog).getByText("Type at least two letters to search.")).toBeInTheDocument();
    await user.type(within(dialog).getByRole("searchbox", { name: /Search tasks/ }), "it");

    // Only tasks, notes, and documents are searched for a person; linked ones can't be picked.
    const linked = await within(dialog).findByRole("button", {
      name: "Linked task “Book flights”",
    });
    expect(linked).toBeDisabled();
    const searched = api.mock.calls
      .map(([input]) => new URL(String(input)))
      .find((url) => url.pathname === `${WS}/search/results`);
    expect(searched?.searchParams.getAll("type")).toEqual(["task", "note", "document"]);

    await user.click(within(dialog).getByRole("button", { name: "Link note “Itinerary”" }));
    await waitFor(() =>
      expect(
        within(dialog).getByRole("button", { name: "Linked note “Itinerary”" }),
      ).toBeDisabled(),
    );
    await user.click(within(dialog).getByRole("button", { name: "Done" }));
    expect(await screen.findByRole("link", { name: "Itinerary" })).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Unlink “Book flights”" }));
    await waitFor(() =>
      expect(screen.queryByRole("link", { name: "Book flights" })).not.toBeInTheDocument(),
    );
  });
});
