import type {
  Book,
  BookHighlight,
  BookHighlights,
  BookLookup,
  BookMatches,
  Books,
  BookSuggestions,
  CreateBookHighlightRequest,
  CreateBookRequest,
  UpdateBookHighlightRequest,
  UpdateBookRequest,
} from "@orbit/contracts";

import { request, send, type Signal, toQueryString, workspacePath } from "../client";

function booksPath(workspaceId: string, suffix: string): string {
  return workspacePath(workspaceId, `/books${suffix}`);
}

function bookPath(workspaceId: string, bookId: string, suffix = ""): string {
  return booksPath(workspaceId, `/items/${encodeURIComponent(bookId)}${suffix}`);
}

function highlightPath(workspaceId: string, highlightId: string): string {
  return booksPath(workspaceId, `/highlights/${encodeURIComponent(highlightId)}`);
}

/** Every book, in reading-list order. */
export function listBooks(token: string, workspaceId: string, { signal }: Signal = {}) {
  return request<Books>(booksPath(workspaceId, "/items"), { token, signal });
}

export function addBook(token: string, workspaceId: string, body: CreateBookRequest) {
  return request<Book>(booksPath(workspaceId, "/items"), { method: "POST", body, token });
}

export function updateBook(
  token: string,
  workspaceId: string,
  bookId: string,
  body: UpdateBookRequest,
) {
  return request<Book>(bookPath(workspaceId, bookId), { method: "PATCH", body, token });
}

export function moveBookToTop(token: string, workspaceId: string, bookId: string) {
  return request<Book>(bookPath(workspaceId, bookId, "/move-to-top"), { method: "POST", token });
}

export function deleteBook(token: string, workspaceId: string, bookId: string) {
  return request<void>(bookPath(workspaceId, bookId), { method: "DELETE", token });
}

/** The book's stored cover, or `null` when it has none. */
export async function getBookCover(
  token: string,
  workspaceId: string,
  bookId: string,
  { signal }: Signal = {},
): Promise<Blob | null> {
  const response = await send(bookPath(workspaceId, bookId, "/cover"), { token, signal });
  return response.status === 204 ? null : response.blob();
}

export function getBookLookup(token: string, workspaceId: string, { signal }: Signal = {}) {
  return request<BookLookup>(booksPath(workspaceId, "/lookup"), { token, signal });
}

export function setBookLookup(token: string, workspaceId: string, enabled: boolean) {
  return request<BookLookup>(booksPath(workspaceId, "/lookup"), {
    method: "PUT",
    body: { enabled },
    token,
  });
}

/** Books at Open Library matching `q`; only the phrase leaves the server. */
export function searchBooks(
  token: string,
  workspaceId: string,
  q: string,
  { signal }: Signal = {},
) {
  return request<BookMatches>(booksPath(workspaceId, `/search${toQueryString({ q })}`), {
    token,
    signal,
  });
}

/** Books to read next, found at Open Library from the list's authors and subjects. */
export function getBookSuggestions(token: string, workspaceId: string, { signal }: Signal = {}) {
  return request<BookSuggestions>(booksPath(workspaceId, "/suggestions"), { token, signal });
}

/** A search result's cover thumbnail, fetched through the API. */
export async function getSearchCover(
  token: string,
  workspaceId: string,
  coverId: number,
  { signal }: Signal = {},
): Promise<Blob> {
  const response = await send(
    booksPath(workspaceId, `/search/cover${toQueryString({ id: String(coverId) })}`),
    { token, signal },
  );
  return response.blob();
}

/** Every highlight, newest first. */
export function listHighlights(token: string, workspaceId: string, { signal }: Signal = {}) {
  return request<BookHighlights>(booksPath(workspaceId, "/highlights"), { token, signal });
}

export function addHighlight(
  token: string,
  workspaceId: string,
  bookId: string,
  body: CreateBookHighlightRequest,
) {
  return request<BookHighlight>(bookPath(workspaceId, bookId, "/highlights"), {
    method: "POST",
    body,
    token,
  });
}

export function updateHighlight(
  token: string,
  workspaceId: string,
  highlightId: string,
  body: UpdateBookHighlightRequest,
) {
  return request<BookHighlight>(highlightPath(workspaceId, highlightId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteHighlight(token: string, workspaceId: string, highlightId: string) {
  return request<void>(highlightPath(workspaceId, highlightId), { method: "DELETE", token });
}
