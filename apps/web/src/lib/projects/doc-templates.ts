/**
 * Starting points for a project's docs. Using one creates a note with the template's title and
 * Markdown body, linked to the project.
 */

import { FileText, type LucideIcon, Network, Scale, Siren } from "lucide-react";

export type ProjectDocTemplate = {
  id: string;
  name: string;
  blurb: string;
  icon: LucideIcon;
  /** The new note's title, for a project named `project`. */
  title: (project: string) => string;
  /** The note's body, as Markdown. */
  markdown: string;
};

export const PROJECT_DOC_TEMPLATES: readonly ProjectDocTemplate[] = [
  {
    id: "architecture",
    name: "Architecture",
    blurb: "The parts, how they talk, and a diagram.",
    icon: Network,
    title: (project) => `${project}: architecture`,
    markdown: [
      "## Overview",
      "",
      "What the project does and who uses it.",
      "",
      "## Diagram",
      "",
      "```mermaid",
      "flowchart LR",
      "  user([User]) --> web[Web app]",
      "  web --> api[API]",
      "  api --> db[(Database)]",
      "```",
      "",
      "## Components",
      "",
      "| Part | Responsibility | Lives in |",
      "| --- | --- | --- |",
      "| Web app |  |  |",
      "| API |  |  |",
      "",
      "## Data",
      "",
      "- ",
      "",
      "## Deployment",
      "",
      "- ",
    ].join("\n"),
  },
  {
    id: "runbook",
    name: "Runbook",
    blurb: "How to run, deploy, and fix it.",
    icon: Siren,
    title: (project) => `${project}: runbook`,
    markdown: [
      "## Run locally",
      "",
      "```bash",
      "",
      "```",
      "",
      "## Deploy",
      "",
      "1. ",
      "",
      "## Where to look",
      "",
      "- Logs: ",
      "- Dashboards: ",
      "",
      "## When something breaks",
      "",
      "### Symptom",
      "",
      "- Check: ",
      "- Fix: ",
    ].join("\n"),
  },
  {
    id: "decision",
    name: "Decision record",
    blurb: "One decision, the options, and why.",
    icon: Scale,
    title: (project) => `${project}: decision`,
    markdown: [
      "**Status:** proposed",
      "",
      "## Context",
      "",
      "What problem needs a decision, and what constrains it.",
      "",
      "## Options",
      "",
      "1. ",
      "2. ",
      "",
      "## Decision",
      "",
      "",
      "## Consequences",
      "",
      "- ",
    ].join("\n"),
  },
  {
    id: "blank",
    name: "Blank doc",
    blurb: "Start from an empty page.",
    icon: FileText,
    title: (project) => `${project}: notes`,
    markdown: "",
  },
];
