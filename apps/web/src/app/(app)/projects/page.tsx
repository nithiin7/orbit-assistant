import type { Metadata } from "next";
import { Suspense } from "react";

import { ProjectsPanel } from "@/components/projects/projects-view";

export const metadata: Metadata = {
  title: "Projects",
  description: "Everything you’re building, with its code, links, and progress in one place.",
};

/** The header lives in the panel, whose action opens the page's dialog; the view is `?view=`. */
export default function ProjectsPage() {
  return (
    <Suspense>
      <ProjectsPanel />
    </Suspense>
  );
}
