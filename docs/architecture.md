# Architecture

How the Orbit repo is organized and why. Sections describe the **current implementation** unless
marked **planned** (planned code does not exist yet); coding-agent rules live in
[`AGENTS.md`](../AGENTS.md).

## Overview

```text
Browser ──► apps/web (Next.js, :3000) ──HTTP/JSON──► apps/api (FastAPI, :8000) ──► database
                                              local mode: SQLite file on this machine
                                              cloud mode: PostgreSQL (Supabase)
```

- **apps/web** renders the UI; **apps/api** owns data access and business logic: health, sign-in
  config and local accounts, profile, workspaces, and the product modules ([tasks](#tasks),
  shopping, [reminders](#reminders-and-notifications), [finance](#finance),
  [notes](#notes-and-knowledge-management), [calendar](#calendar-and-events),
  [habits](#habits-and-routines), [documents](#documents-and-the-personal-vault),
  [health and fitness](#health-and-fitness),
  [dashboard](#daily-dashboard-and-command-center), [weekly review](#weekly-review),
  [search](#universal-search),
  [AI](#ai-intelligence-layer) and the [agent](#personal-agent-and-automation) (both off until
  each person turns them on), [integrations](#external-integrations), and
  [backup](#backup-restore-and-data-portability)).
- The apps share no runtime code, only the contract in `packages/contracts`.

## Dependency boundaries

- `apps/web` may use `@orbit/contracts` (types only) and its own packages; never `apps/api`
  code, Python, server secrets, or a database. `apps/api` depends on nothing in `apps/web` or
  `packages/`. `packages/contracts` has no runtime deps; the config packages hold no app code.
- The web app never connects to a database or holds DB credentials.
- Web layers: `src/app` → `src/components` → `src/hooks` → `src/providers` → `src/api`,
  `src/lib` → `src/utils` (enforced in `apps/web/eslint.config.mjs`). `src/providers` (auth,
  workspaces, avatar, query client, theme) may use other providers, never components or hooks.
  `src/api` depends only on `@orbit/contracts`, `@tanstack/react-query`, `src/lib/env`, and pure
  `src/lib` helpers (e.g. `src/lib/shopping`). `src/components/ui` depends only on
  `src/utils/common`.
- The TanStack Query cache is cleared whenever the signed-in user changes.
- Yup schemas mirror API validation for instant feedback; the API still validates everything.
- `Select`, date picker, and money input are custom controls in `src/components/ui/`; popups use
  the Popover API so they sit above modal dialogs. Money groups per currency: lakhs/crores for
  INR, thousands otherwise.
- Modals are native `<dialog>`s opened by `useModalDialog`. `Dialog`, `DialogHeader`, and
  `DialogFormActions` (`src/components/ui/dialog.tsx`) give them one frame, heading, and action
  row; `DialogShell` (`src/components/dialog-shell.tsx`) composes them for plain form dialogs.

## Shared API contract

`apps/api` Pydantic models → `pnpm contracts:generate` → `packages/contracts/openapi.json` and
`src/schema.ts` (generated, committed) + `src/index.ts` (hand-written aliases) → `import type` in
`apps/web/src/api/`.

- Pydantic is the only schema language. Generated files are committed so reviewers see contract
  diffs and web builds need no Python.
- Drift checks (both in CI): `tests/test_openapi.py` fails on stale `openapi.json`;
  `openapi-typescript --check` (contracts `lint` script) fails on stale `schema.ts`; `tsc` then
  flags mismatched web code.
- The schema is exported with fixed test settings so local `.env` values never leak into it.
- `@orbit/contracts` is type-only: no runtime code, no build step.

## Monorepo tooling

pnpm workspaces + `pnpm-lock.yaml` / uv workspace + `uv.lock`; ESLint (flat) / Ruff; Prettier
(+ Tailwind plugin) / Ruff formatter; `tsc` strict / Pyright strict; Vitest + Testing Library /
Pytest + TestClient. One tool per concern per language: `eslint-config-prettier` disables
stylistic rules, Prettier ignores Python.

### Driving Python from pnpm

`apps/api/package.json` scripts are each a single `uv run …`, so root `pnpm -r` scripts fan out
across both stacks; `uv` still works directly in `apps/api`.

### Python workspace

Root `pyproject.toml` is a _virtual_ uv workspace root (member list + shared Ruff config only).
`apps/api/pyproject.toml` holds deps, the `dev` group, and Pyright/Pytest settings. One `.venv`
at the repo root.

### Shared JS packages

`@orbit/typescript-config` (`base.json`, `nextjs.json`) and `@orbit/eslint-config/next`
(`eslint-config-next` + deterministic import sorting + Prettier compat); consumed via
`workspace:*`, no build step.

## Web app

Non-obvious locations in `apps/web/src/`: `app/(app)/` (signed-in: `RequireAuth` +
`WorkspaceProvider` + shell; `[section]/` placeholder for unbuilt nav sections), `app/(auth)/`,
standalone `app/not-found.tsx`; `components/markdown/` (model output, no HTML);
`lib/navigation.ts` and `lib/settings.ts` (sources of truth for nav and settings panels).

Design decisions:

- **Navigation is data.** `lib/navigation.ts` drives sidebar, mobile drawer, dashboard module
  list, and the statically generated `[section]` routes (`dynamicParams = false`, so unknown
  sections 404). A dedicated route folder takes precedence over `[section]`.
- **Mobile navigation uses native `<dialog>`** for focus containment, Escape, and inert
  background without a library.
- **Theming:** `next-themes`, `class` strategy, CSS variables, shadcn/ui-compatible
  (`components.json`).
- **Server Components by default**; `"use client"` only where needed.
- **Route groups:** `RequireAuth` shows a loading screen until the session is confirmed and
  redirects to `/sign-in?next=…` (validated against open redirects by `lib/auth/redirect.ts`).
- **Installable app:** `app/manifest.ts` and `public/sw.js`, registered in production only. The
  worker has no fetch handler, so private pages and API responses are never cached on the device.
- **Toasts and Undo:** `ToastProvider` (`providers/toast.tsx`, in `app/(app)/layout.tsx`) shows one
  toast at a time through `Toaster`; its timer lives in the provider, so it outlives the view.
  Deleting a task, shopping item, or reminder doesn't ask first: `useUndoableDelete` hides the
  record from the cache and sends the delete only when the Undo toast goes (timeout, close, a
  newer toast, or `pagehide`); Undo puts the cached record back, a failed delete restores it with
  an error toast. Moving a note to the Trash offers Undo (restore).
- **Optimistic updates:** task completion, shopping check-off, reminder on/off, and note
  pin/favorite change the cache in `onMutate` and refetch or revert on error; toggles run in a
  mutation `scope` so quick repeat clicks apply in order.
- **Reordering:** `SortableList`, `useSortableItem`, and `DragHandle` (`components/ui/sortable.tsx`,
  `@dnd-kit`) make a list's rows draggable by a grip, with mouse, touch, or keyboard (Space to
  pick up, arrows, Space to drop), and announce moves by name. Used for tasks in "My order" and a
  shopping list's items to buy; the new order shows at once and reverts if the API refuses.
  `test/sortable.ts` lays rows out and moves them with the keyboard in tests. Shopping:
  `shopping_items.position` (`0053`, new items last) orders items to buy; `PUT
…/shopping/lists/{id}/order` takes every needed item once (else `422`); bought items stay newest
  first below.

## API

Non-obvious locations in `apps/api/src/orbit_api/`: `api/auth.py` (the single auth gate),
`api/ai_actions.py` (AI proposals validated by module schemas, run by module services),
`system/` (OS file manager, file store, ZIPs), `scheduler/` (reminder worker, embedded or
`orbit-worker`), `db/columns.py` (`UTCDateTime`), `db/base.py` (constraint naming convention).

Design decisions:

- **Application factory:** `create_app(settings)` lets tests build isolated apps without the
  process environment.
- **Config:** `ORBIT_*` env vars (plus optional `apps/api/.env`), type-validated at startup.
  Production rejects wildcard CORS and disables interactive docs.
- **Versioned routes** under `/api/v1`; breaking changes go to `/api/v2` alongside.
- **Fail-fast startup:** opens the DB for `ORBIT_STORAGE_MODE`, checks connectivity and head
  migration, logs mode and target; any failure exits, never falls back.
- **Safe DB errors:** `OperationalError`, `InterfaceError`, pool timeouts, and driver connection
  errors are logged server-side and returned as `503 {"detail": "The database is unavailable."}`
  without paths, hosts, or SQL.
- **Safe validation errors:** 422s say where and why but never echo submitted values (so
  passwords aren't reflected or logged by proxies).
- **Auth everywhere but health and sign-in**; see
  [Identity and authorization](#identity-and-authorization).

## Storage

Two **storage modes** per deployment via `ORBIT_STORAGE_MODE`: `local` (SQLite file, default,
`aiosqlite`, single user, data stays on the machine) and `cloud` (PostgreSQL on Supabase,
`asyncpg`, hosted). Both use async SQLAlchemy 2.x and the same Alembic migrations; SQLite is
embedded, no DB server.

### Selecting a mode

- Explicit, validated at startup:
  - `local` uses `ORBIT_SQLITE_PATH` (default `apps/api/.data/orbit.sqlite3`, git-ignored).
    Setting `ORBIT_DATABASE_URL` in local mode is a config error (suggests cloud was intended).
  - `cloud` requires `ORBIT_DATABASE_URL`; `postgres://`/`postgresql://` are normalized to
    `asyncpg`, other drivers rejected. Production requires TLS (`?ssl=require`, `verify-ca`, or
    `verify-full`).
- The web shows the mode (`GET /api/v1/health/database`) as a badge and a Settings card but can't
  change it: switching is `apps/api/.env` plus restart, since it's installation-wide and the URL
  is a secret that must never pass through the browser.
- Local mode outside production only: Settings → Storage shows the SQLite path
  (`GET /api/v1/storage`, signed-in) and `POST /api/v1/storage/reveal` opens its folder on the
  API's machine via a fixed command, no shell, configured path only (`system/file_manager.py`).
  Production and cloud never return the path or open anything; health endpoints never report
  paths.
- Backups folder works the same way: `GET …/backups` carries `folder` and `can_reveal_folder`;
  `POST …/backups/reveal` creates and opens it. Path comes from `ORBIT_BACKUPS_PATH` + workspace
  ID, never from the request.
- Startup logs mode and a credential-free target.
- **No fallback:** silently using local when cloud was configured would make users think data
  was saved remotely. **One database at a time:** no dual writes, no sync.

### Engines, pooling, and sessions

- **SQLite:** per connection `foreign_keys` on, WAL (`synchronous=NORMAL`), busy timeout;
  default async queue pool.
- **PostgreSQL:** bounded pool (`ORBIT_DATABASE_POOL_SIZE`, `ORBIT_DATABASE_MAX_OVERFLOW`),
  `pool_pre_ping`, 30-minute recycle, 10 s connect timeout. Use Supabase direct or **session**
  pooler; the transaction pooler (port 6543) doesn't support `asyncpg` prepared statements.
- Both set `hide_parameters=True` so user data never appears in errors or logs.
- One `AsyncSession` per request (`SessionDep`), `expire_on_commit=False`; services commit
  explicitly and anything uncommitted rolls back at request end.

### Migrations

- Alembic in `src/orbit_api/db/migrations/versions/`, shipped with the package; runs on SQLite
  (batch mode, rebuilds tables for `ALTER`) and PostgreSQL. Every table-creating revision enables
  RLS on PostgreSQL.
- Revisions with non-obvious changes (each module's tables are in its own revision; see
  `versions/`): `0001_baseline` creates nothing. `0007` adds `users.timezone`. `0009` adds the
  `loan` account type, unique `finance_transactions(id, workspace_id)`, and reminder links to
  commitments. `0010`, `0013`, `0014`, `0015` add reminders' unique links to a deposit, event
  alert, habit reminder time, and document. `0013` adds `tasks.scheduled_start`/`scheduled_end`;
  `0014` adds `calendar_preferences.show_habits` and a partial unique index (one active session
  per routine); `0015` adds unique `finance_holdings(id, workspace_id)` (holding-link target).
  `0016` creates twenty `fitness_*` tables, each top-level row with an owning `user_id`, and a
  partial unique index (one unfinished workout per person). `0017` adds
  `dashboard_layouts.density` (CHECK) and `hide_amounts`. `0021` has a partial unique index (one
  running backup per workspace). `0028` creates `watch_items` and
  `workspaces.watchlist_lookup_enabled`; `0029` moves it to `watchlist_settings` (with the
  encrypted TMDB key) and drops the column.
- **Migrations run with SQLite foreign keys off.** Batch mode copies a table and drops the
  original; with FKs on, the drop runs `ON DELETE CASCADE`, so rebuilding `users` or
  `workspaces` (0007, 0026, 0029) wiped every workspace's data. `env.py` uses
  `enforce_foreign_keys=False` and runs `PRAGMA foreign_key_check` before committing;
  `test_upgrades_keep_existing_data` upgrades seeded data one revision at a time.
- Applied **explicitly** (`pnpm db:migrate`), never at startup; startup only checks head, so
  shared cloud schema changes stay deliberate.
- `tests/test_migrations.py`: linear history, upgrade/downgrade, models match (`alembic check`).

### Backend layers

Routes (`api/v1/<feature>.py`; SQLAlchemy only for the `SessionDep` type) → schemas
(`schemas/<feature>.py`) → services (`services/<feature>/`: domain rules, authorization
decisions, transaction boundaries; no SQLAlchemy) → repositories (`repositories/<feature>.py`:
one aggregate, always owner-scoped) → ORM models (`db/models/<feature>.py`) → `db/` (no FastAPI).

- Services depend on a `Protocol` per repository so they're unit-testable without a DB
  (`tests/test_account_service.py`). Repositories take an `AsyncSession` and exchange frozen
  dataclasses, never ORM objects. Per feature: domain types and errors in `models.py`, protocols
  and service in `service.py`.
- Services commit via a `Transaction` protocol (`services/transactions.py`). Uniqueness
  violations surface as `ConflictError`, so services handle races (e.g. two first requests for
  one Supabase user) without SQLAlchemy.
- Schemas and ORM models stay separate so API and storage shapes evolve independently.
- Shared helpers: plain Python (`UNSET` partial-update sentinel, `SortOrder`, `utc_now`, LIKE
  patterns) in `utils/` (imports nothing else from Orbit); `flush`, `SqlTransaction` in
  `repositories/transaction.py`; Pydantic field types (`Name`, `SearchText`, …) in
  `schemas/common.py`. Web counterpart: a helper used by more than one feature gets its own
  `src/utils` module rather than being borrowed from a feature.
- No generic repository base or unit-of-work framework is planned; add one only if several
  features demonstrably repeat code.

### Local security

- Orbit creates the SQLite file `0600` and its directory `0700` (`-wal`/`-shm` inherit);
  existing files keep their permissions; little effect on Windows (rely on profile ACLs).
- **Not encrypted at rest** by Orbit; use full-disk encryption.
- `apps/api/.data/` is for development; `.data/`, `*.sqlite*`, `*.db*` are git-ignored. For real
  use point `ORBIT_SQLITE_PATH` at a user data dir, never under `apps/web` (esp. `public/`) or an
  untrusted synced folder.
- API binds `127.0.0.1` by default (`ORBIT_API_HOST`). `0.0.0.0` exposes the API and local
  sign-in over plain HTTP (passwords and tokens visible); only in trusted isolated networks,
  otherwise HTTPS ([deployment.md](deployment.md#https-on-your-own-domain)).
- Local sign-in throttle (`services/local_auth/throttle.py`, in-process memory): 10 failed
  sign-ins per account and 50 per client address per sliding 15 min (success clears the
  account's count); failed password changes counted the same; 10 sign-ups per address per hour.
  Over a limit: 429 with `Retry-After` even for the right password, so it can't confirm a guess.
  Counts reset on restart and aren't shared across processes; behind a proxy set
  `ORBIT_FORWARDED_ALLOW_IPS` so the client address is the visitor's.
- `POST /api/v1/auth/local/password` checks the current password and deletes the account's
  other sessions in the same transaction; a wrong current password is 403 (401 would sign out).
- Backups: see [Backup, restore, and data portability](#backup-restore-and-data-portability)
  and [development.md](development.md#backups).

### Cloud security and Supabase

- `ORBIT_DATABASE_URL` is a `SecretStr`: never sent to the browser, never logged (startup logs
  only host and DB name), never echoed in validation errors.
- The browser uses `@supabase/supabase-js` (project URL + publishable key) for sign-in only; all
  data goes through the API.
- The API needs **no Supabase secret**: it verifies tokens against the project's public signing
  keys. The service-role key is unused and must not be configured anywhere.
- **Ownership:** see [Identity and authorization](#identity-and-authorization).
- **Row Level Security (defense in depth):** the API connects as table owner (not restricted by
  RLS), so **application-level authorization is the primary control**. RLS guards other paths,
  chiefly Supabase's Data API, which exposes `public` tables to anyone with the anon key.
  1. Every table-creating migration enables RLS in the same revision.
  2. **No policies exist**, deliberately, so `anon` and `authenticated` get no rows. Add
     `authenticated` policies (e.g. `owner_id = auth.uid()`) only if a client ever gets direct
     access.
  3. `tests/test_postgres.py` (opt-in) checks RLS on every table and that a non-owner role sees
     no rows. Verified on PostgreSQL 17, not a live Supabase project (its roles are ordinary
     non-owner roles).
  4. Still worth considering: a dedicated non-superuser API role, and a schema not exposed by the
     Data API.

### Not implemented in this phase

- **Sync or local↔cloud migration** (needs stable record identity, conflict resolution,
  tombstones); a deployment uses exactly one mode.
- **Shared workspaces**, invitations, roles other than owner.
- **Linking local and cloud identities**: same email, unrelated accounts.
- **Encryption at rest beyond the OS**, a desktop wrapper, a bundled local DB server.

## System status and update notices

Settings → System is for whoever runs the server. Both endpoints are server-wide (signed-in, no
workspace) and reveal no paths, secrets, or other people's data.

- `GET /api/v1/system/status`: version, when the API started, storage mode, the database's
  schema revision against the one this version expects, whether the reminder worker runs in the
  API or as `orbit-worker` and whether it's `behind` (a pending reminder overdue by
  `max(5 min, 4 × ORBIT_SCHEDULER_POLL_SECONDS)`, a yes/no across the server, no counts or
  times), and which optional features the configuration turns on.
- `GET /api/v1/system/update`, `POST …/update/check`, `PUT /api/v1/system/settings`: update
  notices, **off until someone turns them on**. Then the server (never the browser) asks
  GitHub's public releases API for `ORBIT_UPDATE_REPOSITORY`'s latest release
  (`providers/releases/github.py`, no token): at most once a day, an hour after a failure, and
  once a minute when someone clicks Check now. Only the repository name is sent; GitHub sees the
  server's address. A failed check is reported in the response, never as an error, and keeps
  the release found earlier. Versions compare as `major.minor.patch`; drafts and pre-releases
  are never offered.
- One row in `system_settings` (`id = 1`, no row means off) holds the switch and the last
  result, so it's shared by every API process and survives restarts. It's excluded from
  backups. There are no admin accounts, so anyone signed in can change it; it only controls
  that one outgoing request.
- The web caches the notice for an hour; the settings menu badges the System row with "Update"
  when a newer release is out.

## Identity and authorization

### Identity model

```text
users ──< workspaces ──< tasks, reminders, finance_*, note*, calendar_*, …
  │                      (owner_id → users.id, workspace_id → workspaces.id, ON DELETE CASCADE)
  ├──< notifications      (in-app inbox, per recipient)
  ├── user_avatars        (1:1)
  ├── user_covers         (1:1)
  ├── dashboard_layouts   (1:1)
  ├── local_credentials   (local mode: email + Argon2id hash, 1:1)
  └──< local_sessions     (local mode: SHA-256 of the bearer token, expiry)
```

- **`users`:** optional IANA `timezone` (default for new reminders); unique
  `(auth_provider, auth_subject)`. `auth_provider` is `local` or `supabase` (CHECK);
  `auth_subject` is the JWT `sub` for Supabase, the profile ID for local.
- **`workspaces`:** one owner; `is_personal` with a partial unique index (one per user); names
  1-100 chars (API + CHECK). `DELETE /api/v1/workspaces/{id}` is permanent and cascades; the
  personal workspace can't be deleted (409).
- **`user_avatars`:** kept out of `users` so profile loads never load bytes. The browser crops to
  256 px; `PUT /api/v1/me/avatar` takes raw bytes, detects PNG/JPEG/WebP by signature (never SVG,
  never the declared type), max 512 KB. `GET` serves with `nosniff` and a locked-down CSP, or 204
  if none. The web fetches it as a blob (bearer token needed) and uses an object URL.
- **`user_covers`:** the profile cover photo, same rules through the same repository and
  service with its own table and a 1.5 MB limit (`/api/v1/me/cover`). The browser keeps the
  photo's shape, crops taller than 4:3 around the middle, and scales to at most 1600 px wide.
  Shown on `/profile` in place of the store banner; not in backups (belongs to the account).
- **Extensibility:** user data carries a non-null `workspace_id` FK. Shared workspaces would add
  `workspace_members` and change only the authorization check; the API already reports
  `role` (`owner`).
- **`dashboard_layouts`** is per user, not workspace, since it holds no workspace data.
- No general preferences table; the active workspace is a per-browser preference.

### Local and cloud identities

The storage mode decides the identity provider; no mixing, no fallback.

- **Local:** Orbit accounts in SQLite via `POST /api/v1/auth/local/*`; Argon2id (argon2-cffi),
  rehashed on sign-in when params change; opaque 256-bit token, only its SHA-256 stored,
  rejected if missing or expired; fixed lifetime `ORBIT_LOCAL_SESSION_TTL_HOURS` (default 14
  days); sign-out deletes the session row (immediate); registration open outside production,
  first account only in production (configurable); no password reset (no email); profile created
  in the sign-up transaction.
- **Cloud:** Supabase Auth via `@supabase/supabase-js` in the browser; JWT verified for signature
  (JWKS, ES256/RS256), `exp`, `iss`, `aud=authenticated`, `role`, UUID `sub`; client refreshes;
  sign-out ends the browser's Supabase session; reset via Supabase email → `/reset-password`
  (recovery session) → `updateUser`; profile created on the first authenticated request.
- `GET /api/v1/auth/config` returns only public values (`registration_open` locally; Supabase URL
  and publishable key in cloud). The web holds no Supabase config of its own.
- **Local accounts:** first person creates the owner; more accounts can be allowed, each with
  isolated workspaces. Sign-in errors don't reveal whether an email exists (dummy hash verified
  for unknown emails). No secrets stored or configured.
- **Supabase onboarding:** first valid request creates the profile and Personal workspace;
  display name from sign-up `display_name` metadata, else the email's local part. The loser of a
  concurrent unique-constraint race uses the winner's profile. Profile email follows the token's
  `email` claim.
- **Supabase revocation:** tokens are verified locally, so they stay valid until expiry (1 h
  default) after sign-out elsewhere; Supabase revokes the refresh token.
- If signing keys can't be fetched, protected requests are 503 (never granted) and the browser
  keeps its session.

### Authorization

Rules live in `api/auth.py` and `services/workspaces/service.py`:

- **`CurrentUserDep`** reads only `Authorization: Bearer`. Missing, malformed, oversized,
  expired, or unknown tokens → `401 {"detail": "Sign in to continue."}` with
  `WWW-Authenticate: Bearer`. Request models forbid unknown fields, so a submitted `user_id` or
  `owner_id` is 422.
- **`WorkspaceDep`** authorizes `{workspace_id}` via `WorkspaceService.authorize()` (by ID and
  owner). Missing and foreign workspaces both give `404 Workspace not found.`
- Features add cross-user isolation tests like `tests/test_workspaces.py`, `tests/test_tasks.py`.
- DB constraints back the checks: cascading FKs, unique identities, one personal workspace per
  user, CHECKs on names, providers, and normalized emails.
- No RBAC framework; owner is the only role.

### Sessions in the browser

- Bearer header in both modes; no cookies, credential-free CORS. Local token in `localStorage`
  `orbit:session`; Supabase session in `orbit:supabase-auth`. Page scripts could read either, so
  XSS prevention protects sessions: no `dangerouslySetInnerHTML` with untrusted data, safe link
  schemes and in-app paths only, and a partial CSP (see [Observability](#observability)) that
  doesn't yet restrict scripts.
- `AuthProvider` confirms the session with `GET /api/v1/me` before private pages. Any 401
  discards the session; other failures (API down, 503) show retry and keep it. Sign-in/out in
  another tab is picked up.
- **Route protection is browser-side** (`RequireAuth`) because the Next.js server can't see
  tokens; it's a UX guard, since pages hold no private data and the API validates every request.

### App lock

Optional, per person: after an idle time they choose, a session must be unlocked with a PIN, or
Touch ID or Windows Hello on a device set up for it. The API enforces it; the browser only
reports activity and shows the lock screen.

- **Tables:** `app_lock_settings` (Argon2id PIN hash and length, lock and sign-out delays; the
  lock is on exactly when the row exists), `app_lock_credentials` (WebAuthn public keys, with the
  host name they belong to), `app_lock_sessions` (per sign-in session, keyed by a SHA-256 digest:
  of the local token, or of Supabase's `session_id` claim, which survives refreshes; without one,
  per person). None are in backups.
- **Enforcement** (`api/auth.py`): `get_caller` authenticates, then asks `AppLockService.check`.
  A session idle past the lock delay (plus 20 s grace) or locked on purpose gets **423** from
  every `CurrentUserDep` route; past the optional sign-out delay, or after 5 wrong PINs, it gets
  **401** for good. `CallerDep` routes still answer a locked session: `GET /me` (the lock screen
  greets by name), local sign-out, and `/me/app-lock` status, lock, and unlock. A session seen
  for the first time starts unlocked: it just signed in with a password, or the lock was just
  turned on.
- **Activity:** the web reports input (not background refetches) with `POST /me/app-lock/activity`
  at most every 15 s, shares the last input time across tabs in `localStorage`, and announces
  lock and unlock so every tab follows. A closed or sleeping browser comes back locked.
- **Changing or removing the PIN** needs the current one, except within 10 minutes of a password
  sign-in (local session `created_at`; Supabase `amr` timestamps). That is the "forgot my PIN"
  path: sign out, sign in, choose a new PIN.
- **WebAuthn** (`auth/webauthn.py`, py_webauthn): platform authenticators only, user
  verification required, no attestation. The relying party is the request's `Origin`, which must
  be one of `ORBIT_CORS_ORIGINS`; WebAuthn needs HTTPS or `localhost`. Challenges are stored on
  the session row, expire after 2 minutes, and are used once. The browser remembers which
  credentials it made (`orbit:app-lock:own-devices`) and offers device unlock only for those.
- **Web:** `AppLockGate` sits inside `RequireAuth` in the app and setup layouts. Locked, it
  unmounts the app, removes every cached query except the lock state, and shows `LockScreen`
  (PIN pad with typing, paste, and a shake on a wrong PIN; device unlock offered once on focus).
  "Lock now" is in the account menu and on Cmd+Shift+L (Ctrl+Shift+L elsewhere), both only
  with the lock on.

### Workspace selection

- Active workspace per user in `localStorage` `orbit:workspace:<user id>`; a selector, never a
  credential. A remembered workspace the user no longer has falls back to personal.
- Switching cancels the previous workspace's requests; deleting a workspace drops its cache. A
  404 with detail "Workspace not found." re-validates the workspace list.

### Dashboard layout

Saved per user; see [Customization model](#customization-model) and
[Daily dashboard and command center](#daily-dashboard-and-command-center).

### First-run setup guide

Optional guide at `/welcome` (outside the shell): profile (name, photo, time zone), appearance,
then for chosen areas finance accounts and live prices, health profile, Google/Microsoft
connections, and AI provider/model/switch. Steps reuse the Settings APIs and forms (no drafts);
any step can be skipped.

- `users.setup_status`: `pending` (new), `deferred` (opened or left for later), `done` (finished
  or dismissed); changed via `PATCH /api/v1/me`. Migration `0026` set existing users to `done`.
- While `pending`, the app layout redirects to `/welcome` once (opening sets `deferred`). While
  `deferred`, the dashboard shows a "Finish setting up" card. Settings → Account "Run setup
  again" never moves a `done` user back.
- Before leaving for OAuth consent, the guide stores `/welcome?step=connect` in
  `sessionStorage`; the callback returns there once (same-origin paths only), else opens the
  connection's settings.

## Tasks

To-dos inside a workspace.

### Data model

`tasks` (`db/models/tasks.py`, migration `0004`):

- `title` 1-200 chars, single line; `description` ≤ 5,000 chars, empty when unset (CHECKs).
- `status` `open`/`completed`; `completed_at` set exactly when completed (CHECK).
- `priority` rank 0-3 (none, low, medium, high), so priority sort is a column order.
- `due_date`: calendar date, no time or zone.
- `scheduled_start`/`scheduled_end`: optional UTC calendar block, both or neither, end after
  start (CHECK).
- `list_id`: composite FK `(list_id, workspace_id)` (`0027`).
- `recurrence` (JSON, `0043`): the repeat rule, on a series' current occurrence only. `series_id`
  groups a series' occurrences and references no row.
- `updated_at` changes only when a field actually changes (moving a task doesn't).
- `position` (`0053`): the workspace's own order ("My order"). New tasks go last; a repeating
  task's next occurrence takes the completed one's place. Positions may repeat (restored rows);
  creation time breaks ties.
- Indexes `(workspace_id, status, due_date)` and `(workspace_id, status, priority)`. Search is
  `ILIKE` substring (`%`, `_`, `\` literal), unindexed, scanning one workspace (fine at personal
  scale; PostgreSQL full-text/trigram could replace it).

`task_lists` (`0027`): named, colored lists (Work, Personal). A task is on at most one list.
`name` 1-50 chars; `normalized_name` (whitespace collapsed, case-folded) unique per workspace;
`color` from the calendar's eight-color palette; `position` = creation order. Max 50 lists per
workspace. Tasks FK has no `ON DELETE` (like calendar categories): deleting a list first unlinks
its tasks, never deletes them. Backups: Tasks module, matched on import by `normalized_name`.

### API

CRUD under `/api/v1/workspaces/{workspace_id}/tasks`. Another user's workspace is
`404 Workspace not found.`; a task from another workspace is `404 Task not found.` like a missing
one.

- `GET /` filters: `status`, `priority` (repeatable), `q`, `list_id` or `unlisted=true` (not
  both), `scheduled`; `limit` ≤ 500; returns `tasks`, `total`. `sort` = `due_date`, `priority`,
  `created_at` (default), or `manual` (the workspace's own order, ignoring `order`), each with a
  natural direction without `order` (soonest, highest, newest); no-due-date tasks always last;
  ties fall back to priority, due date, creation time.
- `POST /{id}/move` with `before_id` or `after_id` (exactly one, another task in the workspace,
  else `422`) puts the task just there in the manual order; `204`. Relative to a neighbour, so it
  works from filtered and partial lists. Renumbers the workspace's tasks, writing only changed
  rows.
- `GET /summary?today=`: open, completed, overdue, due-today counts. Overdue depends on the
  user's zone; the web sends its local date, the API falls back to UTC.
- `POST /{id}/complete` (idempotent, keeps first completion time) and `/reopen` are the only
  way to change status. Request models forbid unknown fields (`status`, `completed_at`,
  `workspace_id`, `id` → 422). `PATCH` with `due_date: null` clears it.
- `list_id` on `POST`/`PATCH` (`null` unlists); missing or other-workspace list → `422`.
- `scheduled_start`/`scheduled_end` together, aware datetimes, ≤ a week apart, both `null`
  unschedules. See [Calendar task integration](#calendar-task-integration).
- Lists: `/api/v1/workspaces/{workspace_id}/task-lists` — `GET` (oldest first, with
  `open_tasks`), `POST` (`name`, `color` default `blue`), `PATCH`, `DELETE` (tasks stay,
  unlisted). Taken name or 51st list → `409`. Reminders about a task include `task.list` (name,
  color).
- Titles and descriptions reject control characters (descriptions allow line breaks and tabs);
  emoji sequences and non-breaking spaces are fine.

### Repeating tasks

A repeating task (`services/tasks/recurrence.py`) is one open task at a time, repeating every 1-99
days, weeks, months, or years from its due date, which it must have (`422` otherwise).

- **Completing** moves the rule to a new open occurrence in the same transaction, copying the
  title, description, priority, and list. The time block, notes, and documents stay with the
  completed occurrence.
- **Reminders** move to the new occurrence (`services/reminders/task_series.py`). A one-time
  reminder moves by as many days as the due date did; a recurring one keeps its schedule.
- **Next due date:** the first date in the series after both the due date and `today` (`?today=`
  on `/complete`, the user's local date; UTC by default). Finishing early doesn't bring the next
  one forward; finishing late skips missed dates. Dates count from the anchor, so the 31st clamps
  to shorter months and returns.
- **Reopening** the occurrence that created the current one deletes that next occurrence and takes
  the rule and reminders back, unless the next occurrence was edited; then the reopened task is
  one-off.
- `PATCH` with `recurrence: null` stops the series. A new rule or due date restarts it there.

### Focus timer

A Pomodoro timer on a task: by default 25 minutes of focus, 5-minute breaks, and 15 minutes after
every fourth session.

- **Settings** (`lib/focus/settings.ts`, localStorage `orbit:focus-settings`, per browser; the
  gear on the timer card or the dashboard widget): lengths from fixed choices (focus 10-90 min),
  sessions before a long break, a chime, and a browser notification. Each timer keeps the lengths
  it started with. When a phase ends, a toast shows. If it ended in the last minute (not while the
  page was closed), a Web Audio chime plays (`lib/focus/chime.ts`, no sound file). A notification
  shows only while the page is hidden, once the browser allows it (asked when it's turned on).
- **Dashboard widget** `focus` (off by default): the running timer with its controls, or the next
  open tasks to start on, and today's focus time.

- **The timer runs in the browser** (`lib/focus/timer.ts`, pure; `providers/focus.tsx` above
  every page; `components/focus/focus-timer.tsx`, a card in the corner). Its state is saved in
  localStorage (`orbit:focus`), so it survives reloads; a phase that ran out while the page was
  closed is caught up on load. One task at a time: focusing on another stops the current one.
- **Sessions are recorded when they end** (`POST …/tasks/{task_id}/focus-sessions`, table
  `focus_sessions`, migration 0052, backed up with Tasks): start and end, focused seconds without
  pauses, the local `day`, and `completed` (ran to the end, or stopped early). Stopped sessions
  under a minute aren't sent. The API rejects sessions under a minute or over four hours, ending in
  the future, starting more than two days ago, with more focus than elapsed time, or with a day
  more than one off the UTC start date. Deleting the task deletes its sessions.
- `GET …/focus/summary?today=` gives today's total and each task's; task rows show it.
- **XP** comes only through focus achievements ([Achievements](#achievements-and-the-xp-store)):
  finished sessions, total focus minutes (stopped sessions count), and a streak of days with a
  finished session.

### Web app

- `/tasks` (`components/tasks/`), hooks `useTaskList`/`useTaskMutations` in
  `src/hooks/use-tasks.ts`. Keyboard: `N` composer, `/` search, Escape clears search. Deleting
  a task offers Undo instead of asking (see [Web app](#web-app)).
- Keeps previous results while a new filter loads; mutations update cached lists in place and
  mark the dashboard summary stale.
- Complete/reopen is optimistic (reverts with an error); a completed task stays, struck through,
  until reload. Create/edit reloads in the background to land in sorted position.
- **Quick add:** `TaskComposer` (Tasks page, task widget, global quick add) reads the title with
  `parseQuickAdd` (`lib/tasks/quick-add.ts`): due dates ("fri", "next week", "in 3 days",
  "dec 5", "on the 1st"), repeats ("every other week", "every monday", "monthly"), priority
  (`!high`, `p1`), and `#list` (exact or unique prefix). Plain English rules in the browser, no
  AI or network. Chips show what was understood; dismissing one keeps its words in the title, and
  a picker the user set wins. The placeholder gives an example and the "?" button in the field
  opens tips. Clock times are not read (tasks carry a date only).
- Loads at most 200 tasks and says when more match (no pagination).
- **My order** (`sort=manual`): rows get a drag handle; a drop sends `POST …/move` beside the
  new neighbour (`taskMoveRequest`) and reorders the cached list at once.
- Side rail Lists section (All lists, each with open count, No list, New list); the composer adds
  to the selected list; rows show a list chip except in that list's own view.
- Dashboard card: summary counts and next five open tasks by due date.

### Not implemented

Subtasks, tags (one list per task), reordering lists, sharing. Dragging reorders tasks only in
"My order", in one column. Scheduled time blocks ([calendar](#calendar-task-integration)) are separate from the
due date; [reminders](#reminders-and-notifications) are a separate feature.

## Reminders and notifications

Reminders fire at a chosen time, once or on a schedule, optionally about a task. A worker
delivers each as an **in-app notification** (sidebar/top-bar bell), the only channel; see
[Limitations](#reminder-limitations).

### Data model

FKs: `reminders` and `reminder_occurrences` cascade from workspaces and reminders;
`(task_id, workspace_id)` → `tasks(id, workspace_id)` `ON DELETE CASCADE` (`NULL` for standalone
reminders); `notifications.occurrence_id`/`reminder_id` `ON DELETE SET NULL`, `user_id` and
`workspace_id` cascade.

- `reminders`: schedule in local terms (`start_date`, `time_of_day`, IANA `timezone`,
  `recurrence`), `enabled`, last outcome. `reminder_occurrences`: one firing — `scheduled_for`
  (UTC), status, `attempts`, `available_at` (backoff), lease (`claim_token`, `claimed_until`),
  `last_error`. `notifications`: one delivered occurrence per recipient, with a copy of title and
  description, `read_at`, and an optional in-app `link` (agent runs, approvals, budgets, SIPs,
  integrations, reminders; the bell opens it, falling back to Reminders for older reminder
  rows, and shows the Markdown body as a plain-text preview). `users.timezone`: optional IANA preference for new reminders.
- Why three tables: reminder = what the user edits; occurrence = the worker's unit of work
  (claims, retries, outcome), keeping delivery state observable; notification = what the user
  reads, outliving edits and deletion of its reminder.
- **One pending occurrence per reminder.** Create, schedule change, or enable replaces it in the
  same transaction; disable deletes it; delivery schedules the next.
- **Constraints:** `unique(reminder_id, scheduled_for)`; `unique(occurrence_id, user_id)` on
  notifications; CHECKs tie the lease to `processing` and `finished_at` to final statuses; the
  composite FK keeps a reminder in its task's workspace.
- **Indexes:** `(status, available_at)` (worker poll), `(reminder_id, status)`,
  `(user_id, created_at)`, `(user_id, read_at)` (inbox, unread count).
- **Status** is derived in SQL, never stored: `disabled` when off; `completed` when the task is
  completed or nothing is left to fire; `overdue` when due but undelivered or the last delivery
  failed; else `scheduled`.
- Migration `0007_create_reminders`: three tables with RLS, `users.timezone`, and the unique
  `tasks(id, workspace_id)` key for the composite FK.

### Time zones and recurrence

`services/reminders/recurrence.py` is pure (`tests/test_recurrence.py`).

- A schedule is a local date and time in an IANA zone, converted to UTC one occurrence at a
  time, so 09:00 stays 09:00 local across DST. All stored timestamps are UTC.
- Each reminder stores its own zone; default: user preference (Settings → Account), else browser
  zone (web), else UTC (API). Never the server's zone. Names validated against IANA (`tzdata`
  ships it where missing, e.g. Windows).
- **Skipped times** (02:30 on spring-forward) fire at 03:30; **repeated times** (fall-back
  01:30) fire once, at the first.
- **Recurrence** is versioned JSON (`{"version": 1, "frequency": …, "weekdays": […]}`),
  validated in (Pydantic) and out (repository): `daily`, `weekly` on weekdays (Mon-Fri = "every
  weekday" preset), `monthly`. No cron strings or RRULEs.
- **Monthly on the 29th-31st** clamps to the last day of shorter months and returns to the
  original day (Jan 31, Feb 28/29, Mar 31, Apr 30).
- A one-time reminder must be in the future when created or re-enabled (422); a recurring one
  may start in the past and continues from now.

### Tasks and reminders

- Reminder time is **independent of the task's due date**.
- While the task is **completed**, due occurrences are recorded `cancelled` and recurring
  schedules continue, so **reopening** resumes them. These show as `completed` and are excluded
  from "upcoming".
- **Deleting** the task cascades to its reminders and pending occurrences; delivered
  notifications stay, unlinked.
- **Finance-managed reminders.** A loan, subscription, or bill with reminders owns one reminder
  (`reminders.finance_loan_id` or `finance_recurring_payment_id`, unique), marked "Managed in
  Finance"; the reminders API refuses edit/delete (409). See
  [Reminder integration](#reminder-integration). A deposit's maturity reminder
  (`reminders.finance_deposit_id`) works the same and fires once.
- **Calendar-managed reminders.** Each calendar event alert owns one
  (`reminders.calendar_event_alert_id`, unique; a CHECK forbids also having a finance link),
  "Managed in Calendar", 409 from the reminders API. See
  [Reminder integration](#calendar-reminder-integration).
- **People-managed reminders.** Each person with a date reminder owns one
  (`reminders.person_id`, unique; a CHECK forbids any other manager), "Managed in People", 409
  from the reminders API; its notification opens `/people?person=<id>`. See [People](#people).

### Scheduling and delivery

Per occurrence, one transaction: confirm claim → lock reminder → notification(s) → occurrence
delivered → `reminder.last_outcome` → next pending occurrence → commit.

`scheduler/worker.py` holds no schedule in memory; each poll reads the database. Runs inside each
API process by default (lifespan asyncio task; `ORBIT_SCHEDULER_IN_API`) and/or standalone
(`pnpm worker` = `uv run orbit-worker`). Any number of workers can share a database.

- **Claiming:** one conditional `UPDATE … WHERE id IN (SELECT … LIMIT n) AND <still claimable>
RETURNING` moves due `pending` rows (and expired-lease `processing` rows) to `processing` with a
  fresh `claim_token`/`claimed_until`. PostgreSQL uses `FOR UPDATE SKIP LOCKED`; the re-checked
  condition makes a racing worker skip. SQLite serializes writers.
- **Delivering:** one transaction per occurrence. Its first statement re-confirms the claim token
  (taking the row lock on PostgreSQL, write lock on SQLite); then the reminder row is locked
  (`FOR UPDATE`) so an in-flight edit finishes first. Notification, `delivered` status, and next
  occurrence commit together: `delivered` exactly when its notification exists. `processing` only
  means a lease is held.
- **Retries:** failure rolls back, then returns to `pending` with backoff (30 s, 1 min, 2 min, …
  up to 30 min). After 5 attempts: `failed`; reminder shows `overdue` ("the last delivery
  failed"); a recurring reminder's next occurrence is still scheduled. `last_error` stores only
  the exception class name, never content.
- **Recovery:** `orbit-worker status` counts by status; `orbit-worker retry-failed` re-pends
  failed ones. Editing or re-enabling also reschedules.
- **Downtime:** each reminder fires **once** for its oldest missed occurrence (late, original
  `scheduled_for`); the next is the first still in the future. No replay.
- **Shutdown:** finishes the poll in progress (lifespan, SIGINT, SIGTERM). A killed worker's
  claims are recovered after the 2-minute lease.
- Same code on SQLite and PostgreSQL. Local mode: embedded worker in the single API process.
  Cloud: embedded in every instance, standalone, or both.

**Tested** (`tests/test_reminder_worker.py`, real SQLite files, controllable clock): exactly-once
delivery incl. three concurrent workers; crashed-claim recovery after lease; a worker whose lease
was taken over writes nothing; DB rejects a second notification; pending work survives restart;
backoff, final failure, `retry-failed`; late delivery after downtime; completed tasks, disabling,
rescheduling, deletion during delivery.

**Not yet tested:** PostgreSQL concurrency (relies on `SKIP LOCKED`/row locks as documented; the
opt-in PostgreSQL suite checks RLS but runs no concurrent workers). Delivery is at the next poll
(default 15 s), not to the second.

### API

Reminders: `/api/v1/workspaces/{workspace_id}/reminders` (CRUD, `WorkspaceDep`). Notifications:
`/api/v1/me/notifications` (`CurrentUserDep`), per user across workspaces.

- `GET …/reminders`: soonest first; `status`, `task_id`, `limit` ≤ 200.
  `GET …/reminders/upcoming`: enabled, with an active occurrence and an open (or no) task;
  `limit` ≤ 50. `PATCH` schedule changes replace the pending occurrence. `DELETE` removes
  occurrences; notifications stay.
- `GET /me/notifications`: newest first, `unread` filter, `limit` ≤ 100; returns `total` and
  `unread`. `GET /me/notifications/unread-count` → `{"unread": n}` (cheap to poll).
  `PATCH /me/notifications/{id}` `{"read": bool}` (re-marking keeps the first read time).
  `POST /me/notifications/read-all` returns how many changed.
- A task from another workspace or user is 422 "That task doesn't exist in this workspace."
  (same as missing). Another user's reminder or notification is 404.
- Unknown fields forbidden (`status`, `workspace_id`, occurrence data). Times are whole minutes
  without an offset; dates are years 2000-2200.
- `PATCH /api/v1/me` accepts `timezone` (IANA or `null`) alongside `display_name`.

### Web app

- `/reminders` (`components/reminders/`): status tabs (Upcoming, Overdue, Completed, Disabled,
  All); a reminder's zone is shown only when it differs from the viewer's.
- The bell (`components/notifications/`) polls the unread count every 30 s; opening loads the 20
  newest. A rising count marks reminder lists stale; reminder lists also refetch every minute
  while shown.
- Dashboard Reminders widget: next five from `…/upcoming`.
- Keys: `["workspaces", id, "reminders", …]`; notifications under `["notifications", …]` (per
  user, cleared on sign-out).

### Reminder limitations

- No email or SMS. Push is an opt-in, best-effort copy of the in-app notification
  ([Push notifications](#push-notifications)).
- Delivery granularity is the poll interval; `overdue` until delivered.
- Notifications go to the workspace owner (its only member). Shared workspaces would need
  per-member delivery and membership checks.
- No recurrence end date/count, "every N days/weeks", or history beyond the inbox.

### Snooze

One set of choices everywhere (`lib/snooze`, `components/snooze/snooze-menu.tsx`): **later
today** (three hours on, rounded up to the half hour; not offered once that passes 22:00),
**tomorrow** at 9:00, **next week** (the next Monday at 9:00), or **a picked date** at 9:00, all on
the viewer's clock. The web computes the instant; the API takes `until` (with an offset) and
requires it to be in the future and at most a year ahead (`services/snooze.py`, 422 otherwise).
Each module honors it in its own way:

- **Reminders** (`POST /reminders/{id}/snooze`; row menu, and the bell for reminder
  notifications, which also marks them read). `snooze_reminder` replaces the pending occurrence
  with one at `until`. A plain one-time reminder's schedule moves there too; a repeating or
  managed one keeps its schedule, and delivery carries on from `until` (so a week's snooze
  skips that week's firings). A reminder that is off can't be snoozed (422). Editing the
  schedule, or a managing record re-pointing its reminder, replaces the snoozed occurrence.
- **Tasks** (`POST /tasks/{id}/snooze` with `until` and `timezone`; row menu, open tasks only).
  The due date moves to that day unless the task is due later already; a repeating task keeps
  its series anchor. Its switched-on reminders that would fire before `until` (or have nothing
  left to fire) are snoozed to `until`; if none moves, a one-time reminder titled after the task
  is added at `until`. So "later today" means "remind me then". Completed tasks: 422.
- **Briefing items** (`POST /briefings/snoozes` with the item's `ref.key`; the dashboard's focus
  cards). `briefing_snoozes` (migration 0056, RLS on PostgreSQL, one row per workspace, person,
  and key; ended rows are removed on the person's next snooze) hides the item from the
  briefing's focus list (`narrative.priorities`) and `summary.attention` in every briefing
  response until `until`. Sections still list it, and the stored snapshot is unchanged. For
  task and reminder items the web snoozes the record first. Excluded from backups (a
  per-person, short-lived preference about derived snapshots).

### Push notifications

Opt-in per device under Settings → Notifications; preferences (reminders, daily briefing, show
details) are per person. Code: `services/push/`, `providers/push/web_push.py`,
`system/push_keys.py`, `api/v1/push.py`, `lib/push/`, and the handlers in `public/sw.js`.

- **Delivery:** after a worker batch commits, each delivered occurrence's notifications are copied
  to the recipient's devices; a briefing is pushed when the worker prepares it at its chosen time
  (not when it was already prepared that day). Failures are logged and never retried or allowed to
  affect the reminder, and no transaction is open during network calls.
- **Privacy:** payloads are encrypted for the device (RFC 8291). By default they carry no content,
  only "You have a reminder." Endpoints and keys are never returned, logged, or backed up.
- **Safety:** the server posts only to known browser push services over HTTPS, without following
  redirects, so a subscription can't aim it at an internal address.
- **Keys:** the VAPID key comes from `ORBIT_WEB_PUSH_PRIVATE_KEY`, or in local mode from
  `web-push.key` beside the database. Replacing it means turning push on again on each device.
- **Lifecycle:** devices a push service reports gone (404, 410) are deleted; a person keeps at most 20. Signing out unsubscribes the browser. A subscription the browser rotates by itself is not
  picked up until push is turned on again there.

## Finance

Phase 1: manual accounts, transactions (in, out, between), categories, monthly reports, CSV
export. Phase 2 adds commitments ([Financial commitments](#financial-commitments-phase-2));
phase 3 investments and net worth; phase 4 budgets, goals, and monthly plans, all on the same
ledger. Never asks for bank credentials or connects to banks; no imports or sync.

### Money and currency

- **Integer minor units everywhere** (paise: ₹1,234.50 = `123450`), `BIGINT`, summed in SQL,
  JSON integers. PostgreSQL `SUM(bigint)` is `NUMERIC`, so repository sums cast back to `BIGINT`.
  Request amounts are `Strict` ints: `12.5`, `100.0`, `"100"` are rejected, not rounded.
- **Decimal text only at the edges:** `services/finance/money.py` `to_decimal_string` (`divmod`);
  the web (`lib/finance`) parses text like `1,00,000.50` and formats with string ops and
  `Intl.NumberFormat` on the exact decimal string. No floats touch money; UI percentages are
  display-only.
- **Explicit currency:** ISO 4217 per account, fixed at creation. Supported: INR (default), USD,
  EUR, GBP, AED, SGD, AUD, CAD, CHF (2 decimals), JPY (0). Transactions store their account's
  currency, enforced by composite FK. Never summed across currencies: reports take `currency`,
  totals are per currency, no conversion, cross-currency transfers rejected.
- **Range:** ≤ 10^13 minor units (₹10,000 crore).

### Data model

All three tables cascade from workspaces.

- `finance_accounts.type`: bank, savings, cash, wallet, credit_card, investment, other (plus
  `loan`, phase 2); signed `opening_balance`; `archived_at`. `finance_categories`: `type` income
  or expense; `key` for built-ins (`NULL` for user's own). `finance_transactions`: positive
  `amount`, `occurred_on` date, `category_id`, `account_id`, `to_account_id`.
- **Transaction types:** `income`; `expense`; `refund` (reduces spending in its expense category,
  never income); `transfer` (`account_id` → `to_account_id`, never income or spending).
- **Constraints** (tested in `tests/test_migrations.py`): `amount` 1 to 10^13; a transfer has a
  different destination and no category, nothing else has a destination; composite FKs
  `(account_id|to_account_id, workspace_id, currency)` → `finance_accounts(id, workspace_id,
currency)` and `(category_id, workspace_id)`. Category FK has no `ON DELETE`, so an in-use
  category can't be deleted. Category names unique per workspace and type (case-insensitive in
  the service, exact in the DB); a built-in key once per workspace.
- **Indexes:** `(workspace_id, occurred_on)`; `(workspace_id, X)` for `account_id`,
  `to_account_id`, `category_id`.
- **Accounts are archived, not deleted:** keep history and balance, take no new transactions
  (422), existing ones still correctable. Type and currency immutable; name, opening balance,
  notes editable.
- Migration `0008_create_finance` (RLS on PostgreSQL). No backfill; categories seeded lazily.

### Balances

- **Derived, never stored:** `opening_balance + Σ income + Σ refunds − Σ expenses − Σ transfers
out + Σ transfers in`, one grouped `UNION ALL` query on every accounts read. No cached column,
  so edits/deletes of past transactions fix every balance and report at once. Includes all
  transactions regardless of date.
- **Signed from the owner's view:** positive held, negative owed (card with ₹500 outstanding =
  `-50000`; the web shows "₹500.00 owed" and asks a card's opening balance as amount owed).
- Credit cards and loans are `liability`; all else `asset`. `GET …/accounts` returns per-currency
  `totals` `assets` and `liabilities` (positive), including archived accounts. The UI says these
  are **not net worth** (see [Net worth](#net-worth)).

### Financial rules

- **Credit cards:** a purchase is an `expense` on the card account (spending on its date); paying
  the bill is a `transfer` bank → card, not spending, so nothing counts twice.
- **Investments:** money in is a `transfer`, not spending; the account's ledger balance is net
  moved in. Holdings and market value: phase 3 (see
  [Investments and net worth](#investments-and-net-worth-phase-3)).
- **Refunds** are their own transactions (original expense stays). Corrections are `PATCH` or
  delete; derived figures follow.
- **Dates:** `occurred_on` is a calendar date in the user's zone. A month is first to last day
  inclusive, never server-zone dependent. Reports take `month=YYYY-MM`, default current UTC month
  (the web always sends the local month).
- **Validation** (`FinanceService`, mirrored by constraints): accounts/categories must be in the
  workspace (else 422 "…doesn't exist in this workspace.", same for another user's); income needs
  an income category, expenses and refunds an expense category; transfers need two different
  active accounts in one currency; currency always comes from the account (client can't send it).
- Each request is one DB transaction. Seeding inserts all missing defaults and commits once; a
  concurrent seed's unique conflict rolls back and re-reads.

### Categories

Defaults in `services/finance/categories.py`, chosen for India (income: Salary, Freelance,
Business income, Interest, Dividends, Rental income, Gifts received, Other income; ~20 expense
categories incl. Rent, Groceries, Taxes, Fees and charges, Loan interest). Deliberately no
category for investments, card bills, or loan principal: those are transfers. Loan interest is
spending; EMI payments record it in "Loan interest" (existing workspaces get it on next read).

- Seeded per workspace on first categories read (or before a custom create). Adds only defaults
  whose `key` and name are both missing: idempotent, and a renamed default isn't re-added.
- Built-ins can be renamed, not deleted (409). Custom ones can be deleted once unused (409
  otherwise).

### API

CRUD under `/api/v1/workspaces/{workspace_id}/finance` for `/accounts`, `/categories`,
`/transactions`. Another user's workspace is `404 Workspace not found.`; another workspace's
account, category, or transaction ID is 404, and referencing one in a transaction is 422.

- `GET /accounts`: active first, derived balances, per-currency `totals`. `POST /accounts`
  `currency` defaults INR; `PATCH` only `name`, `opening_balance`, `notes`.
  `POST /accounts/{id}/archive` (idempotent) and `/restore`. No account delete.
  `POST`/`DELETE /accounts/{id}/default` sets or clears the workspace's one default account
  (`is_default`, partial unique index; archiving clears it; archived → 422). The transaction
  dialog preselects it.
- `GET /categories` lists income then expense, seeding defaults; `POST` 409 on duplicate name;
  `DELETE` only own, unused.
- `GET /transactions`: `date_from`, `date_to`, `type` (repeatable), `account_id` (either side),
  `category_id`, `q`, `sort` (`date`, `amount`), `limit` ≤ 200. `PATCH` re-validates the result
  like a new one.
- `GET|POST /transfers` (`from_account_id`, `to_account_id`).
- Reports: `GET /summary` (one month: `income`, `expenses`, `refunds`, `net_expenses`, `net`,
  count; `month`, `currency`); `GET /trend` (same per month, `months` ≤ 24, default 6, ending at
  `month`, zero-filled); `GET /spending` (net per category, largest first, uncategorized `null`).
  All SQL aggregates (`SUM`/`COUNT` with `CASE`, grouped by category or `EXTRACT(year/month)`);
  the web never sums transactions.
- Search: case-insensitive substring on descriptions and notes (`utils/text_search.py`, shared
  with tasks).
- Unknown fields forbidden (`currency`, `balance`, `workspace_id`, `id`). Validation errors never
  echo submitted values; routes log nothing about transactions.

### CSV export

`GET …/transactions/export` (optional inclusive date range): `text/csv; charset=utf-8`
attachment `orbit-transactions[-from-to].csv`, `Cache-Control: no-store`, oldest first. Columns:
Date, Type, Description, Category, Account, To account, Amount (positive major-unit decimal,
`20000.50`), Currency, Notes, ID. Text starting with `=`, `+`, `-`, `@`, tab, or CR gets a `'`
prefix (CSV injection). No BOM; Excel users may need to import as UTF-8.

### Statement imports

A bank statement (PDF, `.xlsx`, `.xls`, or CSV, at most 5 MB) is imported into one account in
two steps: a preview that writes nothing, then an import of the rows the person reviewed. Code:
`services/statements/` (`readers.py` files to text cells, `columns.py` header keywords,
`parsing.py` amounts, dates, and balance checks, `matching.py` proposals, `service.py`), routes
under `…/finance/statements`.

- **Files** are read in memory and never stored. The type comes from the content. PDFs are read
  with `pdfminer.six` from each character's position: characters group into lines by height and
  into cells by gaps, and a cell goes under the header above it (numbers by nearest right edge,
  since amounts are right-aligned). Excel uses `openpyxl` and `xlrd`. Scanned PDFs (no text) and
  password-protected Excel files are refused; there is no OCR.
- **Passwords:** a locked PDF previews as `password_required` (or `wrong_password`). The password
  is sent base64-encoded in `X-Statement-Password`, never in the URL, used only to open the file,
  and never stored or logged.
- **Columns** are found by keyword in the first 40 rows (`columns.py`): an exact header beats a
  partial one, short words (`dr`, `cr`) match whole words, and a tie or a missing field returns
  `needs_mapping` so the person picks columns. Numeric dates that read either way are settled by
  the reading that keeps the dates far closer together, otherwise the person chooses day or month
  first.
- **Balance check:** each row must take the printed balance before it to its own printed balance.
  In a PDF a row that only works with its direction flipped is flipped (a number under the wrong
  column); any other mismatch, and any dated row without a readable amount, is shown flagged and
  can't be imported. Newest-first statements are reordered by whichever order the balances agree
  with.
- **Proposals**, in order: imported before (fingerprint), already in the ledger (same account,
  amount, and direction within 3 days, auto-debit SIPs included), a bill or EMI payment already
  recorded, an open bill or EMI of the same amount due within 5 days (settled through the
  commitment's own payment flow), else a new transaction categorized by the person's rules.
  Each ledger entry and payment matches one row.
- **Tables** (`0047`): `finance_import_batches`, `finance_import_rows` (a SHA-256 fingerprint of
  account, date, direction, amount, normalized description, and its order among identical rows;
  unique per account), `finance_category_rules` (first merchant word of a narration to category,
  learned from what the person chose).
- **Import** is one transaction, all or nothing; rows already imported are skipped, so a repeated
  request is safe. **Undo** deletes a batch's transactions except those a payment or goal uses
  (kept and counted); fingerprints of kept rows stay.
- Web: **Import statement** in Transactions opens `StatementImportDialog` (file, password,
  mapping, review, done with Undo). On review, **Suggest categories with AI** (optional; see
  [Finance helpers](#finance-helpers)) fills rows still without a category, each marked with
  where its suggestion came from, before anything is imported.

### Web app

- `/finance` (`components/finance/`), thirteen views in `lib/finance-views`: Overview; **Money**
  (Transactions, Accounts); **Planning** (Budgets, Plan, Goals); **Commitments** (Upcoming, Loans,
  Subscriptions, Bills); **Wealth** (Investments, Assets, Net worth). Side rail `finance-nav.tsx`;
  view in `?view=` (kept with the History API).
- Header **Record** menu (expense, income, transfer, refund) on every view: primary on Overview
  and Transactions, quieter elsewhere. Overview, Budgets, and Plan share one month; all views share
  one currency (`finance-view.tsx`; picker only with several currencies). No accounts → prompt to
  add one first.
- Shared blocks: `ViewHeader`, `StatGrid`/`StatTile`, `Panel`/`LoadError`/`EndedSection`,
  `finance-meta.tsx` chips, `RowActions` (one inline action, rest in "More actions", confirms in
  place). Container queries `@container/finance`, `/list`, `/rows`.
- Rows, not tables. Charts use `--chart-1`/`--chart-2` (`styles/tokens.css`, CVD- and
  contrast-checked); each month is focusable with figures in its accessible name.
- `hooks/use-finance.ts`; keys `["workspaces", id, "finance", …]`. Every change invalidates all
  the workspace's finance queries, since balances and reports are server-derived.

## Financial commitments (phase 2)

Loans with EMI schedules, subscriptions, recurring bills, unified upcoming payments, and
reminders. Code: `services/commitments/` (`schedule.py` pure arithmetic, `service.py` rules),
`repositories/commitments.py`, `schemas/commitments.py`, `api/v1/commitments.py`. Built **on top
of** the ledger: every payment is an ordinary `finance_transactions` row; no second transaction
model.

### Commitment data model

`finance_loans` is 1:1 with a `loan`-type account. Installment and occurrence links to
`finance_transactions` have no `ON DELETE`. `reminders.finance_loan_id` /
`finance_recurring_payment_id` are unique, `ON DELETE CASCADE`.

- `finance_loans`: `principal`, `interest_rate_bps`, `interest_method`, tenure, EMI, frequency,
  status, reminder settings, `account_id`, `payment_account_id`.
  `finance_loan_installments`: `sequence`, `due_date`, `principal`, `interest`, `balance_after`,
  `state` (scheduled, paid, skipped), `paid_on`, principal and interest transaction IDs.
  `finance_recurring_payments`: `kind`, amount (estimate when `amount_varies`), frequency,
  `anchor_date`, optional end and trial dates, `state`. `finance_recurring_occurrences`: **settled**
  only — `state` paid/skipped, amount, `paid_on`, expense transaction ID (none when marked paid by
  hand).
- Composite FKs keep installments, occurrences, accounts (and their currency), categories,
  transactions, and reminders in the commitment's workspace.
- **Loans are backed by a `loan` account** (liability), created only with a loan (`POST
…/accounts` rejects `loan`); opening balance = minus outstanding principal. Appears in Accounts
  and liabilities totals.
- Rates in basis points (8.5% = `850`), parsed and formatted as text in the web.
- Subscriptions and bills share one table (`kind`): same recurrence, payments, reminders;
  presented separately.
- **History is never deleted through the API:** loans closed/archived; subscriptions and bills
  paused/cancelled. Exception: `DELETE /loans/{id}` for a mistaken loan removes it with account,
  schedule, and reminder; 409 if any transaction uses its account or any installment is paid.

### EMI calculation assumptions

`services/commitments/schedule.py` (`tests/test_commitment_schedule.py`): `Decimal` (60
significant digits), rounded **half up to the minor unit once per installment**; no floats.

- **Reducing balance** (default): interest = outstanding × annual rate ÷ installments per year.
  EMI = `P·r·(1+r)^n / ((1+r)^n − 1)`, or `P / n` at 0%.
- **Flat rate**: total interest = `P × rate × years`, spread evenly; remainder to the last
  installment.
- **Last installment settles exactly** whatever principal is left.
- A lender's EMI may replace the standard one; one that doesn't cover a reducing installment's
  interest is 422.
- **Loans already being repaid:** give outstanding principal and next EMI date; only remaining
  installments are tracked (numbered within full tenure); history isn't reconstructed.
- **Manual adjustments:** edit a scheduled installment's date/principal/interest (`adjusted`),
  skip it (payment holiday), or `/reschedule` the rest from what the ledger says is owed, keeping
  the EMI count (new EMI) or a new EMI (new tenure). Prepayment = transfer into the loan account,
  then reschedule.
- `balance_after` for scheduled installments is recomputed on read from today's outstanding; a
  paid one keeps the value at payment time.

### Recurrence rules

- Frequencies: weekly, monthly, quarterly, every 6 months, yearly, from `anchor_date` (the next
  due date when added). Month-based ones keep the anchor's day, clamping to month end (31 Jan →
  28 Feb → 31 Mar).
- **Unsettled occurrences are computed, never stored;** settled rows have
  `unique(recurring_payment_id, due_date)`, so generation is idempotent. A loan's schedule is
  generated once, at creation or reschedule.
- Changing frequency or next due date moves the anchor; **resuming** anchors on the cadence's
  first date from today (no backlog). Settled history keeps its dates and amounts.
- Status: `active`, `paused`, `cancelled` (stored), `expired` (derived: active past end date).
  Payment status (derived per day): `paid`, `skipped`, `overdue`, `due` (today), `upcoming`.
  "Today" = date the web sends, else today in the user's zone preference, else UTC.

### Payments and accounting

| Payment          | Records                                                    | Spending      |
| ---------------- | ---------------------------------------------------------- | ------------- |
| Loan EMI         | Principal `transfer` into loan account; interest `expense` | Interest only |
| Subscription     | `expense` in its category                                  | Yes           |
| Bill             | `expense` in its category, at the actual amount            | Yes           |
| Marked paid only | Nothing in the ledger (subscriptions and bills)            | No            |

- **No double counting:** the EMI is never an expense. Outstanding principal is the loan
  account's derived balance, so it can't drift.
- **Expected is not actual:** scheduled items never appear in reports until a transaction exists.
- **Create or link:** recording creates transactions in the same DB transaction, or links
  existing ones (principal link must be a transfer into the loan account; interest and
  subscription/bill links must be same-currency expenses).
- **No duplicates:** installments leave `scheduled` via conditional update (concurrent payment
  loses with 409); occurrences unique per due date; each transaction pays at most one thing
  (unique FKs, pre-checked for a clear message).
- **History is protected:** FKs to `finance_transactions` have no `ON DELETE`, so deleting a
  payment's transaction is 409 "Undo that payment first". Undo unlinks, and deletes the
  transactions only when asked. Later edits to a linked transaction don't change recorded
  installment/occurrence amounts.
- **Atomic:** `FinanceService.create`, `create_account`, `delete` take `commit=False`, so
  transactions, installment/occurrence, and reminder change commit together.

### Reminder integration

- Per commitment: `days_before` (0-30), `time_of_day`, IANA zone (default user preference, else
  UTC; the web sends the browser's).
- **One reminder per commitment** in `reminders`, delivered by the normal worker: a one-time
  reminder for the next unsettled payment whose reminder time is still ahead ("Rent due 16 Feb
  2030", "INR 25000.00").
- **Synced in the same transaction** as every change (create, edit, pay, skip, undo, reschedule,
  pause, cancel, close): re-pointed, or deleted when nothing to announce or reminders are off.
  Idempotent; the unique link prevents a second reminder.
- **After it fires**, `ReminderDelivery` calls `ReminderFollowUp.after_delivery` (implemented by
  `CommitmentService`) inside the delivery transaction to move it to the next payment. No separate
  scheduler.

### Commitments API

Under `/api/v1/workspaces/{workspace_id}/finance`. Another workspace's loan, subscription, or
installment is 404; referencing its account, category, or transaction is 422. Routes with rules:

- `/loans` CRUD (`PATCH`: details, payment account, `status` active/closed/archived, `reminder`;
  `DELETE` see above). `GET /loans/{id}?today=` includes installments.
- `POST /loans/{id}/reschedule` (`interest_rate_bps`, `emi_amount`, date) regenerates unpaid
  installments.
- `/loans/{id}/installments/{iid}`: `PATCH` (adjust), `POST …/pay` (`from_account_id`, or link
  `principal_/interest_transaction_id`), `…/skip`, `…/undo` (`delete_transactions`).
- `/recurring-payments` (`kind`, `today`) with costs and next due; `PATCH` changes, pauses,
  cancels, or resumes (`state`). `…/{id}/occurrences`: `GET` history, `POST` record (`mode`:
  create, link, manual), `POST …/skip`, `DELETE …/{oid}` undo (`delete_transaction`).
- `GET /payments`: unified list; `today`, `date_from`, `date_to` (≤ 400 days), `kind`, `status`,
  `include_overdue`.
- `GET /commitments/summary`: dashboard totals in one `currency`.

### Commitments in the web app

- One Bills & loans entry in the `/finance` rail, with chips for its views: Due soon
  (`?view=upcoming`), Loans, Subscriptions, Bills. Each keeps its own `?view=` id, so links to
  one kind land on it. The Overview shows a Commitments card only when commitments exist.
- One `payment-dialog.tsx` records, links, or marks paid; Yup schemas in `lib/commitments`. Keys
  `["workspaces", id, "finance", "commitments", …]`, so any finance change refetches them;
  commitment changes also refetch reminders.

## Investments and net worth (phase 3)

Code: `services/investments/` (`quantities.py`, `lots.py`, `deposits.py`, `portfolio.py` pure;
`service.py`, `assets.py` rules; `valuation.py` price-feed seam), `services/networth/`
(`calculation.py` pure, `service.py` snapshots), `repositories/investments.py`,
`schemas/investments.py`, `schemas/networth.py`, `api/v1/investments.py`, `api/v1/networth.py`.
Sits on the phase 1 ledger: every rupee moved is a `finance_transactions` row; no second account,
transaction, loan, or reminder model.

### Investment data model

Tables: `finance_investment_accounts` (1:1 profile of a `finance_accounts` row of type
`investment`; `kind` mutual_fund/brokerage/deposit/other, `provider`, optional
`linked_account_id`) → `finance_holdings` (normalized `identity` unique per account) →
`finance_holding_prices` (one per holding and date, scaled; `source` `manual` or `provider`,
`import` reserved) and `finance_sip_plans` (`auto_debit` needs a funding account);
`finance_deposits` (rate in bps, bank's stated maturity amount, manual value; linked from
`reminders.finance_deposit_id`); `finance_investment_transactions` (buy, sell, dividend, interest,
fee, deposit, withdrawal; `settlement`, SIP due date; references `finance_transactions` for cash
and fees, no ON DELETE); `finance_assets` (`include_in_net_worth`) → `finance_asset_valuations`;
`finance_net_worth_snapshots` (unique workspace, currency, month; quality counts).

- **No parallel accounts**: the profile adds only what phase 1 lacks. An existing `investment`
  account can be adopted (`POST …/investment-accounts` with `account_id`) to keep its history.
- **Quantities, cost, principal are derived**, never stored.
- Composite FKs keep holdings, deposits, transactions in one workspace and currency
  (`(account_id, workspace_id, currency)`; transactions also to the holding's
  `(id, workspace_id, currency)`).
- **CHECKs mirror service rules** (`tests/test_migrations.py`): only trades have units; dividends
  name a holding; deposit flows name a deposit; income and fees always have a ledger row; SIP due
  date only on a SIP buy.
- **History protected**: a holding with transactions can't be deleted; the ledger refuses (409) to
  delete a row an investment transaction records; one ledger row backs at most one investment
  transaction.

### Investment accounting rules

- Buy from another account: `transfer` in. Buy from the account's cash: no row. Bought before
  Orbit: no row (`settlement = none`). Sell to another account: `transfer` out. None are income or
  spending; FIFO gain is performance, not cash-flow income.
- Dividend/interest: `income` in "Dividends"/"Interest" (into any account). Fee or trade charges:
  `expense` in "Fees and charges". FD/RD deposit/withdrawal: as buy/sell. Closure: withdrawal of
  principal held, excess as interest income.
- **Investment cash** = ledger balance − purchases and deposits + sales and withdrawals settled
  through Orbit. The ledger balance (Accounts) still includes money spent on holdings.
- **Atomic**: one commit for the investment transaction, transfer, fee, opening deposit, reminder.
- Deleting keeps ledger rows unless `delete_ledger=true`; a buy later sales depend on → 409.
- **SIPs** are expectations: next due = first scheduled date without an installment (may be
  overdue). Recording creates a buy with `plan = sip` and `sip_due_date`, unique per plan. Resume
  restarts from the next date on or after today.
- **Units from NAV**: a fund buy, SIP installment, or new holding's `opening` may omit `quantity`;
  units = amount ÷ first price dated on or within 7 days after (fetched if none stored), else the
  latest in the 7 days before; rounded half up to 3 decimals; stamp duty not deducted. No price → 422. Stocks and ETFs always need units.
- **Auto-debit SIPs** (funds with a funding account): worker every 15 min on the owner's local
  date records each unrecorded due date in the last 7 days whose NAV (on or after) is known, as a
  transfer-funded buy plus in-app notification, each in its own commit. Missing NAV retries; older
  dates stay overdue, so enabling never back-fills.

### Cost basis, precision, and rounding

- **FIFO** (`lots.py`): partial-lot cost = remaining cost × sold ÷ remaining, rounded half up to the
  minor unit; a lot's last units take its remaining cost exactly. Gain = gross proceeds − cost.
  Fees never in cost or proceeds. Order: date, then as recorded. Overselling on a date → 422.
- Units and prices are integers in millionths, sent as decimal strings; extra decimals, signs, or
  exponents are rejected, never rounded. Money is integer minor units.
- Market value = units × price, rounded half up once; average cost half up to 6 decimals.
- Return = unrealized + realized + dividends and interest − fees; percentage over all buys and
  deposits, simple, display only. Tests: `tests/test_investment_math.py`.

### Deposits

- Opening records the first `deposit` on the start date; later RD installments and top-ups one by
  one.
- **Estimate** (`deposits.py`, `Decimal` 60 digits, half up once per contribution): compounds per
  whole period in calendar months from each contribution; broken period simple
  (`rate × days ÷ 365`); `simple` deposits simple only; nothing after maturity; RDs assume every
  installment paid. Labelled `value_source = estimate`, `freshness = estimated`; bank's amount
  shown beside. A manual value replaces it from its date (stale after a year).
- Closing at/after maturity → `matured`, earlier → `closed`. Excess over principal is interest;
  shortfall (penalty) is lost. `…/reopen` undoes (optionally deleting ledger rows).
- Maturity reminder: one per deposit (unique `reminders.finance_deposit_id`), `days_before`, synced
  on change, deleted on close, fires once; sync shared with phase 2 in
  `services/reminders/managed.py`.

### Other assets

- Latest valuation on or before a date; none → purchase cost (`missing`); older than a year →
  `stale`.
- Names unique per workspace (case-insensitive). Linked to an asset account (bank, cash,
  investment) → treated as counted there and excluded from net worth (reason shown); linked to a
  liability → counted. `include_in_net_worth: false` excludes; archived = history only.

### Net worth

Assets − liabilities per currency (never converted), any date (`services/networth/calculation.py`):

- Bank/savings/cash/wallet/other: ledger balance (`ledger`). Profiled investment account: its
  **cash** only (so a purchase at cost leaves net worth unchanged). Holding: units × latest price
  (`market`, else `cost`/missing). Deposit: estimate or manual, 0 once closed. Unprofiled
  `investment` account: ledger balance "at cost" (`cost`/missing). Counted other asset: latest
  valuation (`manual`, else `cost`). Card and loan: owed per ledger (loans use the phase 2 loan
  account balance).
- Every item has date, `source`, `freshness` (`current`, `stale`, `missing`, `estimated`); totals
  count each. Prices stale after 7 days.
- Past dates: balances count transactions on or before (`accounts(…, as_of)`), holdings replay
  trades, latest prices/valuations on or before. Undated opening balances always count.

### Net worth snapshots

- One per workspace, currency, month, valued at month end (today for the current month).
  Idempotent: existing → 200; a concurrent insert returns the winner. Only the current month can
  `refresh: true`; past months → 409.
- `source`: `scheduled` (worker), `manual`, `backfill` (rebuilt). Group totals as JSON.
- `ReminderWorker` at most hourly (after a poll) takes the previous month's snapshot for workspaces
  with finance data lacking one, each in its own transaction; month boundaries in UTC. No other
  scheduler.
- Dashboard compares with 1, 3, 6, 12 months back.

### Valuation strategy

Manual prices unless the workspace opts in (Settings → Finance) and `ORBIT_MARKET_DATA_ENABLED`
(default on) allows. `providers/prices/feed.py` implements `PriceFeed`
(`services/investments/valuation.py`) via keyless **mfapi.in** (AMFI NAVs by numeric scheme code)
and **Yahoo Finance** chart endpoint (unofficial, may change or rate-limit; `price_key`: `NSE` →
`.NS`, `BSE` → `.BO`); both back search. Stored with `source = provider`; other-currency prices
ignored.

- Leaves the server: scheme code or ticker and date range, or a search phrase; never units,
  amounts, or names. Nothing about holdings is logged.
- Worker refreshes the last 7 days for symbol holdings every `ORBIT_MARKET_DATA_REFRESH_HOURS` (6);
  also on adding a holding, `POST …/market-data/refresh`, and a buy without units.
- Feed failures never fail a refresh (counted `failed`) or a buy with units.

### Investments API

Under `/api/v1/workspaces/{workspace_id}/finance`; foreign IDs 404 in path, 422 referenced; reads
take `today`. CRUD for `/investment-accounts`, `/holdings` (+ `/prices`),
`/investment-transactions`, `/sip-plans`, `/deposits`, `/assets` (+ `/valuations`). Notable:
`GET /portfolio`, `GET /net-worth` (`as_of`); duplicate holding or asset → 409; delete holding only
without transactions; a price or valuation replaces that date's; transactions not editable,
`DELETE` takes `delete_ledger`; `GET`/`PUT /market-data` toggle, `GET /market-data/search`
(`kind`, `q`; 409 off, 503 unreachable), `POST /market-data/refresh` (409 off);
`POST /sip-plans/{id}/installments` (409 if recorded); `POST /deposits/{id}/contributions`,
`PUT …/value` (set/clear), `POST …/close`, `…/reopen`; `POST /net-worth/snapshots` 201 or 200.
Unknown fields forbidden; quantities and prices decimal strings; amounts JSON integers; routes log
nothing about holdings or values.

### Investments in the web app

- `/finance` views: Investments, Assets, Net worth. `add-investment-dialog.tsx` finds the
  instrument (market data on) or takes typed details, creates the account if new, and sends the
  holding's `opening`. SIP dialogs offer Auto-debit for funds.
- Investments tabs: Overview, Holdings (one list with All / Mutual funds / Stocks / ETFs
  filters), Deposits, Activity (`investments-sections.ts`).
- `lib/investments` parses units/prices as strings (`parseUnits`), never floats. Queries under
  `["workspaces", id, "finance", "investments", …]`; changes also refetch reminders. Charts use
  `--chart-1`.
- **AI review** (`portfolio-review.tsx`), opened from a header button in place of the tabs: `POST …/ai/finance/portfolio-review`
  (`services/ai/portfolio_review.py`) with the currency and optional context (horizon, risk).
  Needs AI on and the `finance` AI module, else it links to Settings → AI. Orbit measures
  the facts (allocation, largest and top-five shares, overlapping fund categories, fund houses,
  active SIPs, unpriced holdings) and returns them beside the model's score (0 to 100, or null),
  headline, summary, strengths, improvements (high priority first), and per-holding verdicts
  (`keep`/`watch`/`review`, by `H1…` reference; unknown refs dropped). The model sees names,
  kinds, categories, fund houses, weights, and returns; never amounts, folios, ISINs, account
  names, or notes. Nothing is saved; the result lives in the Investments view while it's open.

### Investment limitations

- Live prices opt-in per workspace, mfapi.in and Yahoo only; no bank, broker, registrar, or CAS
  import.
- No corporate actions (splits, bonuses, mergers, reinvested dividends); FIFO only; no tax lots,
  capital gains tax, or grandfathering.
- Investment transactions can't be edited. Editing their ledger rows isn't blocked and can drift
  investment cash.
- Deposits: no periodic payouts, TDS, exact bank day counts, or missed-RD tracking.
- Backfilled snapshots count opening balances regardless of date and use only prior prices.
- Returns not annualized (no XIRR).

## Budgets, savings goals, and planning (phase 4)

Code: `services/budgets/`, `services/goals/`, `services/planning/` (`calculation.py` pure,
`service.py`), plus matching `repositories/`, `schemas/`, `api/v1/` files. Reads spending and
transfers from `finance_transactions`; no second transaction, account, or notification model.

### Budget data model

- `finance_budgets`: `scope` overall or one expense category (`category_id`), `amount`, `period`
  monthly or custom, `rollover`, alert settings.
- `finance_budget_periods`: unique `(budget_id, period_start)`; `base_amount`, `rollover_amount`,
  `closed_at` + `spent_at_close`.
- `finance_budget_alerts`: unique `(period_id, threshold)`; FK to `notifications` ON DELETE SET
  NULL.
- `finance_savings_goals` (optional `account_id`, same currency, `completed_at`) →
  `finance_goal_contributions` (contribution or withdrawal; unique transaction; FK to
  `finance_transactions`, no ON DELETE).
- `finance_monthly_plans`: expected income, unique workspace, currency, month.

Rules:

- Monthly budgets start on the 1st and repeat until the end month or forever (`end_date` NULL);
  custom covers one range ≤ a year. `upcoming`/`active`/`completed` derived; `archived` stored.
- Two active same-currency, same-scope budgets can't overlap (409); overall and category budgets
  coexist. Archiving frees the period; restoring re-checks. Check is in the service, so simultaneous
  creations could both pass.
- No subcategories, so budgets are per category.
- CHECKs (`tests/test_migrations.py`): amounts 1 to 10^13; custom period has an end and no
  rollover; archived matches `archived_at`; closed periods have both close fields. Composite FKs
  keep everything in the workspace. Category FK has no ON DELETE: a used category → 409 "A budget
  limits spending in this category".

### Spending eligibility

Net spending (expenses − refunds) in the period, currency, and scope, via
`FinanceService.spending_by_category` (same aggregate as the Overview, so they agree). Counts:
`expense` (incl. fees, trade charges, EMI interest in "Loan interest", a subscription or bill
payment once); `refund` reduces. Never counts: `income`, `transfer` (card bills, savings,
investment purchases, EMI principal), expected but unrecorded bills.

- Uncategorized counts only toward overall budgets.
- Refunds above spending → 0, never negative.
- Calendar dates in the user's time zone; months inclusive.

### Utilization, statuses, and projections

`services/budgets/calculation.py` (`tests/test_budget_math.py`), integers only: utilization in
basis points (`spent × 10000 ÷ available`, floor) sent as `"87.50"`; thresholds by
cross-multiplying (`spent × 100 ≥ threshold × available`).

- Available = base + rollover, ≥ 0. Remaining may be negative.
- Status: `on_track` < 75%, `approaching` ≥ 75%, `near` ≥ 90%, `exceeded` when spent > available
  (any spending if nothing available).
- Projected = spent × period days ÷ days elapsed, half up, only after 7 days; actual once over.

### Periods, edits, and history

- Periods are stored as they start (on create, edit, worker). Reads never write; unstored periods
  are computed from the current budget.
- Edits apply from the current period: finished periods close with the old amount first. Can't
  move start/end before a finished period (422); finished custom dates fixed.
- History per month: total (overall monthly budget, else sum of monthly category budgets),
  spending, how many stayed within, per category. Overlapping custom periods listed, not totalled.
- `…/budgets/copy` makes one-month budgets from the source month's monthly budgets at those
  periods' amounts, skipping budgets already covering the target, so it's idempotent.

### Rollover

Monthly only. `none`: nothing. `surplus`: leftover if positive. `full`: leftover either sign,
negative capped at the next base (month starts at 0 at worst; excess dropped). Leftover =
available − spent, so it compounds. Positive capped at 10^15 minor units (CHECK).

- Closing happens once, after the period ends in the owner's time zone: worker (or next edit)
  stores `spent_at_close`, sets `closed_at` via `UPDATE … WHERE closed_at IS NULL`, and writes the
  next period's rollover, in one transaction. Closed periods never change.
- Late corrections change history `spent` but not the rollover passed on; UI shows both.
- Base and rollover always reported separately.

### Alerts and deduplication

- `alerts_enabled`, up to six thresholds 1–200% (defaults 50, 75, 90, 100).
- `ReminderWorker` runs `check_budgets` at most every 5 min (after a poll): closes finished
  periods, then checks thresholds on the owner's local date (`users.timezone`, else UTC).
- One alert per threshold and period, written with the notification in one transaction (tested
  with three workers). Several crossed at once → only the highest notifies.
- Never re-sent after dipping below; a new threshold below one already sent is recorded silently;
  amount or rollover changes don't reset.
- Notifications are plain `notifications` rows for the owner, no reminder link. Archived or
  alerts-off budgets are skipped.

### Savings goal accounting

- A goal earmarks money; never an account or in net worth. Saved = contributions − withdrawals,
  derived.
- Modes, none an expense: `allocate` (no ledger row), `transfer` (creates a ledger transfer to or
  from the linked account in the same transaction), `link` (uses an existing transfer's amount and
  date).
- A transfer backs ≤ 1 contribution (409); the ledger refuses to delete it (409); undo keeps it
  unless `delete_transaction=true`.
- Linked account: bank, savings, cash, wallet, or other in the goal's currency (not investment, to
  avoid counting as both; not cards or loans). Fixed once transfers are recorded.
- Over-allocation across active and paused goals in one account is flagged; available to withdraw
  = saved capped at balance. Over-withdrawal → 422; a contribution later withdrawals depend on
  can't be undone first.
- Suggested monthly (`services/goals/calculation.py`, `tests/test_goal_math.py`) = remaining ÷
  months through the target month inclusive, rounded **up**; all remaining once past; none without
  a date. Progress in bps, capped at 100%.
- States: `active`, `paused` (withdrawals only), `completed` (reopen clears `completed_at`),
  `cancelled`. Goals with contributions can't be deleted.

### Monthly planning

`GET …/plan` (`services/planning/calculation.py`, `tests/test_planning_math.py`,
`tests/test_planning.py`), planned vs actual:

- Income: this month's expected, else latest earlier month's / recorded.
- Fixed commitments: EMIs, rent (bills in built-in Rent category), subscriptions, bills due,
  except skipped / those paid.
- Variable spending: overall budget less planned rent, subscription, bill, EMI interest, else
  category budgets / net spending less commitment payments.
- Savings goals: suggested contributions / net contributions.
- Investments: SIPs due / transfers into investment accounts from others.
- Remaining: income − all lines.
- Lines never overlap. Response also splits **spending** (net expenses) from **allocations** (loan
  principal, net investments, goal savings).
- Only expected income is stored (`PUT …/plan/{month}`); carries forward until replaced.

### Budgets, goals, and planning API

Under `/api/v1/workspaces/{workspace_id}/finance`; foreign budget or goal 404, referenced
category, account, or transaction 422; `today` defaults to the user's time zone, else UTC. CRUD for
`/budgets`, `/savings-goals`, `…/contributions`. Notable: `/budgets/overview` (`month`,
`currency`), `/budgets/history` (`months` ≤ 24), `POST /budgets/copy` (`from_month`, `to_month`),
`/budgets/{id}/archive` (idempotent) and `/restore`; goal `PATCH` sets `state`, `DELETE` only
without contributions; contributions take `type` and `mode`; `DELETE …/contributions/{cid}` takes
`delete_transaction`; `GET /plan`, `PUT`/`DELETE /plan/{month}`. Unknown fields forbidden; amounts
JSON integers; nothing logged about amounts.

### Budgets, goals, and plans in the web app

- `/finance` Budgets has two tabs, Budgets and Month plan (`?view=plan`); Goals sits under
  Wealth. The Overview's summary cards show the budget and goals when present. Yup in
  `lib/budgets`, `lib/goals`. The web computes no spending, status, or progress. Keys
  `["workspaces", id, "finance", "budgets" | "goals" | "plan", …]`.

### Budget and goal limitations

- No subcategory, weekly, or yearly budgets; no per-month overrides of a recurring budget.
- Overlap check isn't a DB constraint.
- Alerts in-app, ~5 min delay; a last-day crossing after the final check isn't announced.
- Rollover ignores later corrections.
- Loan prepayments show in allocations, not the EMI line; RD installments not planned; no
  per-month savings plan.
- Currencies never combined. No AI insights, bank connections, or auto-categorization.

## Finance limitations and extension points (planned, not implemented)

- **Investment statement imports** (CAS, contract notes) would implement `PriceFeed` or record
  buys (see [Valuation strategy](#valuation-strategy)); none integrated. Bank statements import
  (see [Statement imports](#statement-imports)).
- Only auto-debit SIPs create transactions automatically. Overdue subscription or bill occurrences
  are listed up to the 60 most recent.
- No loan history before it was added; floating rates via rescheduling; interest per installment
  period (no daily-balance interest, fees, or bundled insurance).
- Editing a transaction that records a payment isn't blocked; the payment keeps its amounts.
- Not supported: conversion, split categories (shares with people go through
  [People](#money-owed)), attachments, bank connections, reconciliation,
  undo (except undoing a statement import).

## Notes and knowledge management

Notes, quick notes, and a daily journal in folders and tags, linked to each other and to tasks.

### Notes data model

Tables (migration `0012_create_notes`): `note_folders` (`parent_id` cascade), `notes`
(`folder_id` no ON DELETE; service moves notes out first), `note_tags` + `note_tag_assignments`,
`note_links` (source → target), `note_task_links`, `note_attachments` (metadata only). All links
cascade and use composite FKs on `(id, workspace_id)`, so the DB refuses cross-workspace rows.

`notes` columns with rules:

- `note_type` `note`/`quick`/`journal`; `title` 0–200 chars ("Untitled" or journal date when
  empty).
- `content`: ProseMirror JSON ≤ 1,000,000 chars, `content_format = prosemirror-v1`; `plain_text`
  derived on save, never client-sent.
- `folder_id` NULL = Inbox. `journal_date` set exactly for journals,
  `unique(workspace_id, journal_date)`.
- `is_locked` shows only the title in lists, search, previews (not encryption). Archived and
  trashed (timestamps) are read-only.
- `revision` from 1, counts title/content changes (optimistic concurrency). `updated_at` changes
  only with title/content; opening sets `last_opened_at`.

### Folders and tags

- Folders nest ≤ 8 levels; service refuses cycles (walks the tree), CHECK forbids self-parent.
- Folder delete requires `?notes=`: `parent` moves notes and subfolders up; `inbox`/`trash` moves
  every note inside there, then deletes the subtree.
- Tags unique per workspace by `normalized_name` (collapsed whitespace, trimmed, case-folded);
  tagging by name reuses or creates (concurrent-safe); rename onto another → 409; ≤ 50 per note.

### Editor content format

- Tiptap 3 with StarterKit, task lists, tables, lowlight code blocks; extensions defined once in
  `lib/note-content` for editor and Markdown.
- ProseMirror JSON is the only source of truth; Markdown never stored.
- `services/notes/content.py` validates node/mark types, depth, size, and links (`http(s):`,
  `mailto:`, internal note links only), and derives `plain_text` and outgoing links.

### Markdown conversion

`@tiptap/markdown` `MarkdownManager`: import `.md`/`.txt` (first heading or line is the title),
export or copy, Markdown-looking plain-text paste (HTML pastes keep browser formatting), quick
capture. Round trips tested; underline exports as plain text; images dropped (no image node).

### Autosave strategy

`hooks/use-note-autosave.ts`:

- Saves 800 ms after the last change; leaving saves at once and switching waits for it.
- One request at a time; no-op saves skipped.
- Sends `expected_revision`; stale → 409, nothing overwritten; user picks "Load their version" or
  "Keep mine".
- Network errors, 5xx, 429 retry after 1, 3, 8 s; then "Not saved" with Retry.
- "Saved" only after server confirms; leave warning on close/reload with pending changes.
- Metadata changes (pin, favorite, folder, archive, tags) don't touch the revision.

### Note linking and backlinks

- Note links are link marks with `href` `/notes?note=<uuid>`, so renames never break them.
- Each content save replaces `note_links` with existing same-workspace targets (deduped; self and
  foreign or unknown IDs ignored).
- `GET …/notes/{id}/links` excludes trashed notes. No graph view.

### Task integration

- `note_task_links`: task must be in the workspace (422), idempotent, removed with either side.
- `GET …/notes/{id}/tasks` uses the tasks API response type; tasks open via `/tasks?task=<id>`;
  the task dialog lists notes via `GET …/notes?task_id=`.

### Journal behavior

- One entry per day per workspace. `PUT …/notes/journal/{date}` gets or creates (201); concurrent
  first opens resolve to one entry; opening a trashed day restores it. `…/journal/today` uses the
  user's time zone, else UTC.
- Type and date are immutable; duplicating makes an ordinary note. Journals aren't in Inbox or All
  notes.

### Search architecture

- `GET …/notes?q=`: ≤ 8 words, each must match (case-insensitive) title, plain text, a tag, or the
  folder name; escaped `ILIKE` per word on SQLite and PostgreSQL. FTS could replace
  `repositories/notes.py`'s filter without API changes.
- `excerpt` is the start or text around the first match; the web highlights with `<mark>` by
  splitting text, never injected HTML.
- Locked notes: empty `excerpt` everywhere (list, dashboard, AI context, agent tools) and text
  never matched by notes or universal search; title, tags, folder still match.
- Filters: state, folder or Inbox, tag, type, task, favorite, pinned; sorts incl. recent and
  journal date; `pinned_first`; `limit` ≤ 100, `offset`. Views map to filters in `lib/notes`. No
  semantic search.

### Attachments

- Shared with [documents](#document-storage): metadata in `note_attachments`, bytes at
  `ORBIT_ATTACHMENTS_PATH/<workspace id>/<attachment id>` (`system/attachment_store.py`); UUID
  names, dirs `0700`, files `0600`, temp-file-then-rename, I/O in a worker thread.
- Upload: raw body with `?filename=` (name, not path), capped by `ORBIT_ATTACHMENT_MAX_BYTES`
  (10 MB) while reading. Type from extension, verified by leading bytes (PNG, JPEG, GIF, WebP, PDF,
  ZIP-based Office/OpenDocument) or no NUL bytes for text; declared type ignored
  (`utils/file_types.py`). ≤ 50 per note.
- Download needs the bearer token (web fetches a blob); always `Content-Disposition: attachment`,
  detected type, `nosniff`, sandboxing CSP.
- Files are deleted with the attachment, permanent note deletion (incl. empty trash), or the
  workspace; removed if metadata fails to save.
- Limits: local disk only (multi-instance cloud needs a shared volume; no object storage); not
  inline. Failed deletions (logged) leave orphans until the worker's [sweep](#document-storage).

### Notes API

Under `/api/v1/workspaces/{workspace_id}`; foreign IDs 404 in path, 422 referenced (folder, task).
CRUD for `/notes`, `/note-folders` (flat list), `/note-tags`. Notable: `POST /notes` takes `content`
or `text`; `GET /notes/counts`; `PATCH /notes/{id}` 409 on stale `expected_revision`; `DELETE` only
if trashed (else 409); `POST /notes/empty-trash`; `POST /notes/{id}/open`, `/trash`, `/restore`,
`/duplicate` (same folder and tags); `/notes/{id}/links`, `/tags` (by name), `/tasks`,
`/attachments`; folder `DELETE` takes `?notes=parent|inbox|trash`. Unknown fields forbidden
(`workspace_id`, `revision`, `plain_text`, `journal_date` in a body → 422); titles reject control
characters.

### Notes in the web app

- `components/notes/`; the URL holds view, folder or tag, search, and open note. With a note open
  the list is a drawer; details-panel visibility is in `localStorage`.
- Locking is a privacy cover (**Show content** per visit), not access control.
- Keys: `N` new note, `/` search. `QuickCaptureProvider` (app shell) saves quick notes to the Inbox
  and confirms before discarding text. Palette: new, quick, today's journal, recent, live search.
- Keys `["workspaces", id, "notes", …]`; an open note's query never refetches on its own (the
  editor owns it).

### Notes limitations

- Substring search only. Attachments on one machine, not inline.
- Whole-note conflict resolution; no live tab sync.
- In-app navigation while a save fails can lose the last changes.
- No templates, sharing, version history, graph view, AI features, or semantic search.

## Calendar and events

Events and recurring series per workspace; tasks and notes are linked by ID, never copied.

### Event data model

- Tables: `calendar_categories`, `calendar_events`, `calendar_event_exceptions` (cascade),
  `calendar_event_alerts` (each 1:1 with a reminder via `reminders.calendar_event_alert_id`),
  `calendar_event_notes`/`calendar_event_tasks` (both sides cascade), `calendar_preferences` (per
  user). `category_id` has no `ON DELETE`; the service clears it first. All FKs are composite on
  `(id, workspace_id)`. Migration `0013_create_calendar` also adds `tasks.scheduled_start`/
  `scheduled_end`.
- `calendar_events`: `start_local`/`end_local` are **the source of truth** (naive wall-clock,
  `end >= start` CHECK) in `timezone` (IANA; default user preference, else UTC). `start_at`/
  `end_at` = derived UTC bounds of the first occurrence; `until_at` = derived UTC end of the last
  (`NULL` = never ends). `all_day` = local midnight to midnight after the last day. `recurrence`
  `NULL` or versioned JSON. `status` `confirmed`|`cancelled`. `series_id` = series a split came
  from (not an FK).
- **Categories**: name unique case-insensitively; color from a fixed palette (`blue`, `green`,
  `amber`, `rose`, `violet`, `teal`, `orange`, `slate`; never CSS). First list creates Personal,
  Work, Meeting, Appointment, Birthday, Travel, Other. Hidden categories are excluded from ranges
  and agenda, not search.
- **Exceptions**: `skipped` or `modified`, keyed by **original local start**
  (`unique(event_id, original_start)`); `NULL` overrides follow the series. Moved ones store
  indexed UTC bounds so ranges find occurrences moved in.
- **Alerts**: ≤ 5 per event, 0-40,320 minutes before, unique per event.

### Recurrence strategy

Pure and unit-tested: `services/calendar/recurrence.py`, `occurrences.py`.

- **Rules, not rows**: occurrences generated per requested range; never pre-generated.
- Stored rule `{"version": 1, "frequency", "interval", "weekdays", "count", "until"}` →
  `dateutil.rrule`; no user RRULE text parsed. Daily; weekly (weekdays must include the start's);
  monthly on the start's day; yearly. Interval 1-99; 1-999 occurrences, until date (inclusive), or
  never.
- Monthly 29th-31st → last day of shorter months (`BYMONTHDAY=28,…,31;BYSETPOS=-1`); Feb 29 →
  Feb 28 in common years.
- **Identity** = event + original local start (`RECURRENCE-ID`): `OccurrenceResponse.id`, path
  `…/occurrences/2030-01-14T09:00`. Stable and deduplicated when moved.
- **Count** includes skipped occurrences; skipping never extends a series.
- **Scopes**: `this` writes an exception. `following` splits: original gets `until` the day
  before; new series (`series_id` back) keeps remaining count, alerts, links; later exceptions
  dropped. `series` edits the event; moving shifts all occurrences (weekdays too). Changing a
  series' times, zone, all-day, or rule **clears its exceptions**. Delete `this` = `skipped`
  exception; `following` truncates; at the first occurrence either deletes the series.
- A repeating event must end before its next occurrence; any event ≤ a year.

### Timezone handling

- Per-occurrence `local_to_utc` (same as reminders): stable across DST; skipped 02:30 → 03:30;
  repeated time → first. End = local start + local length.
- `GET …/calendar/range`: local dates `[start, end)` + viewer zone. Timed items match by instant
  against that zone's day bounds; **all-day events match by date** in any zone.
- Web drag converts viewer clock → event zone with `zonedTimeToInstant` (`utils/time-zones`).

### Calendar task integration

- Tasks' optional **scheduled block** (UTC, both or neither, end > start, ≤ a week, CHECK) is
  separate from the **due date**. `PATCH …/tasks/{id}` (`null` clears);
  `GET …/tasks?scheduled=false`. Ranges return `scheduled_tasks` and unscheduled `due_tasks`.

### Note integration

- `PUT/DELETE …/events/{id}/notes/{note}` (foreign note 422). `POST …/events/{id}/notes` creates
  an ordinary Inbox note via the notes service and links it; no note content in the calendar.

### Calendar reminder integration

- Each alert manages **one reminder** (unique, cascade) on the existing worker; no second
  scheduler. `commitment.kind = "calendar_alert"`; reminders API refuses edit/delete (409).
- Targets the **next confirmed occurrence whose alert time is still ahead** (respects skips,
  cancels, moves). All-day alerts count back from 09:00 on day one in the event's zone.
- **Re-pointed in the same transaction** as every change; cancel removes it.
- After firing, `ManagedFollowUp` (`scheduler/worker.py`) → `CalendarService.after_delivery` in
  the delivery transaction re-points it. Lookahead ≈ 400 days past max(now, series start).

### Calendar preferences

`calendar_preferences`, one row per user: default view, week start (`null` = browser locale),
working hours, task display toggles. `GET|PUT /api/v1/me/calendar-preferences` (defaults with
`updated_at: null` until saved). Zone is `users.timezone`; category visibility is per workspace.

### Calendar API

Under `/api/v1/workspaces/{workspace_id}/calendar`. Foreign event → `404 Event not found.`;
foreign category/note/task reference → 422.

- `GET /range` (`end` ≤ 92 days after `start`); `GET /agenda` (`limit` ≤ 100, opaque `cursor`);
  `GET /events` search (`q`, `category_id`, `limit` ≤ 100); `POST /events/{id}/duplicate` (no
  exceptions); `PATCH|DELETE /events/{id}/occurrences/{original_start}` with `scope`; link routes
  idempotent.
- Body times: local, whole minutes, no offset, years 2000-2200. Unknown fields (`workspace_id`,
  `series_id`, derived bounds) → 422. Search: escaped substring on title, description, location.

### Calendar in the web app

- `components/calendar/`; Month/Week/Day/Agenda in `?view=week&date=…`; overlap layout
  `layoutDay`. Drag and drop (mouse/pen only) is optimistic with rollback; dragging a task's
  due-date chip (month view, or the all-day row) to another day changes its due date; repeating events ask
  scope first; touch uses taps; dialogs are the non-drag alternative. Keys `N`, `T`, `M`/`W`/`D`/
  `A`, arrows. Query keys `["workspaces", id, "calendar", …]`, `["me", "calendar-preferences"]`;
  changes refetch reminders too.

### Calendar limitations

- Google/Outlook via [external integrations](#external-integrations); no CalDAV, `.ics`,
  attendees, free/busy, or AI scheduling.
- No `BYDAY` ordinals, hourly rules, or `RDATE`/`EXDATE` beyond skips.
- Exceptions moved before the series' first start aren't found by ranges.
- Alerts with nothing in ≈ 400 days wait for a series change; in-app only, poll granularity.
- No conflict flags; no dragging a task block across midnight. Search matches series only.
- Opt-in PostgreSQL suite covers SQL through the service; HTTP tests run on SQLite.

## Habits and routines

Habits run on a schedule; routines are step sequences run in one go. Code: `services/habits/`
(`schedule.py`, `progress.py` pure rules; `insights.py`; `service.py`, `routines.py`),
`repositories/habits.py`, `api/v1/habits.py`, migration `0014_create_habits`.

### Habit data model

- `habits`: kind `boolean`|`numeric`|`duration` (**immutable**); target `NULL` for yes/no,
  minutes for duration, float > 0 otherwise; unit numeric only; IANA zone; status `active`|
  `paused`|`archived`; icon from a fixed set, color from the calendar palette.
- `habit_schedule_versions` (JSON + effective date, unique per habit/date); `habit_pauses`
  (`[start, end)`, `end NULL` while ongoing); `habit_logs` (`UNIQUE (habit_id, day)`, stores the
  target in effect when logged); `habit_categories` (defaults Health, Fitness, Learning,
  Productivity, Personal, Finance, Lifestyle, Other on first read); `habit_tasks`, `habit_notes`.
  Composite FKs on `(id, workspace_id)`.

### Schedule representation

- `daily` (every 1-365 days from the version's first day), `weekdays`, `monthly` (listed days),
  `weekly_target` (`times_per_week` 1-7).
- Missing month days fall on the last day; days landing on one date count once.
- Weeks are always ISO Monday-Sunday, regardless of display preference.
- Changing a schedule adds a version from a date (default today), dropping versions from that
  date on; history never changes. Dated on/before start → replaces all. Same schedule → no-op.

### Completion history

Upsert per day: `completed` (target or value), `progress`, `skipped`; undo deletes. Future days
(habit's zone) and days outside the habit's dates are refused. Edits keep the logged target, so
raising a target doesn't make done days partial. _Completed_ = value ≥ stored target;
_partial_ = 0 < value < target.

### Streak calculation rules

Derived on read (`progress.py`).

- **Periods**: fixed-day: per due day _met_, _skipped_, _pending_ (today), else _missed_ (past
  partial = missed). Weekly target: per week, needs `min(times_per_week, tracked non-skipped
days)`; needing nothing = skipped; mid-week schedule change splits the week.
- **Streaks**: consecutive met periods in the current unit (days or weeks). Skipped/paused are
  neutral, missed ends, pending doesn't yet. Switching between fixed-day and weekly ends the run.
- **Rates**: met / (met + missed); nothing due → `null`, not 0%.
- Non-due completions count toward totals, not streaks.

### Routine execution model

- `routines`/`routine_steps`: weekdays (empty = every day); step links to habit/task/note are
  plain FKs that clear on delete (service checks workspace). Edits replace the step list by ID.
- `routine_sessions`/`routine_session_steps` copy steps at start, so past sessions never change.
  Session `active` → `completed`|`abandoned`; partial unique index allows one active session
  (second start 409). Settling the last pending step (with at least one completed) finishes the
  session as `completed`; notes stay editable after.
- Completing a step linked to a yes/no habit logs that habit for the session's day in the same
  transaction unless already logged; other kinds and tasks are left to the user.

### Reminder and calendar integration

- `habit_reminders`: ≤ 5 times per habit/routine, optional weekdays; each manages one reminder
  (`reminders.habit_reminder_id`, kind `habit_reminder`) like calendar alerts: next due day not
  done or skipped (weekly: each day until met), re-pointed in the same transaction, moved on by
  `ManagedFollowUp`. Pause/archive cancels. Reminders API refuses edits (409).
- `GET …/habits/calendar` computes timed habits/routines on due days (no event rows; weekly
  targets omitted; not draggable). `calendar_preferences.show_habits` (default on).
- Tasks and notes created from habits are ordinary, linked records.

### Timezone behavior

Entries keyed by local date in the habit's zone (default user preference, else UTC); "today" uses
it. Changing the zone doesn't rewrite history. Today view takes the viewer's zone. Reminders are
wall-clock, converted per occurrence.

### Habits API

Under `/workspaces/{workspace_id}`; CRUD for `/habits/categories`, `/habits`, `/routines`.

- `PATCH /habits/{id}`: `schedule` + optional `schedule_from`; `status` pauses/archives/restores.
- `GET /habits/today?date=&timezone=`; `GET /habits/{id}/history` and `GET /habits/analytics`
  (≤ 366 days; trend = rate change between halves); `GET /habits/calendar` (`end` exclusive).
- `PUT|DELETE /habits/{id}/log/{date}`; `PUT …/reminders` replaces times.
- Sessions: `/routines/{id}/sessions[/{session_id}]`, `PATCH …/steps/{step_id}`, `POST …/note`.
- Errors: 404 outside workspace; 422 invalid, future days, foreign links; 409 second active
  session, ended session, taken category name.

### Habits in the web app

- `components/habits/`, side rail `@5xl/habits`; `?view=` Today (default), All habits, Routines,
  Analytics, Templates, Archived; details `?habit=`, `?routine=`.
- Templates (`src/lib/habits/templates.ts`) only prefill forms. Check-offs optimistic with
  rollback. Encouraging wording; no points or badges in Habits.
- `cheerFor`: celebration when the API reports the target met; bigger on streak milestones (3, 7,
  14, 21, 30…) and the day's last habit; respects reduced motion.

### Habit limitations

- No monthly targets or "every other week"; kind immutable; no snoozing.
- Reminder lookahead ≈ 400 days (routines two weeks), poll granularity.
- Calendar entries not draggable; steps complete only yes/no habits, never tasks.
- Streaks and rates computed from the whole log on read; no cached summary.
- Opt-in PostgreSQL suite covers SQL through services; HTTP tests on SQLite.

## Documents and the personal vault

A document is a record first: it can exist without a file, and replacing the file keeps versions.

### Document data model

- Tables: `document_folders` (self `parent_id`, `ON DELETE CASCADE`), `document_categories`
  (unique normalized name), `documents` (`folder_id`, `category_id` no `ON DELETE`; service
  moves/clears first), cascading `document_versions`, `document_tags` (unique per document),
  `document_renewals`, `document_links`, and `reminders.document_id`. Composite FKs on
  `(id, workspace_id)`; migration `0015_create_documents`.
- `documents`: up to 20 custom `{label, value}` text details (no typed schemas); reminder days
  0-365 before (≤ 6), time, zone. Denormalized current version (`file_*`, `current_version_id`)
  updated in the same transaction; CHECK keeps `current_version_id` and `file_size` together.
- `document_versions`: number from 1 (highest current), SHA-256, `blob_id`, `restored_from`.
- Archive/trash are timestamps. Trashed = read-only (409), only they can be permanently deleted.
  Archived stays editable; reminders stop.
- Default categories (Identity Documents, Employment, Salary & Payslips, Tax & Compliance,
  Banking, Insurance, Vehicle Documents, Property, Medical Records, Education & Certificates,
  Receipts & Invoices, Warranties, Travel, Other) on first list; concurrent first requests
  resolve to one set.

### Folders

≤ 8 levels; moves into self or a descendant refused (CHECK forbids self-parent). Delete
`?documents=`: `parent` moves contents up; `unfiled` deletes subfolders, documents folderless;
`folder` moves to `target_id` (not inside). Never deletes documents, including trashed/archived.

### Document storage

- Shared with note attachments: `system/attachment_store.py`,
  `ORBIT_ATTACHMENTS_PATH/<workspace id>/<blob id>`; UUID names, dirs `0700`, files `0600`,
  `.partial` then rename, I/O in a worker thread, behind a `FileStore` protocol.
- Upload: stream with limit (`ORBIT_DOCUMENT_MAX_BYTES`, 25 MB default) → type check → write →
  metadata; on failure roll back and delete the file.
- Dedup within one document only; files never shared across documents.
- Blobs are deleted after metadata commits, only when no version references them.
- Orphan sweep every 6 h (reminder worker): unreferenced blobs and `.partial` files older than
  1 h; non-UUID names never touched.

### File validation

- Accepted: PDF, JPEG, PNG, WebP, DOCX, XLSX, PPTX, TXT, CSV; others (HTML, SVG, executables,
  archives) 415. Extension picks the type; magic bytes must match; Office ZIPs must contain
  `word/document.xml`/`xl/workbook.xml`/`ppt/presentation.xml` (directory only, no
  decompression); text has no NUL. Declared type ignored.
- File names: last segment, no control chars or leading dots, ≤ 255 chars; never used as a path.

### Security and privacy

- Foreign IDs: 404 in path, 422 as reference.
- Downloads only via `…/documents/{id}/file`, `…/versions/{version}/file` with the bearer token;
  no public/signed URLs, no paths or blob IDs in responses. Headers: `Content-Disposition:
attachment`, `X-Content-Type-Options: nosniff`, `Content-Security-Policy: default-src 'none';
sandbox`, `Cache-Control: private, no-store`.
- Previews via object URLs with the detected type: PDF (iframe), PNG/JPEG/WebP, TXT/CSV (first
  100,000 chars as React text). Never rendered as HTML.
- `DocumentSummaryResponse` (lists, search, overview, reminders) omits number, amount, notes,
  custom details. Search never matches numbers. Logs: IDs and counts only.
- Files never leave the API's machine.

### Encryption

Orbit does **not** encrypt documents at rest; not end-to-end encrypted. Rely on `0600`, API
authorization, and full-disk encryption. App-level encryption was deferred: with the key on the
same machine it adds key rotation, recovery risk, and `cryptography` for little gain. A proper
design: per-file AES-GCM with random nonce, key ID per version, keys outside DB and attachments,
rotation command, exports decrypting via the API. Treat backups and exports as sensitive.

### Versioning

`POST …/versions` adds a new current version. `…/versions/{id}/restore` adds a copy sharing the
blob (`restored_from`). Current version can't be deleted (422). Concurrent uploads race on unique
`(document_id, number)`; loser 409.

### Expiry tracking

- `expiry_status` derived on read (today in user's zone): `none`, `expired`, `expiring` (≤ 30
  days), `valid`. Filters `expires_within`, `expired=true`, `renewal_within`.
- `POST …/renew` replaces dates and records old/new in `document_renewals`; the new copy is a new
  version.

### Reminder integration

- ≤ 1 reminder per document (`reminders.document_id`, unique, cascade, kind `document`).
- Alerts per tracked date (expiry, renewal, review) × reminder day at the reminder time (09:00
  default) in the document's zone; points at the **earliest alert still ahead**; never sent late.
  Description carries only the date, never the document number.
- Re-pointed in the same transaction as every change; archive/trash removes it.
  `DocumentReminders.after_delivery` via `ManagedFollowUp`. Reminders API refuses edit (409).

### Cross-module links

`document_links`: one nullable cascading composite FK per kind (note, task, event, transaction,
loan, subscription/bill, deposit, holding, asset); CHECK exactly one set. Linking is idempotent;
foreign records 422. `GET …/documents/link-candidates?kind=&q=`;
`GET …/documents?linked_kind=&linked_id=` powers other modules' Documents sections.

### Search and filters

`q`: ≤ 8 words, all must match (escaped `ILIKE`) title, description, file name, issuer,
provider, notes, tag, category, or folder name. No content indexing. Filters include state
(`active`, `archived`, `trashed`, `any`), file kind (`pdf`, `image`, `text`, `office`, `none`),
folder with subfolders, unfiled, unclassified. `limit` ≤ 100.

### Export and backup

`POST …/documents/export` (`document_ids`, `folder_id`, `category_id`, or all not trashed;
`include_versions`): ZIP in a private temp file with `metadata.json`, folder paths, `Unfiled/`,
and `<name> (versions)/v<n> <name>`. Collisions get " (2)"; segments sanitized. Includes
document numbers. Full backups copy DB and attachments together
([development.md](development.md#backups)); see
[Backup, restore, and data portability](#backup-restore-and-data-portability).

### Documents API

Under `/api/v1/workspaces/{workspace_id}`; CRUD for `/documents`, `/document-folders`,
`/document-categories`.

- `POST /documents/upload?filename=&title=&folder_id=&category_id=` (raw body);
  `POST /documents/{id}/versions?filename=&note=`.
- `GET /documents/overview`, `/counts`, `/settings` (limits), `/tags`.
- `POST /documents/empty-trash`, `/documents/{id}/open`, `/trash`, `/restore`, `/renew`.
- `PUT|DELETE /documents/{id}/links/{kind}/{record}`.
- Errors: 404, 413 over limit, 415 type, 422 invalid, 409 trashed, taken name, version race.
  Unknown fields forbidden.

### Documents in the web app

- `components/documents/`; state in the URL; rail with views, folder tree, categories, tags.
- Uploads one at a time with per-file status (`fetch` has no upload progress).
- Code: `src/api/documents`, `src/hooks/use-documents.ts`, `use-document-commands.ts`,
  `src/lib/documents`; folder trees shared with notes in `src/utils/folders`, the rail's tree,
  rail entries, and folder dialogs in `src/components/folders/`, tree state in
  `src/hooks/use-folder-tree.ts`.

### Document limitations

- No encryption at rest, OCR, AI extraction, export import, or sharing.
- Single machine; multiple API instances need a shared volume.
- Uploads read into memory (25 MB default, 200 MB max). Previews load whole files; no Office.
- Reminders use the stored zone, not later user zone changes.
- Exports need temporary disk space.
- Opt-in PostgreSQL suite covers SQL; HTTP tests on SQLite.

## Watchlist

Movies and series at `/watchlist` (Library in the sidebar).

### Data

`watch_items`: `kind` `movie`/`series`; `status` `want`/`watching`/`watched`/`dropped`;
`runtime_minutes` (series: typical episode); `season_episodes` (JSON episode counts per season, no
specials); `progress_season`/`progress_episode` (last watched, series only); `rating` 1-10 = half
stars of five; `source_id` (TMDB ID, unique per workspace and kind); `poster_blob_id` (attachment
store); `position` (queue order).

- Service keeps dates consistent: start sets `started_at`; finish sets `finished_at` (set exactly
  while watched) and, with known seasons, the last episode; back to `want` clears progress and
  dates.
- `POST …/next-episode` walks known seasons and marks watched on the last episode (no counts:
  just counts up). `POST …/move-to-top` puts a title first.

### Title lookup (TMDB)

- Opt-in per workspace (**Settings → Watchlist**, `PUT …/watchlist/lookup/key`, v3 key or v4
  token). Verified via TMDB `/authentication`, stored Fernet-encrypted in `watchlist_settings` with
  the AI key (`ORBIT_AI_SECRET_KEY` or `ai-secret.key`), never returned. `PUT …/lookup`
  pauses/resumes; `DELETE …/lookup/key` forgets.
- `GET …/watchlist/search?q=&kind=&language=` sends only the phrase. `kind` uses
  `/search/{movie,tv}` (≤ 20) instead of `/search/multi` (≤ 12); `language` (ISO 639-1) keeps
  results whose `original_language` matches, filtered by Orbit (display stays English). Adding a match fetches details and a `w342`
  poster once; a failed poster download is skipped, not a failed add. `POST …/items/{id}/refresh`
  refetches (new seasons).
- Browser never contacts TMDB: `GET …/items/{id}/poster`; thumbnails via
  `GET …/watchlist/search/poster?path=` (path validated). Adapter `providers/media/tmdb.py` (shared
  client, catalog per key). UI shows TMDB's required attribution.

### Suggestions

- `GET …/watchlist/suggestions` (lookup on): seeds are up to 6 looked-up titles, liked first
  (rating ≥ 7, weight rating/10), then watching, watched, queued; dropped and low-rated titles
  never seed. Sends only their TMDB IDs (`/{movie,tv}/{id}/recommendations`). Results are scored
  by seed weight and rank, summed across seeds, minus anything on the watchlist (dropped too);
  ≤ 24, each with up to 3 `because` titles. Not cached server-side.
- `POST …/ai/watchlist/suggestions` (`services/ai/watchlist_assist.py`): needs AI on and the
  `watchlist` AI module; checked before any TMDB call. The model sees the watchlist (title, kind,
  year, genres, status, rating; never notes, platform, recommended by) and the candidates by
  reference (`C1…`), and returns ≤ 8 refs with a reason. Unknown or repeated refs are dropped, so
  every pick is a real TMDB title. Nothing is saved; adding uses `POST …/items` with `source_id`.

### Web

`components/watchlist/`, rail `?view=` **Up next**, **For you** (suggestions, "Pick for me" when
AI may read the watchlist), then one per status. A type filter (all, movies, series) applies to
every view; status views also sort by queue order (watched: recently finished) or name.
"Watch tonight" suggests by time and genre; manual entry always possible. Logic in
`lib/watchlist`.

### Backup

Module `watchlist`: `watch_items` + posters (`FILE_COLUMNS`), JSON/CSV export.
`watchlist_settings` excluded (the encrypted key never leaves the server).

### Limitations

Universal search covers title, platform, recommended by, notes, overview (opens
`/watchlist?title=<id>`); optional dashboard widget. The agent has no watchlist tools (its modules
deliberately omit the AI `watchlist` module). No per-episode history or
rewatch log (refinishing replaces `finished_at`), no poster uploads.

## Books

A reading list at `/books` (Collections in the sidebar), built like the Watchlist.

### Data

Migration `0069`. `books`: title, `authors` and `subjects` (JSON lists), `published_year`,
`page_count`, `format` `print`/`ebook`/`audiobook`, `status` `want`/`reading`/`read`/`dropped`,
`rating` 1-10 (half stars), notes, recommended by, `source_id` (Open Library work key, unique
per workspace), `cover_blob_id` (attachment store), `position` (queue order), start and finish
dates. Progress is `current_page` when the page count is known, otherwise `progress_percent`;
CHECKs allow at most one, in range. `book_highlights` (composite FK to the book, cascade): text,
optional page, note. `book_settings`: `lookup_enabled`.

- `services/books/progress.py` (pure): changing the page count converts progress (page ↔
  percent) so nothing is lost; values clamp into range.
- Service keeps dates and progress consistent: logging progress starts a book; reaching the
  last page or 100% marks it read; `read` sets progress to the end and `finished_at`; reading
  again from `read` starts over; back to `want` clears progress and dates.
- `POST …/items/{id}/move-to-top` puts a book first. Highlights: `GET …/highlights?book_id=`,
  `POST …/items/{id}/highlights`, `PATCH`/`DELETE …/highlights/{id}`; a page past the book's
  page count is refused (422).

### Book lookup (Open Library)

- Opt-in per workspace (**Settings → Books**, `PUT …/books/lookup`); no key or account. Off
  returns 409 from search and looked-up adds.
- `GET …/books/search?q=` sends only the phrase (`/search.json`, ≤ 12 works). Adding a match
  (`source_id`) fetches the work and up to 10 author names, and downloads its `L` cover once; a
  failed cover is skipped, not a failed add. The person's page count, format, and status are
  kept, since editions differ.
- Browser never contacts Open Library: `GET …/items/{id}/cover`; thumbnails via
  `GET …/books/search/cover?id=`. Covers redirect to the Internet Archive; the adapter
  (`providers/books/open_library.py`, generic User-Agent) follows only HTTPS redirects to
  `openlibrary.org` or `archive.org` hosts.

### Suggestions

- Open Library has no recommendations API, so `GET …/books/suggestions` (lookup on) derives them
  (`services/books/suggestions.py`, pure). Seeds are up to 8 looked-up books weighted as in
  Watchlist (rating ≥ 7, then reading, read, queued; dropped and low-rated never seed). Their top
  3 authors and 3 subjects (broad and cataloging subjects skipped) are each searched once, one at
  a time, by popularity. Only those author names and subjects are sent.
- Results are scored by seed weight and rank, summed across searches, minus anything on the list
  (by work key, or title and first author); ≤ 3 per author, ≤ 24 in all. Each has the `author` it
  was found by, or null, and up to 3 `because` titles. A failed search is skipped; 503 only when
  all fail. Not cached server-side.
- `POST …/ai/books/suggestions` (`services/ai/books_assist.py`) works like Watchlist's: needs the
  `books` AI module, checked before any Open Library call. The model sees the list (title,
  authors, year, subjects, status, rating; never notes, highlights, progress, or recommended by)
  and picks ≤ 8 candidates by reference, with reasons. Nothing is saved.

### Web

`components/books/`, rail `?view=` **Up next** (hero, Continue reading with +10 pages or +10%,
queue, recently finished), **For you** (suggestions, "Pick for me" when AI may read books), one
per status (format filter, sort by queue, title, or author), and
**Highlights** (grouped by book, filterable). The book sheet sets status, progress, format, and
rating at once, holds the book's highlights, and saves details together. `?book=<id>` opens a
sheet. Logic in `lib/books`; reuses the Watchlist's `ChoiceChips` and `StarRating`.

### Backup

Module `books`: `books`, `book_highlights`, `book_settings`; covers via `FILE_COLUMNS`; JSON
and CSV (ZIP) export.

### Limitations

Universal search covers books (title, authors, recommended by, notes, description; opens
`/books?book=<id>`) and highlights (passage, note, book title; open their book); optional
dashboard widget (reading, with +10 pages or +10%, and up next). The assistant and agent can add
a book (`add_book`, migration `0070`; needs the `books` AI module; entered as stated, never looked
up), but don't answer questions about the list. No reading sessions or per-day history (re-reading replaces `finished_at`); no ISBN
scan or cover uploads.

## Saved links

`/saved` (Library). Called bookmarks in API, tables, and code; `saved_searches` is unrelated.

### Data

- `bookmark_collections`: names unique per workspace ignoring case and spacing, max 50.
- `bookmarks`: `url` `http`/`https` with host, ≤ 2,048 chars; `kind`
  `link`/`article`/`video`/`reel`/`repo`/`tool`; `status` `reference`/`later`/`done`; `tags` JSON,
  ≤ 10; `collection_id` composite FK `(collection_id, workspace_id)` (deleting a collection
  unfiles its links first).
- One save per URL per workspace (409 with the existing link), checked in the service, not a
  unique index: long non-ASCII URLs can exceed PostgreSQL's index row size.
- Saving never fetches. `services/bookmarks/urls.py` infers missing kind/title/status from the URL
  (reel, video, repo, article hosts and paths); reels, videos, articles start `later`, else
  `reference`; default title host + last path segment.
- `POST …/items/{id}/opened` counts an open without touching `updated_at`.

### Link previews (opt-in)

- Off by default (`bookmark_settings`, **Settings → Saved**, `PUT …/bookmarks/settings`). When on,
  the web calls `POST …/items/{id}/preview` after a save.
- `services/bookmarks/preview.py` parses `<head>` (stdlib parser): OG/Twitter tags, `<title>`,
  icon (else `/favicon.ico`). Sets `preview_description`, `previewed_at`; replaces the title only
  while it is the URL default; upgrades `link` to `video`/`article` per `og:type`.
- Image ≤ 2 MB, icon ≤ 256 KB, kept only if magic bytes are JPEG/PNG/GIF/WebP (icons also ICO),
  never SVG. Rows in `bookmark_previews` (`role` `image`/`icon`; `id` names the attachment file).
  Refresh replaces rows and deletes old files after commit. `GET …/image`, `…/icon` (204 when
  absent) with `nosniff`, `default-src 'none'`.
- SSRF guard `providers/web/link_preview.py`: ports 80/443, no URL credentials; every resolved
  address must be public (`is_global`, not multicast, IPv4-mapped unwrapped); connects to the
  checked IP with real name in `Host` and `sni_hostname` (defeats DNS rebinding); fresh client,
  `trust_env=False`, no cookies, ≤ 4 rechecked redirects, 512 KB HTML, 8 s total.
- Errors: fetch 502, blocked 422, previews off 409. Tests fake `app.state.link_previews`.

### Web

`components/bookmarks/`, rail `?view=` (All links, Pinned, Read & watch later, Reels & videos, Not
in a collection) and `?collection=`. Opens use `noopener noreferrer` and count. Pasting a link
outside a text field saves it into the shown collection; palette paste offers
`/saved?add=<url>`. Logic in `lib/bookmarks`.

### Backup

Module `bookmarks` ("Saved"), preview files via `FILE_COLUMNS` `bookmark_previews.id`; JSON/CSV
(one file per table).

### Limitations

Previews see only what signed-out visitors see (Instagram often nothing). No extension, share
target, dashboard widget, agent tool, or browser-bookmark import.

## Places

`/places` (Library): visited and wishlist on a world map; tally against 195 countries (UN members
and observers), share of world, continents.

### Data

`places`: `country_code` ISO alpha-2 validated by `services/places/countries.py`;
`latitude`/`longitude` both or neither; `status` `visited`/`want_to_visit`; `visited_on` visited
only (CHECK; cleared on moving to wishlist). One row per place, no visits table. `place_settings`
(no row = online maps off).

### Online maps and place search (opt-in)

- Off by default (`PUT …/places/settings`); server can forbid via `ORBIT_ONLINE_MAPS_ENABLED=false`.
- Offline: bundled Natural Earth 1:50m (`world-atlas`, ISO numeric ids mapped in
  `lib/places/countries.ts`) in MapLibre GL, no network.
- Online: tiles from `ORBIT_MAP_STYLE_URL` (OpenFreeMap default, sent in settings response).
  `POST …/places/search` via `providers/geo/nominatim.py` to `ORBIT_GEOCODER_URL`: phrase only,
  generic User-Agent, 1 req/s server-wide (Nominatim policy), 256-entry in-memory cache. Errors
  502; maps off 409. Tests fake `app.state.geocoder`.

### Web

`components/places/`, rail `?view=` Your world, Visited, Want to go. Flags from `flag-icons`
(`country-flag.tsx`, lazy). `world-map.tsx` lazy-loads MapLibre and shapes, points MapLibre 6
at its bundler-emitted worker (`setWorkerUrl`), converts `oklch` tokens for theming; tests mock it (no WebGL in jsdom). Logic in `lib/places`; dashboard widget.

### Backup and search

Module `places`: both tables, JSON/CSV. Universal search: name, city, note.

### Limitations

No reverse geocoding, import, repeat visits, or agent tool (a trip's destinations are the closest
thing to visits; see Trips). Countries missing from the 1:50m shapes and pinless places count but
don't show on the offline map.

## Trips

`/trips` (Collections): trips with dates, destinations taken from Places, a day-by-day
itinerary, a packing list, bookings with their tickets in Documents, and a budget with its
expenses in Finance, on the calendar and with a reminder. Workspace-wide, like Places.

### Data

Migration `0060`, three new tables (RLS on PostgreSQL); no existing table changes.

- `trips`: name, note, `start_on`/`end_on` (both or neither; no dates means an idea; end on or
  after start; at most 366 days). Unique `(id, workspace_id)` for the children's composite keys.
- `trip_destinations`: `(trip_id, workspace_id)` and `(place_id, workspace_id)` composite foreign
  keys (the latter through `uq_places_id_workspace`), both `CASCADE`, so deleting a place takes it
  off its trips; one row per place per trip; `position` is the route order. At most 30 per trip.
- `trip_itinerary_items`: day, optional start and end time (end only with a start, not before
  it), title, location (free text), note. The day must fall within the trip's dates when set;
  items left outside by a date change are kept and shown apart. At most 500 per trip.
- `trip_packing_items` (migration `0061`): label, category (`clothes`, `toiletries`,
  `documents`, `electronics`, `health`, `other`), quantity 1–99, packed, `position` in the order
  added. Names are unique per trip ignoring case and spacing. At most 300 per trip.
- `trip_bookings` (migration `0062`): kind (`flight`, `train`, `bus`, `ferry`, `stay`, `car`,
  `activity`, `other`), title, provider, confirmation `reference`, `starts_on` with an optional
  time, an optional end day and time (an end time needs an end day; not before the start),
  location, note, and `document_id` (a ticket or voucher in Documents, `SET NULL`; the service
  checks it's in the workspace). Bookings may fall outside the trip's dates (a flight the night
  before). At most 100 per trip.
- `0062` also adds `reminders`, `reminder_time`, and `timezone` to `trips` (plain `ADD COLUMN`
  with defaults, no rebuild), `trip_id` to `reminders`, and `trip_id` to `record_links`. On
  SQLite the last two rebuild `reminders` and `record_links` in batch mode, with foreign keys off.
- `0063` adds a nullable `budget` (minor units) and `budget_currency` to `trips` (plain
  `ADD COLUMN`, no rebuild; set together or not at all, checked by the API) and
  `trip_transactions`: a link from a trip to a Finance expense or refund. Composite keys to
  `trips` and to `finance_transactions(id, workspace_id)`, both `CASCADE`, so deleting either
  side removes only the link; a transaction counts towards at most one trip (unique
  `transaction_id`). No column on `finance_transactions`. At most 500 per trip.

### API

`/workspaces/{id}/trips`: list (dated by start, then ideas newest first), create, get, patch
(dates change as a pair), delete. `…/{trip}/destinations` (POST a `place_id`; `PUT …/order` with
every destination once; DELETE one) returns the trip. `…/{trip}/itinerary` CRUD.
`…/{trip}/packing`: list, add one, `POST …/bulk` (starter lists and copies; names already on the
list are skipped; returns the whole list), `PUT …/packed` (tick or clear everything), PATCH and
DELETE one. `…/{trip}/bookings` CRUD (by start day, untimed first); `GET …/trips/bookings`
lists every trip's bookings with the trip's name, for the calendar. A trip carries
`itinerary_count`, `packing_total`, `packing_packed`, and `booking_count` for cards and the rail,
and `reminders`, `reminder_time`, and `timezone` (the user's zone when not given), and `budget`,
`budget_currency`, `spent` (expenses less refunds in the budget's currency; 0 without a budget),
and `expense_count`.

`…/{trip}/spending` returns the budget, totals per currency (never converted; the budget's
first, then by most spent), totals per category in the first currency, and the expenses newest
first. `POST …/spending` records a new expense in Finance (`FinanceService.create` in the same
transaction as the link, so Finance's rules apply: an account in the workspace, an expense
category) and links it; `POST …/spending/expenses` links existing expenses or refunds (idempotent
for ones already on this trip); `GET …/spending/suggestions` lists unlinked expenses and refunds
from the day before the trip to the day after it (none without dates); `DELETE
…/spending/{transaction}` unlinks one and keeps the transaction. Each returns the new summary.

Unknown or foreign trips, places, items, documents, and transactions are 404 (income and
transfers too: they aren't spending); a place or packing name already on the trip, an expense
already on another trip, or a full trip, 409.

### Reminder

One managed reminder per trip (`reminders.trip_id`, managed kind `trip`, "Managed in Trips"),
pointed at the earliest alert still ahead (`services/trips/reminders.py`, pure): 7 days, 1 day,
and 0 days before the trip starts, and the day before each booking, at the trip's reminder time
in its zone. Re-pointed in the same transaction as every change to the trip or its bookings, and
by `after_delivery` once it fires; turning reminders off, or a trip without dates or in the
past, has none. Titles name the trip or the booking ("Japan starts in 7 days", "Check-in
tomorrow: Ryokan"), never confirmation codes or providers. Deleting the trip cascades to it.

### Web

`components/trips/`: the list (a spotlight on the next trip with its countdown and itinerary and
packing meters, Coming up as cover cards, and a side column with travel stats, Ideas, and Past
trips) and `/trips/[tripId]`: a cover in the trip's colour (`tripTone`, stable per id) with dates,
countdown, and route, then rail `?view=` Overview (route timeline with move up/down and remove;
add from your places or a new place through the Places dialog; packing and itinerary summaries),
Itinerary (a day strip, every day of the trip with untimed items first and that day's bookings
above them, quick add per day), Bookings (`trip-bookings.tsx`: one-tap starts per kind, cards by
start day marked with the trip's day or "Before the trip", confirmation codes, a link to the
ticket in Documents; the form names start and end per kind, such as Check-in and Check-out), and
Packing (progress ring, a card per category with quick add such as "3 t-shirts", starter lists in
`lib/trips/packing.ts`, copy from another trip, tick all or clear every tick; ticking is
optimistic), and Budget (`trip-budget.tsx`: a ring of spent against the budget with what's left
or over, other currencies listed apart, expenses with Remove from trip, bars by category; Record
expense opens a form that saves to Finance, paid from the default account unless another is
chosen, and Add from Finance picks from the suggestions). The trip form sets the reminder (on or
off, and its time) and the budget (amount and currency); the overview has Budget and Related
cards (links to tasks, notes, and documents). Phase (`idea`, `upcoming`, `ongoing`, `past`) and the countdown come
from the dates and today in `lib/trips`.

### Backup and search

Module `trips`: all six tables, JSON/CSV. Destinations need their places and expenses their
transactions, so back up Places and Finance with Trips; a link whose transaction is missing is
skipped on restore. Universal search: name and note (status `idea` or `planned`).

### Across Orbit

- **Calendar:** dated trips span their days and bookings sit on the day they start, as read-only
  all-day items in every calendar view and the dashboard's Today list (`tripDatesBetween` in
  `lib/trips`, from the trip list and `GET …/trips/bookings`; nothing stored). Bookings are all
  day, their time in the title, because their times have no zone. They open the trip.
- **Links:** a trip is a link subject like a person, place, or savings goal, so tasks, notes, and
  documents (such as a visa) can be related to it.
- **Map:** the overview's Destinations card draws the route on the Places map (`WorldMap` with
  `route`: pins in order joined by a line, zoomed to them, not clustered) once a destination has a
  position; online tiles only with Places' online maps on.
- **Dashboard:** a Trips widget (`trips`, off by default): the trip under way or next with its
  countdown, route, and packing, and the next two after it.
- **Briefing:** source `trips` (`services/trips/outlook.py`, pure): trips under way and starting
  within the horizon, and bookings starting today, as names, places, and dates (never codes,
  notes, or money). The dashboard greeting shows a chip ("Day 2 of Japan", "Japan in 3 days") and
  today's bookings. Each trip also carries a check, worked out without AI: its booking count
  and its nights from today on that no stay booking covers. The greeting adds a chip for the
  nearest trip under way or starting within a week ("Lisbon: nothing booked", "Japan: 2 nights
  without a stay"), linking to its bookings. Snapshots stored before the check read as nothing
  flagged. The trip reminder counts as shown by the section. An AI summary sees the section,
  check included, only with the `trips` AI module.
- **AI:** a `trips` AI module (off by default). The assistant routes trip questions ("trip",
  "flight", "hotel", "packing", …) to a block of trips under way, coming up (with their bookings'
  kind, title, day, time, and location), ideas, and recent past trips; budgets and spending only
  when `finance` is readable too. The agent's `get_trips` reads the same block. `POST
/workspaces/{id}/ai/trips/{trip}/packing` suggests up to 25 things to pack that aren't on the list
  (`services/ai/trips_assist.py`): the model sees the trip's months and length, its destinations,
  its booking kinds, and the list's labels, never its name, note, booking details, or budget.
  Nothing is saved: Packing's "Suggest with AI" opens the ideas ticked, and the ones kept are added
  through the bulk add.
  The same service has four more helpers, none of which save anything:
  - `…/itinerary` (body `pace`, `focus`) plans the trip's days around what's already planned and
    booked. Ideas outside the trip's dates are dropped, as are repeats and ends before starts.
    "Plan with AI" in the trip's menu (dated trips that aren't over) lists them by day, ticked;
    the kept ones are added one by one.
  - `…/brief` returns a summary plus "good" or "attention" points: nights without a stay, empty
    days, packing progress, and spending against the budget (only with `finance`). It is the
    Overview's "Trip check" card, asked for on demand.
  - `…/recap` writes a Markdown look back at a trip. Past trips' card offers "Write a recap",
    which can be copied or saved as a note.
  - `…/booking-draft` (body `text`, up to 6000 characters) reads a pasted confirmation into a
    booking's kind, title, provider, reference, dates, times, and location. A new booking's
    "Paste a confirmation" box fills the form, and the person saves it.

  The model sees the trip's name, dates, destinations, itinerary, and bookings' kind, title,
  times, and location. It never sees booking references, providers, or notes, except in the
  pasted text the person sends on purpose.

### Limitations

The route map is straight lines between stops, not travel routes. No weather. Spending in other
currencies isn't converted to the budget's.
Expenses aren't linked to a trip automatically, and a split expense counts in full.

## People

`/people` (Plan): the people who matter, with birthdays, anniversaries, and named yearly dates,
a reminder before each one, the money between you, gift ideas, and their dates on the calendar,
in the briefing, and in the assistant.

### Data

`people`: name, `relationship` (family, partner, friend, colleague, other), optional phone,
email, and note, `favorite`, and when date reminders fire (`reminder_time`, IANA `timezone`,
default the user's zone, else UTC). `person_dates` (migration `0048`): `kind` birthday,
anniversary, or other (with a `label`), `month`/`day`, optional `year` (1900-2100; gives ages and
years together), optional `remind_days_before` (0-30, `NULL` = no reminder), `position`. One
birthday per person (partial unique index); composite FKs keep dates in the person's workspace.
`PATCH` with `dates` replaces them all. 29 February is allowed without a year or in a leap year,
and falls on 28 February in other years.

### Reminders

One managed reminder per person (`services/people/dates.py`, pure): the soonest alert still ahead
across their dates (`date − days_before` at `reminder_time` local), one-time, re-pointed in the
same transaction as every change and by `after_delivery` once it fires (so it moves to next
year). No occurrence before the date's own year. Title "Priya turns 30 in 7 days" / "Priya's
birthday is today"; description has the date only, never contact details or the note. Deleting
the person cascades to the reminder; delivered notifications stay.

### Web

`components/people/`, rail `?view=` Everyone (cards with initials avatars, favorites first,
search and relationship chips) and Upcoming dates (today's celebrated, then this week and by
month). `?person=<id>` opens a detail dialog (notifications and search link there). Date maths in
`lib/people` uses the browser's local date. Dashboard widget "Coming up" (next 30 days).

### Money owed

`person_ledger_entries` (migration `0049`): `kind` `they_owe` (you paid or lent), `i_owe`,
`they_paid`, `i_paid` (repayments); positive `amount` in minor units with `currency`; date,
description; optional `transaction_id` (FK `ON DELETE SET NULL`; the service keeps it in the
workspace). Balances are derived (`services/people/ledger.py`), per person and currency, never
mixed or stored; positive while they owe you. Routes: `GET …/people/ledger` (declared before
`/{person_id}`), `POST|PATCH|DELETE …/people/{id}/ledger[/{entry_id}]`.

- **Split from an expense:** a `they_owe` share links to one of your expenses (same currency);
  shares can't exceed it. The expense stays whole in Finance. The transaction dialog's "Split
  with" records shares after the expense saves (separate requests; a failed share is reported,
  not retried).
- **Repayments in Finance:** `record_in_finance` (repayments only) creates a refund (`they_paid`,
  in the expense category, so spending comes down to your share) or an expense (`i_paid`), via
  `FinanceService.create(commit=False)`, in the entry's commit. Settle up suggests the account
  and category of the person's latest split expense. Plain loans stay in People. A recorded
  repayment keeps its amount (422); deleting an entry leaves its transaction.
- Web: rail view Money (owed to you / you owe per currency, who owes whom with Settle up,
  recent entries), balance chips on cards, a Money section in the person detail.

### Across Orbit

- **Calendar:** birthdays, anniversaries, and named dates show as read-only all-day items in every
  calendar view and the dashboard's Today list (`datesBetween` in `lib/people`, from the people
  list; nothing is stored in the calendar). They open the person and can't be dragged. Like
  reminders, a date with a year starts the year after it.
- **Briefing:** source `people` (can be hidden like any source) lists dates from today through the
  horizon, names and dates only, at most 10, with `today` and `total`; People reminders count as
  represented elsewhere. People has no AI permission, so it is never sent to a model; the
  dashboard shows a "celebrations today" chip.
- **Assistant and agent:** capture kind `add_person` (migration `0051`; name, relationship,
  birthday month/day/year, note) adds a person whose birthday reminds on the day. It's never
  added without asking (a model could invent the date), and a spoken yes may approve it. Agent
  module `people` is capture-only and on by default, like Places.
- **Gift ideas:** `shopping_items.person_id` (migration `0050`; composite FK to
  `people(id, workspace_id)` with no ON DELETE; deleting a person clears the link first, so the
  item stays). `GET …/shopping/gifts` lists them; items take `person_id` on create and update
  (422 for someone outside the workspace). The person detail adds and ticks ideas on the default
  list; Shopping shows "For Priya" and a "Gift idea for" choice.

### Backup and search

Module `people`: all three tables, JSON/CSV; gift links travel with Shopping's items. Universal search: name and note (contact details aren't
searched or shown).

### Limitations

No contact import (vCard, Google), photos, payment requests or reminders about money, or currency
conversion. Calendar dates aren't exported to `.ics`; the agent can add people but not read them.

## Projects

`/projects` (Collections): things being built, each with its repository, the folder it lives in
on this computer, a live site, quick links (deployments, analytics, CMS…), milestones, and the
tasks, notes, and documents linked to it. Workspace-wide, like Trips.

### Data

Migration `0065`, three new tables (RLS on PostgreSQL), and `project_id` on `record_links`.

- `projects`: name, description, status (`active`, `paused`, `archived`), favourite, colour (the
  eight list colours), tags (JSON, at most 10 of 30 characters, duplicates ignoring case
  dropped), and optional `repo_url` (a web address or an SSH remote such as
  `git@github.com:me/app.git`), `local_path` (absolute: `/…` or `C:\…`), and `homepage_url`.
  Unique `(id, workspace_id)` for the children's composite keys. At most 500 per workspace.
- `project_links`: label and `http(s)` URL, `position` in the order added. At most 30 per project.
- `project_milestones`: title, optional due day, `done_at` (set by the API when ticked),
  `position`. At most 100 per project.
- `record_links.project_id` makes a project a link subject. On SQLite this rebuilds
  `record_links` in batch mode with foreign keys off; nothing references it.

### API

`/workspaces/{id}/projects`: list (favourites first, then by name), create, get, patch (null
clears the repository, folder, or homepage), delete (links, milestones, and record links go; the
tasks, notes, and documents stay). `…/{project}/links` and `…/{project}/milestones`: create,
patch (`done` ticks a milestone), delete. Every response is the whole project, with its links,
milestones, and `task_total`/`task_done` counted from linked tasks.

### Repositories on this computer

The API reads git repositories on its own machine, only inside `ORBIT_PROJECTS_ROOTS` (a JSON
list; unset means the home folder in local mode and nothing in cloud mode, where the API runs
on a server). Paths are resolved, symlinks included, before the check, and the scan never
follows symlinks. `providers/git/local.py` (`LocalGit`, on `app.state.git`) runs fixed,
read-only git commands (no shell) with prompts off, `core.fsmonitor=false`, no optional locks,
and a 15-second limit; `services/projects/local.py` (`LocalProjectService`) checks folders and
builds on `ProjectService`. No migration: nothing new is stored.

- `GET …/projects/local/status`: whether any folders are allowed, which, and whether git is
  installed.
- `POST …/projects/local/scan {folder}`: repositories up to four levels down (hidden,
  dependency, and build folders skipped; a repository's subfolders not searched; at most 300),
  each with `origin` (credentials stripped; local paths and other schemes dropped) and the
  project already using the folder.
- `POST …/projects/local/import {folders}`: one project per repository, named after its
  folder, `local_path` and `repo_url` filled in; folders already used are skipped. Any folder
  outside the roots or not a repository rejects the whole request (422).
- `GET …/projects/{id}/git`: branch, last commit, commit count, uncommitted files,
  ahead/behind upstream, commits in each of the last 12 weeks, and tracked files by language
  (by extension). Read on request, never stored; 409 without a folder, 422 outside the roots,
  503 without git.

### Code hosts

Projects can be imported from GitHub, Bitbucket, and Hugging Face (models, datasets, and
Spaces, the account's own and its organizations'), with a personal token per host. Reading
needs only read access; creating repositories (below) needs a token that may create them.
Orbit calls a host only after someone connects it. Migration `0066`, two new tables (RLS on
PostgreSQL):

- `project_accounts`: one per host and workspace; the account name the host reports, and the
  token (with Bitbucket's Atlassian account email) as encrypted JSON, using the integrations
  key (`ORBIT_INTEGRATIONS_SECRET_KEY`, or `integrations-secret.key` beside the database in
  local mode). Never returned, never backed up.
- `project_remotes`: one per imported project: host, kind (`repository`, `model`,
  `dataset`, `space`), `owner/name` (unique per workspace, host, and kind), private, page
  address, default branch, language, last change, `metrics` (JSON counts: stars, forks, and
  open issues on GitHub; open pull requests on Bitbucket; likes and downloads on Hugging Face),
  `synced_at`, and `sync_error` (`access_denied`, `not_found`, `unavailable`).

`providers/code_hosts/` holds one adapter per host on a shared HTTP client (`HttpCodeHosts`, on
`app.state.code_hosts`). Requests go only to the host's API address: redirects (a renamed
repository) and next-page links are followed only when they stay on it, and names are checked
(`owner/name`, no `.` or `..` parts) before they go into a path. Errors never carry tokens or
bodies; 401/403 map to "refused" (422 from Orbit, never 401), rate limits and failures to 502.
`services/projects/remote.py` (`RemoteProjectService`) connects, lists, imports (through
`ProjectService.add`, so the project and its remote commit together), and refreshes.

- `GET …/projects/hosts`; `PUT …/projects/hosts/{host} {token, username?}` checks the token
  with the host, then stores it; `DELETE` forgets it (imported projects keep their last numbers).
- `GET …/projects/hosts/{host}/repositories`: what the token can read (at most 1,000), each
  with the project already imported from it.
- `POST …/projects/hosts/{host}/import {repositories: [{kind, full_name}]}`: one project per
  repository not yet imported, with its name, description, page as `repo_url`, website, and
  GitHub topics as tags. Any repository the host doesn't list rejects the whole request.
- `POST …/projects/{id}/remote/sync`: read the numbers again; a failure is recorded in
  `sync_error` (the last good numbers stay) rather than returned.

The worker refreshes remotes older than six hours whose host is still connected, 20 every 15
minutes, each in its own session. A refresh changes only the remote, never what the person wrote.

### Creating and cloning

- `POST …/projects/hosts/{host}/create {kind, name, description, private, owner?, sdk?,
project_id?}` creates an empty repository with the connected account: GitHub in the account
  or an organization (`owner`), Bitbucket in a workspace (`owner`, required), Hugging Face as a
  model, dataset, or Space (`sdk`, default `static`) in the account or an organization. Names
  match `[A-Za-z0-9_.-]{1,100}`, not `.` or `..`. Without `project_id` it adds a project with
  the new remote; with one it links the remote to that project (409 if it already has one) and
  fills in `repo_url`. A name the host refuses is a 422. If saving fails after the host
  created the repository, the repository stays on the host.
- `POST …/projects/{id}/clone {folder, name?}` runs `git clone` on the API's machine into a
  new folder `name` (default: the repository's name) inside an allowed folder, then sets
  `local_path`. Only `https://` and SSH addresses; `protocol.allow=never` with only `https` and
  `ssh` allowed, no submodules, no fsmonitor, prompts off (`GIT_TERMINAL_PROMPT=0`, SSH in
  batch mode unless `GIT_SSH_COMMAND` is set), five-minute limit. Git uses the person's own
  credentials (SSH keys, credential helper); Orbit never passes its host tokens to git. 409 when
  the project already has a folder, has no address, or the target exists; 422 when git fails.

Both are routes for the person only, never agent tools.

### Web

List page with a side rail (Overview, the default: a hero with overall progress and counts,
milestones coming up with overdue ones first, recently added projects, favourites, and where the
code lives, all worked out from the project list; All, which leaves out archived projects,
Favourites, Active, Paused, Archived), search, a sort (name A–Z by default, ignoring case and accents; Z–A, favourites
first, or newest first), a "New project" menu (Blank project; From this computer: pick a folder,
find repositories, choose which to add; From GitHub, Bitbucket, or Hugging Face: connect with a
token the first time, then filter and choose repositories; New repository: create one on a
connected host and open its project), and cards showing a logo (initials on the project's colour, badged for a repository, Hugging
Face, or a folder; nothing is fetched), progress (milestones and linked tasks done), an "Open in"
menu, the live site, and the first quick links. The detail page's rail has Overview (code card
with the repository link, copyable `git clone` command, Clone in VS Code or Cursor, and Clone to
this computer when there's no folder yet; the actions menu has "Create repository…" for a
project without a host repository; quick
links with an icon for the recognised service; a host card with the remote's numbers and a
refresh button when it was imported; a Git card with the stats above when the project has a
folder), Docs (below), Milestones, and Linked (the Related list). Editors open through their URL handlers, `vscode://file/<path>` and
`vscode://vscode.git/clone?url=…` (and the `cursor://` equivalents): the browser hands them to
the editor, and the API never runs anything. Project queries count as summary queries, so any
change (such as completing a linked task) refreshes progress.

### AI

A `projects` AI module (off by default; the agent has no project tools, so it isn't offered
there). `services/ai/projects_assist.py` sends a project's name, status, description, tags,
milestones (titles, due days, done or not), the titles, states, and priorities of its linked
tasks (from the Related list), and the host's numbers (language, last push, metrics). Never its
repository address, folder, quick links, tokens, or code. Nothing is saved.

- `POST …/ai/projects/{id}/status` returns a summary, up to six `good` or `attention` points,
  and up to three next steps. It is the Overview's "Project check" card, asked for on demand.
- `POST …/ai/projects/{id}/milestones/{milestone}/tasks` returns up to 12 tasks, skipping
  titles already linked. "Plan tasks with AI" in an open milestone's menu lists them ticked;
  the kept ones are created in Tasks (due on the milestone's day) and linked to the project.
- `POST …/ai/projects/{id}/doc-draft {title, outline, focus}` fills a doc template's Markdown
  (sent by the web) from the project. Gaps are left as `TODO:` lines and Mermaid blocks are
  kept. Docs → New doc → "Draft with AI" previews it, then saves it as a linked doc.
- `POST …/ai/projects/review` reviews the past week across active projects (up to 20):
  milestones done in the last 7 days, overdue and upcoming ones, task progress, and last
  activity. Lines point back to projects by number, so each links to its page. It returns 422
  without active projects, and it is the "Weekly review" card on the projects home.

### Docs and README

`GET …/projects/{id}/readme` returns the README as Markdown (`services/projects/readme.py`):
from the project's folder when it has an allowed one with a README (`README.md` and common
variants; resolved, so a link can't leave the allowed folders), otherwise from the code host it
was imported from (GitHub's README endpoint, Bitbucket's file on the default branch, a Hugging
Face card without its YAML metadata). At most 256 KB, cut at a line break and marked
`truncated`; the rest of a longer file is never downloaded. Nothing is stored. 404 without a
README, 409 if the host's account was disconnected, 502 if the host doesn't answer.

The Docs view shows the README and the project's docs: notes linked to the project. "New doc"
starts one from a template (Architecture, with a Mermaid diagram starter; Runbook; Decision
record; Blank), links it, and opens it in Notes for writing. Both are shown read-only with the
notes editor's extensions (`components/projects/doc-reader.tsx`), with code blocks in the
`mermaid` language drawn as diagrams. Mermaid (a web dependency) loads only when a diagram is
shown and runs at `securityLevel: "strict"`; a diagram that doesn't parse shows its source.
README and code host queries live outside the `projects` key, so unrelated changes don't make
Orbit ask a host again.

### Backup and search

Module `projects`: `projects`, `project_links`, `project_milestones`, and `project_remotes`,
JSON/CSV; record links stay under People. `project_accounts` is excluded (encrypted tokens), so
accounts are connected again after a restore. Universal search:
name and description; archived projects are inactive.

### Limitations

No GitLab or self-hosted GitHub/Bitbucket, no git stats for projects without a local folder
(imported ones show the host's numbers instead), cloning runs inside the request (no progress,
up to five minutes), no pushing a project's first commit, and no reordering of
links or milestones (they keep the order they were added in).

## Garage

`/garage` (Collections): your vehicles, their papers and renewals, services, and fuel. Per
person, like Health: every row has `user_id` as well as `workspace_id`, and every query filters
by both.

### Data

Migration `0057`. `vehicles`: body style (hatchback, sedan, SUV, MUV, pickup, van, motorbike,
scooter), fuel type, make, model, variant, nickname, year, registration number (stored
uppercase without spaces or dashes), colour (`#rrggbb`), purchase date and price, odometer,
chassis and engine numbers, notes, `reminder_time` and `timezone`, `archived_at`. Child tables
reference `(vehicle_id, workspace_id, user_id)` with `ON DELETE CASCADE`:

- `vehicle_papers`: kind (insurance, PUC, registration, road tax, fitness, permit, warranty,
  roadside assistance, other with a `label`), provider, number, validity, cost, insurance cover,
  insured value and no-claim bonus, `document_id` (a copy in Documents, `SET NULL`),
  `remind_days_before` (0-90). Renewing adds a new paper of the same kind; the current one is
  the latest `expires_on` (no expiry outlasts any; ties go to the newest).
- `vehicle_services`: date, odometer, garage, work done, cost, next due date and/or reading.
- `vehicle_fuel_entries`: date, odometer, quantity in thousandths (`quantity_milli`) of a litre,
  kg, or kWh, cost, `full_tank`, station.

Status (`services/garage/status.py`, pure): a paper is expired, expiring (within 30 days), valid,
or has no expiry; the next service is overdue, due soon (30 days or 1,000 km), or fine.
Mileage is distance per unit between full fills with readings; cost per km follows from it.

### Reminders

One managed reminder per vehicle (`reminders.vehicle_id`, managed kind `vehicle`), pointed at
the earliest alert still ahead: for each current paper its lead time, then 7, 1, and 0 days
before it expires; for the next service 7, 1, and 0 days before its date. Re-pointed in the same
transaction as every change and by `after_delivery` once it fires. Titles name the vehicle and
the paper ("Red Swift: Insurance expires in 30 days"), never the plate. Archiving a vehicle hides
it and stops its reminder; its history stays.

### Finance

Papers, services, and fill-ups with a cost can also be recorded as an expense
(`record_in_finance`: account in the entry's currency, optional category), created through
`FinanceService.create(commit=False)` in the entry's commit and linked by `transaction_id`. Only
when asked, per entry; deleting the entry keeps the expense.

### Web

`components/garage/`: the garage page (hero with what needs attention, vehicle cards with a
papers ring, archived list) and `/garage/[vehicleId]` with rail `?view=` Overview, Papers,
Service, Fuel. The showcase draws the vehicle in 3D (`vehicle-viewer.tsx`): Three.js is loaded
on that page only, the model is built from simple shapes per body style
(`vehicle-model.ts`, no model files), painted the vehicle's colour with its plate drawn on, and
it turns slowly unless motion is reduced; drag or the turn buttons rotate it. Without WebGL (and
in tests) the SVG silhouette stands in. Logic and forms in `lib/garage`.

### Across Orbit

- **Calendar:** paper expiries and service due dates show as read-only all-day items in every
  calendar view and the dashboard's Today list (`vehicleDatesBetween` in `lib/garage`, from the
  garage list; nothing stored). They open the vehicle's Papers or Service view.
- **Reminders and notifications** link to `/garage/{id}`.

### Backup and search

Module `garage`: all four tables, JSON/CSV. Universal search (owner-scoped, like Health): name,
make, model, variant, plate, and notes; the plate is matched but not shown in previews, and
chassis and engine numbers are never searched.

### Privacy and limitations

No lookups by plate or chassis number (no government or insurer feeds). Garage data reaches an
AI provider only with the `garage` AI module (below). No briefing source or dashboard widget
yet; no loan or EMI tracking for a vehicle (use Finance).

### AI

A `garage` AI module, off by default. `services/ai/garage_assist.py` sends a vehicle's make,
model, variant, year, body style, fuel, odometer, papers' kinds and expiry, services (days,
readings, work done, costs, next due), fuel fills, and Orbit's mileage. Never its registration,
chassis, engine, or policy numbers, notes, or documents. Nothing is saved. Every endpoint is
the owner's alone, like the garage itself.

- `POST …/ai/garage/vehicles/{id}/check` returns a summary, points, and next steps: the
  Overview's "Vehicle check" card.
- `POST …/ai/garage/vehicles/{id}/service-plan` returns up to 8 maintenance items due within
  two years, soonest first, each with a day and an optional reading. "Plan maintenance" lists
  them ticked; the kept ones become ordinary reminders ("Swift: Oil change") on their day at
  the vehicle's reminder time.
- `POST …/ai/garage/vehicles/{id}/costs`: Orbit adds up the past year's fuel, service, and
  paper costs in the vehicle's currency (entries in other currencies are left out), the
  distance driven from readings, and the cost per km. The model only explains them in the
  "Running costs" card.
- **Assistant and agent:** the assistant routes vehicle questions ("car", "bike", "fuel",
  "mileage", "service", …) to a Garage block of the person's own vehicles, and the agent's
  `get_garage` reads the same block. `log_fuel` (migration `0068`) logs a fill-up the person
  states. It names the vehicle, or uses their only one, and gives a quantity in the vehicle's
  usual unit (kg for CNG, kWh for electric) and a cost in major units.

## Achievements and the XP store

Per person: `/me/achievements` routes act on the session user only; web `/profile` (Overview,
Achievements, XP store, Collection).

### Data

- 52 achievements (easy to legendary; focus ones count timer sessions) and store items (frames, banners, titles, confetti) are a
  code catalog, `services/achievements/catalog.py`. Keys are stored: never rename or reuse; retire.
- `achievement_unlocks`, `reward_purchases` (price paid), `reward_equips` (slot; composite FK to
  the purchase); migration 0034. Not backed up: per person, not per workspace.

### How unlocking works

- No event stream: `SqlAchievementMetrics` counts with plain SQL across workspaces the user owns,
  health tables only for their own `user_id`.
- `POST /check` unlocks all reached targets and returns `new_unlocks`; `GET` is read-only. Unlocks
  are permanent with their XP. Concurrent checks safe: the PK rejects duplicates; the loser
  reports nothing new.
- Web `AchievementWatcher` checks on sign-in and 1.2 s after any successful mutation except
  `ACHIEVEMENT_MUTATION_KEY` ones, then toasts.

### Levels and XP

Level n starts at 50·n·(n-1) XP. Purchases spend the balance (earned − spent), never lower the
level; items may need a minimum level. Item looks in `components/achievements/cosmetics.tsx`,
keyed by item key (frames show on every avatar; confetti in celebrations incl. habit toast).
A cover photo (`user_covers`), when set, replaces the equipped banner on the profile hero.

## Health and fitness

Workouts, exercises, templates, body, photos, nutrition, water, activity, goals. Not medical:
nothing diagnosed, prescribed, or device-imported; nothing leaves the server except opt-in AI
helpers ([Health helpers](#health-helpers)). Code `services/fitness/` (pure rules in `records.py`,
`calculations.py`; `overview.py` dashboard), `repositories/fitness.py`, `api/v1/fitness.py`,
migration `0016_create_fitness`. Named `fitness` because `health` is the health-check endpoints;
web page **Health** (`/health`).

### Health data privacy

- Rows carry `user_id` and `workspace_id`; every query filters both (`Owner`), so records stay
  private if workspaces are ever shared. Others' records: 404. Body IDs are references checked
  against the owner's records (422).
- Height and date of birth optional; nothing computed from DOB; body fat only when measured.
- **Photos** in the attachment store: server names, `0700`/`0600`, written before metadata and
  removed on failure, kept from the orphan sweep by `referenced_photo_blob_ids`. Only PNG/JPEG/WebP
  with matching bytes (415), ≤ `ORBIT_ATTACHMENT_MAX_BYTES`. Served only by
  `GET …/fitness/photos/{id}/file` as downloads with `nosniff`, sandbox CSP, `private, no-store`;
  no public or signed URLs; blob IDs never returned.
- No Orbit encryption beyond DB and disk ([Encryption](#encryption)); never in notification text.

### Measurement units

- Integers in canonical units by suffix: `_g`, `_mm`, `_m`, `_s`, `_ml`, `_mg` (nutrients), `_cal`
  (1 kcal = 1,000 cal), `_milli` (serving quantities). Body fat % to one decimal; RPE 1-10 in
  halves.
- `lib/fitness/units.ts` converts at the edges with exact factors (1 lb = 453.59237 g, 1 in =
  25.4 mm, 1 mi = 1,609.344 m, 1 kcal = 4.184 kJ, 1 fl oz = 29.5735295625 ml), rounding input to
  the canonical unit so values round-trip. Changing profile units never rewrites data.

### Workout data model

```text
fitness_exercises (library: built-ins created per person on first use, plus custom)
fitness_templates ──< fitness_template_exercises >── fitness_exercises   (ordered; defaults)
fitness_sessions  ──< fitness_session_exercises  (snapshot of the exercise) ──< fitness_sets
      │                       └── exercise_id: plain FK, SET NULL
      ├── template_id, calendar_event_id: plain FKs, SET NULL
      └── at most one unfinished (active or paused) per person: partial unique index
```

- Exercise type decides set fields: weight and reps, reps, time, distance and time. ~55 built-ins
  created per person on first library read (`builtin_key`, unique; concurrent first reads yield one
  set); archivable only. Custom ones deletable only while unused (409, "archive it instead").
- Session status `active`/`paused`/`completed`/`abandoned`, with local date and time zone. Every
  set change saves at once (`GET …/sessions/active` resumes).
- Snapshots: session exercises copy name, type, category, primary muscles; template starts copy
  targets into sets. History reads copies, so later edits never change past workouts.
- New empty set copies the previous one (not done). Rest timer = last completed set time + rest
  (default 90 s), so it survives refresh.
- Duration = end − start − paused; follows corrected times. `POST …/sessions/log` logs a past one.

### Workout calculations

`services/fitness/records.py`, same formulas everywhere.

- Only completed sets of completed workouts count; warm-ups never.
- Volume = Σ reps × weight, weight-and-reps exercises only.
- Est. 1RM: Epley weight × (1 + reps/30), 1-10 reps only (single = weight), always labelled.
- PRs by recorded type: weight and reps → heaviest (tie: more reps), most reps (tie: more weight),
  est. 1RM, best set volume; reps → most reps; time → longest; distance and time → longest
  distance and time. Earliest workout to reach a value holds it.
- Analytics ≤ 2 years: per ISO week and month, sets per primary muscle, week consistency, streak of
  consecutive weeks (current week doesn't break it while ongoing).
- Previous performance: sets from the latest earlier completed workout with that exercise.

### Body measurements

`fitness_measurements`: any non-empty subset of weight, body fat, height, circumferences; CHECKs
for plausibility. BMI = kg/m², one decimal, latest weight and latest height (else profile), only
when both plausible, with a caveat label. Body fat never estimated.

### Nutrition calculations

- Foods: nutrients per serving quantity and unit; no database (hand entry, client-side food packs
  `lib/fitness/food-packs.ts`, or AI estimate), all via the same route.
- Entries scale a saved food by quantity / serving quantity, integer round-half-up, or take typed
  totals. Entries copy nutrients, so food edits never change logs. Logging counts a use.
- Saved meals log one entry per item. Totals are exact integer sums. Water is a separate ml log;
  food never counts as water.

### Activity

- `fitness_activities` manual only (`source = manual`); kinds steps, walk, run, ride, swim, other
  cardio, sleep, rest day; a CHECK ties values to kind. Nothing estimated.
- Optional `steps_target`, `active_target_s`, `sleep_target_s` (migration `0032`; web defaults
  10,000 / 30 min / 8 h). Rings: Active (cardio-kind minutes), Steps, Sleep. Streak counts days
  with a ring closed; rest days keep it without adding. Ring math client-side
  (`src/lib/fitness/activity.ts`) over the latest 200 entries.

### Goal tracking

- `fitness_goals`: categories body weight, strength, workouts per week, running distance/time,
  daily energy/water, custom (own unit); canonical-unit values; status
  `active`/`paused`/`completed`. Reaching the target doesn't complete it; the person does.
- Progress from check-ins (`fitness_goal_progress`) unless opt-in `auto_track`: body weight reads
  measurements, strength reads the linked exercise's heaviest counted set per completed workout,
  both from the start date. Auto-tracked goals reject check-ins (409).
- `calculations.py`: fraction (current − start)/(target − start) clamped 0-1. Milestones
  25/50/75/100% with first reaching check-in and straight-line expected date. Pace: within 5
  points of the line = on track, else ahead/behind; or reached / no target date.

### Integration behavior

- **Habits**: `fitness_habit_links` (one per habit) to workouts, water, or an activity kind; only
  with **Sync with Health** (`contributes`, default off) is Health the habit's source. Saving,
  editing, or deleting a record sets the day to Health's total via `HabitService.contribute`
  (raise or lower) or clears it via `HabitService.withdraw`, in the same transaction. Yes/no
  habits: completed workout, water target reached (any water if none), or an entry.
  Duration/amount habits get minutes, counts, water in profile unit, steps, km/mi, hours.
  Skipped days are untouched; one log per day prevents double counting. The other way
  (`HabitHealth`, wired into the habit log routes per signed-in person): logging an amount habit
  linked to steps or water adds the difference to Health as a new entry, then syncs; a lower
  value is refused (422, Health is never lowered from Habits), as is undoing a day that has
  Health records. Workout and other activity links never create health records.
- **Calendar**: `POST …/fitness/schedule` creates an ordinary event via `CalendarService` (alerts
  are managed reminders) linked in `fitness_workout_events` (keyed by event);
  `PUT …/schedule/{event}` marks an existing event. Deleting the event unlinks, keeps workouts.
- **Notes/documents**: `fitness_links` to workouts and goals (composite FKs, cascade both sides;
  no trashed records). Training notes are ordinary Inbox notes, linked.

### Health and fitness API

CRUD under `/api/v1/workspaces/{workspace_id}/fitness` as the signed-in person. Notable:
`GET /exercises` seeds built-ins; `POST /sessions` 409 if one is unfinished; `/sessions/log`,
`/sessions/active`, `/sessions/{id}/pause|resume|complete|abandon`, `PUT /sessions/{id}/order`;
`POST /photos?filename=&day=&note=` takes a raw body; `POST /meals/{id}/log`;
`POST /goals/{id}/status`, `/goals/{id}/check-ins`; `/habit-links/{habit}`;
`/schedule/{event}`; `/analytics?start=&end=&date=`. Errors: 404 not the person's; 422 bad values
or references; 409 second unfinished workout, ended workout status change, built-in or used
exercise, auto-tracked check-in; 413/415 photos. Unknown fields forbidden; OpenAPI is the field
reference.

### Health in the web app

- `components/fitness/`, `?view=` overview, workouts, exercises, templates, body, nutrition,
  water, activity, medications (`components/medications/`), goals, progress, settings; details `?workout=`, `?exercise=`, `?goal=`; rail
  from `@5xl/health`; hints `FITNESS_VIEW_HINTS`. Logger saves set fields on blur.
- Starter templates (`src/lib/fitness/starter-templates.ts`) reference built-in keys, matched via
  `builtin_key` (archived skipped), saved as ordinary templates.
- Charts are SVGs with a visually hidden data table. Every change refetches the whole module plus
  touched habits/calendar/reminders/notes; saved workouts are written to cache at once.
- Activity rings also live on the dashboard (`activity-widget.tsx`, on by default, only the
  viewer's own entries). Steps and sleep are entered as the day's total, as a phone or watch shows
  it: `changeForTotal` adds an entry when the day has none, else changes the newest one by the
  difference (never deletes; if older entries already exceed the total it asks for a correction
  in Health). `+15`/`+30 min` add a walk. `activityNudge` asks for sleep before noon, steps after
  18:00, or anything while the day is empty. The "Steps & sleep" quick action opens the same
  dialog as Health.

### Medications

A person's medicines, doses, and stock, part of Health. A log, not medical advice: no dosing
guidance, interaction checks, or AI. Code `services/medications/` (pure rules in `schedule.py`),
`repositories/medications.py`, `api/v1/medications.py`, migration `0064_create_medications`;
backed up with Health (`fitness`).

- Tables `medications`, `medication_times`, `medication_doses`; rows carry `user_id` and
  `workspace_id` and every query filters both, so another member gets 404.
- **Kinds**: `scheduled` (local times, up to 8, on chosen weekdays, a `weekdays` bitmask with
  Monday as bit 0, between `start_on` and optional `end_on`, in the medication's zone) or
  `as_needed` (no times; optional `max_per_day` shown as a guide, never enforced).
- **Doses**: `taken` or `skipped`. A scheduled dose names its slot (day and time; one log per
  slot, logging again replaces it); an as-needed or extra dose has none, and only a scheduled
  dose can be skipped. Missed doses are never stored: an unlogged slot is `due` once its time
  passes, `missed` once its day ends, otherwise `upcoming`. Stopping (archiving) hides the
  medication from that day on and keeps its history.
- **Stock** (optional, thousandths of the unit): each taken dose lowers it (never below zero);
  undoing it or changing it to skipped puts it back; `POST …/refill` adds. Days left =
  stock × 7 ÷ units per week (scheduled only); low when under one dose or within `refill_days`.
- **Reminder**: one managed reminder per medication (`reminders.medication_id`, "Managed in
  Health"), pointed at the next scheduled dose not logged yet in the same transaction as every
  change, and moved on by the worker after delivery. Without `show_name` (the default) it says
  only "Time for your medication", so notifications and push never name the medicine; low
  stock adds "Running low: refill soon." It opens `/health?view=medications`.
- **API** under `/api/v1/workspaces/{workspace_id}/medications`: list (`?archived=`), create,
  get, patch (`archived`), delete, `/{id}/refill`, `/{id}/doses` (log), `/{id}/doses/{dose}`
  (undo), `/day?date=` (scheduled slots by time, as-needed doses that day, and
  `extra_doses`: doses of scheduled medications logged without a slot) and
  `/history?start=&end=` (per-day scheduled, taken, skipped, missed, ≤ 366 days, and the doses).
- **Web**: Health → Medications (`?view=medications`): a summary card (doses taken ring, the
  next dose, refill shortcuts for low stock), the day's doses grouped by part of the day
  (morning, afternoon, evening, night) with Taken (or "Take early"), Skip, and Undo, extra doses
  in line, as-needed medications with "Log a dose" against their daily guide, and the
  medications with schedule, a stock bar, the next dose, and a Refill soon badge; a menu logs a
  dose, edits, refills, stops, or deletes (confirmed). **Log a dose** (any day, any medication)
  asks the time taken (not in the future), the amount, and a note; for a scheduled medication it
  counts as one of the day's open doses (the due or missed one, else the next, by default) or
  as an extra dose (`dayTotals`, `likelySlot`, `toLogDoseRequest` in `lib/medications`).
  "Last 30 days" shows taken % (taken over taken, skipped, and missed; today's doses still to
  come don't count), days in a row with every dose taken (empty days are passed over, today
  doesn't break it), missed and skipped counts, and a cell per day (`adherenceSummary` in
  `lib/medications`). As-needed doses aren't part of adherence.
- **AI** (needs Health readable in Settings → AI; `services/ai/medications_assist.py`, routes
  under `/ai/medications/`). A log, never advice: prompts forbid dosing guidance, interaction
  checks, and suggestions to start, stop, or change a medicine. Nothing is saved without the
  person. **Describe it** in the add dialog (`/draft`) sends only the typed text and fills the
  form (`applyMedicationDraft`). **Review with AI** on "Last 30 days" (`/review`) and **Visit
  summary** (`/visit-summary`, Markdown the person can copy or keep as a note) send current
  medications' names, schedules, stock, dose notes, and the counts Orbit makes
  (`medication_facts`: taken, skipped, missed, over an hour late, missed by time and weekday,
  extra and as-needed doses); never another member's. The assistant reads medications and
  today's doses for medication words (`MEDICATION_TERMS`), and "I took my …" proposes
  `log_medication_dose` (migration `0067`): it names the medication, and without a time answers
  the day's open due or missed dose, else logs an extra dose; it always asks first.

### Health limitations

- No device, app, food-database, drug-database, or barcode integrations; no medical advice
  (medications are a log only); AI only drafts.
  Activity entries carry `source = 'manual'` so a future import (Apple Health through a
  Shortcut or export, Android Health Connect through a companion app) can be told apart.
- Habit sync applies only after linking, to records saved from then on; only steps and water
  can be logged from Habits.
- Only body-weight and strength goals self-track (not workouts per week).
- Rest timer browser-only, no end notification. No exercise media; fixed muscle list.
- Photos share `ORBIT_ATTACHMENT_MAX_BYTES`, not resized. Documents don't show their fitness links.
- Records and analytics computed on read, no cached summaries.
- Opt-in PostgreSQL suite covers fitness SQL via services; HTTP tests run on SQLite.

## Daily dashboard and command center

`/` owns no data: widgets read each module's API and use its mutations (one source of truth).

### Aggregation architecture

```text
Dashboard grid (apps/web, components/dashboard/)
 ├─ Today, Needs attention ─► GET …/dashboard/today ─► DailyOverviewService
 │                                                      ├─ TaskService.summarize / find
 │                                                      ├─ CalendarService.range / agenda
 │                                                      ├─ ReminderService.upcoming
 │                                                      ├─ HabitService.today
 │                                                      ├─ DocumentService.counts / find
 │                                                      └─ CommitmentService.payments
 ├─ Agenda, Tasks, Habits, Notes, Documents, Finance, Health widgets
 │     └─ each module's existing endpoints (tasks list, calendar range, habits today, …)
 └─ Quick actions ─► QuickActionsProvider ─► each module's own dialog and mutation
```

- Only new endpoint: `GET …/dashboard/today` (`services/dashboard/today.py`) over protocols the
  services satisfy; counts plus ≤ 5 items each; recomputes no module rule (`habit_is_remaining`
  mirrors web `isRemaining`).
- Sections fail independently: log traceback, roll back the session (else PostgreSQL poisons the
  next query), return `null` and list in `unavailable`; still 200.
- Sections run sequentially (shared `AsyncSession`); parallelism is per-widget queries in the
  browser, with shared requests (Today + Needs attention; five health widgets share the overview).
- "Today": `timezone` param, else profile, else UTC. Overdue = due before today; reminder pending
  if next occurrence before next local midnight; next appointment = first unstarted timed
  occurrence within 7 days. Web passes the viewer's zone everywhere.
- Module additions: tasks `due_from`/`due_to` and `completed_at` sort; `HabitService.search`;
  exported `NewEventDialog`.

### Widget data contracts

`TodayOverviewResponse`: `date`, `timezone`, `generated_at`, sections, `unavailable`; `section=`
repeatable. `tasks` (counts, ≤ 5 overdue/due-today), `events` (today all-day first, `next`),
`reminders` (`pending` over soonest 50), `habits` (counts), `documents` (expired, expiring in 30
days; items only id, title, expiry), `payments` (overdue, due in 7 days; no amounts). No health
data. Other widgets reuse existing contracts.

### Widget loading strategy

- `WidgetBody` gives each widget its own states; removed widgets make no requests.
- Overview and search keys are marked stale after every successful mutation (`isSummaryQueryKey`
  in `api/query-client.ts`; layout saves skipped).
- Overview refetches every 5 min while visible (midnight rollover); others 30 s stale time.

### Customization model

- `dashboard_layouts`, one row per user: JSON `{ id, size }` list, `density`, `hide_amounts`; no
  workspace data, follows the user everywhere. `GET /api/v1/me/dashboard` (204 if unset), `PUT`,
  `DELETE` resets. Enums `DashboardWidgetId`, `DashboardWidgetSize`, `DashboardDensity`; bad input
  422; unknown stored widgets skipped on read so retiring one is safe.
- `hooks/use-dashboard-layout.ts`: `localStorage` `orbit:dashboard:<user id>` for first paint;
  account copy wins unless locally changed; pre-account cache uploaded once; saves serialized in
  one mutation scope, overtaken saves skipped; failed save kept locally with retry.
- Defaults in `lib/dashboard/dashboard.ts` (`defaultVisible`); activity rings on (own data,
  logged daily), other health, net worth, and others opt-in. New widgets don't appear on saved
  layouts; people add them from Customize. Compact density also tightens card padding via one unlayered rule in
  `styles/utilities.css`. No drag-and-drop, per-widget settings, or side panel.

### Global command center

Palette (Cmd/Ctrl+K, `components/command-palette/`) navigates, creates via quick actions, and
searches [universal search](#universal-search) after 200 ms (8 hits, grouped, "See all"); a failed
search leaves the rest working. Phase 10's grouped `…/search` stays for AI keyword retrieval; the
palette no longer calls it. **Quick actions** (`components/quick-actions/quick-actions.tsx`) are
the only creation path for dashboard and palette, reusing module dialogs; no new code paths.

### Search composition

- `GET …/search?q=&limit=&module=` (`services/search/`): each module's case-insensitive substring
  search, sequential; fixed order `tasks`, `notes`, `events`, `documents`, `habits`,
  `transactions`; `limit` default 5, max 10, plus totals; `q` 2-200 chars; failing module →
  `unavailable: true`. No index, ranking, or semantics; `…/ai/search` reuses it for keywords.
- Documents match metadata only, never reference numbers or file contents.

### Privacy and authorization

- `WorkspaceDep` on both (`404 Workspace not found.`); isolation tested incl. per-user layout.
- Health widgets person-scoped and opt-in except the activity rings; health is searched only by
  its owner and is not in the overview.
- No amounts in overview or search; `HiddenAmountsProvider` dots dashboard amounts; net worth
  opt-in. Documents expose only id, title, expiry (search: title, state).
- Cache per workspace, cleared on sign-out or user change.

### Dashboard limitations

- Server-side sections run sequentially. Pending reminders counted over the soonest 50.
- Transaction hits open the Transactions view (no per-transaction URL).
- `components/tasks/task-overview.tsx` is unused, pending removal.
- Widgets only component-tested; e2e loads the dashboard without exercising widgets.

## Daily briefing (phases 22.1 and 22.2)

A structured, provider-independent snapshot of one person's day in a workspace, at
`/api/v1/workspaces/{workspace_id}/briefings`. The snapshot is deterministic; an optional
AI-written summary (22.2) only restates it. There is no briefing page: the summary lives in the
dashboard's greeting (see [Briefing on the dashboard](#briefing-on-the-dashboard)).

### Briefing domain

`services/briefings/` keeps four concerns apart:

- `aggregation.py` (`BriefingAggregator`) reads each module through its own service, behind
  `Protocol` sources, and normalizes the answers. It repeats no module rule: occurrences come
  from the calendar's recurrence expansion (all-day by date, timed by instant, DST-safe
  `window_instants`), payment statuses from commitments, utilization from budgets (basis
  points, integer minor units), habit states and streaks from habits. Health is read as the
  person (`Owner(workspace, user)`), and only workout names, times, and goal pace, never
  measurements, weights, nutrition, or session notes. Documents contribute titles and their
  expiry (lapsed, or within 30 days) and renewal (within the horizon) dates, never details or
  files; shopping contributes lists with something to buy and their counts, never items;
  investments contribute active SIPs' next installments and open deposits maturing within the
  horizon (or already matured), with the plan's amount and the module's projected maturity.
- `insights.py` counts the finished sections and orders the `critical`/`warning` items into
  an attention list. Severity comes only from module statuses: overdue or exceeded money is
  `critical`; late work, due-today high priority, conflicts, near budgets, and overdue
  reminders are `warning`.
- `service.py` (`BriefingService`) prepares, keeps, regenerates, and lists briefings.
- Delivery (notifications, a narrative) is a later phase.

Sources load one after another on the request's session. One that fails is logged with its
traceback, rolled back, reported in `content.unavailable` and `sources`, and the briefing is
stored as `partial`; the rest still load. Lists hold at most 10 items with complete `total`s,
and every sort ends on a stable key. An undated task is never urgent, an unscheduled or
paused habit is never listed (so never "missed"), and reminders already shown by their task,
calendar event, payment, habit, document, or deposit are counted in `represented_elsewhere`
instead of listed (a task's reminder time shows on the task). Notes are those linked to
today's tasks and events (one batched `NoteService.linked_to` read) plus up to three pinned
notes, titles only.

### Briefing persistence

`daily_briefings` (migration 0040, RLS on PostgreSQL) holds one row per workspace, user, local
date, and time zone (unique key; the time zone was added in 0042, which rebuilds the table on
SQLite and keeps every row). The same date is a different day elsewhere, so opening the briefing
in a second time zone prepares its own; both stay in history. Each row holds the snapshot as
JSON (`content`, encoded and validated with pydantic's `TypeAdapter` over the snapshot
dataclasses), its `summary` for cheap history, `status`, `revision`, `format_version`, and
timestamps. The snapshot stores references, titles, times,
states, and module-computed figures; descriptions and note content are never copied.

- `GET /today` returns today's stored briefing (in the requested time zone, else the
  user's, else UTC), preparing it on the day's first request. Concurrent first requests both
  aggregate; the unique key lets one insert win and the others return it.
- `POST /today/regenerate` replaces today's snapshot and adds one to `revision` in a single
  `UPDATE`. Earlier days can't be regenerated: they are history, kept as prepared.
- `GET /{date}` returns a stored briefing: `?timezone=` picks one, else the date's most
  recently prepared (404 if none). Nothing is prepared for other days. `POST
/{date}/narrative` takes the same `?timezone=`.
- `GET /` lists history newest first (`limit` 1–100, `offset`), without content.

Briefings and their settings are excluded from backups (derived snapshots, and a per-person
preference).

### Briefing settings and scheduled preparation

`briefing_settings` (migration 0041, one row per workspace and person, RLS on PostgreSQL):
`horizon_days` (1–14, default 7; savings-goal target dates still look 30 days ahead),
`hidden_sources` (modules left out: never read, reported with status `off`, never as
unavailable), and `prepare_at` (a local time in the person's time zone preference, else UTC).
`GET`/`PUT /briefings/settings`; changes apply to the next briefing prepared.

The existing worker (`ReminderWorker.prepare_briefings`, every 5 minutes) prepares today's
briefing for each person whose `prepare_at` has passed and who has none yet, only in workspaces
they own, each in its own session; the unique key makes repeats and concurrent workers
harmless. It needs the attachment store (fitness reads through it), so it runs wherever the
worker has `files`. No notification is sent.

### Briefing summary (AI)

`POST /briefings/{date}/narrative` (`services/briefings/narrative.py`) asks the person's chat
provider for a headline, two to four sentences, and up to three priorities, from the stored
snapshot alone, and keeps it on the row (`narrative`, cleared when the snapshot is
regenerated). It is gated like every AI feature (`ai_errors`: AI on, provider set, cloud consent,
monthly limit) and sends only sources whose AI module is allowed (payments, budgets, and goals
and investments need `finance`; routines need `habits`; documents need `documents`; shopping
has no AI permission and is never sent). If none is allowed, it is refused with 403 before any
call. Items go to the model as numbered, escaped records with no money amounts (names, statuses,
dates, and percentages instead), no health measurements, and titles only for notes. Priorities
must cite a given record; others are dropped, and their titles come from the snapshot.

### Briefing agent tool

`get_daily_briefing` (read, low risk, `module=None` because it spans modules) returns today's
stored snapshot as the same escaped records, limited to modules both the agent and Settings → AI
may read. It never prepares a briefing: that would write, and a module failing during a fresh
read would roll back the run's own pending records.

### Briefing on the dashboard

The Today widget (`components/dashboard/today-widget.tsx`, `day-summary.tsx`) keeps its live
details (the overview's stat tiles and next event) whatever happens to the summary. With AI on
and a chat model chosen (`useAiReady`), `useDailySummary` asks for today's briefing (preparing
it on the day's first visit) and, when it has no summary, writes one once per briefing revision
per visit, showing "Summarizing your day…" meanwhile. The summary then shows above the details:
the headline and sentences, up to three focus cards linking to their records (by `ref.key`
through `briefingItemHrefs`), and at-a-glance chips counted from the briefing's own summary. A
menu refreshes it (regenerate, then rewrite) or opens the briefing settings. With AI off nothing
is requested, so no briefing is prepared. A failed summary is a quiet note with a retry; it is
never retried on its own. The snapshot isn't refreshed on a timer, so the summary describes the
day as of when it was prepared, as its footer says.

### Briefing limitations

- Stock and fund prices, net worth, and shopping items aren't included; investments are
  limited to SIP installments and deposit maturities.
- Calendar alerts and habit reminders are treated as shown whenever the calendar or habits
  source loaded, even for an event beyond the horizon.
- Scheduled preparation doesn't notify or write the summary; the dashboard writes it on the
  first visit after.
- Briefing history and past dates are API-only (`GET /`, `GET /{date}`); the web shows today's.

## Weekly review

A guided look at one person's week, opened inside the dashboard greeting (no page or sidebar
entry of its own) and served by `/api/v1/workspaces/{workspace_id}/reviews`. Code: `services/reviews/`, `repositories/reviews.py`
and `review_plans.py`, `api/v1/reviews.py`; web `components/review/`, `hooks/use-weekly-review.ts`,
`lib/review/`.

### Review domain

`WeeklyReviewService.review` reads the week live, like the briefing, and stores nothing. Each
part loads on its own; one that fails is logged, rolled back, `null` in the response, and named
in `unavailable`.

- **Look back** (the seven days ending today, in the viewer's time zone): tasks completed since
  the first day's start (newest 500 scanned), focus seconds and sessions by local day
  (`FocusService.total`), habit periods met and missed from habit analytics (habits due in the
  range, least kept first), each day's steps and sleep against the profile's targets (10,000
  steps and eight hours without one), read as the person, and budgets in their current period.
- **Clean up:** open tasks due before today (25, with a full `total`), and open tasks the person
  snoozed from the briefing that are still snoozed (`briefing_snoozes` keys `task:<id>`). A task
  snooze from its row menu leaves no marker (it moves the due date), so it shows as overdue or
  upcoming instead.
- **Look ahead** (tomorrow and the six days after): events from the calendar's range (all-day
  and timed, cancelled ones left out, 25), open tasks due, and from the briefing aggregator over
  a seven-day horizon (`build_briefing_aggregator`, with notes, shopping, health, routines, and
  goals left out) reminders, payments, SIP installments and deposits, and people's dates.

The greeting's "Open weekly review" button (or its "Plan next week" prompt) swaps the
greeting's details for the review panel (`WeeklyReviewPanel`), which shows one step at a time
(`back`, `clean`, `ahead`, `plan`, then `done`, held in component state). A finished review
reopens on its finished screen; **Done** or the close button folds it away. Clean-up rows offer
**Done** (complete), **Reschedule** (a new due date), **Snooze** (the shared snooze menu), and
**Drop** (delete with Undo); each takes the row away at once and puts it back on failure.

### Week plans

`weekly_reviews` (migration 0059, RLS on PostgreSQL, unique per workspace, person, and
`week_start`, a Monday) keeps up to three priorities (`{title, task_id, done}` as JSON), when
the review was finished, and the AI summary. A review on Saturday or Sunday plans the coming
week; on other days, this week. `PUT /reviews/plan` replaces the priorities and sets or clears
`completed_at`; only this week and the next can be planned (422 otherwise). A task priority must
name a task in the workspace (its title is used when none is given); its `done` is the task's
state whenever it's read, and a deleted task leaves a plain priority. Plans are excluded from
backups (a person's short-lived plan).

**Pinned:** `GET /reviews/pinned` returns the plan whose priorities apply today: the latest with
any for today's week or, from Saturday, the coming week. The dashboard greeting
(`components/review/week-priorities.tsx`) lists them with checkboxes (a task priority
completes or reopens its task; another is ticked on the plan) and, until the week being planned
has a plan, prompts the review ("Plan next week" at the weekend, "Pick this week's priorities"
on weekdays). Briefings copy them into `content.week_priorities` when prepared (through
`BriefingPriorities`), so a plan saved later shows from the next preparation or a refresh; the
briefing's AI summary sees them as a record block when Tasks is allowed.

### Weekly review summary (AI)

`POST /reviews/summary` (`services/reviews/narrative.py`) asks the person's chat provider for a
headline and three to five sentences from the review as it is now, and keeps it on that week's
plan (adding an empty plan if there's none). Gated like the briefing summary (`ai_errors`; 403
when AI may read none of its modules). The same privacy rules: escaped records, only modules
Settings → AI allows (tasks and focus need `tasks`; habits `habits`; steps and sleep `health`, as
days the target was met, never counts or hours; budgets, payments, and SIPs `finance`, as names,
percentages, statuses, and dates, never amounts; events `calendar`; reminders `reminders`;
people's dates `people`). The web asks only when the person presses **Summarize my week**, and
offers it only with AI ready.

### Weekly review limitations

- No scheduled nudge or notification: the review is prompted only on the dashboard.
- It lives in the dashboard's Today greeting, so hiding that widget hides the review too.
- Reminders that were snoozed, and tasks snoozed from their own menu, aren't listed as snoozed.
- Lists hold at most 25 items (events, overdue, upcoming), and completed tasks are counted from
  the newest 500.

## Universal search

Command palette results plus a `/search` page (module tabs, filters, paging, recent and saved
searches). Phase 10's grouped `GET …/search` and `SearchService` are unchanged: the AI layer's
keyword retrieval depends on their shape.

### Provider architecture

- `repositories/search/catalog.py`: one declarative `EntitySource` per type (22): table, joins,
  scope (workspace; health also owner), title, searched fields by role (`metadata`,
  `description`, `content`), previewable fields, own date, active/archived rule, type filters.
  Adding a type is one declaration.
- `repositories/search/sources.py` (`search_source`): one SQL statement per source; every word
  must match some field; tier/score are `CASE`; sort, limit, and `COUNT(*) OVER ()` in the DB.
  Snippets cut in Python (notes `excerpt`).
- `repositories/search/providers.py`: one provider per module. `services/search/universal.py`
  takes each provider's first `offset + limit`, merges, pages, builds facets. A failing module is
  logged (name only, never the query), rolled back, and listed in `unavailable`.
- Searched beyond title: task description (filters status, priority; date due); note tags, folder,
  text (journal day); event series place, category, description, changed occurrences (date: range
  overlap); reminder description, its task/event title; finance account, transaction
  (description, category, account, notes; filter type), loan lender, subscription/bill provider,
  holding (symbol, ISIN, issuer, category, account), deposit institution (maturity), asset,
  budget, savings goal; habit (filter kind), routine steps; document category, folder, tags, file
  name, issuer, provider, description, notes (filter category; date expiry); health exercise,
  workout (notes, exercise names), template, goal, measurement (note only), owner-scoped. Trashed
  notes and documents never match.

### Database strategy

Escaped case-insensitive `LIKE` (`ILIKE` on PostgreSQL), as modules already use. Rejected: FTS5 /
`tsvector` (tokens break partial words and codes like "INV-20", "0%"; engines rank differently;
derived index kept in step with 25 tables in two dialects); `pg_trgm` (PostgreSQL only, needs
every OR-ed field indexed). Scans bounded by existing workspace-leading indexes (plus owner for
health); `EXISTS` lookups use existing indexes. ~22 queries per search, never per record. Offset
cap 500, page cap 50.

### Index lifecycle

No index: reads live tables in the request's transaction, so every change shows at once
(`TestFreshness`). No rebuild endpoint.

### Ranking strategy

`services/search/ranking.py`: exact title 1000, title prefix 800, title phrase 600, title all words
500, metadata phrase 400, description 300, content 200, words across fields 100. Inactive
(completed, archived, cancelled, disabled) −50, less than a tier gap. Ties: newest update, then
ID. `sort=recent` orders by update time. `RankingStrategy` builds the SQL `CASE`, keeping
per-source limits exact.

### API

`/api/v1/workspaces/{workspace_id}/search`: `GET /results`; `/recent` (10 newest; POST remember;
DELETE clear; `DELETE /recent/{id}` idempotent); `/saved` (409 on duplicate name).

- `/results`: `q` 2-200 chars, `module`/`type` repeatable, `date_from`/`date_to` (record's own
  date), `updated_*`, `created_*` (UTC days), `task_status`, `task_priority`,
  `document_category`, `transaction_type`, `habit_kind`, `include_archived`, `sort`, `offset`,
  `limit`. Unknown params, bad values, reversed ranges: 422.
- A type filter limits results to types supporting it. Facets ignore the module filter.
- A hit's date is a series' next occurrence; web builds links in `lib/search`
  (`searchResultHref`). No autocomplete endpoint; the palette calls `/results` with a small limit.

### Recent and saved searches

Migration `0020_create_search_history`: `recent_searches`, `saved_searches`, owned by user and
workspace (both FKs cascade), RLS on PostgreSQL. Recent: text only, recorded on commit (Enter,
opening a result, "See all results"; never per keystroke), case-insensitive dedupe, last 10.
Saved: name unique per person and workspace case-insensitively, validated filters, max 50. Queries
filter by user and workspace, so other workspace members can't see them.

### Authorization and privacy

- Health sources filter by owner: never in another person's results, counts, or facets (tested).
- Hits never carry amounts, balances, prices, or measurements. Finance/document notes, issuers,
  providers, file names match but are never previewed; reference numbers, custom fields, file
  contents not searched. Archived only with `include_archived`.
- `Cache-Control: private, no-store`; web key `["workspaces", id, "search", …]`, cleared on user
  change. Queries never logged.

### Web

- `components/search/`: combobox (`aria-activedescendant`); Filters panel shows only what the tab
  supports; highlighting split in React, never injected HTML; state in the URL
  (`parseSearchState` drops unsupported values).
- `useUniversalSearch`: 200 ms debounce, infinite query, abort signals, keyed by query so stale
  responses never win.
- Entry: palette, Cmd/Ctrl+Shift+F, "Search everything". Deep links `?transaction=` (Finance),
  `?reminder=` (Reminders) open edit dialogs via `useLinkedRecord`; a missing record opens
  nothing.

### Search limitations

- Substring only: no stemming, typos, or Unicode case folding on SQLite (ASCII only).
- Full workspace scans; tested with hundreds of records. Deep pages cost more.
- Date filters use UTC days; event filters use series bounds; shown date ignores skipped
  occurrences.
- Built-in exercises appear only once used.
- Finance non-transaction records, workout templates, measurements open their view, not the
  record.
- Web `useWorkspaceSearch` and `searchOptions` are unused; remove in a follow-up.

### Future semantic search extension points

`…/ai/search` stays separate. Possible later: an FTS/embedding field matcher on `EntitySource`, a
semantic `RankingStrategy`, or a provider merging AI hits into `UniversalHit`, with no API change.

## Links between modules

A task, note, or document can be related to a person, a place, a savings goal, a trip, or a project. The link shows
as a **Related** list on both records; nothing is copied or moved.

### Links data model

Migration `0058_create_record_links`: `record_links` has one nullable column per kind on each
side (`person_id`, `place_id`, `savings_goal_id`, since `0062` `trip_id`, and since `0065`
`project_id`; `task_id`,
`note_id`, `document_id`). Each
is a composite FK on `(id, workspace_id)` that cascades, so a link never crosses workspaces and
disappears with either record. CHECKs require exactly one subject and one item; nine unique
constraints (subject leading) allow each pair once and serve lookups by subject; three indexes
serve lookups by item. `places` gained a unique index on `(id, workspace_id)` as the FK target
(an index only: no table rebuild). RLS on PostgreSQL. Backups classify the table under People;
a People-only import skips links whose records are absent.

Only subject ↔ item pairs exist: no person ↔ place or task ↔ note links (notes already link
to notes and tasks, and documents to tasks and notes, through their own tables).

### Links API and reading

`/api/v1/workspaces/{workspace_id}/links`:

- `GET /{kind}/{id}`: related records, people/places/goals first, then tasks, notes,
  documents, each by title. Unknown or foreign records simply have none.
- `PUT|DELETE /{kind}/{id}/{other_kind}/{other_id}`: idempotent, either order. A pair that
  isn't subject ↔ item → 422; a record not in the workspace or in the trash → 404; more than
  100 links on one record → 409.

`repositories/links.py` resolves linked records through universal search's catalog
(`EntitySource` for task, note, document, person, place, savings goal): same title, status,
scope, and safe details as a search hit, so no amounts or contact details, and trashed notes
and documents are hidden (they reappear on restore).

### Links in the web app

`components/links/RelatedRecords` (`api/links`, `hooks/use-record-links`, `lib/links`) sits in
the person detail, the place and savings goal edit dialogs, the task dialog, note details, and
a document's Links tab. Rows open where search opens them (`searchResultHref`) and describe
records with `describeHit`. "Link" opens `LinkPickerDialog`, which searches with
`/search/results` limited to the other side's types (archived included). Keys
`["workspaces", id, "links", …]` are summary keys, so any mutation refreshes them.

## AI intelligence layer

Optional, off by default, per person. Answers questions about the person's data, semantic search,
drafts and summaries, approval-gated actions. Owns no personal data: reads and acts through module
services.

### What existed before, and what didn't

- Phase 10 substring search unchanged; semantic search is a separate endpoint reusing it.
- Indexing is a periodic job in the reminder worker; no second job system.
- Files read via `DocumentService.open_file` (attachment store, SHA-256 versions), never modified.
- No OCR, no AI SDK, no multi-device sync. Imported integration events/documents are ordinary
  records under calendar/documents permissions; mail is never stored, so never indexed.

### Layout

`services/ai/`: `models`, `providers` (protocol, capabilities, errors, local/cloud),
`configuration` (policy), `usage` (`MeteredProvider`, limit), `chunking` (ProseMirror headings),
`extraction` (PDF, DOCX, PPTX, XLSX, TXT, CSV, Markdown; no OCR), `sources` (`SourceCatalog`),
`indexing`, `vectors`, `retrieval`, `routing`, `context`, `prompts` (fencing, citation and
proposal checks), `assistant`, `assist`, `health_assist`, `actions`, `insights`. Adapters in
`providers/ai/` (`registry.py`); `repositories/ai.py` (nine tables), `ai_services.py`;
`api/ai_actions.py`; `api/v1/ai.py`; `system/secrets.py` (Fernet), `system/network.py`.

### Provider abstraction and capabilities

`AiProvider`: `complete`, `stream`, `embed`, `list_models`, `capabilities`. Plain HTTP over the
shared `httpx2.AsyncClient`, no vendor SDKs, built only by `providers/ai/registry.py`.

- `ollama` (`http://localhost:11434`, native API, NDJSON, usage from eval counts);
  `openai_compatible` (person's server; embeddings attempted; no vendor-only options); `openai`;
  `anthropic` (**no embeddings**: `UnsupportedCapabilityError`); `gemini` (key in
  `x-goog-api-key`, never the URL; reports which models embed, others classified by name).
- Structured output: JSON mode where available, an instruction for Anthropic; Orbit parses and
  validates with one retry.
- Errors: `ProviderAuthError` (fixed text; providers may echo keys), `ProviderRateLimitError`,
  `ProviderUnavailableError`, `ProviderRequestError` (only one passing detail, truncated, key
  redacted), `ProviderResponseError`, `UnsupportedCapabilityError`.
- Redirects never followed. UI falls back to typing a model name.

### Configuration, credentials, and consent

- `ai_settings` (per person): defaults off; tasks, notes, calendar, reminders, habits, watchlist,
  books readable (watchlist and books only by their suggestions and adding to them; settings
  saved before either existed lack it);
  documents, finance (also gates the portfolio review), health, people off; `allow_cloud` off; optional fallback, monthly token limit,
  keep-index flag.
- `ai_providers` (per person): optional user-entered prices (no shipped price list); Fernet API
  key, never returned (`has_api_key`) or logged. Key `ORBIT_AI_SECRET_KEY`, or local-mode `0600`
  key file beside the DB; cloud mode without it can't store keys (keyless local providers work).
- Local vs cloud from host: loopback, private, link-local, `.local` are local. Shown everywhere.
- `AiConfigService`: requires `ORBIT_AI_ENABLED` and the person's opt-in; cloud without
  `allow_cloud` is 409; fallback only if chosen, only for unreachable/rate-limited, only before any
  text shown, same checks. Never switches providers on its own.
- Endpoints (on save/test): `http`/`https`, no URL credentials, plain `http` only to private hosts;
  cloud mode by default rejects endpoints resolving to private addresses.

### Embeddings, vector storage, and the index

Normalized float32 little-endian bytes in `ai_chunks` (`LargeBinary`), brute-force Python dot
product (`vectors.py`) over allowed modules' chunks of the current model. Rejected: pgvector
(cloud only, fixed dimension per column), sqlite-vec/VSS (native extension per platform), vector
DB server (another server; breaks local-first). `ChunkStore` in `retrieval.py` is the pgvector
seam.

- Indexed: active notes (split at headings), active or archived documents (metadata without
  reference numbers, plus text by page/heading/slide), tasks, event series, habits. Finance,
  reminders, health not embedded: answered from structured queries for exact figures.
- Chunking never crosses a section (keeps `Page 3`/heading location); 1,200 chars, 150 overlap;
  splits at sentences, then words. Embed input `title`, `location`, chunk. Max 200,000 chars per
  record.
- Worker every `ORBIT_AI_INDEX_INTERVAL_SECONDS`: reconcile by fingerprint (note revision, title,
  tags; document metadata and version; small records' full text) to `pending` or delete; then
  claim ≤ 20 with a 5-minute conditional-update lease, embed in batches of 32, mark `indexed`.
  Failures: backoff 2^n min up to 6 h, 5 attempts, then `failed` until **Retry failed**; provider
  outage, rate limit, or misconfig stops the run.
- Chunks carry `provider id:model`; changing model re-indexes. Module off removes its chunks at
  once. Delete index is always safe; backup restore includes it.
- Every match is re-checked (`SourceCatalog.exists`) before return or prompting, so deleted or
  trashed records never leak.

### Semantic and hybrid search

`GET …/ai/search?q=&module=&date_from=&date_to=&limit=`: keyword half runs workspace search on the
query's most distinctive words; semantic half ranks chunks; merged by reciprocal rank fusion
(`1 / (60 + rank)`). Each result says keyword, meaning, or both. No embedding model:
`semantic: false`. Disallowed modules never searched.

### Assistant and RAG orchestration

`assistant.py`, one turn:

1. Prepare before streaming (so failures are plain HTTP errors); title new conversations from the
   question (no model call).
2. Route (`routing.py`) deterministically: keywords and date phrases in the viewer's time zone to
   modules, range, and create intent; works with small local models that can't plan tool calls.
   Months may be abbreviated or carry a year ("Oct", "September 2025"; "may" and "march" only
   after a word like "in"); two named periods ("Oct vs Sep", "this month vs last month") give a
   comparison range, "from Aug to Oct" one range.
3. Ground (`context.py`) from module services (`FinanceService`, `CommitmentService`,
   `BudgetService`, `HabitService`, owner-scoped health, calendar overlaps computed by Orbit) plus
   hybrid retrieval; numbered sources `[S1]…`, 16,000-char budget.

### Asking about your data

`lookups.py` finds what a question names, in code: expense categories by name or an everyday word
("eating out" finds "Food and dining"; words match at word starts), and saved people by full name,
else first name.

- **Spending** (`ContextBuilder.spending`): net spending by category per period and currency; with
  a comparison, both periods plus a "Calculated by Orbit" line with each difference and percent
  (integer arithmetic), for the named categories and for all spending.
- **People** (`ContextBuilder.person_history`): runs whenever AI may read People and the question
  names a saved person, even without words like "met". Gives the latest calendar event naming them
  in the past year ("last saw", with days ago and a count), the next one within 60 days, notes
  naming them, and their balance and latest money entries. Each part only when AI may also read
  Calendar, Notes, or Finance; at most three people per question. "Seeing" someone means a
  calendar event naming them: Orbit records no visits.

4. Generate: ≤ 8 recent messages (6,000 chars). SSE events `start`, `sources`, `delta`, `error`,
   `done`.
5. Drop citations to nonexistent sources; save answer with sources, provider, model, local/cloud,
   tokens.

Disconnect saves the partial answer as `stopped`; provider failure saves an `error` message with a
safe reason. The stream opens its own DB session.

### Grounded answers and citations

- Sources only from records Orbit retrieved. UI says when an answer used no Orbit data.
- "Calculated by Orbit" figures come from module services or integer arithmetic in `context.py`,
  formatted from minor units; no LLM arithmetic in supplied figures.
- Model must label inferences and general knowledge and say when Orbit has no answer.

### Contextual features and insights

`POST …/ai/assist` checks module permission, then: note summary, takeaways, and tag suggestions
(→ proposals); note actions (`note_action_items`, "Summary and actions": one call returns a
summary plus task, reminder, and event proposals; Orbit builds the times from plain dates and
drops past ones; reminders default to 9:00, events without a time are all day; at most 4 dated
items and 8 in all; "Approve all" approves the waiting ones one by one); rewrite (→ new note, never overwrite), related notes (no model);
document summary and extraction (→ proposal filling only empty fields; files never modified; no
OCR); task drafts and breakdowns; schedule summary and event drafts; spending summary, budget
explanation, upcoming payments, category suggestions (review only: AI never changes financial
records); habit and health summaries (no diagnosis or advice). Web "AI" menu shows only when AI is
on and allowed to read the module.

### Health helpers

`HealthAssistService` returns drafts only; saving goes through fitness routes.

- Nutrient estimate sends only the typed name and serving; food ideas only the typed region or
  cuisine (AI on). Workout idea sends active goals, 14 days of workouts, the library (AI on,
  Health allowed).
- Output clamped to route limits (energy ≤ 10,000 kcal, nutrients ≤ 5 kg per serving, sets 1-20,
  rest ≤ 1 h); incomplete foods dropped; nothing usable is 502. Workouts use only unarchived own
  exercises as `E1`, `E2` references (IDs never reach the model); bad refs dropped; empty library 422.
- Typed text fenced as a record; prompt forbids medical, dietary, treatment advice.
- Without AI, food ideas come from built-in packs (`orbit:food-pack` in browser). Location never
  detected.

### Finance helpers

`FinanceAssistService.categorize` (`services/ai/finance_assist.py`, `POST …/ai/finance/categorize`)
suggests categories for up to 200 transactions at once: saved ones, statement rows, or the
transaction form. Nothing is saved; the person applies what they accept through
`POST …/finance/transactions/categories` (all or none) or by saving the form or import.

- Needs AI on and Finance readable. Learned matches come first and never reach the model: the
  merchant's statement-import rule (`finance_category_rules`), else the category the person used
  for that merchant (first merchant word, as in rules) at least twice and 60% of the time in the
  past year.
- The rest go to the model in batches of 40: the person's categories as `C1`, `C2` references,
  how they filed merchants before (those in the batch first, then the most common, at most 60),
  and each transaction's date, direction, account name, description, notes, and amount unless
  `include_amounts` is off. Text is fenced as records.
- Output is checked: only listed references, only a category type the transaction can take
  (spending and refunds take spending categories, income takes income, a statement row's money in
  either), one per transaction; confidence clamped to 0-1. A reply that isn't JSON is 502.
- Web: **Suggest a category** in the transaction form; **Categorize** in Transactions opens
  `CategorizeDialog` (the newest 200 uncategorized transactions, via `uncategorized=true` on the
  list route; suggestions at least 0.7 confident start ticked); the statement review step. The
  bulk dialog and import offer **Include amounts**. Buttons show only when AI can read Finance.

`GET …/ai/insights` is deterministic (no model): spending vs same days last month, budgets,
payments within a week, habit vs 30-day rate, tasks, calendar load, documents expiring within 30
days. Dismissal key includes the period. No notifications.

### Action approval model

1. Model emits a fenced `orbit-action` block (hidden from the stream), or a feature builds one.
2. Kept only if the message asked (`routing.wants_action`), kind allowlisted (`create_task`,
   `create_reminder`, `create_event`, `create_note`, `append_to_note`, `add_note_tags`,
   `update_document_details`, and the capture kinds `add_shopping_item`, `create_habit`,
   `log_water`, `log_weight`, `log_activity`, `add_transaction`, `add_place`, `save_link`,
   `add_watch_item`, `add_person`, `log_medication_dose`, `log_fuel`, `add_book`), ≤ 8 per answer, validated by the module's request schema
   (`api/ai_actions.py`). Capture kinds in habits, health, finance, watchlist, and books are offered only
   while the AI layer may read that module.
3. Stored `pending`; proposals made while reading records are flagged.
4. Approve: conditional update `pending` → `executing` (repeat is 409), re-validate, run the
   module's service, record result. Reject changes nothing.

No generic query/update or deletion. `add_transaction` records income or an expense the person
stated: the amount is in major units and converted with the account's currency, the account is
named or the default (never guessed between several), and it moves no money. The
[personal agent](#personal-agent-and-automation) reuses this validator and executor.

With **Add simple items without asking** on (`ai_settings.auto_capture`, off by default; Settings →
AI, or **Always add** on a card), `services/ai/auto_capture.py` runs a proposal straight away only
if it is a new task, reminder, note, shopping item, habit, health log, place, link, or watchlist
title, the message was typed, and every word of its text and every logged number appears in that
message. Everything else stays a card, including events, changes to existing records, transactions,
new people (their birthdays), and spoken requests. The composer's **Quick add** menu starts these sentences. The agent keeps its
own autonomy settings.

Plain commands from Quick add (`services/ai/quick_commands.py`, such as `Add a task: …`) become
proposals with no model call and no records read. Otherwise, when an answer holds no usable action,
one narrow request sends only the person's message to the model; if a command still adds nothing,
the answer says so.

### Prompt injection and untrusted content

- Records fenced as `<orbit-record>`; fence markers inside are neutralized.
- Model has no tools; unrequested proposals dropped; approval and module validation still apply.
- Permissions applied before retrieval; workspace and owner filters on all AI rows.
- Citations checked; Markdown parsed into React, never HTML; links only web, mail, in-app.
- Health read only with permission, only for its owner.

### Usage tracking

`MeteredProvider` writes `ai_usage` per call (kind chat/assist/embedding/test, tokens if reported,
cost from the person's prices, duration, outcome); never prompts or answers. `GET /me/ai/usage`
aggregates N days. Monthly limit checked before each call (429), warning at 80%.

### Privacy and authorization

- Settings, providers, usage per person (`/me/ai`); conversations, proposals, dismissals, index
  per workspace and person. Others' resources are 404.
- Nine tables, RLS enabled with no policies on PostgreSQL.
- Conversations kept until deleted; index rows deleted with records or modules.

### API

`/me/ai/settings`, `/me/ai/providers` (`POST /test` without saving, `GET /{id}/models`),
`/me/ai/usage`. Workspace `…/ai/`: `conversations`, `POST messages` (SSE),
`proposals/{id}/approve|reject`, `assist`, `health/food-estimate|food-ideas|workout-suggestion`,
`search`, `insights` (+ `POST dismiss`), `index` (`POST rebuild`, `retry`, `DELETE`). Stream
payload types are in `packages/contracts/src/index.ts` (`AiTurnStarted`, `AiStreamDone`), since
OpenAPI can't describe event streams.

### In the web app

`/assistant` (`?c=` conversation; palette **Ask Orbit** passes `?q=`); **Settings → AI**. Insights
and AI search are invalidated after any mutation.

### Known limitations

- Keyword routing may miss a module (retrieval still runs). Brute-force vectors.
- No OCR. Endpoint DNS checked only on save/test (DNS rebinding).
- The model can misstate a supplied figure. Rewrites save as new notes.
- OpenAI-compatible servers may report no tokens.
- Stream stop untested automatically (TestClient can't disconnect mid-stream).

## External integrations

Google and Microsoft, per person and workspace, feeding existing modules (events, documents, and
tasks/notes/reminders made from mail). Setup and scopes: [integrations.md](integrations.md).

### What existed, and what didn't

Reuses `WorkspaceDep`, the reminder worker, Fernet, the `httpx2` client pattern, `CalendarService`,
`DocumentService`, module services, notifications, search, and AI indexing. No multi-device sync:
integrations run their own sync inside the worker, scoped to external accounts.

### Layout

`services/integrations/`: `models`, `connectors` (contract, normalized types), `store`, `oauth`
(state, PKCE S256), `tokens` (`TokenManager`), `mapping` (RRULE, limits, fingerprints),
`service` (`IntegrationService`), `calendar_sync`, `mail`, `files`, `runner` (`SyncRunner`).
`providers/integrations/`: `http.py`, `google.py`, `microsoft.py`, `text.py` (HTML to text),
`registry.py` (only place that knows vendors). `repositories/integrations.py` (five tables,
`build_integrations()`), `api/v1/integrations.py`, `schemas/integrations.py`.

### Connector contract

`ProviderConnector` bundles an `OAuthClient` and `CalendarConnector`/`MailConnector`/
`FilesConnector` with scopes. `HttpConnectorRegistry` builds one per provider with a configured
client ID; services use `ConnectorRegistry.get`. Error mapping: `ReauthRequiredError` (401,
`invalid_grant`), `AccessDeniedError` (403), `RateLimitedError` (429 and Google quota 403s,
`Retry-After`), `ProviderUnavailableError`, `RemoteNotFoundError`, `CursorExpiredError` (410),
`VersionConflictError` (412); fixed safe messages. Tests use `tests/integration_fakes.py`.

`ApiClient`: 30 s timeout (10 s connect), two retries for idempotent calls, never follows
redirects with a token. Graph paging only on `graph.microsoft.com`; Drive/OneDrive IDs
charset-checked; Drive query literals escaped.

### Data model

- `integration_connections`: status `active`/`reauth_required`/`error`; encrypted tokens with
  `token_version`; unique per workspace, provider, account (reconnect updates; several accounts
  allowed).
- `integration_resources`: per calendar or mail label: direction, interval, Orbit category, sync
  state (cursor, checkpoint, window, next sync, push channel secret as SHA-256).
- `integration_links`: external kind/ID/parent ↔ Orbit entity; origin `external`/`orbit`/`linked`;
  provider version, snapshot, Orbit fingerprint; status `synced`, `conflict`, `local_changes`,
  `update_available`, `missing`, `deleted_locally`. Partial unique index: one link per external
  event or file per connection. No provider columns on Orbit tables; `entity_id` checked on use,
  not cascaded.
- `integration_sync_runs`: kind `calendar`/`files`, counts, safe error, attempts, lease; no
  content.
- `integration_oauth_states`: single-use, 10 minutes.

All carry `workspace_id`, cascade with it, RLS on PostgreSQL; queries filter by workspace and
owner.

### OAuth and tokens

Flow: `POST …/integrations/authorize` stores state (SHA-256) and encrypted PKCE verifier, returns
the consent URL; provider redirects to web `/integrations/callback`; that page posts to
`/integrations/oauth/complete` with the session; API consumes the state once, checks person and
expiry, exchanges code, keeps only fully granted capabilities, stores encrypted tokens.

- Google also `access_type=offline`, `prompt=consent` (refresh token on reconnect).
- State: 256 bits, bound to person, workspace, provider, capabilities; same session required to
  complete (login CSRF). Callback strips the code from history, no referrer.
- Redirect URI only from `ORBIT_INTEGRATIONS_REDIRECT_URL`; `https` in production (loopback
  excepted).
- Capability absent unless all its scopes granted; none granted connects nothing.
- Key `ORBIT_INTEGRATIONS_SECRET_KEY` or local `0600` file, separate from the AI key; cloud
  without it refuses. Decrypted only in `TokenManager`; never returned, logged, exported.
- Refresh 2 minutes early, once more on early refusal; per-connection lock plus optimistic
  `token_version`. Refused refresh: `reauth_required`, sync stops, in-app notification, data kept.
- Disconnect revokes at Google (Microsoft has no per-app revoke; UI warns) and deletes tokens,
  resources, runs, links. Imported records stay unless `remove_imported` (events deleted,
  documents trashed).

### Synchronization protocol

- Routes queue runs and return 202; at most one short provider call per request. Worker claims runs
  by conditional UPDATE with a 5-minute lease, own session per run, ≤ 20 pages per poll.
- Google `syncToken` (`showDeleted`, series as masters); Microsoft `calendarView/delta` over a
  month back to a year ahead, moved monthly. 410 forces a full sync.
- Each page commits with its links and checkpoint; idempotent upserts by external ID. Module
  services run on `FlushTransaction` so record and link commit together.
- Backoff 30 s doubling to 30 min (or `Retry-After`), 5 attempts; unexpected errors recorded by
  type only. Refused token fails the run and pauses the connection.
- Per-run sessions isolate failures from other accounts and reminders. Cancel: queued at once,
  running before next page.
- Calendar interval 15 min to daily or manual (`next_sync_at`); files rechecked every 6 hours.
- `ORBIT_INTEGRATIONS_WEBHOOK_URL` enables Google channels/Graph subscriptions, renewed 12 h before
  expiry; notifications verified constant-time against the secret's SHA-256 and only queue a run.

### Calendar mapping

- Limits: title ≤ 200, description ≤ 5,000, location ≤ 200.
- Google series with a representable RRULE → `EventRecurrence`; `EXDATE`s skipped; changed or
  cancelled instances → `modified`/`skipped` exceptions keyed by original start. Other rules
  (`BYDAY=2TU`) → single events a month back to a year ahead. Outlook → always single events.
- Google keeps IANA zones; Outlook converts UTC to the original Windows zone if mapped, else UTC.
  All-day stays dates.
- Early-arriving occurrences are adopted as exceptions when their series arrives; series timing
  changes re-apply remembered exceptions.
- Imported events: calendar's category, no alerts. Origin via `GET …/integrations/origins`.

### Conflict resolution

Link stores provider version plus Orbit fingerprint:

- Provider changed only: applied. Orbit changed only: two-way single events sent with `If-Match`,
  else `local_changes`. Both: conflict `both_changed`, nothing overwritten.
- Provider deleted: deleted in Orbit, unless Orbit changed (`deleted_remotely`, kept).
- Orbit deleted: `deleted_locally`, never re-imported or deleted remotely.
- 412 while sending: not sent; next pull records the conflict.
- `POST …/conflicts/{link}/resolve`: keep external, or keep Orbit (pushed on two-way, else kept
  locally and may conflict again; for deletions becomes Orbit-only).
- Files never conflict: `update_available` (update adds a version) or `missing` (document stays).

### Mail and files

- Mail never ingested: listed from chosen labels/folders within 7-365 days, re-checked server-side
  per message, plain text only. Records from mail link message and thread ID, storing only the
  subject. Nothing sent.
- File import: one file, capped at `ORBIT_DOCUMENT_MAX_BYTES`, Google Docs as PDF, through
  `DocumentService.upload` validation. OneDrive download redirect fetched without Orbit's token.

### API

Under `…/integrations`, `WorkspaceDep` plus connection owner (others 404). Notable:
`POST /authorize`; `POST /api/v1/integrations/oauth/complete`; `DELETE /connections/{id}`
(`remove_imported`); `POST …/sync` (202), `…/runs/{run}/cancel|retry`;
`POST …/calendars/{calendar}/events` exports an Orbit event; `PUT …/mail/labels`;
`POST …/mail/messages/{message}/task|note|reminder` (module's own body); `POST …/files/{file}/import`, `…/files/links/{link}/update`;
`POST /api/v1/integrations/webhooks/google|microsoft`.

### In the web app

`components/integrations/` in Settings (`?connection=<id>`); calendars read-only by default. Mail
via `InboxButton` (`/tasks?inbox=<id>`); drives in Documents (`/documents?drive=<id>`);
`/integrations/callback`. Keys `["workspaces", id, "integrations", …]`; polls while a run is
active. Tokens and client secrets never reach the browser.

### Known limitations

- Google and Microsoft only; no CalDAV or iCal.
- Outlook series are occurrences in a moving window; unrepresentable Google rules expanded.
  Imported series edits stay in Orbit.
- Orbit deletes not sent. Attendees, invitations, alerts not imported. Unmapped Outlook zones
  become UTC.
- Mail: chosen labels only (no subfolders), 20 most recent, no attachments or sending.
- Files one at a time; Drive versions may change on rename. Push needs public HTTPS; local polls.
- HTTP tests use an in-memory provider on SQLite, not real accounts; opt-in PostgreSQL suite checks
  RLS.

## Backup, restore, and data portability

Workspace backups, restores, exports, and imports, for both storage modes.

### What existed, and what was reused

- **Reused:** the attachment store (added `write_stream`, `checksum`); ORM metadata (the engine is
  metadata-driven, not per-module code); the reminder worker (scheduled backups and housekeeping,
  no second scheduler); `argon2-cffi`, `cryptography`; calendar recurrence rules; the CSV-injection
  guard (moved to `utils/spreadsheet.py`, shared with finance CSV); workspace deletion (now also
  deletes the workspace's backups).
- **Not present before:** any restore or import.

### Layout

`services/backup/`: `catalog.py` (every table in a module or excluded with a reason; file
columns; match keys), `rows.py` (records ↔ portable JSON, ID remapping in columns/text/JSON,
parents first), `archive.py` (ZIP writer, manifest, hostile-archive reader), `sources.py` (archive
or JSON export), `encryption.py`, `writer.py`, `restore.py` (ID plan, conflicts, inserts, files,
verification), `formats.py` (+ `ics.py`, `markdown.py`), `schedule.py` (next runs, retries,
stale-run cutoff), `ports.py`, `service.py` (`BackupService`). Also `repositories/backup.py`
(`SqlBackupData`, `SqlBackupRecords`), `system/backup_store.py` (`FileArchiveStore`: archives and
staged uploads on disk), `api/v1/backups.py`.

### Data model

`0021_create_backups` (RLS on PostgreSQL):

- `backups`: kind (`manual`, `scheduled`, `pre_restore`), status (`running`, `succeeded`,
  `failed`), files/encryption flags, archive size and SHA-256, per-module record and file counts,
  warnings, safe error message, format/schema/app versions. Partial unique index on
  `workspace_id WHERE status = 'running'`: one running backup per workspace across all API and
  worker processes.
- `backup_settings`: frequency, retention count (1–50), files, encryption, backup key (public key
  and password-sealed private key; never the password), next and last run.
- `backup_uploads`: staged archives; status (`uploaded`, `restoring`, `completed`, `failed`,
  `expired`, `discarded`), checksum, restore report.

### Backup format and versioning

ZIP: `orbit-backup/manifest.json`, `README.txt`, `database/<table>.jsonl`, `files/<id>`. Manifest:
`format: "orbit-backup"`, `format_version` (1), Orbit version, Alembic `schema_revision`, created
time, workspace ID and name, owner ID, modules, per-table row count/size/SHA-256, per-file
size/SHA-256, and files already missing from storage.

Records: one JSON object per line, all columns. Canonical UUID strings; UTC timestamps with
`+00:00`; calendar wall-clock times without offset (beside the event's IANA zone); ISO 8601 dates
and times; money as JSON integers in minor units with currency in its own column (never floats);
floats as Python round-tripping repr; JSON columns nested as stored.

**Included:** every module table (`catalog.py`). **Excluded (reasons in code):** users,
credentials, sessions, avatars, per-person preferences, AI provider keys and settings, the AI
retrieval index (worker rebuilds it), pending AI proposals, AI usage, recent searches, all
integration tables (accounts are reconnected), backup tables. A test fails if a new table is in
neither list, a `blob_id` column isn't a declared file column, or a column type is unsupported.

JSON export (`format: "orbit-export"`): same records in one document, `{"tables": {"tasks":
[...]}}`, one module or all, no files.

### Database provider strategy

One application-level engine for both databases; no database dump (can't be scoped to a
workspace, would carry other users' rows and secrets, not portable SQLite↔PostgreSQL).
`SqlBackupData` reads every table from ORM metadata filtered by `workspace_id` (reminder
occurrences via their reminder) and, for tables with an owner column (health records,
notifications), by the person.

- **SQLite:** the driver only begins a transaction before a write, so the dump issues an explicit
  `BEGIN`; in WAL mode that gives one snapshot without blocking writers (tested). The live file is
  never copied.
- **PostgreSQL:** `SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`. No server
  filesystem access or Supabase credential needed.

The snapshot ends before files are copied; stored files are immutable (new version = new file), so
a file deleted in between is recorded as missing. Local-mode backups restore in cloud mode and vice
versa: the supported way to move a workspace between installations.

### Restore strategy

`POST …/backup-uploads` streams to disk with `ORBIT_BACKUP_UPLOAD_MAX_BYTES` and checks structure.
`…/inspect` (password for encrypted) verifies checksums and compatibility and runs a **dry run**
(full restore in a rolled-back transaction). `…/restore` takes a strategy:

| Strategy        | Target                                      | Guard                                                                                  |
| --------------- | ------------------------------------------- | -------------------------------------------------------------------------------------- |
| `new_workspace` | New workspace (chosen name or "(restored)") | None                                                                                   |
| `into_empty`    | This workspace                              | Refused unless it has no records                                                       |
| `replace`       | This workspace, after deleting its data     | Typed workspace name; refused while integrations connected; `pre_restore` backup first |

- **IDs:** kept when none exists anywhere in the database; otherwise **every** ID and file name is
  replaced consistently, so a copy never shares a record with its original. Remapping covers ID
  columns and UUIDs inside text and JSON (note links, `series_id`, `current_version_id`).
  Workspace and owner IDs map to the target workspace and restoring person (cross-account and
  cross-installation restores work).
- **Atomicity:** all inserts in one transaction (savepoints nest). Files are written to the store
  just before commit, checked against manifest checksums, and deleted on any failure. Each table's
  row count must equal the manifest's. Constraints enforce relationships.
- **Interruption:** nothing commits; the upload stays `restoring` until its deadline, then fails
  ("interrupted; nothing was changed"); the orphan sweep removes files. Retryable.
- **Replace** deletes rows children-first, keeping the workspace row, backup history, settings,
  the upload, and usage records. Old files go via the orphan sweep (within six hours); the
  pre-restore backup holds them.

### Import architecture

Orbit JSON exports merge into the current workspace via the same engine in lenient mode:

- Record ID already in this workspace → **duplicate**, skipped (re-import adds nothing). A
  completed upload with the same SHA-256 is reported; reuse needs `allow_repeat`.
- ID exists in another workspace → new ID, references updated.
- Categories, tags, built-in exercises, and the default shopping list are **matched** by natural
  key (`MATCH_KEYS`).
- Rule-breaking or dangling records are **skipped** (failing batches retried row by row in
  savepoints), counted per table. Nothing is overwritten.

CSV, Markdown, and `.ics` are export-only; importing them is not implemented.

### Export architecture

`POST …/exports` builds from one snapshot into a temp file, streams, deletes it. JSON for every
module; CSV (one table or ZIP of CSVs) for tasks, shopping, watchlist, reminders, habits, health;
Markdown ZIP for notes (YAML front matter, folders, archived/trashed in `Archive/`, `Trash/`);
iCalendar for calendar (`TZID` with generated `VTIMEZONE`s, month-end and leap-day rules as
`BYMONTHDAY…;BYSETPOS=-1`, `EXDATE`s for skips, `RECURRENCE-ID` overrides, `VALARM`s, folded
lines). `POST …/exports/archive` builds a full archive for download without keeping it. Finance
transaction CSV and the documents ZIP keep their own endpoints.

### Encryption approach

Optional per backup, standard primitives only. Argon2id (64 MiB, 3 passes, 4 lanes, random 16-byte
salt) derives a key from the password that seals an X25519 private key with AES-256-GCM. Each
archive gets a random 256-bit file key wrapped for that key pair (ephemeral X25519, HKDF-SHA256,
AES-256-GCM); the archive is 64 KiB AES-256-GCM chunks with the STREAM nonce construction and the
header as associated data (no reorder, truncation, or swap). The sealed private key travels in each
archive, so the password alone opens it anywhere. Automatic backups use the stored public key, so
the server encrypts without the password; the password is never stored, logged, or put in a URL.
Wrong password fails on the sealed key; tampering fails on the first bad chunk; a header can't
demand more than 1 GiB of Argon2 memory. Protects backup files only; live data relies on disk
encryption.

### Scheduling behavior

The reminder worker checks due backups every minute and tidies hourly. A run is claimed by moving
`next_run_at` with a conditional update; the running-backup index prevents overlap with manual
runs. Next run = previous scheduled time + interval, moved past now (a server that was off runs
one backup, not one per missed interval). Failures are recorded (status, safe message) and retried
an hour later. After success, successful automatic backups beyond retention are deleted (manual
and pre-restore kept until deleted). Housekeeping fails backups running over six hours and
restores past their deadline, expires uploads after 24 hours, deletes crash temp files.

### Security

- `WorkspaceDep` on every route; another person's backup or upload IDs are 404. Downloads only via
  authorized routes with `private, no-store`; no public or signed URLs. Archive files `0600` in
  `0700` folders.
- Uploads are untrusted: exact entry names only (no `..`, absolute paths, extras), names never
  used as paths, encrypted ZIP entries and unusual compression refused, total declared size bounded
  (`ORBIT_BACKUP_MAX_EXTRACTED_BYTES`) before decompressing, per-entry compression ratio capped,
  entries must match manifest sizes, lines length-limited, checksums enforced. JSON exports capped
  at 256 MB. Errors never echo contents or passwords; logs carry IDs and error types only.

### Migration and compatibility rules

- `format_version` changes only with archive layout; newer is refused.
- `schema_revision` must be known (newer: "update Orbit"). Older is checked per record: a column
  this version lacks is refused (data would be lost); a missing column is filled from its default,
  or refused if none.
- When a migration changes the meaning of data (rename, unit change), add an upgrade step for
  older backups keyed by revision. New tables must be classified in `catalog.py`.

### Limitations

- Backups live on the API machine (`ORBIT_BACKUPS_PATH`); no cloud-storage targets.
- Restores and imports run within the request; JSON exports are parsed whole (≤ 256 MB).
- A dry run inserts and rolls back everything: slow for large backups, holds SQLite's write lock.
- Per-person preferences, AI settings, integrations not backed up; the worker reindexes AI.
- Replace is refused with connected integrations; new-workspace restore isn't.
- Monthly schedules started on the 29th–31st run on the 28th after the first short month.
- No CSV, Markdown, or `.ics` import.

## Personal agent and automation

Agent and workflow engine on the AI layer, module services, and the existing worker. Workflows run
steps Orbit's code orders and checks; the agent plans one tool call at a time; any record change
needs an approval bound to that exact action or is a low-risk action the person explicitly
allowed. Off by default, per person and workspace; deterministic workflows and monitoring need no
AI provider.

### What existed, and what was reused

- **Reused:** `AiConfigService` (on/off, cloud consent, monthly token limit, `MeteredProvider`
  usage), `ContextBuilder` (figures are Orbit's), `AssistService` (summaries, extraction), record
  fencing in `prompts.py`, the proposal validator/executor in `api/ai_actions.py` (writes validated
  by the module's request schema, run by its service); the reminder worker as sole scheduler
  (leases, conditional claims); `FlushTransaction`; in-app notifications.
- **Not present, so not built on:** an event bus, an audit log, multi-device sync. Event triggers
  check modules' rows; execution history is the audit trail; concurrency between API and
  `orbit-worker` processes on one database is handled by leases.

### Layout

`services/agent/` (framework-free): `models.py`, `tools.py` (`ToolSpec`, `ToolHandler`,
`ToolRegistry`, call fingerprints, mail contract), `policy.py` (`decide()`), `triggers.py`
(DST-safe schedules, conditions, templates, workflow validation), `planner.py` (rules, reply
parsing, fencing results), `engine.py` (engine and state machine), `service.py`, `signals.py`
(event and condition signals), `monitoring.py`, `automation.py` (worker jobs: schedules, triggers,
expiry, monitoring, claims, recovery), `safety.py` (redaction, size limits). Also
`api/agent_tools.py` (concrete tools), `repositories/agent.py` (seven agent tables, change feed, AI
gateway), `repositories/agent_services.py` (wires it on one session), `api/v1/agent.py`.

### Agent model

`agents`: one primary agent per person and workspace (partial unique index; table allows more for
future specialized agents). Holds standing instructions, optional model override on the chat
provider, autonomy level, allowed modules, per-tool modes, allowed action types (`create`,
`update`; reads always allowed), triggers whose runs may act automatically, limits, memory,
notification, and monitoring settings. Created off on first request; only `PATCH …/agent`
changes it.

### Tool registry

Each tool declares name, description, input schema (Pydantic, `extra="forbid"`), output envelope
(`text`, `records`, `data` with `count`), module, access (`read`, `create`, `update`), risk,
idempotency, always-asks, whether it sends record content to the AI provider, and workflow use.
`GET …/agent/tools` lists them with current decisions.

| Module           | Read                                                                                                                                                  | Write (risk)                                                                           |
| ---------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| Tasks            | `search_tasks`                                                                                                                                        | `create_task` (low), `complete_task` (low), `update_task` (medium)                     |
| Reminders        | `get_reminders`                                                                                                                                       | `create_reminder` (low), `send_notification` (low, in-app to owner only)               |
| Calendar         | `search_calendar` (Orbit finds overlaps)                                                                                                              | `create_event` (medium)                                                                |
| Notes            | `search_notes`, `summarize_note` (AI)                                                                                                                 | `create_note` (low), `append_to_note` (medium), `add_note_tags` (low)                  |
| Documents        | `search_documents`, `get_document` (no reference numbers), `summarize_document`, `extract_document_details` (AI)                                      | `update_document_details` (medium; descriptive fields only)                            |
| Finance          | `get_accounts`, `get_transactions`, `get_finance_summary`, `get_spending` (any dates, categories, comparison), `get_budgets`, `get_upcoming_payments` | `add_transaction` (high; always asks; agent runs only)                                 |
| People           | `get_person_history` (parts gated by Calendar, Notes, Finance)                                                                                        | `add_person` (low; needs no AI permission)                                             |
| Garage           | `get_garage` (owner only; no registration, chassis, or policy numbers)                                                                                | `log_fuel` (low)                                                                       |
| Trips            | `get_trips` (no confirmation codes; budgets only with Finance readable)                                                                               | none                                                                                   |
| Habits, health   | `get_habit_progress`, `get_workout_history`, `get_health_summary`, `get_medications` (owner only)                                                     | `create_habit`, `log_water`, `log_weight`, `log_activity`, `log_medication_dose` (low) |
| Shopping, places |                                                                                                                                                       | `add_shopping_item`, `add_place` (low)                                                 |
| Saved, watchlist |                                                                                                                                                       | `save_link`, `add_watch_item` (low)                                                    |
| Books            |                                                                                                                                                       | `add_book` (low; entered as stated)                                                    |
| Mail (read only) | `search_email` (labels chosen for Orbit, via the integrations' mail service)                                                                          | none                                                                                   |
| The agent's own  |                                                                                                                                                       | `remember_preference`, `run_workflow` (agent runs only; both always ask)               |

Agents created before these modules existed keep their saved module list until the person allows
the new ones. No tool deletes, pays, transfers, invests, sends email or messages, shares documents, changes
connected accounts, settings, or permissions, or runs code, SQL, shell, or HTTP. Every call is
prepared (validated by the tool's model, then the module's request schema for writes, target looked
up) before it runs or is proposed, and again when an approval is acted on.

### Permission and autonomy model

`policy.decide` runs in code for every call from stored settings, the tool spec, and what started
the run; nothing a model writes is an input.

1. Agent off, tool `off`, or module not allowed → deny.
2. If a model sees the result (agent runs) or the tool summarizes with AI, the AI layer must also
   allow the module (mail and the agent's own records excepted).
3. Reads → allow. Writes need their action type allowed, then:

| Level         | Writes                                                                                                |
| ------------- | ----------------------------------------------------------------------------------------------------- |
| 0 `read_only` | Refused                                                                                               |
| 1 `suggest`   | Recorded as a suggestion; never run                                                                   |
| 2 `approval`  | Run only after the person approves that exact call                                                    |
| 3 `limited`   | Auto only if low risk, set to `auto`, from an allowed trigger, within the daily auto quota; else asks |

High-risk and `always_confirm` tools ask at every writing level. A permission revoked after an
approval request makes the approval fail when acted on.

### Workflows

Name, description, trigger, conditions (checked against trigger values before a run is created),
up to 20 ordered steps, daily run limit, on/off. Steps:

| Kind        | What Orbit does                                                                                                                            |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `tool`      | Renders `{{trigger.x}}` / `{{steps.id.x}}` as plain text, calls the tool through the policy; optional `continue_on_error`                  |
| `condition` | Compares a value with a constant (`eq`, `ne`, `gt`, `gte`, `lt`, `lte`, `contains`, `not_contains`, `exists`); false jumps forward or ends |
| `delay`     | 1 minute to 7 days (execution sleeps as `waiting`)                                                                                         |
| `approval`  | Checkpoint the person approves before the rest runs                                                                                        |
| `ai`        | Writes text from earlier outputs, fenced as data; no tools                                                                                 |

Validated on save: workflow-usable known tools, unique step IDs, forward-only jumps (no loops),
placeholders naming earlier steps, complete trigger. Workflows can't start other workflows.

### Triggers

| Trigger   | Detection                                                                                                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Schedule  | Daily, weekly (days), monthly (day clamped to month), or once, at a wall-clock time in a zone; `next_run_at` stored and claimed                                                                                                      |
| Event     | Task created/completed, reminder delivered, imported calendar event changed, budget alert sent: rows changed since the workflow's cursor. Event approaching, document expiring, habit missed yesterday: windows from module services |
| Condition | Metric (overdue tasks, tasks or payments due soon, highest budget use, documents expiring, unread notifications) checked every N minutes; fires on becoming true, not while true                                                     |
| Manual    | `POST …/workflows/{id}/run`, or `run_workflow` after approval                                                                                                                                                                        |

Each signal has a stable key (record plus date/time); `trigger_key` is unique per agent, so a slot,
event, or manual idempotency key starts at most one execution across workers. Event triggers check
every minute. No "new email received" trigger: mail is read on demand, never synced.

### Execution engine and state machine

```text
queued ──claim──▶ running ──▶ succeeded | failed | cancelled
   ▲                 │
   ├── approved ◀── waiting_approval
   └── resume_at ◀─ waiting (delay, retry backoff)
```

- **Agent runs** (`POST …/agent/runs`): the planner gets rules, permitted tools, standing
  instructions, saved preferences, recent runs, and the request, and replies one JSON step at a
  time. Unknown/unpermitted tools and invalid arguments are refused with the reason fed back;
  unreadable replies retried twice, then the run fails.
- **Bounds:** steps, tool calls, time per active stretch (waiting doesn't count), tokens per run
  (plus the AI monthly limit), runs per day per agent and per workflow, automatic actions per day.
  Read and model failures retry with backoff (30 s, doubling) to the limit; writes are never
  retried automatically.
- **Checkpoints:** after each step, cursor and state (outputs, transcript, retry counts) are saved
  with the step record in one transaction; write tools use a flush-only transaction so the write
  commits with its step. A crash leaves neither, so resume can't duplicate.
- **Cancellation** checked before every step; cancelling a waiting run ends it and cancels its
  approvals.
- **Retry** (`POST …/executions/{id}/retry`) resumes from the failed step, which changed nothing.

### Approval lifecycle

Stores the exact normalized call, its SHA-256 fingerprint (`arguments_hash`), summary, reason, run,
target record, expected effect, risk, an untrusted-content flag, and expiry (24 h default).

`pending` → `executing` → `executed` | `failed`; or `rejected`, `expired`, `cancelled`.

- Approving requires the shown `arguments_hash`; a mismatch is 409.
- Before running: agent on, policy still allows, call re-prepared (record exists, module rules
  pass), fingerprint matches. If re-preparing yields a different call, the approval is cancelled
  and a new one requested.
- `pending` → `executing` is a conditional update: double clicks or second tabs get 409.
- Runs in the request; step and approval recorded; run re-queued. Rejecting a workflow step
  cancels the run; rejecting an agent proposal informs the planner, which continues.
- Expired approvals cancel their run; the worker and the approvals list both expire them.

### Memory

- **Working:** execution state, deleted with it. **Conversation:** last five runs for the planner.
- **Saved preferences:** written by the person, or proposed via `remember_preference` (always
  asks); managed under Settings.
- **Workflow:** last five outcomes, available to `ai` steps as `{{workflow.last_outcome}}`.

Each category can be turned off. Finished executions and workflow memory past retention (90 days
default) are purged hourly. Retrieved records, documents, and emails are never stored as memory.

### Monitoring

Off by default. Categories (overdue tasks, upcoming deadlines, calendar conflicts, upcoming
events, bills, budget warnings, unusual spending, expiring documents, documents missing details,
missed habits, workout consistency) checked hourly, 6-hourly, or daily by code via module
services, with configurable look-ahead and thresholds. Finding keys (record plus date) are stored
in `agent_monitor_alerts`, so each notifies once. Categories need module permission; health is
read only for its owner.

### Notifications

In-app only, per the person's choices: approval requests, failed runs, completed runs (off by
default), monitoring findings. Each comes from a once-only state transition, so none repeat. Orbit
never emails or messages anyone for the agent.

### Scheduling, local and cloud execution

Agent jobs run on every reminder-worker poll (`ORBIT_SCHEDULER_POLL_SECONDS`): expire approvals,
start due schedules, check triggers, monitor, purge (hourly), then claim and advance up to five
executions with a five-minute lease.

- **Local mode:** runs only while the API (embedded worker) or `orbit-worker` runs. A missed
  schedule runs once on start if the slot is under a day old (later slots skipped, never
  replayed); events while closed are found from timestamps. The UI says this.
- **Cloud mode:** the same worker on the server; no browser dependency.
- **Multiple processes:** slots and trigger checks claimed by conditional updates, executions by
  lease, trigger keys unique. A dead worker's lease expires and another resumes from the last
  checkpoint; three unexpected crashes fail the run.
- `ORBIT_AGENT_ENABLED=false` disables it for everyone: runs can't start or be enabled, approvals
  can't be acted on, the worker skips agent jobs.

### Security boundaries and prompt injection

- Tool results fenced as `<orbit-tool-result>` data; fence markers inside results are neutralized.
  Real controls are in code: allowlists, schema validation, `policy.decide`, fingerprint-bound
  approvals, quotas.
- Approvals proposed after reading records, emails, or trigger data are flagged. Untrusted text
  reaches tools only as template values validated by the tool's schema.
- No path from a model to settings, permissions, limits, or memory without approval.
- Queries scoped to workspace and owner; another person's workflow, run, approval, or memory is 404.
- Step arguments, outputs, reasons, errors are redacted (credential-like keys and values masked)
  and size-limited before storage; errors are safe messages; logs carry IDs only.
- PostgreSQL: the seven tables have RLS enabled with no policies.
- Backups exclude agent tables on purpose: a restore must not start automations, replay approvals,
  or resume runs.

### API

Under `/api/v1/workspaces/{workspace_id}/agent`: `GET`/`PATCH` (overview; settings and
permissions), `GET /tools`, `POST /runs` (202, idempotency key), `GET /executions[/{id}]`,
`POST /executions/{id}/cancel|retry`, CRUD `/workflows` plus `POST /workflows/{id}/enabled|run`,
`GET /approvals` plus `POST /approvals/{id}/approve|reject`, `GET`/`POST /memories` plus
`PATCH`/`DELETE /memories/{id}`.

### In the web app

`/automation`, side rail with five views: Home, Workflows (with template gallery; `?template=<id>`
opens the editor prefilled; old `?tab=templates` lands here), Approvals, History, Settings
(per-action modes, limits, memory settings, model under Advanced). Views with runs in progress
refetch every five seconds.

### Known limitations

- Event triggers poll module timestamps every minute; nothing is pushed.
- No "new email received" trigger.
- No tool writes to external calendars or files; imported events change only through sync.
- Planning uses JSON replies, not native function calling; small local models may produce invalid
  steps (refused, retried, then the run fails).
- Cancellation doesn't interrupt an in-flight model call; the run stops before its next step.
- Model calls are recorded in AI usage as `assist`.
- Agent configuration, workflows, and memory aren't backed up.
- Tested on SQLite; no agent-specific PostgreSQL tests.

## Voice conversations

Talking to the [assistant](#assistant-and-rag-orchestration) instead of typing. Voice adds speech
around the existing assistant and owns no conversation, retrieval, or action logic: a transcript
is sent to `POST …/ai/messages` like a typed question (`input_mode: "voice"`), so routing, RAG,
citations, proposals, usage, history, and permissions are the assistant's. Off unless AI is on.

### What was reused, and what wasn't built

- **Reused:** the assistant stream and conversation history (voice and typed turns share one
  conversation; switching keeps context), `useAssistantChat.send` (with an `onEvent` tap),
  proposal approval (`ProposalService`) and agent approval (`AgentService.approve` with
  `arguments_hash`), the person's AI providers (connection, Fernet key, cloud consent,
  monthly limit, `ai_usage`), endpoint checks, `read_body`.
- **Rejected:** OpenAI Realtime speech-to-speech. It would answer from the model alone, bypassing
  Orbit's grounding, citations, action fencing, and approvals; Realtime as transcription only adds
  WebRTC and ephemeral-key plumbing for little gain over per-utterance transcription. Revisit only
  if turn latency must drop below what sentence-streamed speech gives.
- **Not built:** wake words, always-on or background listening, speaker identification, stored
  audio, a voice-only assistant or retrieval pipeline.

### Layout

API: `services/voice/` (`models` settings and `AudioProvider` protocol, `service` settings,
transcription, speech, test, history; `confirmation` reply classifier; `approvals` spoken answers),
`providers/voice/` (`openai_audio.py`, `registry.py`), `repositories/voice.py`,
`schemas/voice.py`, `api/v1/voice.py`, migration `0039`. Web: `lib/voice/` (VAD, sentence splitter,
playback queue, browser engines, device preferences), `api/voice/`, `hooks/use-voice.ts`,
`hooks/use-voice-conversation.ts` (orchestration), `components/voice/` (panel, orb),
`components/settings/voice-settings.tsx`.

### Providers and capabilities

| Half        | Engine                                       | Where it runs                                                                                                | Streaming                                          |
| ----------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Recognition | Browser (`SpeechRecognition`)                | Browser vendor: Chrome/Edge send audio to Google/Microsoft; Safari may stay on device; Firefox has none      | Partial and final results                          |
| Recognition | Provider: `POST {base}/audio/transcriptions` | OpenAI (cloud), or an OpenAI-compatible server (whisper.cpp server, Speaches/faster-whisper, LocalAI: local) | Per utterance (final only)                         |
| Speech      | Browser (`speechSynthesis`)                  | Device voices (`localService`) or the vendor's network voices, labelled                                      | Sentence by sentence                               |
| Speech      | Provider: `POST {base}/audio/speech` (MP3)   | OpenAI, or a compatible server (Kokoro-FastAPI, Speaches, LocalAI)                                           | Sentence by sentence; bytes proxied as they arrive |

Only `openai` and `openai_compatible` provider kinds are offered (others have no such API).
Voices come from `GET {base}/audio/voices` where a server lists them; otherwise (OpenAI) the
person types a voice name: no voice identifiers are hard-coded. Language: BCP 47 tags (Indian
English and Hindi first) or `auto`; Whisper gets the ISO 639-1 code (`en-IN` → `en`) or none to
detect, which handles Hindi–English code-switching best.

### Session lifecycle and turn-taking

`useVoiceConversation` runs one session per panel (the panel is keyed by workspace):

1. **Start:** `getUserMedia` with echo cancellation, noise suppression, auto gain; a level meter
   (`AnalyserNode`, read every 50 ms); recognition or a `MediaRecorder` per utterance.
2. **Listen:** energy VAD (`lib/voice/vad.ts`) with an adaptive noise floor, sensitivity 1-10, and
   a configurable end-of-speech silence (300-5,000 ms). Continuous mode ends an utterance on
   silence (hard cap 30 s); push-to-talk records while held, then shows the transcript for
   correction before sending.
3. **Answer:** the transcript goes to the assistant; deltas pass through `SentenceSplitter`
   (citations, Markdown, code, and URLs removed; short sentences joined, long ones split at 280
   chars) into `SpeechQueue`, which prepares up to two chunks ahead and plays strictly in order.
4. **Interrupt:** speech detected while Orbit answers (or **Interrupt**) bumps the generation,
   cancels playback, aborts in-flight audio fetches, and aborts the stream (the API keeps the
   partial answer as `stopped`). Events and audio of an older generation are dropped, so stale
   chunks never play after a newer answer starts. A new turn waits for the previous stream to
   settle, so answers never overlap. Browser recognition results heard while Orbit speaks are
   ignored unless the person interrupted (Orbit hearing itself).
5. **End:** stops tracks (microphone indicator off), closes the audio context, aborts recognition
   and recording, cancels speech and the stream. Also on unmount (navigation, sign-out, workspace
   switch).

Recovery: a track that ends (device unplugged) reopens the default microphone (`reconnecting`);
a missing saved device falls back to the default; offline shows `reconnecting` until online; a
hidden tab mutes the microphone until the person turns it back on. States: idle, connecting,
listening, processing, speaking, interrupted, reconnecting, error, shown as text (status region)
and color; the animation is decorative and stops with reduced motion.

### Spoken confirmation

Voice never approves by itself. After an answer, one pending proposal is read back ("I've
prepared this: …. Shall I go ahead?"); several are left for the screen. Replies before the
question finished playing are ignored. `POST …/voice/confirmations` reads the reply on the server:

- `classify_reply`: a yes only if every word is agreement (English, romanized and Devanagari
  Hindi) with at least one core word, at most six words, no question mark; a no likewise; anything
  else (both, a longer sentence, unrelated speech) is `unclear` and changes nothing. Two unclear
  replies leave it on screen.
- Voice may approve only `create_task`, `create_reminder`, `create_event`, `create_note` not
  proposed while reading records, and agent approvals with risk `low` and no untrusted context.
  Others return `needs_screen` (rejecting by voice is always allowed).
- Proposals must belong to the named conversation; agent approvals need the `arguments_hash`
  read out. Approval then runs through the existing services: permissions, expiry, policy, and the
  hash are checked again, and the conditional `pending → executing` update runs it at most once.

Agent capabilities stay where they are: multi-step requests go to the agent from Automation; the
voice confirmation endpoint accepts its approvals with the same rules.

### Security and privacy

- Provider keys stay on the server; the browser only talks to Orbit's API with its session.
  Transcription and speech are workspace routes (`WorkspaceDep`) for usage attribution and
  isolation; settings are per person under `/me/voice`.
- Cloud providers need **allow cloud** in AI settings (409 otherwise), like chat. The UI labels
  where each half runs (this browser, your server, the cloud).
- Audio is never stored or logged: it's streamed through to the provider and discarded.
  Uploads: `audio/webm|ogg|wav|mpeg|mp4`, ≤ 10 MB; speech text ≤ 2,000 chars.
- Transcripts are ordinary messages; retrieved content stays fenced as untrusted, and voice
  can't widen what the assistant reads or does.
- Retention: `voice_settings.history_days` deletes whole conversations that contain a spoken
  question (worker, hourly); **Clear voice history** deletes them now. Typed-only conversations
  follow the assistant's policy (kept until deleted).
- `voice_settings` excluded from backups (refers to providers); RLS enabled on PostgreSQL.

### Data model

`voice_settings` (per person): engines, provider/model/voice choices (cleared when the provider
is deleted), languages, listening mode, silence, sensitivity, auto-speak, speaking rate, history
days. `ai_messages.input_mode` (`text` | `voice`, plain `ADD COLUMN`). `ai_usage.operation` gains
`transcription` and `speech` (SQLite rebuilds `ai_usage` only). Device choices (microphone,
speaker, volume, browser voice) live in the browser (`orbit:voice-device`).

### API

`GET|PUT /me/voice/settings` (also reports processing locations and audio-capable providers),
`GET /me/voice/providers/{id}/voices`. Workspace `…/voice/`: `POST transcriptions` (raw audio
body, `?language=`), `POST speech` (streamed MP3), `POST test` (speaks, then transcribes),
`POST confirmations`, `DELETE history`. `POST …/ai/messages` accepts `input_mode`.

### Browser compatibility

Chrome and Edge: everything, including speaker selection. Safari: recognition (`webkit` prefix)
and synthesis, MP4 recording, no speaker selection. Firefox: no browser recognition (choose a
provider), synthesis and recording work. All need a secure context (https or localhost); without
a microphone or support, the panel explains why and typing stays available.

### Performance and measurement

The panel shows measured times for the current session: microphone ready, end of speech → first
words, end of speech → first audio, and interruption → audio stopped, with turn and failure
counts. Latency is not claimed beyond what is measured there; it depends mostly on the chat model
and speech provider.

### Known limitations

- Provider transcription is per utterance (no partial text); the VAD may clip the first ~100 ms
  of speech, as recording starts at speech onset.
- Browser recognition can't use Orbit's echo-cancelled stream; while Orbit speaks, only a
  detected interruption lets results through.
- The spoken answer language picks the voice; the assistant answers in the question's language.
- Agent runs aren't started from the voice panel; approvals for them can be answered by voice.
- Not tested against live providers in CI (fakes only); e2e fakes browser speech engines.

## Configuration

| App | Source                                                    | Validation                                    | Visibility  |
| --- | --------------------------------------------------------- | --------------------------------------------- | ----------- |
| API | `ORBIT_*` environment variables, optional `apps/api/.env` | `Settings` in `config.py` (pydantic-settings) | Server-only |
| Web | `NEXT_PUBLIC_*` variables, optional `apps/web/.env.local` | `src/lib/env/env.ts`                          | Public      |

- Read in one place per app (`get_settings()`, `publicEnv`). Invalid configuration fails at
  startup. Production rejects wildcard CORS origins and disables interactive API docs.
- Variable reference: [development.md](development.md#environment-variables).

## Testing strategy

| Layer                 | Tool / location                                                                                                                             | Notable coverage                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| Web units, components | Vitest, Testing Library, jsdom; co-located `*.test.ts(x)`                                                                                   | Every module's views, forms, and states; auth, route guard, workspace switching and stale data                                                 |
| API routes and config | Pytest, `TestClient`; `apps/api/tests/`                                                                                                     | Every module; AI and integration adapters over mocked HTTP; backup round trips, hostile archives                                               |
| Scheduling            | Pure functions, controllable clock; `test_recurrence.py`, `test_calendar_recurrence.py`, `test_reminder_worker.py`, `test_budget_alerts.py` | DST, month ends, leap years; delivery, concurrency, leases, retries, restarts                                                                  |
| Services              | In-memory fake repositories; `test_*_service.py`                                                                                            | Onboarding, concurrent provisioning, ownership, task completion rules                                                                          |
| Database (SQLite)     | Temporary SQLite files; `test_database.py`, etc.                                                                                            | Startup checks, sessions, migrations, constraints, 503s                                                                                        |
| Database (PostgreSQL) | Opt-in `-m postgres`; `test_postgres.py`                                                                                                    | Migrations, RLS, feature SQL incl. AI and a backup round trip; skipped by default                                                              |
| Contract freshness    | `test_openapi.py`, `openapi-typescript --check`                                                                                             | Generated contract matches the API                                                                                                             |
| Authorization matrix  | `test_authorization_matrix.py`, every OpenAPI operation                                                                                     | 401 outside the public allowlist; same 404 for foreign or unknown workspaces; nothing changed                                                  |
| Concurrent devices    | `httpx` ASGI client; `test_concurrent_devices.py`                                                                                           | No lost or duplicated transactions, exact balances, one winner for simultaneous note saves                                                     |
| Observability         | `test_health.py`                                                                                                                            | Liveness, readiness, request IDs, security headers, no query strings in logs, JSON logs                                                        |
| End-to-end            | Playwright (Chromium); `apps/web/e2e/`                                                                                                      | Sign-up, signed-out redirect, task add/complete, quick capture via search, password change; real API on throwaway SQLite, no external services |

CI runs every layer on each PR, including PostgreSQL tests against a `postgres:17` service and a
dependency audit.

API tests share one database migrated per run: `migrated_settings` copies it per test (re-running
migrations took most of the suite's time). Tests needing an unmigrated or downgraded database use
`settings` and migrate themselves.

## Observability

- `orbit_api/observability.py`: outermost ASGI middleware. Request ID (a caller's plain
  `X-Request-ID` ≤ 64 chars is kept, else replaced), echoed in `X-Request-ID`, stamped on every
  `orbit_api` log record via a context variable. One line per request: method, path without query
  string, status, duration; successful `/api/v1/health*` probes not logged.
- Uvicorn's access log is off (`__main__.py`) because it prints query strings (search terms,
  Microsoft webhook validation tokens).
- `ORBIT_LOG_FORMAT=json`: one JSON object per line, extras (`http_status`, `duration_ms`, …) as
  keys.
- Middleware adds `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`,
  `Referrer-Policy: no-referrer`, `Cache-Control: no-store` unless the response sets its own (file
  downloads and the profile photo do).
- Health: `/health/live`, `/health/ready` (database reachable and at this version's schema
  revision, else 503), `/health/database` (connectivity, storage mode).
- Web (`next.config.ts`, `src/lib/security-headers`): `X-Frame-Options`, `nosniff`, referrer and
  permissions policies, partial CSP (`frame-ancestors`, `object-src`, `base-uri`, `form-action`).
  Scripts and connections aren't restricted: that needs per-request nonces and the deployment's API
  and Supabase URLs.

## Planned architecture

> **Not implemented.** Intended direction so early features don't block it. Build each piece only
> when a feature needs it, and update this document when it lands.

### Backend layering

See [Backend layers](#backend-layers). External services live in `providers/` (`providers/ai/`,
`providers/integrations/`) behind interfaces; services don't import vendor SDKs.

### Storage

Foundation implemented (see [Storage](#storage)). Still planned:

- More product tables (later [finance](#finance) phases) on the [tasks](#tasks) pattern.
- Shared workspaces (membership, invitations, roles), if needed.
- Any sync or migration between local and cloud storage: undecided, needs its own design.
- Object storage for files behind the existing `FileStore` protocol, and application-level
  encryption at rest with real key management (see [Encryption](#encryption)).

### AI

Provider interface, retrieval, assistant, agent, and workflows are implemented (see
[AI intelligence layer](#ai-intelligence-layer),
[Personal agent and automation](#personal-agent-and-automation)). Still planned: a pgvector adapter
behind the same chunk store for large cloud indexes.

### Evolution

In place: tasks, reminders (database-backed worker), finance phases 1–4, notes, calendar, habits,
documents, health, dashboard, AI layer, voice, integrations, and backup. Next: more modules on the same pattern, then
optional sync and extension points, leaving the boundaries above intact.

## Continuous integration

`.github/workflows/ci.yml` on PRs and pushes to `main`:

- **Web:** frozen pnpm install, ESLint, Prettier check, contract freshness, `tsc`, Vitest,
  `next build`.
- **API:** locked uv sync, Ruff lint and format check, Pyright, Pytest (incl. contract freshness).
- **Commit messages (PRs only):** commitlint.

No secrets required. PostgreSQL tests are skipped unless `ORBIT_TEST_DATABASE_URL` is set.

`.github/workflows/containers.yml` builds both images and smoke-tests the Compose stack (migrate,
API, web) on every PR; on `main` pushes and `v*` tags it publishes multi-arch images to GHCR with
only the workflow's `GITHUB_TOKEN`.

## Deployment

`apps/api/Dockerfile` (uv, non-editable install, slim Python, data in a `/data` volume) and
`apps/web/Dockerfile` (Next.js `output: "standalone"`), built from the repo root, both unprivileged.
`compose.yaml` runs a one-shot migration, then API and web; an optional Caddy profile serves both on
one HTTPS origin. Images change no behavior: config via `ORBIT_*` and `NEXT_PUBLIC_API_URL`
(inlined at build time). Operator guide: [deployment.md](deployment.md).
