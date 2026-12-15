"use client";

import type { RecordLinkKind, UniversalSearchQuery } from "@orbit/contracts";
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  linkKeys,
  linkRecords,
  type RecordRef,
  relatedRecordsOptions,
  unlinkRecords,
} from "@/api/links";
import { SEARCH_MIN_LENGTH, searchKeys, universalSearch } from "@/api/search";
import { queryResource } from "@/hooks/query-resource";
import { useDebounced } from "@/hooks/use-universal-search";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

/** The records linked to `record`. */
export function useRelatedRecords(workspaceId: string, record: RecordRef) {
  const { withToken } = useAuth();
  const query = useQuery(relatedRecordsOptions(withToken, workspaceId, record));
  useWorkspaceNotFound(query.error);
  return queryResource(query, "Couldn’t load related records.");
}

type Pair = { record: RecordRef; other: RecordRef };

/** Linking and unlinking records; both refresh every related list in the workspace. */
export function useRecordLinkMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const refresh = () => queryClient.invalidateQueries({ queryKey: linkKeys.all(workspaceId) });

  const link = useMutation({
    mutationFn: ({ record, other }: Pair) =>
      withToken((token) => linkRecords(token, workspaceId, record, other)),
    onSuccess: refresh,
  });

  const unlink = useMutation({
    mutationFn: ({ record, other }: Pair) =>
      withToken((token) => unlinkRecords(token, workspaceId, record, other)),
    onSuccess: refresh,
  });

  return { link, unlink };
}

/**
 * Records of `kinds` matching `text`, found by universal search once typing pauses. Nothing
 * is fetched for text shorter than the search minimum.
 */
export function useLinkSearch(workspaceId: string, text: string, kinds: readonly RecordLinkKind[]) {
  const { withToken } = useAuth();
  const q = useDebounced(text.trim());
  const query: UniversalSearchQuery = {
    q,
    type: [...kinds],
    include_archived: true,
    limit: 20,
  };
  const searchable = q.length >= SEARCH_MIN_LENGTH;
  const result = useQuery({
    queryKey: searchKeys.universal(workspaceId, query),
    queryFn: ({ signal }) =>
      withToken((token) => universalSearch(token, workspaceId, query, { signal })),
    enabled: searchable,
    placeholderData: keepPreviousData,
    staleTime: 30_000,
  });
  return { searchable, query: q, state: queryResource(result, "Couldn’t search.") };
}
