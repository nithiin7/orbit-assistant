import type { CodeHost } from "@orbit/contracts";
import { queryOptions, skipToken } from "@tanstack/react-query";

import type { WithToken } from "../client";
import {
  getGitStats,
  getLocalStatus,
  getProject,
  getProjectReadme,
  listCodeHostRepositories,
  listCodeHosts,
  listProjects,
} from "./requests";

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
  // Outside `projects`, so other changes don't refetch them (each listing asks the host).
  hosts: (workspaceId: string | null) => ["workspaces", workspaceId, "project-hosts"] as const,
  // Outside `projects` too: reading one may ask a code host.
  readme: (workspaceId: string | null, projectId: string) =>
    ["workspaces", workspaceId, "project-readmes", projectId] as const,
  hostRepositories: (workspaceId: string | null, host: CodeHost) =>
    [...projectKeys.hosts(workspaceId), host, "repositories"] as const,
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

/** The connected code host accounts. */
export function codeHostsOptions(withToken: WithToken, workspaceId: string | null) {
  return queryOptions({
    queryKey: projectKeys.hosts(workspaceId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) => withToken((token) => listCodeHosts(token, workspaceId, { signal })),
  });
}

/** The repositories a connected account can read; asks the host each time it's fetched. */
export function codeHostRepositoriesOptions(
  withToken: WithToken,
  workspaceId: string | null,
  host: CodeHost,
) {
  return queryOptions({
    queryKey: projectKeys.hostRepositories(workspaceId, host),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => listCodeHostRepositories(token, workspaceId, host, { signal })),
  });
}

/** The project's README, read from its folder or code host. */
export function readmeOptions(withToken: WithToken, workspaceId: string | null, projectId: string) {
  return queryOptions({
    queryKey: projectKeys.readme(workspaceId, projectId),
    queryFn:
      workspaceId === null
        ? skipToken
        : ({ signal }) =>
            withToken((token) => getProjectReadme(token, workspaceId, projectId, { signal })),
  });
}
