import type {
  CloneProjectRequest,
  CodeHost,
  CodeHostAccount,
  CodeHostAccounts,
  CodeHostRepositories,
  ConnectCodeHostRequest,
  CreateCodeHostRepositoryRequest,
  CreateProjectLinkRequest,
  CreateProjectMilestoneRequest,
  CreateProjectRequest,
  ImportCodeHostRepositoriesRequest,
  ImportLocalProjectsRequest,
  LocalProjectsStatus,
  LocalRepositories,
  Project,
  ProjectGitStats,
  ProjectReadme,
  Projects,
  UpdateProjectLinkRequest,
  UpdateProjectMilestoneRequest,
  UpdateProjectRequest,
} from "@orbit/contracts";

import { request, type Signal, workspacePath } from "../client";

function projectsPath(workspaceId: string, suffix = ""): string {
  return workspacePath(workspaceId, `/projects${suffix}`);
}

function projectPath(workspaceId: string, projectId: string, suffix = ""): string {
  return projectsPath(workspaceId, `/${encodeURIComponent(projectId)}${suffix}`);
}

/** Every project with its links and milestones: favourites first, then by name. */
export function listProjects(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<Projects> {
  return request<Projects>(projectsPath(workspaceId), { token, signal });
}

export function getProject(
  token: string,
  workspaceId: string,
  projectId: string,
  { signal }: Signal = {},
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId), { token, signal });
}

export function createProject(
  token: string,
  workspaceId: string,
  body: CreateProjectRequest,
): Promise<Project> {
  return request<Project>(projectsPath(workspaceId), { method: "POST", body, token });
}

export function updateProject(
  token: string,
  workspaceId: string,
  projectId: string,
  body: UpdateProjectRequest,
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId), {
    method: "PATCH",
    body,
    token,
  });
}

export function deleteProject(token: string, workspaceId: string, projectId: string) {
  return request<void>(projectPath(workspaceId, projectId), { method: "DELETE", token });
}

export function addProjectLink(
  token: string,
  workspaceId: string,
  projectId: string,
  body: CreateProjectLinkRequest,
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId, "/links"), {
    method: "POST",
    body,
    token,
  });
}

export function updateProjectLink(
  token: string,
  workspaceId: string,
  projectId: string,
  linkId: string,
  body: UpdateProjectLinkRequest,
): Promise<Project> {
  return request<Project>(
    projectPath(workspaceId, projectId, `/links/${encodeURIComponent(linkId)}`),
    { method: "PATCH", body, token },
  );
}

export function deleteProjectLink(
  token: string,
  workspaceId: string,
  projectId: string,
  linkId: string,
): Promise<Project> {
  return request<Project>(
    projectPath(workspaceId, projectId, `/links/${encodeURIComponent(linkId)}`),
    { method: "DELETE", token },
  );
}

export function addProjectMilestone(
  token: string,
  workspaceId: string,
  projectId: string,
  body: CreateProjectMilestoneRequest,
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId, "/milestones"), {
    method: "POST",
    body,
    token,
  });
}

export function updateProjectMilestone(
  token: string,
  workspaceId: string,
  projectId: string,
  milestoneId: string,
  body: UpdateProjectMilestoneRequest,
): Promise<Project> {
  return request<Project>(
    projectPath(workspaceId, projectId, `/milestones/${encodeURIComponent(milestoneId)}`),
    { method: "PATCH", body, token },
  );
}

export function deleteProjectMilestone(
  token: string,
  workspaceId: string,
  projectId: string,
  milestoneId: string,
): Promise<Project> {
  return request<Project>(
    projectPath(workspaceId, projectId, `/milestones/${encodeURIComponent(milestoneId)}`),
    { method: "DELETE", token },
  );
}

// Repositories on the API's computer

/** Whether projects can be found on the server's computer, and in which folders. */
export function getLocalStatus(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<LocalProjectsStatus> {
  return request<LocalProjectsStatus>(projectsPath(workspaceId, "/local/status"), {
    token,
    signal,
  });
}

/** Git repositories in a folder, each with the project already using it. Saves nothing. */
export function scanLocalFolder(
  token: string,
  workspaceId: string,
  folder: string,
): Promise<LocalRepositories> {
  return request<LocalRepositories>(projectsPath(workspaceId, "/local/scan"), {
    method: "POST",
    body: { folder },
    token,
  });
}

/** One project per folder; the response lists only the projects added. */
export function importLocalFolders(
  token: string,
  workspaceId: string,
  body: ImportLocalProjectsRequest,
): Promise<Projects> {
  return request<Projects>(projectsPath(workspaceId, "/local/import"), {
    method: "POST",
    body,
    token,
  });
}

/** Read from the project's folder now; nothing is stored. */
export function getGitStats(
  token: string,
  workspaceId: string,
  projectId: string,
  { signal }: Signal = {},
): Promise<ProjectGitStats> {
  return request<ProjectGitStats>(projectPath(workspaceId, projectId, "/git"), {
    token,
    signal,
  });
}

// Code hosts (GitHub, Bitbucket, Hugging Face)

function hostPath(workspaceId: string, host: CodeHost, suffix = ""): string {
  return projectsPath(workspaceId, `/hosts/${encodeURIComponent(host)}${suffix}`);
}

/** The connected code host accounts. Tokens are never returned. */
export function listCodeHosts(
  token: string,
  workspaceId: string,
  { signal }: Signal = {},
): Promise<CodeHostAccounts> {
  return request<CodeHostAccounts>(projectsPath(workspaceId, "/hosts"), { token, signal });
}

/** Check a read-only token with the host and store it, replacing any earlier one. */
export function connectCodeHost(
  token: string,
  workspaceId: string,
  host: CodeHost,
  body: ConnectCodeHostRequest,
): Promise<CodeHostAccount> {
  return request<CodeHostAccount>(hostPath(workspaceId, host), { method: "PUT", body, token });
}

/** Forget the token; imported projects stay. */
export function disconnectCodeHost(token: string, workspaceId: string, host: CodeHost) {
  return request<void>(hostPath(workspaceId, host), { method: "DELETE", token });
}

/** The repositories the account can read, each with the project already imported from it. */
export function listCodeHostRepositories(
  token: string,
  workspaceId: string,
  host: CodeHost,
  { signal }: Signal = {},
): Promise<CodeHostRepositories> {
  return request<CodeHostRepositories>(hostPath(workspaceId, host, "/repositories"), {
    token,
    signal,
  });
}

/** One project per repository; the response lists only the projects added. */
export function importCodeHostRepositories(
  token: string,
  workspaceId: string,
  host: CodeHost,
  body: ImportCodeHostRepositoriesRequest,
): Promise<Projects> {
  return request<Projects>(hostPath(workspaceId, host, "/import"), {
    method: "POST",
    body,
    token,
  });
}

/** Read the project's numbers from its host again; a failure is recorded on the project. */
export function syncProjectRemote(
  token: string,
  workspaceId: string,
  projectId: string,
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId, "/remote/sync"), {
    method: "POST",
    token,
  });
}

/** The project's README, from its folder or its code host; nothing is stored. */
export function getProjectReadme(
  token: string,
  workspaceId: string,
  projectId: string,
  { signal }: Signal = {},
): Promise<ProjectReadme> {
  return request<ProjectReadme>(projectPath(workspaceId, projectId, "/readme"), {
    token,
    signal,
  });
}

/** Create an empty repository on the host; returns the project added for it, or linked to it. */
export function createCodeHostRepository(
  token: string,
  workspaceId: string,
  host: CodeHost,
  body: CreateCodeHostRepositoryRequest,
): Promise<Project> {
  return request<Project>(hostPath(workspaceId, host, "/create"), {
    method: "POST",
    body,
    token,
  });
}

/** `git clone` the project's repository into a new folder on the API's computer. */
export function cloneProject(
  token: string,
  workspaceId: string,
  projectId: string,
  body: CloneProjectRequest,
): Promise<Project> {
  return request<Project>(projectPath(workspaceId, projectId, "/clone"), {
    method: "POST",
    body,
    token,
  });
}
