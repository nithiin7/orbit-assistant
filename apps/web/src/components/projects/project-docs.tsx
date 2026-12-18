"use client";

import type { Project, RelatedRecord } from "@orbit/contracts";
import {
  BookOpen,
  ExternalLink,
  FileText,
  PencilLine,
  Plus,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { IconChip } from "@/components/ui/icon-chip";
import { Menu } from "@/components/ui/menu";
import { Skeleton } from "@/components/ui/skeleton";
import { useAiReady, useDraftProjectDoc } from "@/hooks/use-ai";
import { useNote } from "@/hooks/use-notes";
import { useCreateProjectDoc, useProjectReadme } from "@/hooks/use-projects";
import { useRelatedRecords } from "@/hooks/use-record-links";
import { markdownToDocument } from "@/lib/note-content";
import { noteHref } from "@/lib/note-links";
import { CODE_HOSTS, PROJECT_DOC_TEMPLATES } from "@/lib/projects";
import { cn } from "@/utils/common";

import { DocReader } from "./doc-reader";
import { DocDraftDialog } from "./project-ai";

const CARD = "space-y-4 rounded-2xl border bg-card p-5 shadow-elevation-1";

/** The project's README and its docs (notes linked to it), read here, written in Notes. */
export function DocsView({ workspaceId, project }: { workspaceId: string; project: Project }) {
  return (
    <div className="grid items-start gap-6 @4xl/project:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
      <ProjectDocs workspaceId={workspaceId} project={project} />
      <ReadmeCard workspaceId={workspaceId} project={project} />
    </div>
  );
}

function ReadmeCard({ workspaceId, project }: { workspaceId: string; project: Project }) {
  const { readme, missing, reload } = useProjectReadme(workspaceId, project.id);
  const [expanded, setExpanded] = useState(false);
  const host = project.remote ? CODE_HOSTS[project.remote.host].label : null;

  let body;
  if (readme.status === "loading") {
    body = (
      <div className="space-y-2">
        <span className="sr-only">Reading the README…</span>
        <Skeleton aria-hidden="true" className="h-5 w-1/2 rounded" />
        <Skeleton aria-hidden="true" className="h-24 rounded-xl" />
      </div>
    );
  } else if (missing) {
    body = (
      <p className="text-sm text-muted-foreground">
        {project.local_path || project.remote
          ? "No README in the project’s folder or repository."
          : "Add the project’s folder, or import it from a code host, to show its README here."}
      </p>
    );
  } else if (readme.status === "error") {
    body = (
      <p role="alert" className="text-sm text-muted-foreground">
        {readme.message}
      </p>
    );
  } else {
    const data = readme.data;
    body = (
      <>
        <p className="text-xs text-muted-foreground">
          {data.source === "folder"
            ? `${data.name} in the project’s folder`
            : `From ${host ?? "the host"}`}
          {data.truncated ? " · only the start of a long file is shown" : ""}
          {data.html_url ? (
            <>
              {" · "}
              <a
                href={data.html_url}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 rounded-sm text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
              >
                Open on {host}
                <ExternalLink aria-hidden="true" className="size-3" />
              </a>
            </>
          ) : null}
        </p>
        <div className={cn("relative", !expanded && "max-h-[36rem] overflow-hidden")}>
          <DocReader content={markdownToDocument(data.content)} label="README" />
          {expanded ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-card"
            />
          )}
        </div>
        <Button variant="ghost" size="sm" onClick={() => setExpanded(!expanded)}>
          {expanded ? "Show less" : "Show all"}
        </Button>
      </>
    );
  }

  return (
    <section aria-labelledby="project-readme" className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h3 id="project-readme" className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={BookOpen} tone="teal" />
          README
        </h3>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          aria-label="Read the README again"
          onClick={() => void reload()}
        >
          <RefreshCw aria-hidden="true" />
        </Button>
      </div>
      {body}
    </section>
  );
}

function ProjectDocs({ workspaceId, project }: { workspaceId: string; project: Project }) {
  const router = useRouter();
  const related = useRelatedRecords(workspaceId, { kind: "project", id: project.id });
  const create = useCreateProjectDoc(workspaceId, project.id);
  const aiReady = useAiReady("projects");
  const draft = useDraftProjectDoc(workspaceId, project.id);
  const [drafting, setDrafting] = useState(false);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function start(templateId: string) {
    const template = PROJECT_DOC_TEMPLATES.find((entry) => entry.id === templateId);
    if (!template) return;
    setError(null);
    try {
      const note = await create.mutateAsync({
        title: template.title(project.name),
        content: markdownToDocument(template.markdown),
      });
      router.push(noteHref(note.id));
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t create that doc. Try again."));
    }
  }

  const docs: RelatedRecord[] =
    related.status === "success" ? related.data.records.filter((r) => r.kind === "note") : [];
  const selected = docs.find((doc) => doc.id === chosen) ?? docs[0] ?? null;

  let body;
  if (related.status === "loading") {
    body = (
      <div aria-hidden="true" className="space-y-2">
        <Skeleton className="h-9 rounded-lg" />
        <Skeleton className="h-9 rounded-lg" />
      </div>
    );
  } else if (related.status === "error") {
    body = (
      <p role="alert" className="text-sm text-muted-foreground">
        {related.message}
      </p>
    );
  } else if (docs.length === 0) {
    body = (
      <p className="text-sm text-muted-foreground">
        No docs yet. Start an architecture doc, a runbook, or a decision record; diagrams written in
        Mermaid are drawn here.
      </p>
    );
  } else {
    body = (
      <>
        <ul aria-label="Docs" className="space-y-1">
          {docs.map((doc) => (
            <li key={doc.id}>
              <button
                type="button"
                aria-current={doc.id === selected?.id ? "true" : undefined}
                onClick={() => setChosen(doc.id)}
                className={cn(
                  "flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring",
                  doc.id === selected?.id
                    ? "bg-brand-subtle font-medium text-brand"
                    : "hover:bg-accent",
                )}
              >
                <FileText aria-hidden="true" className="size-4 shrink-0" />
                <span className="truncate">{doc.title || "Untitled"}</span>
              </button>
            </li>
          ))}
        </ul>
        {selected ? (
          <DocPreview key={selected.id} workspaceId={workspaceId} doc={selected} />
        ) : null}
      </>
    );
  }

  return (
    <section aria-labelledby="project-docs" className={CARD}>
      <div className="flex items-center justify-between gap-3">
        <h3 id="project-docs" className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={FileText} tone="violet" />
          Docs
        </h3>
        <Menu
          align="end"
          variant="soft"
          size="sm"
          items={[
            ...(aiReady
              ? [
                  {
                    id: "ai",
                    label: "Draft with AI",
                    description: "Pick a template; AI fills it in from the project.",
                    icon: Sparkles,
                    onSelect: () => setDrafting(true),
                  },
                ]
              : []),
            ...PROJECT_DOC_TEMPLATES.map((template) => ({
              id: template.id,
              disabled: create.isPending,
              label: template.name,
              description: template.blurb,
              icon: template.icon,
              onSelect: () => void start(template.id),
            })),
          ]}
        >
          <Plus aria-hidden="true" />
          New doc
        </Menu>
      </div>
      <FormAlert message={error} />
      {body}
      {drafting ? (
        <DocDraftDialog
          projectName={project.name}
          onDraft={(request) => draft.mutateAsync(request)}
          onSave={async (doc) => {
            const note = await create.mutateAsync({
              title: doc.title,
              content: markdownToDocument(doc.markdown),
            });
            router.push(noteHref(note.id));
          }}
          onClose={() => setDrafting(false)}
        />
      ) : null}
    </section>
  );
}

function DocPreview({ workspaceId, doc }: { workspaceId: string; doc: RelatedRecord }) {
  const { state } = useNote(workspaceId, doc.id);
  return (
    <article aria-label={doc.title || "Untitled"} className="space-y-3 border-t pt-4">
      <div className="flex items-center justify-between gap-3">
        <h4 className="truncate font-medium">{doc.title || "Untitled"}</h4>
        <Link
          href={noteHref(doc.id)}
          className="inline-flex shrink-0 items-center gap-1 rounded-sm text-sm text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
        >
          <PencilLine aria-hidden="true" className="size-3.5" />
          Edit in Notes
        </Link>
      </div>
      {state.status === "loading" ? (
        <Skeleton aria-hidden="true" className="h-32 rounded-xl" />
      ) : state.status === "error" ? (
        <p role="alert" className="text-sm text-muted-foreground">
          {state.message}
        </p>
      ) : (
        <DocReader content={state.data.content} label={doc.title || "Doc"} />
      )}
    </article>
  );
}
