import type { Metadata } from "next";
import { Suspense } from "react";

import { ProjectPanel } from "@/components/projects/project-view";

export const metadata: Metadata = {
  title: "Project",
  description: "A project’s code, quick links, milestones, and docs.",
};

/** The view lives in the URL (`?view=`), read on the client. */
export default async function ProjectPage(props: PageProps<"/projects/[projectId]">) {
  const { projectId } = await props.params;
  return (
    <Suspense>
      <ProjectPanel projectId={projectId} />
    </Suspense>
  );
}
