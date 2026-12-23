"use client";

import { BookOpen } from "lucide-react";
import { useId, useState } from "react";

import { describeApiError } from "@/api/client";
import { FormAlert } from "@/components/form-field";
import {
  PrivacyNote,
  SettingsCard,
  SettingsLoading,
  SettingsSwitch,
} from "@/components/settings/settings-card";
import { Skeleton } from "@/components/ui/skeleton";
import { useBookLookup } from "@/hooks/use-books";
import { useActiveWorkspaceId } from "@/hooks/use-calendar";
import { settingsSectionsClassName } from "@/lib/settings";

/** Books settings for the open workspace: whether books are looked up at Open Library. */
export function BooksSettings() {
  const workspaceId = useActiveWorkspaceId();
  if (workspaceId === null) {
    return <Skeleton className="h-48 w-full rounded-2xl" />;
  }
  return <BookLookupSettings key={workspaceId} workspaceId={workspaceId} />;
}

function BookLookupSettings({ workspaceId }: { workspaceId: string }) {
  const id = useId();
  const { lookup, isError, toggle } = useBookLookup(workspaceId);
  const [error, setError] = useState<string | null>(null);

  if (isError) {
    return <FormAlert message="Couldn’t load Books settings. Refresh to try again." />;
  }
  if (!lookup) {
    return <SettingsLoading label="Loading Books settings…" className="h-48" />;
  }

  return (
    <div className={settingsSectionsClassName}>
      <SettingsCard
        titleId={`${id}-title`}
        icon={BookOpen}
        title="Book lookup"
        description="Search Open Library when you add a book, so its cover, authors, and description fill in. For this workspace."
      >
        <SettingsSwitch
          label="Look books up at Open Library"
          hint="Off, you enter each book’s details yourself and it gets a generated cover."
          checked={lookup.enabled}
          disabled={toggle.isPending}
          onCheckedChange={(checked) => {
            setError(null);
            toggle
              .mutateAsync(checked)
              .catch((reason: unknown) =>
                setError(describeApiError(reason, "Couldn’t save. Try again.")),
              );
          }}
        />

        <FormAlert message={error} />

        <PrivacyNote>
          Searches go through your Orbit server to Open Library, which sees only what you type and
          the book you pick. Opening For you also sends the author names and subjects of some
          looked-up books on your list. Covers are downloaded once by the server and kept with your
          books, so your browser never contacts Open Library. It never gets your ratings, notes,
          progress, or highlights.
        </PrivacyNote>
      </SettingsCard>
    </div>
  );
}
