"use client";

import type {
  CreateProjectLinkRequest,
  CreateProjectMilestoneRequest,
  CreateProjectRequest,
  Project,
  UpdateProjectLinkRequest,
  UpdateProjectMilestoneRequest,
  UpdateProjectRequest,
} from "@orbit/contracts";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";

import {
  addProjectLink,
  addProjectMilestone,
  createProject,
  deleteProject,
  deleteProjectLink,
  deleteProjectMilestone,
  gitStatsOptions,
  importLocalFolders,
  localStatusOptions,
  projectKeys,
  projectOptions,
  projectsOptions,
  scanLocalFolder,
  updateProject,
  updateProjectLink,
  updateProjectMilestone,
} from "@/api/projects";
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
