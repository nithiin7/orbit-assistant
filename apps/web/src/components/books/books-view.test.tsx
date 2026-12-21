import type {
  AiBookPicks,
  AiSettings,
  Book,
  BookHighlight,
  BookLookup,
  BookMatch,
  BookSuggestion,
} from "@orbit/contracts";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ada, json, mockApi, type MockRequest, personal, status } from "@/test/api-mock";
import { renderSignedIn } from "@/test/session";

import { BooksPanel } from "./books-view";

// The view comes from the URL; each test picks its own.
let search = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
  usePathname: () => "/books",
  useSearchParams: () => search,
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

function highlight(
  overrides: Partial<BookHighlight> & Pick<BookHighlight, "id" | "book_id" | "text">,
): BookHighlight {
  return {
    page: null,
    note: "",
    created_at: "2026-12-02T09:00:00Z",
    updated_at: "2026-12-02T09:00:00Z",
    ...overrides,
  } satisfies BookHighlight;
}

function lookup(value: BookLookup) {
  return { [`GET ${BK}/lookup`]: json(value) };
}

/** Stateful lists, so mutations that refetch see their changes. */
function store(initial: Book[], initialHighlights: BookHighlight[] = []) {
  let books = initial;
  let highlights = initialHighlights;
  return {
    setBooks: (next: Book[]) => {
      books = next;
    },
    setHighlights: (next: BookHighlight[]) => {
      highlights = next;
    },
    routes: {
      [`GET ${BK}/items`]: () => Response.json({ books }),
      [`GET ${BK}/highlights`]: () => Response.json({ highlights }),
    },
  };
}

afterEach(() => {
  search = new URLSearchParams();
  localStorage.clear();
});

describe("BooksPanel", () => {
  it("adds a first book by hand when lookup is off", async () => {
    const user = userEvent.setup();
    const data = store([]);
    const added: unknown[] = [];
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: false }),
      [`POST ${BK}/items`]: (request: MockRequest) => {
        added.push(request.body);
        const created = book({
          id: "b-piranesi",
          title: "Piranesi",
          authors: ["Susanna Clarke"],
          page_count: 272,
        });
        data.setBooks([created]);
        return Response.json(created, { status: 201 });
      },
    });

    await renderSignedIn(<BooksPanel />);

    await user.click(await screen.findByRole("button", { name: "Add your first book" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a book" });
    expect(
      within(dialog).getByRole("link", { name: /Get covers and details automatically/ }),
    ).toHaveAttribute("href", "/settings/books");
    await user.type(within(dialog).getByRole("textbox", { name: "Title" }), "Piranesi");
    await user.type(
      within(dialog).getByRole("textbox", { name: "Authors" }),
      "Susanna Clarke, Susanna Clarke",
    );
    await user.type(within(dialog).getByRole("textbox", { name: "Pages" }), "272");
    await user.click(within(dialog).getByRole("radio", { name: "Ebook" }));
    await user.click(within(dialog).getByRole("button", { name: "Add book" }));

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(added).toEqual([
      {
        title: "Piranesi",
        authors: ["Susanna Clarke"],
        published_year: null,
        page_count: 272,
        format: "ebook",
        status: "want",
        notes: "",
      },
    ]);
    const shelf = await screen.findByRole("list", { name: "Next on your shelf" });
    expect(within(shelf).getByRole("button", { name: /^Piranesi/ })).toBeInTheDocument();
    expect(within(shelf).getByText("Up next")).toBeInTheDocument();
  });

  it("searches Open Library and adds the highlighted match with Enter", async () => {
    const user = userEvent.setup();
    const data = store([book({ id: "b-old", title: "Old favorite" })]);
    const dune: BookMatch = {
      source_id: "OL893415W",
      title: "Dune",
      authors: ["Frank Herbert"],
      published_year: 1965,
      page_count: 412,
      cover_id: null,
      existing_id: null,
    };
    const added: unknown[] = [];
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: true }),
      [`GET ${BK}/search`]: json({ results: [dune] }),
      [`POST ${BK}/items`]: (request: MockRequest) => {
        added.push(request.body);
        return Response.json(book({ id: "b-dune", title: "Dune", looked_up: true }), {
          status: 201,
        });
      },
    });

    await renderSignedIn(<BooksPanel />);
    await user.click(await screen.findByRole("button", { name: "Add book" }));
    const dialog = await screen.findByRole("dialog", { name: "Add a book" });
    await user.click(within(dialog).getByRole("radio", { name: "Reading" }));
    const input = within(dialog).getByRole("combobox", { name: "Search books" });
    await user.type(input, "dune");
    expect(await within(dialog).findByRole("option", { name: /Dune/ })).toBeInTheDocument();
    expect(within(dialog).getByText("Frank Herbert · 1965")).toBeInTheDocument();
    await user.keyboard("{Enter}");

    await waitFor(() =>
      expect(added).toEqual([
        {
          source_id: "OL893415W",
          authors: ["Frank Herbert"],
          published_year: 1965,
          page_count: 412,
          format: "print",
          status: "reading",
          notes: "",
        },
      ]),
    );
    expect(await within(dialog).findByText("Added")).toBeInTheDocument();
  });

  it("logs pages from Continue reading and cheers finishing a book", async () => {
    const user = userEvent.setup();
    const piranesi = book({
      id: "b-piranesi",
      title: "Piranesi",
      status: "reading",
      page_count: 272,
      progress: { page: 265, percent: null },
      progress_fraction: 265 / 272,
      started_at: "2026-12-01T09:00:00Z",
    });
    const data = store([piranesi]);
    const patches: unknown[] = [];
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: false }),
      [`PATCH ${BK}/items/${piranesi.id}`]: (request: MockRequest) => {
        patches.push(request.body);
        const finished = {
          ...piranesi,
          status: "read" as const,
          progress: { page: 272, percent: null },
          progress_fraction: 1,
          finished_at: "2026-12-10T20:00:00Z",
        };
        data.setBooks([finished]);
        return Response.json(finished);
      },
    });

    await renderSignedIn(<BooksPanel />);

    const shelf = await screen.findByRole("region", { name: "Continue reading" });
    expect(within(shelf).getByText("Page 265 of 272")).toBeInTheDocument();
    expect(within(shelf).getByRole("progressbar", { name: "Piranesi progress" })).toHaveAttribute(
      "aria-valuenow",
      "97",
    );
    const hero = screen.getByRole("region", { name: "1 book on the go" });
    expect(within(hero).getByRole("link", { name: /Reading/ })).toHaveAttribute(
      "href",
      "/books?view=reading",
    );
    await user.click(within(shelf).getByRole("button", { name: "Read 10 more pages of Piranesi" }));

    await waitFor(() => expect(patches).toEqual([{ progress: { page: 272 } }]));
    expect(await screen.findByText("Finished Piranesi")).toBeInTheDocument();
    await waitFor(() => expect(shelf).toHaveTextContent("Nothing on the go"));
  });

  it("sets progress, rates, and adds a highlight from a book's sheet", async () => {
    const user = userEvent.setup();
    const dune = book({
      id: "b-dune",
      title: "Dune",
      status: "reading",
      format: "audiobook",
      started_at: "2026-12-01T09:00:00Z",
    });
    const data = store([dune]);
    const patches: unknown[] = [];
    const posted: unknown[] = [];
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: false }),
      [`PATCH ${BK}/items/${dune.id}`]: (request: MockRequest) => {
        patches.push(request.body);
        const body = request.body as { progress?: { percent: number }; rating?: number };
        const updated = {
          ...dune,
          progress: body.progress ? { page: null, percent: body.progress.percent } : dune.progress,
          progress_fraction: body.progress ? body.progress.percent / 100 : 0,
          rating: body.rating ?? null,
        };
        data.setBooks([updated]);
        return Response.json(updated);
      },
      [`POST ${BK}/items/${dune.id}/highlights`]: (request: MockRequest) => {
        posted.push(request.body);
        const created = highlight({
          id: "h-fear",
          book_id: dune.id,
          text: "Fear is the mind-killer.",
          page: 8,
        });
        data.setHighlights([created]);
        return Response.json(created, { status: 201 });
      },
    });

    search = new URLSearchParams("view=reading");
    await renderSignedIn(<BooksPanel />);
    await user.click(await screen.findByRole("button", { name: /^Dune/ }));
    const sheet = await screen.findByRole("dialog", { name: "Dune" });

    // Without a page count, progress is a percentage.
    await user.type(within(sheet).getByRole("textbox", { name: "Percent read" }), "40");
    await user.click(within(sheet).getByRole("button", { name: "Update" }));
    await waitFor(() => expect(patches).toEqual([{ progress: { percent: 40 } }]));
    expect(await within(sheet).findByText("40%")).toBeInTheDocument();

    await user.click(within(sheet).getByRole("radio", { name: "4 stars" }));
    await waitFor(() => expect(patches).toHaveLength(2));
    expect(patches[1]).toEqual({ rating: 8 });

    await user.click(within(sheet).getByRole("button", { name: "Add highlight" }));
    const form = within(sheet).getByRole("form", { name: "New highlight" });
    await user.type(
      within(form).getByRole("textbox", { name: "Passage" }),
      "Fear is the mind-killer.",
    );
    await user.type(within(form).getByRole("textbox", { name: "Page" }), "8");
    await user.click(within(form).getByRole("button", { name: "Save highlight" }));

    await waitFor(() =>
      expect(posted).toEqual([{ text: "Fear is the mind-killer.", page: 8, note: "" }]),
    );
    const list = await within(sheet).findByRole("list", { name: "Highlights from Dune" });
    expect(within(list).getByText("Fear is the mind-killer.")).toBeInTheDocument();
    expect(within(list).getByText("Page 8")).toBeInTheDocument();
  });

  it("gathers highlights by book and filters them", async () => {
    const user = userEvent.setup();
    const dune = book({ id: "b-dune", title: "Dune", status: "read" });
    const piranesi = book({ id: "b-piranesi", title: "Piranesi", status: "reading" });
    const data = store(
      [dune, piranesi],
      [
        highlight({ id: "h1", book_id: piranesi.id, text: "The Beauty of the House." }),
        highlight({ id: "h2", book_id: dune.id, text: "Fear is the mind-killer.", note: "Litany" }),
      ],
    );
    mockApi({ ...session, ...data.routes, ...lookup({ enabled: false }) });

    search = new URLSearchParams("view=highlights");
    await renderSignedIn(<BooksPanel />);

    expect(
      await screen.findByRole("list", { name: "Highlights from Piranesi" }),
    ).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "Highlights from Dune" })).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Books views" });
    expect(within(nav).getByRole("link", { name: /Highlights\s*2/ })).toHaveAttribute(
      "aria-current",
      "page",
    );

    await user.type(screen.getByRole("searchbox", { name: "Filter highlights" }), "litany");
    expect(
      screen.queryByRole("list", { name: "Highlights from Piranesi" }),
    ).not.toBeInTheDocument();
    expect(screen.getByText("Fear is the mind-killer.")).toBeInTheDocument();
  });

  it("removes a book after confirming", async () => {
    const user = userEvent.setup();
    const dune = book({ id: "b-dune", title: "Dune" });
    const data = store([dune]);
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: false }),
      [`DELETE ${BK}/items/${dune.id}`]: () => {
        data.setBooks([]);
        return new Response(null, { status: 204 });
      },
    });

    search = new URLSearchParams(`book=${dune.id}`);
    await renderSignedIn(<BooksPanel />);
    const sheet = await screen.findByRole("dialog", { name: "Dune" });
    await user.click(within(sheet).getByRole("button", { name: "Remove" }));
    const confirm = await screen.findByRole("alertdialog", { name: "Remove “Dune”?" });
    await user.click(within(confirm).getByRole("button", { name: "Remove" }));

    expect(await screen.findByText("Start your reading list")).toBeInTheDocument();
  });

  it("shows an error with a retry when books can't load", async () => {
    mockApi({
      ...session,
      [`GET ${BK}/items`]: status(500, "Something went wrong."),
      [`GET ${BK}/highlights`]: json({ highlights: [] }),
      ...lookup({ enabled: false }),
    });

    await renderSignedIn(<BooksPanel />);

    const message = await screen.findByText("Something went wrong.");
    const alert = message.closest('[role="alert"]');
    expect(alert).not.toBeNull();
    expect(
      within(alert as HTMLElement).getByRole("button", { name: "Try again" }),
    ).toBeInTheDocument();
  });

  it("explains that suggestions need book lookup", async () => {
    search = new URLSearchParams("view=suggestions");
    mockApi({
      ...session,
      ...store([book({ id: "b-dune", title: "Dune" })]).routes,
      ...lookup({ enabled: false }),
    });

    await renderSignedIn(<BooksPanel />);

    expect(
      await screen.findByRole("link", { name: /Get covers and details automatically/ }),
    ).toHaveAttribute("href", "/settings/books");
  });

  it("suggests books, picks some with AI, and adds one to Want to read", async () => {
    const user = userEvent.setup();
    search = new URLSearchParams("view=suggestions");
    const dune = book({ id: "b-dune", title: "Dune", looked_up: true });
    const data = store([dune]);
    const suggestion = (
      source_id: string,
      title: string,
      authors: string[],
      author: string | null,
    ): BookSuggestion => ({
      source_id,
      title,
      authors,
      author,
      published_year: 1992,
      page_count: 572,
      cover_id: null,
      because: ["Dune"],
    });
    const mars = suggestion("OL12W", "Red Mars", ["Kim Stanley Robinson"], null);
    const valis = suggestion("OL11W", "Valis", ["Philip K. Dick"], "Philip K. Dick");
    const picks: AiBookPicks = {
      picks: [{ suggestion: valis, reason: "Strange in the way you like." }],
      provider_name: "Local",
      model: "llama3",
      processing: "local",
    };
    const ai: AiSettings = {
      server_enabled: true,
      enabled: true,
      chat_provider_id: "p1",
      chat_model: "llama3",
      embedding_provider_id: null,
      embedding_model: null,
      fallback_provider_id: null,
      fallback_model: null,
      allow_cloud: false,
      modules: ["books"],
      response_style: "balanced",
      monthly_token_limit: null,
      indexing_enabled: true,
      auto_capture: false,
    };
    const added: unknown[] = [];
    mockApi({
      ...session,
      ...data.routes,
      ...lookup({ enabled: true }),
      "GET /api/v1/me/ai/settings": json(ai),
      [`GET ${BK}/suggestions`]: json({ suggestions: [mars, valis] }),
      [`POST /api/v1/workspaces/${personal.id}/ai/books/suggestions`]: json(picks),
      [`POST ${BK}/items`]: (request: MockRequest) => {
        added.push(request.body);
        const created = book({ id: "b-mars", title: "Red Mars", looked_up: true, position: 1 });
        data.setBooks([dune, created]);
        return Response.json(created, { status: 201 });
      },
    });

    await renderSignedIn(<BooksPanel />);
    expect(await screen.findByText("Similar to “Dune”")).toBeInTheDocument();
    expect(screen.getByText("More by Philip K. Dick")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Pick for me" }));
    const picked = await screen.findByRole("region", { name: "Picked for you" });
    expect(within(picked).getByText("Strange in the way you like.")).toBeInTheDocument();
    // A pick isn't listed twice.
    const more = screen.getByRole("region", { name: "More suggestions" });
    expect(within(more).queryByText("Valis")).not.toBeInTheDocument();

    await user.click(within(more).getByRole("button", { name: /Add “Red Mars”/ }));
    expect(
      await within(more).findByRole("button", { name: "Added. Open “Red Mars”" }),
    ).toBeInTheDocument();
    expect(added).toEqual([
      {
        source_id: "OL12W",
        authors: ["Kim Stanley Robinson"],
        published_year: 1992,
        page_count: 572,
        format: "print",
        status: "want",
        notes: "",
      },
    ]);
  });
});
