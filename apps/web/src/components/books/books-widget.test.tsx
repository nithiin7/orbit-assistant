import type { Book } from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { BooksWidget } from "./books-widget";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/",
}));

const session = {
  "GET /api/v1/auth/config": json({ provider: "local", registration_open: false }),
  "GET /api/v1/me": json(ada),
  "GET /api/v1/me/avatar": status(204),
  "GET /api/v1/workspaces": json({ workspaces: [personal] }),
};
const BK = `/api/v1/workspaces/${personal.id}/books`;

function book(overrides: Partial<Book> & Pick<Book, "id" | "title">): Book {
  return {
    workspace_id: personal.id,
    authors: [],
    published_year: null,
    page_count: null,
    format: "print",
    description: "",
    subjects: [],
    status: "want",
    progress: null,
    progress_fraction: 0,
    rating: null,
    notes: "",
    recommended_by: null,
    looked_up: false,
    has_cover: false,
    position: 0,
    started_at: null,
    finished_at: null,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
    ...overrides,
  } satisfies Book;
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("BooksWidget", () => {
  it("logs ten more pages and shows what's up next", async () => {
    const user = userEvent.setup();
    const dune = book({
      id: "b-dune",
      title: "Dune",
      status: "reading",
      page_count: 400,
      progress: { page: 120, percent: null },
      progress_fraction: 0.3,
    });
    const sent: unknown[] = [];
    mockApi({
      ...session,
      [`GET ${BK}/items`]: json({
        books: [dune, book({ id: "b-emma", title: "Emma", position: 1 })],
      }),
      [`PATCH ${BK}/items/${dune.id}`]: (request: MockRequest) => {
        sent.push(request.body);
        return Response.json({ ...dune, progress: { page: 130, percent: null } });
      },
    });

    await renderSignedIn(<BooksWidget />);

    const reading = await screen.findByRole("list", { name: "Reading" });
    expect(within(reading).getByText("Page 120 of 400")).toBeInTheDocument();
    expect(within(reading).getByRole("link", { name: /Dune/ })).toHaveAttribute(
      "href",
      "/books?book=b-dune",
    );
    expect(screen.getByRole("link", { name: /Up next\s*Emma/ })).toHaveAttribute(
      "href",
      "/books?view=want",
    );

    await user.click(screen.getByRole("button", { name: "Read 10 pages more of Dune" }));
    await waitFor(() => expect(sent).toEqual([{ progress: { page: 130 } }]));
    expect(await within(reading).findByText("Page 130 of 400")).toBeInTheDocument();
  });

  it("invites a first book when the list is empty", async () => {
    mockApi({ ...session, [`GET ${BK}/items`]: json({ books: [] }) });

    await renderSignedIn(<BooksWidget />);

    expect(await screen.findByRole("link", { name: "Add a book" })).toHaveAttribute(
      "href",
      "/books",
    );
  });
});
