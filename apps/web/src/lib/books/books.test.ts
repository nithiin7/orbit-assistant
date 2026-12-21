import type { Book, BookHighlight } from "@orbit/contracts";
import { describe, expect, it } from "vitest";

import {
  authorLine,
  booksIn,
  finishedIn,
  highlightsByBook,
  manualBookSchema,
  matchHighlights,
  metaLine,
  nudgedProgress,
  pagesLeft,
  parseBookView,
  progressBadge,
  progressLabel,
  splitAuthors,
  suggestedLine,
} from "./books";

function book(overrides: Partial<Book> & Pick<Book, "id" | "title">): Book {
  return {
    workspace_id: "w",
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
  };
}

function highlight(id: string, bookId: string, text: string, note = ""): BookHighlight {
  return {
    id,
    book_id: bookId,
    text,
    page: null,
    note,
    created_at: "2026-12-01T09:00:00Z",
    updated_at: "2026-12-01T09:00:00Z",
  };
}

describe("books", () => {
  it("reads the view from the URL", () => {
    expect(parseBookView(new URLSearchParams("view=highlights"))).toBe("highlights");
    expect(parseBookView(new URLSearchParams("view=nope"))).toBe("overview");
  });

  it("names authors and books briefly", () => {
    expect(authorLine([])).toBe("");
    expect(authorLine(["Neil Gaiman", "Terry Pratchett"])).toBe("Neil Gaiman and Terry Pratchett");
    expect(authorLine(["A", "B", "C", "D"])).toBe("A, B, and 2 more");
    expect(metaLine({ authors: ["Frank Herbert"], published_year: 1965 })).toBe(
      "Frank Herbert · 1965",
    );
  });

  it("describes progress in pages or percent", () => {
    const paged = book({
      id: "a",
      title: "A",
      page_count: 200,
      progress: { page: 50, percent: null },
    });
    expect(progressLabel(paged)).toBe("Page 50 of 200");
    expect(progressBadge(paged)).toBe("p. 50");
    expect(pagesLeft(paged)).toBe(150);
    expect(nudgedProgress(paged)).toEqual({ page: 60 });
    expect(nudgedProgress({ ...paged, progress: { page: 195, percent: null } })).toEqual({
      page: 200,
    });

    const audio = book({ id: "b", title: "B", progress: { page: null, percent: 95 } });
    expect(progressLabel(audio)).toBe("95%");
    expect(pagesLeft(audio)).toBeNull();
    expect(nudgedProgress(audio)).toEqual({ percent: 100 });
    expect(nudgedProgress(book({ id: "c", title: "C" }))).toEqual({ percent: 10 });
    expect(progressLabel(book({ id: "d", title: "D" }))).toBeNull();
  });

  it("sorts and filters a status", () => {
    const books = [
      book({
        id: "1",
        title: "Zen",
        authors: ["Pirsig"],
        status: "read",
        finished_at: "2026-01-01",
      }),
      book({
        id: "2",
        title: "Atlas",
        authors: ["Mitchell"],
        status: "read",
        finished_at: "2026-06-01",
      }),
      book({
        id: "3",
        title: "Beloved",
        format: "audiobook",
        status: "read",
        finished_at: "2026-03-01",
      }),
    ];
    expect(booksIn(books, "read").map((entry) => entry.id)).toEqual(["2", "3", "1"]);
    expect(booksIn(books, "read", { sort: "title" }).map((entry) => entry.id)).toEqual([
      "2",
      "3",
      "1",
    ]);
    expect(booksIn(books, "read", { sort: "author" }).map((entry) => entry.id)).toEqual([
      "2",
      "1",
      "3",
    ]);
    expect(booksIn(books, "read", { format: "audiobook" }).map((entry) => entry.id)).toEqual(["3"]);
    expect(finishedIn(books, 2026)).toBe(3);
    expect(finishedIn(books, 2025)).toBe(0);
  });

  it("groups and filters highlights", () => {
    const highlights = [
      highlight("1", "dune", "Fear is the mind-killer.", "Litany"),
      highlight("2", "piranesi", "The Beauty of the House."),
      highlight("3", "dune", "The spice must flow."),
    ];
    expect(
      highlightsByBook(highlights).map((group) => [group.bookId, group.highlights.length]),
    ).toEqual([
      ["dune", 2],
      ["piranesi", 1],
    ]);
    const titles = new Map([
      ["dune", "Dune"],
      ["piranesi", "Piranesi"],
    ]);
    expect(matchHighlights(highlights, titles, "litany").map((entry) => entry.id)).toEqual(["1"]);
    expect(matchHighlights(highlights, titles, "piranesi").map((entry) => entry.id)).toEqual(["2"]);
    expect(matchHighlights(highlights, titles, " ")).toHaveLength(3);
  });

  it("splits and checks authors", () => {
    expect(splitAuthors(" Neil  Gaiman, , Terry Pratchett, Neil Gaiman")).toEqual([
      "Neil Gaiman",
      "Terry Pratchett",
    ]);
    expect(manualBookSchema.isValidSync({ title: "A", authors: "", year: "", pages: "" })).toBe(
      true,
    );
    expect(manualBookSchema.isValidSync({ title: "A", authors: "", year: "", pages: "0" })).toBe(
      false,
    );
    expect(
      manualBookSchema.isValidSync({
        title: "A",
        authors: Array.from({ length: 11 }, (_, index) => `Author ${index}`).join(","),
        year: "",
        pages: "",
      }),
    ).toBe(false);
  });
});

describe("suggestedLine", () => {
  it("names the author, or the books it resembles", () => {
    expect(suggestedLine({ author: "Frank Herbert", because: ["Dune"] })).toBe(
      "More by Frank Herbert",
    );
    expect(suggestedLine({ author: null, because: ["Dune"] })).toBe("Similar to “Dune”");
    expect(suggestedLine({ author: null, because: [] })).toBeNull();
  });
});
