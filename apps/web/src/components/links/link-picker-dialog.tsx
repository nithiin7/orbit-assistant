"use client";

import type { RecordLinkKind } from "@orbit/contracts";
import { useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert } from "@/components/form-field";
import { ENTITY_ICONS } from "@/components/search/search-result";
import { Input } from "@/components/ui/input";
import { useLinkSearch } from "@/hooks/use-record-links";
import { isLinkKind, LINK_KIND_LABELS } from "@/lib/links";
import { describeHit, hitTitle } from "@/lib/search";

/** "people, places, or savings goals" */
function kindList(kinds: readonly RecordLinkKind[]): string {
  const names = kinds.map((kind) => LINK_KIND_LABELS[kind].many.toLowerCase());
  return names.length > 1 ? `${names.slice(0, -1).join(", ")}, or ${names.at(-1)}` : names.join("");
}

/**
 * Find records of `kinds` with universal search and link them, one tap each. Already linked
 * records are marked and can't be picked again.
 */
export function LinkPickerDialog({
  workspaceId,
  kinds,
  linked,
  onPick,
  onClose,
}: {
  workspaceId: string;
  kinds: readonly RecordLinkKind[];
  /** `kind:id` of records already linked. */
  linked: ReadonlySet<string>;
  onPick: (record: { kind: RecordLinkKind; id: string }) => Promise<unknown>;
  onClose: () => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const searchId = useId();
  const search = useLinkSearch(workspaceId, text, kinds);
  const what = kindList(kinds);
  const hits =
    search.state.status === "success"
      ? search.state.data.hits.flatMap((hit) => {
          const kind = hit.entity_type;
          return isLinkKind(kind) ? [{ hit, kind }] : [];
        })
      : [];

  return (
    <DialogShell
      title="Link a related record"
      description={`Find ${what} to link. Nothing is copied or moved.`}
      busy={busy}
      submitLabel="Done"
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        // React bubbles submits through portals; keep the host's form from submitting too.
        event.stopPropagation();
        close();
      }}
    >
      <div className="space-y-1.5">
        <label htmlFor={searchId} className="text-sm font-medium">
          Search {what}
        </label>
        <Input
          id={searchId}
          type="search"
          autoFocus
          autoComplete="off"
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
      </div>
      <div aria-live="polite" className="max-h-72 overflow-y-auto">
        {!search.searchable ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            Type at least two letters to search.
          </p>
        ) : search.state.status === "loading" ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Searching…</p>
        ) : search.state.status === "error" ? (
          <p role="alert" className="py-6 text-center text-sm text-destructive">
            {search.state.message}
          </p>
        ) : hits.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">Nothing matches.</p>
        ) : (
          <ul className="divide-y rounded-lg border">
            {hits.map(({ hit, kind }) => {
              const already = linked.has(`${kind}:${hit.id}`);
              const Icon = ENTITY_ICONS[kind];
              const title = hitTitle(hit);
              return (
                <li key={`${kind}:${hit.id}`}>
                  <button
                    type="button"
                    disabled={already || busy}
                    aria-label={`${already ? "Linked" : "Link"} ${LINK_KIND_LABELS[kind].one.toLowerCase()} “${title}”`}
                    onClick={() => {
                      setBusy(true);
                      setError(null);
                      onPick({ kind, id: hit.id }).then(
                        () => setBusy(false),
                        (reason: unknown) => {
                          setBusy(false);
                          setError(describeApiError(reason, "Couldn’t link it."));
                        },
                      );
                    }}
                    className="flex w-full items-center gap-3 px-3 py-2 text-left text-sm outline-none hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset disabled:cursor-default disabled:opacity-60"
                  >
                    <span
                      aria-hidden="true"
                      className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground"
                    >
                      <Icon className="size-4" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium">{title}</span>
                      <span className="block truncate text-xs text-muted-foreground">
                        {describeHit(hit).join(" · ")}
                      </span>
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {already ? "Linked" : "Link"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      <FormAlert message={error} />
    </DialogShell>
  );
}
