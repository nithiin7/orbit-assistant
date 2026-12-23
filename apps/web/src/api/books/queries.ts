import type { Book, Books } from "@orbit/contracts";
import { type QueryClient, queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getBookLookup, listBooks, listHighlights } from "./requests";

/**
 * Cache keys for a workspace's books. Every key starts with the workspace ID, so one
 * workspace's results can never be served for another. `null` never fetches.
 */
export const bookKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "books"] as const,
  items: (workspaceId: string | null) => [...bookKeys.all(workspaceId), "items"] as const,
  highlights: (workspaceId: string | null) => [...bookKeys.all(workspaceId), "highlights"] as const,
  lookup: (workspaceId: string | null) => [...bookKeys.all(workspaceId), "lookup"] as const,
  search: (workspaceId: string | null, q: string) =>
    [...bookKeys.all(workspaceId), "search", q] as const,
  suggestions: (workspaceId: string | null) =>
    [...bookKeys.all(workspaceId), "suggestions"] as const,
  cover: (workspaceId: string | null, bookId: string, version: string) =>
    [...bookKeys.all(workspaceId), "cover", bookId, version] as const,
  searchCover: (workspaceId: string | null, coverId: number) =>
    [...bookKeys.all(workspaceId), "search-cover", coverId] as const,
};

/** Every book. Shared by the Books page and anything else that shows it. */
export function booksOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: bookKeys.items(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listBooks(token, workspaceId, { signal })),
  });
}

export function highlightsOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: bookKeys.highlights(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listHighlights(token, workspaceId, { signal })),
  });
}

export function bookLookupOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: bookKeys.lookup(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => getBookLookup(token, workspaceId, { signal })),
  });
}

/** Change the cached books. */
export function updateCachedBooks(
  queryClient: QueryClient,
  workspaceId: string,
  change: (books: Book[]) => Book[],
) {
  queryClient.setQueryData<Books>(bookKeys.items(workspaceId), (data) =>
    data ? { books: change(data.books) } : data,
  );
}

/** Put a changed or new book into the cache, in position order. */
export function replaceCachedBook(queryClient: QueryClient, workspaceId: string, book: Book) {
  updateCachedBooks(queryClient, workspaceId, (books) => {
    const others = books.filter((entry) => entry.id !== book.id);
    return [...others, book].sort((a, b) => a.position - b.position);
  });
}
