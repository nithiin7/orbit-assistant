import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import { getGitStats, getLocalStatus, getProject, listProjects } from "./requests";

/**
 * Cache keys for a workspace's projects. Every key starts with the workspace ID, so one
 * workspace's results can never be served for another. `null` never fetches.
 */
export const projectKeys = {
  all: (workspaceId: string | null) => ["workspaces", workspaceId, "projects"] as const,
  list: (workspaceId: string | null) => [...projectKeys.all(workspaceId), "list"] as const,
  project: (workspaceId: string | null, projectId: string) =>
    [...projectKeys.all(workspaceId), "project", projectId] as const,
  git: (workspaceId: string | null, projectId: string) =>
    [...projectKeys.project(workspaceId, projectId), "git"] as const,
  localStatus: (workspaceId: string | null) =>
    [...projectKeys.all(workspaceId), "local-status"] as const,
};

export function projectsOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: projectKeys.list(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listProjects(token, workspaceId, { signal })),
  });
}

/** One project with its links and milestones. */
export function projectOptions(
  withToken: WithToken,
  workspaceId: string | null,
  projectId: string,
) {
  return queryOptions({
    queryKey: projectKeys.project(workspaceId, projectId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getProject(token, workspaceId, projectId, { signal })),
  });
}

/** A project's git stats, read from its folder. */
export function gitStatsOptions(
  withToken: WithToken,
  workspaceId: string | null,
  projectId: string,
) {
  return queryOptions({
    queryKey: projectKeys.git(workspaceId, projectId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getGitStats(token, workspaceId, projectId, { signal })),
  });
}

/** Whether the server can find projects on its computer. */
export function localStatusOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: projectKeys.localStatus(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => getLocalStatus(token, workspaceId, { signal })),
  });
}
