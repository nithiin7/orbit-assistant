"use client";

import type { RecordLinkKind } from "@orbit/contracts";
import { Link2, X } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";
import { createPortal } from "react-dom";

import { describeApiError } from "@/api/client";
import { ENTITY_ICONS } from "@/components/search/search-result";
import { Button } from "@/components/ui/button";
import { useRecordLinkMutations, useRelatedRecords } from "@/hooks/use-record-links";
import {
  groupRelated,
  LINK_KIND_LABELS,
  linkableKinds,
  relatedFacts,
  relatedHref,
  relatedTitle,
  SUBJECT_KINDS,
} from "@/lib/links";
import { cn } from "@/utils/common";

import { LinkPickerDialog } from "./link-picker-dialog";

type RelatedRecordsProps = {
  workspaceId: string;
  kind: RecordLinkKind;
  recordId: string;
  /** Shown above the list; headings follow the host's own sections. */
  heading?: string;
  readOnly?: boolean;
};

const EMPTY_HINTS: Record<RecordLinkKind, string> = {
  person: "Link tasks, notes, or documents about this person.",
  place: "Link tasks, notes, or documents for this place.",
  savings_goal: "Link tasks, notes, or documents for this goal.",
  trip: "Link tasks, notes, or documents for this trip, such as tickets or a visa.",
  project: "Link tasks, notes, or documents for this project, such as docs and diagrams.",
  task: "Link this task to a person, place, savings goal, trip, or project.",
  note: "Link this note to a person, place, savings goal, trip, or project.",
  document: "Link this document to a person, place, savings goal, trip, or project.",
};

/**
 * Records related to this one across modules: tasks, notes, and documents for a person, place,
 * savings goal, trip, or project, or the people, places, goals, trips, and projects a task, note, or document is about. A link
 * shows on both records; unlinking removes it from both. Nothing is copied.
 */
export function RelatedRecords({
  workspaceId,
  kind,
  recordId,
  heading = "Related",
  readOnly = false,
}: RelatedRecordsProps) {
  const record = { kind, id: recordId };
  const state = useRelatedRecords(workspaceId, record);
  const mutations = useRecordLinkMutations(workspaceId);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const headingId = useId();
  const records = state.status === "success" ? state.data.records : [];
  const groups = groupRelated(records);
  // A person's list names its groups; a task's list of people, places, and goals is short.
  const showGroupLabels = (SUBJECT_KINDS as readonly RecordLinkKind[]).includes(kind);

  return (
    <section aria-labelledby={headingId} className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <h3 id={headingId} className="text-sm font-medium">
          {heading}
        </h3>
        {!readOnly ? (
          <Button variant="ghost" size="sm" onClick={() => setPicking(true)}>
            <Link2 aria-hidden="true" />
            Link
          </Button>
        ) : null}
      </div>
      {state.status === "loading" ? (
        <p className="text-xs text-muted-foreground">Loading related records…</p>
      ) : state.status === "error" ? (
        <p role="alert" className="text-xs text-destructive">
          {state.message}
        </p>
      ) : records.length === 0 ? (
        <p className="text-xs text-muted-foreground">{EMPTY_HINTS[kind]}</p>
      ) : (
        <div className="space-y-2">
          {groups.map((group) => (
            <div key={group.kind} className="space-y-1">
              {showGroupLabels ? (
                <p className="text-xs font-medium text-muted-foreground">
                  {LINK_KIND_LABELS[group.kind].many}
                </p>
              ) : null}
              <ul className="divide-y rounded-lg border">
                {group.records.map((related) => {
                  const Icon = ENTITY_ICONS[related.kind];
                  const title = relatedTitle(related);
                  const facts = relatedFacts(related);
                  return (
                    <li
                      key={`${related.kind}:${related.id}`}
                      className="flex items-center gap-2 px-2 py-1.5 text-sm"
                    >
                      <span
                        aria-hidden="true"
                        className="flex size-7 shrink-0 items-center justify-center rounded-md bg-muted text-muted-foreground"
                      >
                        <Icon className="size-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <Link
                          href={relatedHref(related)}
                          className={cn(
                            "block truncate rounded-sm font-medium outline-none hover:text-brand focus-visible:ring-2 focus-visible:ring-ring",
                            !related.active && "text-muted-foreground",
                          )}
                        >
                          {title}
                        </Link>
                        {facts.length > 0 ? (
                          <span className="block truncate text-xs text-muted-foreground">
                            {facts.join(" · ")}
                          </span>
                        ) : null}
                      </span>
                      {!readOnly ? (
                        <Button
                          variant="ghost"
                          size="icon"
                          className="size-7"
                          aria-label={`Unlink “${title}”`}
                          onClick={() => {
                            setError(null);
                            mutations.unlink
                              .mutateAsync({
                                record,
                                other: { kind: related.kind, id: related.id },
                              })
                              .catch((reason: unknown) =>
                                setError(describeApiError(reason, "Couldn’t unlink it.")),
                              );
                          }}
                        >
                          <X aria-hidden="true" />
                        </Button>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </div>
      )}
      {error ? (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      ) : null}
      {/* In a portal: hosts such as the task dialog are forms, and forms can't nest. */}
      {picking
        ? createPortal(
            <LinkPickerDialog
              workspaceId={workspaceId}
              kinds={linkableKinds(kind)}
              linked={new Set(records.map((related) => `${related.kind}:${related.id}`))}
              onClose={() => setPicking(false)}
              onPick={(other) => mutations.link.mutateAsync({ record, other })}
            />,
            window.document.body,
          )
        : null}
    </section>
  );
}
