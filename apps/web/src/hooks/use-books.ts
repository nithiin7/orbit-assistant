"use client";

import type {
  Book,
  BookHighlight,
  BookHighlights,
  BookLookup,
  BookMatch,
  BookSuggestion,
  CreateBookHighlightRequest,
  CreateBookRequest,
  UpdateBookHighlightRequest,
  UpdateBookRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  addBook,
  addHighlight,
  bookKeys,
  bookLookupOptions,
  booksOptions,
  deleteBook,
  deleteHighlight,
  getBookCover,
  getBookSuggestions,
  getSearchCover,
  highlightsOptions,
  moveBookToTop,
  replaceCachedBook,
  searchBooks,
  setBookLookup,
  updateBook,
  updateCachedBooks,
  updateHighlight,
} from "@/api/books";
import { queryResource } from "@/hooks/query-resource";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

const SEARCH_DELAY_MS = 300;

const selectBooks = (data: { books: Book[] }) => data.books;
const selectHighlights = (data: BookHighlights) => data.highlights;

/** The workspace's books. */
export function useBooks(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery({ ...booksOptions(withToken, workspaceId), select: selectBooks });
  useWorkspaceNotFound(query.error);
  return { books: queryResource(query, "Couldn’t load your books."), reload: query.refetch };
}

/** Every highlight in the workspace, newest first. */
export function useHighlights(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...highlightsOptions(withToken, workspaceId),
    select: selectHighlights,
  });
  return {
    highlights: queryResource(query, "Couldn’t load your highlights."),
    reload: query.refetch,
  };
}

/** Whether this workspace looks books up at Open Library, and the switch for it. */
export function useBookLookup(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const query = useQuery(bookLookupOptions(withToken, workspaceId));
  const toggle = useMutation({
    mutationFn: (enabled: boolean) =>
      withToken((token) => setBookLookup(token, workspaceId, enabled)),
    onSuccess: (lookup) =>
      queryClient.setQueryData<BookLookup>(bookKeys.lookup(workspaceId), lookup),
  });
  return { lookup: query.data ?? null, isError: query.isError, toggle };
}

/**
 * Open Library matches for `q`, searched once typing pauses. A new phrase cancels the wait for
 * the old one, so only the last pause reaches the server.
 */
export function useBookSearch(workspaceId: string, q: string, enabled: boolean) {
  const { withToken } = useAuth();
  const phrase = q.trim();
  return useQuery({
    queryKey: bookKeys.search(workspaceId, phrase),
    queryFn: async ({ signal }): Promise<BookMatch[]> => {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(resolve, SEARCH_DELAY_MS);
        signal.addEventListener("abort", () => {
          window.clearTimeout(timer);
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
      const found = await withToken((token) => searchBooks(token, workspaceId, phrase, { signal }));
      return found.results;
    },
    enabled: enabled && phrase.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
}

/**
 * Books to read next, by the authors and subjects of the ones on the list. Only asked for while
 * lookup is on; kept a while, since each load makes several Open Library searches.
 */
export function useBookSuggestions(workspaceId: string, enabled: boolean) {
  const { withToken } = useAuth();
  const query = useQuery({
    queryKey: bookKeys.suggestions(workspaceId),
    queryFn: async ({ signal }): Promise<BookSuggestion[]> => {
      const found = await withToken((token) => getBookSuggestions(token, workspaceId, { signal }));
      return found.suggestions;
    },
    enabled,
    staleTime: 15 * 60_000,
    retry: false,
  });
  return {
    suggestions: queryResource(query, "Couldn’t load suggestions."),
    reload: query.refetch,
    isFetching: query.isFetching,
  };
}

/** A book's cover, or `null` when it has none. Covers rarely change, so they stay cached. */
export function useBookCover(workspaceId: string, book: Book) {
  const { withToken } = useAuth();
  return useQuery({
    queryKey: bookKeys.cover(workspaceId, book.id, String(book.has_cover)),
    queryFn: ({ signal }) =>
      withToken((token) => getBookCover(token, workspaceId, book.id, { signal })),
    enabled: book.has_cover,
    staleTime: Infinity,
  });
}

export function useSearchCover(workspaceId: string, coverId: number | null) {
  const { withToken } = useAuth();
  return useQuery({
    queryKey: bookKeys.searchCover(workspaceId, coverId ?? 0),
    queryFn: ({ signal }) =>
      withToken((token) => getSearchCover(token, workspaceId, coverId ?? 0, { signal })),
    enabled: coverId !== null,
    staleTime: Infinity,
    retry: false,
  });
}

/** Book changes for the workspace. Each updates the cached books to match. */
export function useBookMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const store = (book: Book) => replaceCachedBook(queryClient, workspaceId, book);
  // Search results know which books are added. Mark them stale without refetching the open
  // search, which tracks its own adds.
  const forgetSearches = () =>
    void queryClient.invalidateQueries({
      queryKey: [...bookKeys.all(workspaceId), "search"],
      refetchType: "none",
    });

  const add = useMutation({
    mutationFn: (body: CreateBookRequest) =>
      withToken((token) => addBook(token, workspaceId, body)),
    onSuccess: (book) => {
      store(book);
      forgetSearches();
    },
  });

  const update = useMutation({
    mutationFn: ({ book, changes }: { book: Book; changes: UpdateBookRequest }) =>
      withToken((token) => updateBook(token, workspaceId, book.id, changes)),
    onSuccess: store,
  });

  const moveToTop = useMutation({
    mutationFn: (book: Book) => withToken((token) => moveBookToTop(token, workspaceId, book.id)),
    onSuccess: store,
  });

  const remove = useMutation({
    mutationFn: (book: Book) => withToken((token) => deleteBook(token, workspaceId, book.id)),
    onSuccess: (_result, book) => {
      updateCachedBooks(queryClient, workspaceId, (books) =>
        books.filter((entry) => entry.id !== book.id),
      );
      queryClient.setQueryData<BookHighlights>(bookKeys.highlights(workspaceId), (data) =>
        data ? { highlights: data.highlights.filter((entry) => entry.book_id !== book.id) } : data,
      );
      forgetSearches();
    },
  });

  return { add, update, moveToTop, remove };
}

/** Highlight changes for the workspace, kept in the cached list. */
export function useHighlightMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const change = (update: (highlights: BookHighlight[]) => BookHighlight[]) =>
    queryClient.setQueryData<BookHighlights>(bookKeys.highlights(workspaceId), (data) =>
      data ? { highlights: update(data.highlights) } : data,
    );

  const add = useMutation({
    mutationFn: ({ bookId, body }: { bookId: string; body: CreateBookHighlightRequest }) =>
      withToken((token) => addHighlight(token, workspaceId, bookId, body)),
    onSuccess: (highlight) => change((highlights) => [highlight, ...highlights]),
  });

  const update = useMutation({
    mutationFn: ({ id, changes }: { id: string; changes: UpdateBookHighlightRequest }) =>
      withToken((token) => updateHighlight(token, workspaceId, id, changes)),
    onSuccess: (highlight) =>
      change((highlights) =>
        highlights.map((entry) => (entry.id === highlight.id ? highlight : entry)),
      ),
  });

  const remove = useMutation({
    mutationFn: (highlight: BookHighlight) =>
      withToken((token) => deleteHighlight(token, workspaceId, highlight.id)),
    onSuccess: (_result, highlight) =>
      change((highlights) => highlights.filter((entry) => entry.id !== highlight.id)),
  });

  return { add, update, remove };
}
