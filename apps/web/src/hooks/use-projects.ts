"use client";

import type {
  CloneProjectRequest,
  CodeHost,
  ConnectCodeHostRequest,
  CreateCodeHostRepositoryRequest,
  CreateProjectLinkRequest,
  CreateProjectMilestoneRequest,
  CreateProjectRequest,
  NoteContent,
  Project,
  RemoteKind,
  UpdateProjectLinkRequest,
  UpdateProjectMilestoneRequest,
  UpdateProjectRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import { ApiError } from "@/api/client";
import { linkKeys, linkRecords } from "@/api/links";
import { createNote } from "@/api/notes";
import {
  addProjectLink,
  addProjectMilestone,
  cloneProject,
  codeHostRepositoriesOptions,
  codeHostsOptions,
  connectCodeHost,
  createCodeHostRepository,
  createProject,
  deleteProject,
  deleteProjectLink,
  deleteProjectMilestone,
  disconnectCodeHost,
  gitStatsOptions,
  importCodeHostRepositories,
  importLocalFolders,
  localStatusOptions,
  projectKeys,
  projectOptions,
  projectsOptions,
  readmeOptions,
  scanLocalFolder,
  syncProjectRemote,
  updateProject,
  updateProjectLink,
  updateProjectMilestone,
} from "@/api/projects";
import { createTask, taskKeys } from "@/api/tasks";
import { queryResource } from "@/hooks/query-resource";
import { useWorkspaceNotFound } from "@/hooks/use-workspace-not-found";
import { useAuth } from "@/providers/auth";

const selectProjects = (data: { projects: Project[] }) => data.projects;

/** The workspace's projects, favourites first. */
export function useProjects(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery({ ...projectsOptions(withToken, workspaceId), select: selectProjects });
  useWorkspaceNotFound(query.error);
  return {
    projects: queryResource(query, "Couldn’t load your projects."),
    reload: query.refetch,
  };
}

/** One project with its links and milestones. */
export function useProject(workspaceId: string, projectId: string) {
  const { withToken } = useAuth();
  const query = useQuery(projectOptions(withToken, workspaceId, projectId));
  useWorkspaceNotFound(query.error);
  return {
    project: queryResource(query, "Couldn’t load this project."),
    reload: query.refetch,
  };
}

/**
 * Adding, changing, and removing projects, their links, and their milestones. Every change
 * returns the whole project, which goes straight into its cache entry; the list is refreshed
 * behind it.
 */
export function useProjectMutations(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const storeProject = (project: Project) => {
    queryClient.setQueryData(projectKeys.project(workspaceId, project.id), project);
    void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
  };

  const add = useMutation({
    mutationFn: (body: CreateProjectRequest) =>
      withToken((token) => createProject(token, workspaceId, body)),
    onSuccess: storeProject,
  });
  const update = useMutation({
    mutationFn: ({ projectId, changes }: { projectId: string; changes: UpdateProjectRequest }) =>
      withToken((token) => updateProject(token, workspaceId, projectId, changes)),
    onSuccess: storeProject,
  });
  const remove = useMutation({
    mutationFn: (projectId: string) =>
      withToken((token) => deleteProject(token, workspaceId, projectId)),
    onSuccess: (_result, projectId) => {
      queryClient.removeQueries({ queryKey: projectKeys.project(workspaceId, projectId) });
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
    },
  });

  const addLink = useMutation({
    mutationFn: ({ projectId, body }: { projectId: string; body: CreateProjectLinkRequest }) =>
      withToken((token) => addProjectLink(token, workspaceId, projectId, body)),
    onSuccess: storeProject,
  });
  const updateLink = useMutation({
    mutationFn: ({
      projectId,
      linkId,
      changes,
    }: {
      projectId: string;
      linkId: string;
      changes: UpdateProjectLinkRequest;
    }) => withToken((token) => updateProjectLink(token, workspaceId, projectId, linkId, changes)),
    onSuccess: storeProject,
  });
  const removeLink = useMutation({
    mutationFn: ({ projectId, linkId }: { projectId: string; linkId: string }) =>
      withToken((token) => deleteProjectLink(token, workspaceId, projectId, linkId)),
    onSuccess: storeProject,
  });

  const addMilestone = useMutation({
    mutationFn: ({ projectId, body }: { projectId: string; body: CreateProjectMilestoneRequest }) =>
      withToken((token) => addProjectMilestone(token, workspaceId, projectId, body)),
    onSuccess: storeProject,
  });
  const updateMilestone = useMutation({
    mutationFn: ({
      projectId,
      milestoneId,
      changes,
    }: {
      projectId: string;
      milestoneId: string;
      changes: UpdateProjectMilestoneRequest;
    }) =>
      withToken((token) =>
        updateProjectMilestone(token, workspaceId, projectId, milestoneId, changes),
      ),
    onSuccess: storeProject,
  });
  const removeMilestone = useMutation({
    mutationFn: ({ projectId, milestoneId }: { projectId: string; milestoneId: string }) =>
      withToken((token) => deleteProjectMilestone(token, workspaceId, projectId, milestoneId)),
    onSuccess: storeProject,
  });

  return {
    add,
    update,
    remove,
    addLink,
    updateLink,
    removeLink,
    addMilestone,
    updateMilestone,
    removeMilestone,
  };
}

/** A project's git stats, read from its folder; only fetched when it has one. */
export function useGitStats(workspaceId: string, projectId: string, enabled: boolean) {
  const { withToken } = useAuth();
  const query = useQuery({ ...gitStatsOptions(withToken, workspaceId, projectId), enabled });
  return { stats: queryResource(query, "Couldn’t read this repository."), reload: query.refetch };
}

/** Whether projects can be found on the server's computer, and in which folders. */
export function useLocalStatus(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery(localStatusOptions(withToken, workspaceId));
  return { status: queryResource(query, "Couldn’t check this computer’s folders.") };
}

/** Finding git repositories in a folder, and adding projects for them. */
export function useLocalImport(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const scan = useMutation({
    mutationFn: (folder: string) =>
      withToken((token) => scanLocalFolder(token, workspaceId, folder)),
  });
  const importFolders = useMutation({
    mutationFn: (folders: string[]) =>
      withToken((token) => importLocalFolders(token, workspaceId, { folders })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
    },
  });
  return { scan, importFolders };
}

/** The connected code host accounts. */
export function useCodeHosts(workspaceId: string) {
  const { withToken } = useAuth();
  const query = useQuery(codeHostsOptions(withToken, workspaceId));
  return { accounts: queryResource(query, "Couldn’t load the connected accounts.") };
}

/** The repositories a connected account can read; only fetched once it's connected. */
export function useCodeHostRepositories(workspaceId: string, host: CodeHost, enabled: boolean) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...codeHostRepositoriesOptions(withToken, workspaceId, host),
    enabled,
    // Each fetch asks the host; the dialog's own changes refresh it.
    staleTime: 5 * 60_000,
  });
  return { repositories: queryResource(query, "Couldn’t list the repositories.") };
}

/** Connecting and disconnecting a code host, and importing its repositories. */
export function useCodeHostMutations(workspaceId: string, host: CodeHost) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  const refreshHosts = () =>
    queryClient.invalidateQueries({ queryKey: projectKeys.hosts(workspaceId) });

  const connect = useMutation({
    mutationFn: (body: ConnectCodeHostRequest) =>
      withToken((token) => connectCodeHost(token, workspaceId, host, body)),
    onSuccess: () => void refreshHosts(),
  });
  const disconnect = useMutation({
    mutationFn: () => withToken((token) => disconnectCodeHost(token, workspaceId, host)),
    onSuccess: () => {
      queryClient.removeQueries({ queryKey: projectKeys.hostRepositories(workspaceId, host) });
      void refreshHosts();
    },
  });
  const importRepositories = useMutation({
    mutationFn: (repositories: { kind: RemoteKind; full_name: string }[]) =>
      withToken((token) => importCodeHostRepositories(token, workspaceId, host, { repositories })),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
      void queryClient.invalidateQueries({
        queryKey: projectKeys.hostRepositories(workspaceId, host),
      });
    },
  });
  return { connect, disconnect, importRepositories };
}

/** Refreshing a project's numbers from its code host. */
export function useSyncRemote(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (projectId: string) =>
      withToken((token) => syncProjectRemote(token, workspaceId, projectId)),
    onSuccess: (project: Project) => {
      queryClient.setQueryData(projectKeys.project(workspaceId, project.id), project);
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
    },
  });
}

/** The project's README; `missing` when neither its folder nor its host has one. */
export function useProjectReadme(workspaceId: string, projectId: string) {
  const { withToken } = useAuth();
  const query = useQuery({
    ...readmeOptions(withToken, workspaceId, projectId),
    staleTime: 5 * 60_000,
    // A missing README is an answer, not a failure worth retrying.
    retry: false,
  });
  const missing = query.error instanceof ApiError && query.error.status === 404;
  return {
    readme: queryResource(query, "Couldn’t read the README."),
    missing,
    reload: query.refetch,
  };
}

/** A new note linked to the project, such as an architecture doc from a template. */
export function useCreateProjectDoc(workspaceId: string, projectId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { title: string; content: NoteContent }) =>
      withToken(async (token) => {
        const note = await createNote(token, workspaceId, { ...body, note_type: "note" });
        await linkRecords(
          token,
          workspaceId,
          { kind: "project", id: projectId },
          { kind: "note", id: note.id },
        );
        return note;
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: linkKeys.all(workspaceId) });
    },
  });
}

/** New tasks, each linked to the project so they count towards its progress. */
export function useAddProjectTasks(workspaceId: string, projectId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (
      tasks: readonly { title: string; description: string; dueDate: string | null }[],
    ) =>
      withToken(async (token) => {
        for (const task of tasks) {
          const created = await createTask(token, workspaceId, {
            title: task.title,
            description: task.description,
            priority: "none",
            due_date: task.dueDate,
          });
          await linkRecords(
            token,
            workspaceId,
            { kind: "project", id: projectId },
            { kind: "task", id: created.id },
          );
        }
      }),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: linkKeys.all(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: projectKeys.all(workspaceId) });
    },
  });
}

/** Creating a repository on a code host, as a new project or for an existing one. */
export function useCreateRepository(workspaceId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ host, body }: { host: CodeHost; body: CreateCodeHostRepositoryRequest }) =>
      withToken((token) => createCodeHostRepository(token, workspaceId, host, body)),
    onSuccess: (project: Project) => {
      queryClient.setQueryData(projectKeys.project(workspaceId, project.id), project);
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
      void queryClient.invalidateQueries({ queryKey: projectKeys.hosts(workspaceId) });
    },
  });
}

/** Cloning a project's repository to the API's computer. */
export function useCloneProject(workspaceId: string, projectId: string) {
  const { withToken } = useAuth();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: CloneProjectRequest) =>
      withToken((token) => cloneProject(token, workspaceId, projectId, body)),
    onSuccess: (project: Project) => {
      queryClient.setQueryData(projectKeys.project(workspaceId, project.id), project);
      void queryClient.invalidateQueries({ queryKey: projectKeys.list(workspaceId) });
    },
  });
}
