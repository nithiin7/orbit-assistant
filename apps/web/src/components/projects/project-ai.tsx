"use client";

import type {
  AiMilestoneTaskIdea,
  AiMilestoneTasks,
  AiProjectDoc,
  AiProjectDocRequest,
  AiProjectsReview,
  AiProjectStatus,
  ProjectMilestone,
} from "@orbit/contracts";
import { CircleAlert, CircleCheck, Copy, RefreshCw, Sparkles } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { IconChip } from "@/components/ui/icon-chip";
import { Skeleton, SkeletonText } from "@/components/ui/skeleton";
import { Textarea } from "@/components/ui/textarea";
import { processingLabel } from "@/lib/ai";
import { markdownToDocument } from "@/lib/note-content";
import { PROJECT_DOC_TEMPLATES, projectsHref } from "@/lib/projects";
import { cn } from "@/utils/common";
import { formatCalendarDate } from "@/utils/dates";

import { DocReader } from "./doc-reader";

/** The state of a request started from a card or dialog. */
export type AiRequest<T> = {
  status: "idle" | "pending" | "error" | "success";
  data: T | undefined;
  error: Error | null;
  run: () => void;
};

function Provenance({ by }: { by: { provider_name: string; processing: "local" | "cloud" } }) {
  return (
    <p className="text-xs text-muted-foreground">
      By {by.provider_name} ({processingLabel(by.processing)}). Check before you rely on it.
    </p>
  );
}

function AiCard({
  id,
  title,
  request,
  idle,
  action,
  pendingLabel,
  children,
}: {
  id: string;
  title: string;
  request: AiRequest<unknown>;
  /** Shown before anything is asked. */
  idle: string;
  action: string;
  pendingLabel: string;
  /** The result. */
  children: ReactNode;
}) {
  return (
    <section
      aria-labelledby={id}
      className="space-y-3 rounded-2xl border border-brand/20 bg-brand-subtle/30 p-5 shadow-elevation-1"
    >
      <div className="flex items-center justify-between gap-3">
        <h3 id={id} className="flex items-center gap-2.5 font-semibold">
          <IconChip icon={Sparkles} tone="brand" />
          {title}
        </h3>
        {request.status === "success" ? (
          <Button variant="ghost" size="sm" onClick={request.run} aria-label={`${action} again`}>
            <RefreshCw aria-hidden="true" />
          </Button>
        ) : null}
      </div>
      {request.status === "pending" ? (
        <div aria-busy="true" aria-label={pendingLabel} className="space-y-2">
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-4/5 text-sm" />
          <Skeleton className="h-8 rounded-lg" />
        </div>
      ) : request.status === "error" ? (
        <div role="alert" className="space-y-2 text-sm">
          <p>{describeApiError(request.error, "Couldn’t do that. Try again.")}</p>
          <Button variant="outline" size="sm" onClick={request.run}>
            Try again
          </Button>
        </div>
      ) : request.status === "success" ? (
        children
      ) : (
        <>
          <p className="text-sm text-muted-foreground">{idle}</p>
          <Button variant="soft" size="sm" onClick={request.run}>
            <Sparkles aria-hidden="true" />
            {action}
          </Button>
        </>
      )}
    </section>
  );
}

function Points({ points }: { points: readonly { tone: "good" | "attention"; text: string }[] }) {
  if (points.length === 0) return null;
  return (
    <ul className="space-y-1.5">
      {points.map((point) => (
        <li key={point.text} className="flex items-start gap-2 text-sm">
          {point.tone === "good" ? (
            <CircleCheck aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />
          ) : (
            <CircleAlert aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-warning" />
          )}
          <span>
            <span className="sr-only">
              {point.tone === "good" ? "On track: " : "Needs attention: "}
            </span>
            {point.text}
          </span>
        </li>
      ))}
    </ul>
  );
}

/** AI's read of one project: where it stands, what needs attention, and next steps. */
export function ProjectCheckCard({ check }: { check: AiRequest<AiProjectStatus> }) {
  return (
    <AiCard
      id="project-ai-check"
      title="Project check"
      request={check}
      idle="See where the project stands from its milestones and linked tasks, and what to do next."
      action="Check the project"
      pendingLabel="Checking the project"
    >
      {check.data ? (
        <div className="space-y-3">
          <p className="text-sm">{check.data.summary}</p>
          <Points points={check.data.points} />
          {check.data.next_steps.length > 0 ? (
            <div className="space-y-1">
              <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Next steps
              </h4>
              <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                {check.data.next_steps.map((step) => (
                  <li key={step}>{step}</li>
                ))}
              </ol>
            </div>
          ) : null}
          <Provenance by={check.data} />
        </div>
      ) : null}
    </AiCard>
  );
}

/** The past week across active projects, on the projects home. */
export function ProjectsReviewCard({ review }: { review: AiRequest<AiProjectsReview> }) {
  return (
    <AiCard
      id="projects-ai-review"
      title="Weekly review"
      request={review}
      idle="Look back at the week across your active projects: what moved, what’s stuck, and where to focus."
      action="Review my week"
      pendingLabel="Reviewing the week"
    >
      {review.data ? (
        <div className="space-y-3">
          <p className="text-sm">{review.data.summary}</p>
          {review.data.projects.length > 0 ? (
            <ul className="space-y-1.5 text-sm">
              {review.data.projects.map((line) => (
                <li key={line.project_id}>
                  <Link
                    href={projectsHref(line.project_id)}
                    className="rounded font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    {line.name}
                  </Link>
                  <span className="text-muted-foreground">: {line.text}</span>
                </li>
              ))}
            </ul>
          ) : null}
          {review.data.focus.length > 0 ? (
            <div className="space-y-1">
              <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
                Focus next week
              </h4>
              <ol className="list-decimal space-y-0.5 pl-5 text-sm">
                {review.data.focus.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ol>
            </div>
          ) : null}
          <Provenance by={review.data} />
        </div>
      ) : null}
    </AiCard>
  );
}

/** AI's tasks for a milestone, all ticked; the ticked ones are added and linked to the
 * project. */
export function MilestoneTasksDialog({
  milestone,
  suggest,
  onAdd,
  onClose,
}: {
  milestone: ProjectMilestone;
  suggest: AiRequest<AiMilestoneTasks>;
  /** Throws to show the API's message in the dialog. */
  onAdd: (items: AiMilestoneTaskIdea[]) => Promise<void>;
  onClose: () => void;
}) {
  const [skipped, setSkipped] = useState<ReadonlySet<string>>(new Set());
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const ideas = suggest.data?.items ?? [];
  const picked = ideas.filter((idea) => !skipped.has(idea.title));

  function toggle(idea: AiMilestoneTaskIdea, on: boolean) {
    setSkipped((current) => {
      const next = new Set(current);
      if (on) next.delete(idea.title);
      else next.add(idea.title);
      return next;
    });
  }

  async function save(close: () => void) {
    if (picked.length === 0) {
      setError("Choose at least one task to add.");
      return;
    }
    setSaving(true);
    setError(null);
    try {
      await onAdd(picked);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those. Try again."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogShell
      title={`Tasks for ${milestone.title}`}
      description={`Added to Tasks and linked to this project${
        milestone.due_on ? `, due ${formatCalendarDate(milestone.due_on)}` : ""
      }.`}
      busy={saving}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        void save(close);
      }}
      submitLabel={picked.length > 0 ? `Add ${picked.length}` : "Add"}
    >
      {suggest.status === "pending" || suggest.status === "idle" ? (
        <div className="space-y-2">
          <span className="sr-only">Thinking of tasks…</span>
          {[0, 1, 2, 3].map((key) => (
            <Skeleton key={key} className="h-12 rounded-xl" />
          ))}
        </div>
      ) : suggest.status === "error" ? (
        <div role="alert" className="space-y-3 text-sm">
          <p>{describeApiError(suggest.error, "Couldn’t suggest tasks. Try again.")}</p>
          <Button variant="outline" size="sm" onClick={suggest.run}>
            Try again
          </Button>
        </div>
      ) : (
        <>
          <fieldset>
            <legend className="sr-only">Tasks</legend>
            <ol className="max-h-80 divide-y overflow-y-auto rounded-xl border">
              {ideas.map((idea) => (
                <li key={idea.title}>
                  <label className="flex cursor-pointer items-start gap-3 px-3 py-2.5 text-sm hover:bg-accent/50">
                    <Checkbox
                      className="mt-0.5"
                      checked={!skipped.has(idea.title)}
                      onChange={(event) => toggle(idea, event.target.checked)}
                    />
                    <span className="min-w-0 flex-1">
                      <span className="block font-medium">{idea.title}</span>
                      {idea.note ? (
                        <span className="block text-xs text-muted-foreground">{idea.note}</span>
                      ) : null}
                    </span>
                  </label>
                </li>
              ))}
            </ol>
          </fieldset>
          {suggest.data ? <Provenance by={suggest.data} /> : null}
        </>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}

/** Pick a doc template; AI fills it in from the project; it's read, copied, or kept as a
 * project doc. Nothing is saved until then. */
export function DocDraftDialog({
  projectName,
  onDraft,
  onSave,
  onClose,
}: {
  projectName: string;
  onDraft: (body: AiProjectDocRequest) => Promise<AiProjectDoc>;
  /** Saves the doc; throws to show the API's message. */
  onSave: (doc: AiProjectDoc) => Promise<void>;
  onClose: () => void;
}) {
  const id = useId();
  const [templateId, setTemplateId] = useState(PROJECT_DOC_TEMPLATES[0]?.id ?? "");
  const [focus, setFocus] = useState("");
  const [doc, setDoc] = useState<AiProjectDoc | null>(null);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function write() {
    const template = PROJECT_DOC_TEMPLATES.find((entry) => entry.id === templateId);
    if (!template) return;
    setBusy(true);
    setError(null);
    try {
      setDoc(
        await onDraft({
          title: template.title(projectName),
          outline: template.markdown,
          focus: focus.trim(),
        }),
      );
      setCopied(false);
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t draft the doc. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function save(close: () => void) {
    if (!doc) return;
    setBusy(true);
    setError(null);
    try {
      await onSave(doc);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t save the doc. Try again."));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!doc) return;
    await navigator.clipboard.writeText(`# ${doc.title}\n\n${doc.markdown}`);
    setCopied(true);
  }

  return (
    <DialogShell
      title="Draft a doc with AI"
      description="Follows a template, filled in from the project’s milestones and tasks. Gaps are left as TODOs."
      busy={busy}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        if (doc) void save(close);
        else void write();
      }}
      submitLabel={doc ? "Save as doc" : busy ? "Drafting…" : "Draft it"}
      wide
    >
      {doc ? (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-base font-semibold">{doc.title}</h3>
              <p className="text-xs text-muted-foreground">
                By {doc.provider_name} · {processingLabel(doc.processing)}
              </p>
            </div>
            <div className="flex gap-1.5">
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => setDoc(null)}>
                Change
              </Button>
              <Button variant="soft" size="sm" onClick={() => void copy()}>
                <Copy aria-hidden="true" />
                {copied ? "Copied" : "Copy"}
              </Button>
            </div>
          </div>
          <div className="max-h-[45vh] overflow-y-auto rounded-xl border bg-card p-4">
            <DocReader content={markdownToDocument(doc.markdown)} label="Draft" />
          </div>
        </div>
      ) : busy ? (
        <div aria-busy="true" aria-label="Drafting the doc" className="space-y-3">
          <Skeleton className="h-5 w-48" />
          <SkeletonText className="w-full text-sm" />
          <SkeletonText className="w-5/6 text-sm" />
          <SkeletonText className="w-2/3 text-sm" />
        </div>
      ) : (
        <>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Template</legend>
            <div className="grid gap-2 sm:grid-cols-2">
              {PROJECT_DOC_TEMPLATES.map((template) => (
                <label
                  key={template.id}
                  className={cn(
                    "flex cursor-pointer flex-col rounded-xl border px-3 py-2 text-sm transition-colors has-focus-visible:ring-2 has-focus-visible:ring-ring",
                    templateId === template.id
                      ? "border-brand bg-brand-subtle text-brand"
                      : "hover:bg-muted",
                  )}
                >
                  <input
                    type="radio"
                    name={`${id}-template`}
                    value={template.id}
                    checked={templateId === template.id}
                    onChange={() => setTemplateId(template.id)}
                    className="sr-only"
                  />
                  <span className="font-medium">{template.name}</span>
                  <span className="text-xs opacity-75">{template.blurb}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <div className="space-y-1.5">
            <label htmlFor={`${id}-focus`} className="text-sm font-medium">
              Anything to include? <span className="text-muted-foreground">(optional)</span>
            </label>
            <Textarea
              id={`${id}-focus`}
              rows={3}
              maxLength={500}
              value={focus}
              placeholder="Next.js web app and a FastAPI API on SQLite"
              onChange={(event) => setFocus(event.target.value)}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            The project’s name, description, tags, milestones, and linked tasks are sent to your AI
            provider. Its repository address, folder, links, and code stay in Orbit.
          </p>
        </>
      )}
      <FormAlert message={error} />
    </DialogShell>
  );
}
