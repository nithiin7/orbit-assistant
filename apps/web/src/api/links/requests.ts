import type { RecordLinkKind, RelatedRecords } from "@orbit/contracts";

import { request, type Signal, workspacePath } from "../client";

/** A record named by its kind and ID, such as a person or a task. */
export type RecordRef = { kind: RecordLinkKind; id: string };

function recordPath(workspaceId: string, { kind, id }: RecordRef): string {
  return workspacePath(workspaceId, `/links/${kind}/${encodeURIComponent(id)}`);
}

function pairPath(workspaceId: string, record: RecordRef, other: RecordRef): string {
  return `${recordPath(workspaceId, record)}/${other.kind}/${encodeURIComponent(other.id)}`;
}

/** The records linked to `record`: people, places, and goals first, then tasks, notes, documents. */
export function listRelatedRecords(
  token: string,
  workspaceId: string,
  record: RecordRef,
  { signal }: Signal = {},
): Promise<RelatedRecords> {
  return request<RelatedRecords>(recordPath(workspaceId, record), { token, signal });
}

/** Link two records. Linking a linked pair changes nothing. */
export function linkRecords(
  token: string,
  workspaceId: string,
  record: RecordRef,
  other: RecordRef,
): Promise<void> {
  return request<void>(pairPath(workspaceId, record, other), { method: "PUT", token });
}

/** Remove the link between two records, if there is one. */
export function unlinkRecords(
  token: string,
  workspaceId: string,
  record: RecordRef,
  other: RecordRef,
): Promise<void> {
  return request<void>(pairPath(workspaceId, record, other), { method: "DELETE", token });
}
