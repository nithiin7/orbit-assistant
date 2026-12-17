"use client";

import { yupResolver } from "@hookform/resolvers/yup";
import type { CodeHost, CodeHostAccount, CodeHostRepository } from "@orbit/contracts";
import { ExternalLink, Lock } from "lucide-react";
import { useState } from "react";
import { useForm } from "react-hook-form";

import { describeApiError } from "@/api/client";
import { DialogShell } from "@/components/dialog-shell";
import { FormAlert, FormField } from "@/components/form-field";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useCodeHostMutations, useCodeHostRepositories, useCodeHosts } from "@/hooks/use-projects";
import {
  CODE_HOSTS,
  connectHostSchema,
  type ConnectHostValues,
  metricLabel,
  remoteKindLabel,
  timeAgo,
  TOKEN_MAX_LENGTH,
  USERNAME_MAX_LENGTH,
} from "@/lib/projects";

const keyOf = (repository: CodeHostRepository) => `${repository.kind}:${repository.full_name}`;

/**
 * Import repositories from GitHub, Bitbucket, or Hugging Face as projects. Connects the
 * account with a read-only token first if it isn't connected yet.
 */
export function ImportHostDialog({
  workspaceId,
  host,
  onImported,
  onClose,
}: {
  workspaceId: string;
  host: CodeHost;
  /** Called with how many projects were added, before the dialog closes. */
  onImported: (count: number) => void;
  onClose: () => void;
}) {
  const info = CODE_HOSTS[host];
  const { accounts } = useCodeHosts(workspaceId);
  const account =
    accounts.status === "success"
      ? (accounts.data.accounts.find((entry) => entry.host === host) ?? null)
      : null;
  const { repositories } = useCodeHostRepositories(workspaceId, host, account !== null);
  const { connect, disconnect, importRepositories } = useCodeHostMutations(workspaceId, host);
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ConnectHostValues>({
    resolver: yupResolver(connectHostSchema(host)),
    defaultValues: { token: "", username: "" },
  });

  const connectAccount = handleSubmit(async (values) => {
    setError(null);
    try {
      await connect.mutateAsync({
        token: values.token,
        username: info.needsUsername ? values.username : null,
      });
      reset();
    } catch (reason) {
      setError(describeApiError(reason, `Couldn’t connect ${info.label}. Try again.`));
    }
  });

  async function disconnectAccount() {
    setError(null);
    try {
      await disconnect.mutateAsync();
      setSelected(new Set());
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t disconnect. Try again."));
    }
  }

  const listed = repositories.status === "success" ? repositories.data.repositories : [];

  async function save(close: () => void) {
    setError(null);
    const chosen = listed.filter((repository) => selected.has(keyOf(repository)));
    if (chosen.length === 0) {
      setError("Choose at least one repository to add.");
      return;
    }
    try {
      const result = await importRepositories.mutateAsync(
        chosen.map(({ kind, full_name }) => ({ kind, full_name })),
      );
      onImported(result.projects.length);
      close();
    } catch (reason) {
      setError(describeApiError(reason, "Couldn’t add those projects. Try again."));
    }
  }

  function toggle(key: string, on: boolean) {
    const next = new Set(selected);
    if (on) next.add(key);
    else next.delete(key);
    setSelected(next);
  }

  let body;
  if (accounts.status === "loading") {
    body = <Skeleton aria-hidden="true" className="h-24 rounded-xl" />;
  } else if (accounts.status === "error") {
    body = <FormAlert message={accounts.message} />;
  } else if (account === null) {
    body = (
      <>
        <p className="text-sm text-muted-foreground">
          {info.tokenHint} Orbit only reads, stores the token encrypted, and never shows it again.{" "}
          <a
            href={info.tokenUrl}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1 rounded-sm text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            Make a token
            <ExternalLink aria-hidden="true" className="size-3" />
          </a>
        </p>
        {info.needsUsername ? (
          <FormField
            label="Atlassian account email"
            type="email"
            autoComplete="email"
            maxLength={USERNAME_MAX_LENGTH}
            {...register("username")}
            error={errors.username?.message}
          />
        ) : null}
        <FormField
          label="Token"
          type="password"
          autoComplete="off"
          spellCheck={false}
          maxLength={TOKEN_MAX_LENGTH}
          {...register("token")}
          error={errors.token?.message}
        />
      </>
    );
  } else {
    body = (
      <>
        <AccountRow
          account={account}
          label={info.label}
          busy={disconnect.isPending}
          onDisconnect={() => void disconnectAccount()}
        />
        <RepositoryPicker
          state={repositories}
          filter={filter}
          onFilter={setFilter}
          selected={selected}
          onToggle={toggle}
          onChoose={setSelected}
        />
      </>
    );
  }

  return (
    <DialogShell
      title={`Import from ${info.label}`}
      description={
        account === null
          ? `Connect your ${info.label} account to list your repositories.`
          : "Add repositories as projects, with their address, description, and numbers."
      }
      busy={connect.isPending || importRepositories.isPending}
      onClose={onClose}
      onSubmit={(event, close) => {
        event.preventDefault();
        if (account === null) void connectAccount();
        else void save(close);
      }}
      submitLabel={
        account === null ? "Connect" : selected.size > 0 ? `Add ${selected.size}` : "Add"
      }
    >
      {body}
      <FormAlert message={error} />
    </DialogShell>
  );
}

function AccountRow({
  account,
  label,
  busy,
  onDisconnect,
}: {
  account: CodeHostAccount;
  label: string;
  busy: boolean;
  onDisconnect: () => void;
}) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-xl bg-muted/50 px-3 py-2 text-sm">
      <span className="min-w-0 truncate">
        Connected to {label} as <span className="font-medium">{account.account_name}</span>
      </span>
      <Button variant="ghost" size="sm" onClick={onDisconnect} disabled={busy}>
        {busy ? "Disconnecting…" : "Disconnect"}
      </Button>
    </div>
  );
}

function RepositoryPicker({
  state,
  filter,
  onFilter,
  selected,
  onToggle,
  onChoose,
}: {
  state: ReturnType<typeof useCodeHostRepositories>["repositories"];
  filter: string;
  onFilter: (value: string) => void;
  selected: ReadonlySet<string>;
  onToggle: (key: string, on: boolean) => void;
  onChoose: (keys: ReadonlySet<string>) => void;
}) {
  if (state.status === "loading") {
    return (
      <div aria-hidden="true" className="space-y-2">
        <Skeleton className="h-9 rounded-lg" />
        <Skeleton className="h-48 rounded-xl" />
      </div>
    );
  }
  if (state.status === "error") return <FormAlert message={state.message} />;
  const all = state.data.repositories;
  if (all.length === 0) {
    return <p className="text-sm text-muted-foreground">This account has no repositories yet.</p>;
  }
  const needle = filter.trim().toLowerCase();
  const shown = needle
    ? all.filter((repository) => repository.full_name.toLowerCase().includes(needle))
    : all;
  const available = shown.filter((repository) => repository.project_id === null);
  const allChosen =
    available.length > 0 && available.every((repository) => selected.has(keyOf(repository)));
  return (
    <fieldset className="space-y-2">
      <legend className="sr-only">Repositories</legend>
      <Input
        type="search"
        aria-label="Filter repositories"
        placeholder="Filter by name"
        value={filter}
        onChange={(event) => onFilter(event.target.value)}
      />
      <div className="flex items-center justify-between text-sm">
        <span className="font-medium">
          {shown.length} {shown.length === 1 ? "repository" : "repositories"}
        </span>
        {available.length > 1 ? (
          <button
            type="button"
            onClick={() => {
              const next = new Set(selected);
              for (const repository of available) {
                if (allChosen) next.delete(keyOf(repository));
                else next.add(keyOf(repository));
              }
              onChoose(next);
            }}
            className="rounded-sm text-xs text-brand outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {allChosen ? "Choose none" : "Choose all"}
          </button>
        ) : null}
      </div>
      <ul className="max-h-72 divide-y overflow-y-auto rounded-xl border">
        {shown.map((repository) => {
          const key = keyOf(repository);
          const added = repository.project_id !== null;
          const details = [
            repository.kind === "repository" ? null : remoteKindLabel(repository.kind),
            repository.language,
            ...repository.metrics.slice(0, 2).map(metricLabel),
            repository.pushed_at ? `updated ${timeAgo(repository.pushed_at)}` : null,
          ].filter(Boolean);
          return (
            <li key={key}>
              <label className="flex items-start gap-3 px-3 py-2.5 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={added || selected.has(key)}
                  disabled={added}
                  onChange={(event) => onToggle(key, event.target.checked)}
                />
                <span className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="truncate">{repository.full_name}</span>
                    {repository.private ? (
                      <Lock
                        aria-label="Private"
                        className="size-3 shrink-0 text-muted-foreground"
                      />
                    ) : null}
                    {added ? (
                      <span className="text-xs font-normal text-muted-foreground">
                        Already added
                      </span>
                    ) : null}
                  </span>
                  {details.length > 0 ? (
                    <span className="block truncate text-xs text-muted-foreground">
                      {details.join(" · ")}
                    </span>
                  ) : null}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
    </fieldset>
  );
}
