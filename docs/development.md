# Development guide

## Setup

```bash
pnpm install              # installs JS dependencies and Git hooks (via the `prepare` script)
uv sync --all-packages    # creates .venv with the API and its dev tools
pnpm db:migrate           # creates and migrates the local SQLite database
```

Re-run the first two after pulling changes that touch `pnpm-lock.yaml` or `uv.lock`, and
`pnpm db:migrate` after pulling new migrations. The API refuses to start until the database is
migrated, and its error message says so.

> If your shell has an unrelated `VIRTUAL_ENV` activated (for example from pyenv), uv prints a
> warning and uses the project's `.venv` anyway. Deactivate the other environment to silence it.

## Running the apps

| Command        | URL                             |
| -------------- | ------------------------------- |
| `pnpm dev`     | Both apps, with prefixed output |
| `pnpm dev:web` | <http://localhost:3000>         |
| `pnpm dev:api` | <http://localhost:8000>         |

`pnpm dev` uses [concurrently](https://github.com/open-cli-tools/concurrently) with
`--kill-others`. Ctrl+C, or either app exiting, stops both.

Open <http://localhost:3000>. On a fresh local database you are sent to **Create your Orbit
account**; that first account owns the installation (see [Accounts](#accounts)).

Useful API URLs in development:

- Liveness: <http://localhost:8000/api/v1/health/live> (also `/api/v1/health`)
- Readiness (database reachable and migrated): <http://localhost:8000/api/v1/health/ready>
- Database connectivity: <http://localhost:8000/api/v1/health/database>
- OpenAPI docs: <http://localhost:8000/docs>

## Environment variables

### Web (`apps/web/.env.local`)

| Variable              | Default                 | Visibility | Purpose                          |
| --------------------- | ----------------------- | ---------- | -------------------------------- |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Public     | API base URL used by the browser |

Anything prefixed `NEXT_PUBLIC_` is inlined into JavaScript sent to every visitor. Server-only
secrets for the web app (none exist yet) must not use that prefix and must only be read in
server code.

### API (`apps/api/.env`)

| Variable                    | Default                                             | Purpose                                                                                              |
| --------------------------- | --------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `ORBIT_ENV`                 | `development`                                       | `development`, `test`, or `production`                                                               |
| `ORBIT_API_HOST`            | `127.0.0.1`                                         | Bind address                                                                                         |
| `ORBIT_API_PORT`            | `8000`                                              | Bind port                                                                                            |
| `ORBIT_LOG_LEVEL`           | `info`                                              | Uvicorn log level                                                                                    |
| `ORBIT_LOG_FORMAT`          | `text`                                              | `text`, or `json` (one object a line)                                                                |
| `ORBIT_CORS_ORIGINS`        | `["http://localhost:3000","http://127.0.0.1:3000"]` | Allowed browser origins (JSON list)                                                                  |
| `ORBIT_FORWARDED_ALLOW_IPS` | unset (trusts `127.0.0.1`)                          | Proxies whose `X-Forwarded-For` is trusted (comma-separated or `*`); sign-in limits count per client |

Storage (see [Database](#database)):

| Variable                      | Default                        | Purpose                                                   |
| ----------------------------- | ------------------------------ | --------------------------------------------------------- |
| `ORBIT_STORAGE_MODE`          | `local`                        | `local` (SQLite) or `cloud` (PostgreSQL)                  |
| `ORBIT_SQLITE_PATH`           | `apps/api/.data/orbit.sqlite3` | Local mode: SQLite file path (`~` is expanded)            |
| `ORBIT_DATABASE_URL`          | unset                          | Cloud mode only: PostgreSQL URL. Secret; server-side only |
| `ORBIT_DATABASE_POOL_SIZE`    | `5`                            | Cloud mode: persistent pooled connections                 |
| `ORBIT_DATABASE_MAX_OVERFLOW` | `5`                            | Cloud mode: extra connections allowed under load          |

Note attachments, documents, and progress photos (see
[architecture: Attachments](architecture.md#attachments),
[Documents](architecture.md#documents-and-the-personal-vault), and
[Health and fitness](architecture.md#health-data-privacy)) share one file store:

| Variable                     | Default                               | Purpose                                                              |
| ---------------------------- | ------------------------------------- | -------------------------------------------------------------------- |
| `ORBIT_ATTACHMENTS_PATH`     | `attachments/` beside the SQLite file | Folder for attachment and document files (cloud: `apps/api/.data/…`) |
| `ORBIT_ATTACHMENT_MAX_BYTES` | `10485760` (10 MB)                    | Largest note attachment or progress photo accepted (1 KB to 100 MB)  |
| `ORBIT_DOCUMENT_MAX_BYTES`   | `26214400` (25 MB)                    | Largest document file accepted (1 KB to 200 MB)                      |

Backups (see [Backups](#backups)):

| Variable                           | Default                           | Purpose                                                                  |
| ---------------------------------- | --------------------------------- | ------------------------------------------------------------------------ |
| `ORBIT_BACKUPS_PATH`               | `backups/` beside the SQLite file | Folder for stored backups and staged uploads (cloud: `apps/api/.data/…`) |
| `ORBIT_PROJECTS_ROOTS`             | home folder (local), none (cloud) | JSON list of folders Projects may scan for git repos and read stats from |
| `ORBIT_BACKUP_UPLOAD_MAX_BYTES`    | `2147483648` (2 GB)               | Largest backup or export that can be uploaded to restore or import       |
| `ORBIT_BACKUP_MAX_EXTRACTED_BYTES` | `21474836480` (20 GB)             | Most an uploaded archive may expand to (guards against ZIP bombs)        |

Reminders (see [Reminder worker](#reminder-worker)):

| Variable                       | Default | Purpose                                                                  |
| ------------------------------ | ------- | ------------------------------------------------------------------------ |
| `ORBIT_SCHEDULER_IN_API`       | unset   | Run the reminder worker inside the API process. Unset: yes, except tests |
| `ORBIT_SCHEDULER_POLL_SECONDS` | `15`    | How often a worker looks for due reminders (1 to 300)                    |

AI (see [AI providers](#ai-providers)):

| Variable                           | Default | Purpose                                                                                                                           |
| ---------------------------------- | ------- | --------------------------------------------------------------------------------------------------------------------------------- |
| `ORBIT_AI_ENABLED`                 | `true`  | Server-wide switch; `false` turns every AI feature off for everyone                                                               |
| `ORBIT_AI_SECRET_KEY`              | unset   | Fernet key encrypting stored API keys. Unset: local mode creates `ai-secret.key` beside the database; cloud mode can't store keys |
| `ORBIT_AI_ALLOW_PRIVATE_ENDPOINTS` | unset   | Allow provider endpoints on loopback/private addresses. Unset: yes in local mode, no in cloud mode                                |
| `ORBIT_AI_INDEX_INTERVAL_SECONDS`  | `60`    | How often the worker indexes records for semantic search (5 to 3600)                                                              |

Integrations (see [Integrations](#integrations) and [integrations.md](integrations.md)):

| Variable                          | Default                                       | Purpose                                                                                                                                                                              |
| --------------------------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `ORBIT_INTEGRATIONS_ENABLED`      | `true`                                        | Server-wide switch for connecting accounts and synchronizing                                                                                                                         |
| `ORBIT_GOOGLE_CLIENT_ID`          | unset                                         | Google OAuth client; Google is offered only when set                                                                                                                                 |
| `ORBIT_GOOGLE_CLIENT_SECRET`      | unset                                         | Google OAuth client secret. Secret; server-side only                                                                                                                                 |
| `ORBIT_MICROSOFT_CLIENT_ID`       | unset                                         | Microsoft (Entra ID) application ID; Microsoft is offered only when set                                                                                                              |
| `ORBIT_MICROSOFT_CLIENT_SECRET`   | unset                                         | Client secret for a confidential (web) app; omit for a public client. Secret                                                                                                         |
| `ORBIT_MICROSOFT_TENANT`          | `common`                                      | `common`, `organizations`, `consumers`, or a tenant ID                                                                                                                               |
| `ORBIT_INTEGRATIONS_REDIRECT_URL` | `http://localhost:3000/integrations/callback` | The web app's callback page, registered exactly with each provider; `https` in production except on loopback                                                                         |
| `ORBIT_INTEGRATIONS_SECRET_KEY`   | unset                                         | Fernet key encrypting tokens (integration accounts and Projects code host tokens). Unset: local mode creates `integrations-secret.key` beside the database; cloud mode can't connect |
| `ORBIT_INTEGRATIONS_WEBHOOK_URL`  | unset                                         | Public `https` address of `/api/v1/integrations/webhooks` for push notifications; unset polls                                                                                        |
| `ORBIT_INTEGRATIONS_POLL_SECONDS` | `30`                                          | How often the worker looks for due synchronization work (5 to 3600)                                                                                                                  |

Market data (see [architecture.md](architecture.md#valuation-strategy)):

| Variable                          | Default | Purpose                                                                                                          |
| --------------------------------- | ------- | ---------------------------------------------------------------------------------------------------------------- |
| `ORBIT_MARKET_DATA_ENABLED`       | `true`  | Server-wide kill switch for live prices (mfapi.in and Yahoo Finance); workspaces opt in under Settings → Finance |
| `ORBIT_MARKET_DATA_REFRESH_HOURS` | `6`     | How often the worker refreshes every holding's price while market data is on (1 to 168)                          |

Places (see [architecture.md](architecture.md#places)):

| Variable                    | Default                                         | Purpose                                                                                           |
| --------------------------- | ----------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `ORBIT_ONLINE_MAPS_ENABLED` | `true`                                          | Server-wide kill switch for map tiles and place search; workspaces opt in under Settings → Places |
| `ORBIT_MAP_STYLE_URL`       | `https://tiles.openfreemap.org/styles/positron` | MapLibre style the browser loads tiles from while online maps are on                              |
| `ORBIT_GEOCODER_URL`        | `https://nominatim.openstreetmap.org`           | Nominatim-compatible geocoder for place search; requests are spaced a second apart and cached     |

Automation (see [architecture.md](architecture.md#personal-agent-and-automation)):

| Variable              | Default | Purpose                                                                                                   |
| --------------------- | ------- | --------------------------------------------------------------------------------------------------------- |
| `ORBIT_AGENT_ENABLED` | `true`  | Server-wide switch; `false` turns the agent and workflows off for everyone (each person also turns it on) |

The agent's jobs run on every worker poll (`ORBIT_SCHEDULER_POLL_SECONDS`). In local mode,
automations run only while the API or `orbit-worker` runs; missed schedules catch up once.

Accounts (see [Accounts](#accounts)):

| Variable                         | Default | Purpose                                                                 |
| -------------------------------- | ------- | ----------------------------------------------------------------------- |
| `ORBIT_SUPABASE_URL`             | unset   | Cloud mode only (required): Supabase project URL, `https` in production |
| `ORBIT_SUPABASE_PUBLISHABLE_KEY` | unset   | Cloud mode only (required): publishable (anon) key. Public by design    |
| `ORBIT_LOCAL_SESSION_TTL_HOURS`  | `336`   | Local mode: session lifetime in hours (14 days; 1 to 2160)              |
| `ORBIT_LOCAL_OPEN_REGISTRATION`  | unset   | Local mode: allow accounts beyond the first. Unset: open except in prod |

All API variables are server-only. Settings are validated at startup. In production, wildcard
CORS origins are rejected and the interactive docs are disabled. If you change the web app's
port, update `ORBIT_CORS_ORIGINS` to match.

## Database

The API stores data in SQLite (local mode) or PostgreSQL (cloud mode). The design is in
[architecture.md](architecture.md#storage). Only one mode is active at a time, and there is no
fallback between them: if the selected database is unavailable or not migrated, the API exits
with an error that names the mode and target (never the password).

### Local mode (default)

```bash
pnpm db:migrate     # creates apps/api/.data/orbit.sqlite3 and applies migrations
pnpm dev:api        # logs "Storage mode: local. Using the SQLite database at …"
```

- To store data elsewhere, set `ORBIT_SQLITE_PATH` in `apps/api/.env` (for example
  `~/.local/share/orbit/orbit.sqlite3`), then run `pnpm db:migrate`. Never place it under
  `apps/web`.
- Orbit creates a new database file as `0600` and its directory as `0700` (owner-only). It
  doesn't change the permissions of existing files or folders.
- The database, its `-wal`/`-shm` files, and `.data/` are git-ignored. Never commit them.
- The API binds to `127.0.0.1` by default, so only this machine can reach it. Keep it that way
  unless you deliberately need access from another device on a trusted network: local sign-in
  is served over plain HTTP and has no rate limiting.

#### Backups

The simplest way to back up a workspace is **Settings → Backup & restore**: a backup is a
checksummed ZIP of the workspace's records and files, read from one consistent snapshot while
the API keeps running, optionally password-encrypted, and restorable into this or another Orbit
installation (local or cloud). Automatic daily, weekly, or monthly backups can run too. Stored backups live in `ORBIT_BACKUPS_PATH`; in local mode the Backup page shows that folder
and opens it. Download copies to keep them on another disk.

To back up a whole installation (every account and workspace) instead, copy the database and
the files together. SQLite runs in WAL mode, so recent writes may sit in `orbit.sqlite3-wal`
rather than the main file. Copying only `orbit.sqlite3` while the API runs can produce an
incomplete backup. Use either approach:

- Stop the API, then copy `orbit.sqlite3` (and any `-wal`/`-shm` files) together.
- Or, while it runs: `sqlite3 path/to/orbit.sqlite3 ".backup 'orbit-backup.sqlite3'"`.

Note attachments and document files are files, not database rows: back up the attachments
folder (`ORBIT_ATTACHMENTS_PATH`, by default `attachments/` beside the database) together with
the database, taken at the same time. The database maps each document version to its file by
ID; a database without the folder (or the reverse) can't be restored on its own.

For a portable copy of your documents that doesn't need Orbit to read, use **Export** in
Documents: a ZIP of the original files under their folders, with `metadata.json`. It is not a
restore format; workspace backups are.

Unencrypted backups contain all of your data in the clear. Store them with the same care as the
original, or encrypt workspace backups with a password.

**Connected accounts' tokens** are in the database only encrypted, with a key kept outside it
(`integrations-secret.key` beside the database, or `ORBIT_INTEGRATIONS_SECRET_KEY`). Leave that
key out of backups: a restored database then holds tokens nobody can use, and you reconnect the
accounts after restoring (imported events, documents, and links are kept). The Documents export
never includes tokens or integration data.

### Cloud mode (Supabase PostgreSQL)

1. In the Supabase dashboard, open **Connect** and copy a **direct** or **session pooler**
   connection string. The transaction pooler (port 6543) is not supported, because `asyncpg`
   uses prepared statements.
2. In `apps/api/.env` (never in `apps/web`):

   ```bash
   ORBIT_STORAGE_MODE=cloud
   ORBIT_DATABASE_URL=postgresql://USER:PASSWORD@HOST:5432/postgres?ssl=require
   ORBIT_SUPABASE_URL=https://YOUR-PROJECT.supabase.co
   ORBIT_SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
   ```

   Production (`ORBIT_ENV=production`) rejects URLs without `ssl=require`, `verify-ca`, or
   `verify-full`. The Supabase URL and publishable key come from **Project Settings → API
   Keys**; they are public and reach the browser through `GET /api/v1/auth/config`. Never
   configure the service-role (secret) key: Orbit doesn't need it.

3. Configure Supabase Auth (see [Cloud accounts](#cloud-accounts-supabase-auth)).
4. `pnpm db:migrate`, then `pnpm dev:api`. Startup logs the host and database name only.

The dashboard shows a **Local · SQLite** or **Cloud · Supabase** badge, and **Settings → Storage**
shows the same status. Neither can change the mode: edit `apps/api/.env` and restart the API.

Migrations enable Row Level Security, with no policies, on every Orbit table in PostgreSQL, so
Supabase's Data API can't read them with the publishable key. The API itself enforces
authorization. See [architecture.md](architecture.md#cloud-security-and-supabase).

## Accounts

Which sign-in Orbit uses follows the storage mode; the web app asks the API
(`GET /api/v1/auth/config`) and needs no configuration of its own. The design is in
[architecture.md](architecture.md#identity-and-authorization).

### Local accounts

- Accounts live in the SQLite database. Passwords are hashed with Argon2id; sessions are random
  tokens stored only as hashes, valid for `ORBIT_LOCAL_SESSION_TTL_HOURS`.
- Several people can create accounts on the same machine; each sees only their own
  workspaces. Sign out, then use **Create account**. In production (`ORBIT_ENV=production`)
  only the first account can register unless `ORBIT_LOCAL_OPEN_REGISTRATION=true`, because a
  reachable server shouldn't accept strangers by default. Set it to `false` to close sign-up
  anywhere.
- **Changing the password:** Settings → Account → Change password. It needs the current
  password and signs out the account's other sessions.
- **Sign-in limits:** 10 failed sign-ins for one account, or 50 from one address, within 15
  minutes pause sign-in for that account or address (429 with `Retry-After`). Limits live in the
  API process's memory and reset when it restarts.
- **Forgotten password:** there is no email-based recovery in local mode (Orbit doesn't send
  email); `/forgot-password` says so instead of offering a reset. This is a known gap; until a
  recovery design exists, the only way back in is to reset the database, which deletes its data.
- There is no secret to configure for local sessions.

### Cloud accounts (Supabase Auth)

1. **JWT signing keys:** Orbit verifies tokens with the project's public keys and accepts only
   asymmetric signatures (ES256 or RS256), the default for new Supabase projects. If your
   project still signs with the legacy shared secret (HS256), migrate under **Project Settings
   → JWT Keys** first, or every request will be rejected with 401.
2. **Email provider:** keep the Email provider enabled. If **Confirm email** is on (the default),
   sign-up shows "Check your email", and the confirmation link signs the user in.
3. **URL configuration:** set **Site URL** to the web app's origin (for example
   `http://localhost:3000`) and add it to the redirect allow list, so confirmation links return
   to Orbit. Also allow `<origin>/reset-password` (for example
   `http://localhost:3000/reset-password`): password reset emails link there, and Supabase
   refuses redirects that aren't on the list.
4. **Password reset:** "Forgot password?" on the sign-in page sends a Supabase reset email.
   The link opens `/reset-password` with a recovery session, where the user chooses a new
   password. The confirmation always reads "If an account exists…", so it doesn't reveal
   which emails have accounts. Customize the email under **Authentication → Emails**.
5. Password rules, rate limits, and session lifetime are Supabase settings. The web form asks
   for at least 8 characters; keep Supabase's minimum at or below that, or its message is shown.

The first request from a new Supabase user creates their Orbit profile and Personal workspace.
Supabase users and local accounts are separate identities, even with the same email.

### Migrations

Alembic manages the schema. Its configuration is `[tool.alembic]` in `apps/api/pyproject.toml`,
and migrations live in `apps/api/src/orbit_api/db/migrations/versions/`. Commands use the
database selected by your `ORBIT_*` settings.

```bash
pnpm db:migrate                       # upgrade to the latest revision (from the repo root)

cd apps/api
uv run alembic current                # revision the database is at
uv run alembic history                # all revisions
uv run alembic revision --autogenerate --rev-id 0014 -m "describe the change"
uv run alembic downgrade -1           # revert the latest revision
```

- Review every autogenerated migration by hand. It must run on both SQLite and PostgreSQL,
  and any table created on PostgreSQL must enable Row Level Security in the same revision.
- Number revisions sequentially (`--rev-id 0005`, `0006`, …).
- Migrations never run automatically in development. (The Docker Compose stack runs them on
  start; see [deployment.md](deployment.md).) Running `pnpm db:migrate` with `ORBIT_STORAGE_MODE=cloud`
  changes the shared cloud database.
- `uv run pytest tests/test_migrations.py` fails if ORM models and migrations disagree.

### Database and auth tests

- `pnpm test:api` (or `uv run pytest`) uses a temporary SQLite database per test, copied from
  one migrated at the start of the run. It needs no database server or credentials, and never
  touches your real database. Add `-n auto` to run across your cores, as CI does; keep
  `@pytest.mark.parametrize` values fixed (no `uuid4()`), or parallel workers collect
  different test IDs.
- Supabase Auth is never contacted by tests: `tests/test_supabase_auth.py` signs tokens with a key
  generated in the test and hands the verifier that key in place of the project's JWKS. No
  Supabase credentials are needed.
- PostgreSQL integration tests are marked `postgres` and skipped unless
  `ORBIT_TEST_DATABASE_URL` is set. They migrate up and back down to an empty schema, so use a
  **disposable** database. They also check that RLS is enabled and that a role that doesn't own
  the tables sees no rows (the test creates and rolls back a temporary role, so the database
  user needs `CREATEROLE`):

  ```bash
  createdb orbit_test
  cd apps/api
  ORBIT_TEST_DATABASE_URL=postgresql://localhost/orbit_test uv run pytest -m postgres
  ```

  CI runs these against a `postgres:17` service on every pull request.

### Browser journeys (end-to-end)

`pnpm test:e2e` runs Playwright journeys in `apps/web/e2e/` in Chromium. It migrates a new
SQLite database in a temporary directory, starts the API on port 8100 and the web app on port
3100, and stops both afterwards. No account, provider, or credential is needed, and your
development database isn't touched. Install the browser once:

```bash
pnpm --filter @orbit/web exec playwright install chromium
pnpm test:e2e
```

Journeys cover sign-up, the signed-out redirect, adding and completing a task, quick capture
found by universal search, and changing a password. Keep them to critical paths: they are slower
than component tests and less precise about what broke. A failed journey keeps a trace in
`apps/web/test-results/` (`pnpm --filter @orbit/web exec playwright show-trace <file>`).

### Why there is no sync

External calendars are synchronized (see [Integrations](#integrations)); Orbit's own data is
not. Synchronization between local and cloud storage, and migrating data from one mode to the
other, are deliberately not implemented. Both need stable record identity, conflict
resolution, and deletion tracking, which depend on product schemas that don't exist yet. Until
then, choose one mode per installation. Switching modes starts with an empty database; it does
not move data.

## Reminder worker

Due reminders are delivered as in-app notifications by a worker that polls the database. The
design and its guarantees are in
[architecture.md](architecture.md#reminders-and-notifications).

- **Locally, nothing extra is needed:** `pnpm dev` (or `pnpm dev:api`) runs the worker inside
  the API process; startup logs `Reminder worker started; polling every 15 s.` Notifications
  appear in the bell within one poll interval, and the bell checks for them every 30 seconds.
- **Standalone:** set `ORBIT_SCHEDULER_IN_API=false` for the API and run the worker separately.
  It reads the same `ORBIT_*` settings and refuses to start if the database isn't migrated.

  ```bash
  pnpm worker                                 # poll until Ctrl+C or SIGTERM
  cd apps/api
  uv run orbit-worker --once                  # deliver what is due now, then exit
  uv run orbit-worker status                  # occurrences by status (pending, failed, …)
  uv run orbit-worker retry-failed            # make failed occurrences pending again
  ```

- **Several workers are safe** (for example one per API instance in cloud mode, plus a
  standalone one): claims are atomic, so each occurrence is delivered once. In local mode
  SQLite serializes writes, which is plenty for one person's reminders.
- **Stopping** the API or worker lets the poll in progress finish. Pending reminders are rows in
  the database, so nothing is lost; after downtime, each reminder fires once for what it missed,
  then continues on schedule.
- **Failures** are retried with backoff and, after 5 attempts, marked failed. The reminder shows
  as overdue in the app, the worker logs a warning with the occurrence ID (never reminder
  text), and `orbit-worker status` counts them.
- Tests never start the embedded worker; they drive it directly with a controllable clock
  (`tests/test_reminder_worker.py`).

## AI providers

AI is off until each person turns it on in **Settings → AI**, adds a provider, and chooses a
model. Design: [architecture.md](architecture.md#ai-intelligence-layer). Nothing needs real API
keys for development or tests; the test suite uses a fake provider and mocked HTTP.

- **Ollama (local, recommended):** install [Ollama](https://ollama.com), then
  `ollama pull llama3.2` (answers) and `ollama pull nomic-embed-text` (semantic search). Add an
  Ollama provider and leave the address empty for `http://localhost:11434`. Nothing leaves the
  machine.
- **OpenAI-compatible servers** (LM Studio, llama.cpp `server`, vLLM): add the server's address
  including `/v1`, for example `http://localhost:1234/v1`; a key only if the server wants one.
- **OpenAI, Anthropic, Google Gemini:** add the provider with an API key from the vendor's
  console, then turn on **Allow cloud processing** (requests to cloud providers are refused
  without it). Anthropic has no embeddings API: choose another provider (such as Ollama) for
  semantic search.
- **Test connection** lists the provider's models without saving or spending tokens.
- **Keys** are encrypted with `ORBIT_AI_SECRET_KEY` (generate one with
  `uv run python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"`).
  In local mode Orbit creates `ai-secret.key` beside the database instead; back it up with the
  database, or re-enter keys after restoring without it. Changing the secret key makes stored
  keys unreadable (Orbit asks for them again).
- **Indexing** for semantic search runs in the worker (embedded in the API by default) for
  people with an embedding model. Settings → AI shows progress and can re-index, retry failures,
  or delete the index. Without an embedding model, AI search is keyword only.
- **Costs:** enter your provider's prices per million tokens on a provider to see estimates in
  usage. A monthly token limit stops requests once reached.

## Integrations

Connecting Google or Microsoft accounts needs an OAuth app of your own with each provider;
nothing is shared with or proxied through anyone else. Step-by-step setup, scopes, and
limitations: [integrations.md](integrations.md). Design:
[architecture.md](architecture.md#external-integrations).

- **Without OAuth apps** the Integrations settings list both providers as "not set up"; the rest
  of Orbit is unaffected. Tests never need real accounts: they use an in-memory provider
  (`tests/integration_fakes.py`) and mocked HTTP.
- **Synchronization** runs in the worker (embedded in the API by default), never in a request.
  Selecting a calendar queues its first synchronization; **Sync now** queues another. Runs,
  their counts, and errors are listed on the connection's page.
- **Locally** calendars are polled on the interval set per calendar. Push notifications need
  the API reachable at a public `https` address (`ORBIT_INTEGRATIONS_WEBHOOK_URL`).

## Finance data

Finance (see [architecture.md](architecture.md#finance)) needs migration `0008_create_finance`:
run `pnpm db:migrate` after pulling it, or the API refuses to start. There is nothing to seed by
hand; each workspace gets its default categories the first time they're read.

- **Money is integers.** Amounts in the API, database, and tests are minor units (paise):
  `125050` is ₹1,250.50. Use `services/finance/money.py` (API) and `@/lib/finance` (web) to
  convert, never floats. API requests reject non-integer amounts.
- **Balances are derived**, so there is no recalculation job. Fixing a transaction with
  `PATCH` or deleting it updates every balance and report.
- **Export:** Finance → Transactions → Export CSV downloads the filtered date range, or call
  `GET /api/v1/workspaces/{id}/finance/transactions/export?date_from=…&date_to=…` with a bearer
  token. It is a readable copy of your transactions, not a full backup; for that, copy the
  SQLite file (see [Backups](#backups)).
- **Tests:** `tests/test_finance.py` (routes, balances, reports, export, isolation),
  `tests/test_finance_money.py` (pure helpers), finance cases in `tests/test_migrations.py`
  (constraints), and `src/components/finance/finance-view.test.tsx` and
  `src/lib/finance/finance.test.ts` in the web app. Test data uses fixed dates and passes
  `month` explicitly, so nothing depends on today.

## Quality checks

| Task         | Everything          | Web only                             | API only (from `apps/api`)     |
| ------------ | ------------------- | ------------------------------------ | ------------------------------ |
| Lint         | `pnpm lint`         | `pnpm lint:web`                      | `uv run ruff check .`          |
| Format       | `pnpm format`       | `pnpm exec prettier --write .`       | `uv run ruff format .`         |
| Format check | `pnpm format:check` | `pnpm exec prettier --check .`       | `uv run ruff format --check .` |
| Type check   | `pnpm typecheck`    | `pnpm --filter @orbit/web typecheck` | `uv run pyright`               |
| Test         | `pnpm test`         | `pnpm test:web`                      | `uv run pytest`                |
| PostgreSQL   |                     |                                      | `uv run pytest -m postgres`    |
| Browser E2E  | `pnpm test:e2e`     | `pnpm test:e2e`                      |                                |
| Migrate DB   | `pnpm db:migrate`   |                                      | `uv run alembic upgrade head`  |
| All gates    | `pnpm check`        |                                      |                                |
| Build        | `pnpm build`        |                                      |                                |

Watch mode for frontend tests: `pnpm --filter @orbit/web test:watch`.

### Where configuration lives

| Tool          | Config                                                          |
| ------------- | --------------------------------------------------------------- |
| Prettier      | `.prettierrc.json`, `.prettierignore`                           |
| ESLint        | `packages/eslint-config/next.js` → `apps/web/eslint.config.mjs` |
| TypeScript    | `packages/typescript-config/*.json` → `apps/web/tsconfig.json`  |
| Vitest        | `apps/web/vitest.config.mts`                                    |
| Ruff          | `[tool.ruff]` in the root `pyproject.toml`                      |
| Pyright       | `[tool.pyright]` in `apps/api/pyproject.toml`                   |
| Pytest        | `[tool.pytest.ini_options]` in `apps/api/pyproject.toml`        |
| Alembic       | `[tool.alembic]` in `apps/api/pyproject.toml`                   |
| Editor basics | `.editorconfig`                                                 |

## Changing the API contract

The API's Pydantic models define the types shared with the web app. After adding or changing an
endpoint or model:

```bash
pnpm contracts:generate   # writes packages/contracts/openapi.json and src/schema.ts
pnpm typecheck            # the web app now type-checks against the new contract
```

Commit the regenerated files with the API change. To expose a model under a friendly name, add
an alias in `packages/contracts/src/index.ts`:

```ts
export type HealthResponse = Schemas["HealthResponse"];
```

Never edit `openapi.json` or `schema.ts` by hand. `pnpm contracts:check`, `pnpm test:api`, and CI
all fail when they are out of date.

## Git hooks and commits

Hooks are managed by [Husky](https://typicode.github.io/husky/) and installed by `pnpm install`.

- **pre-commit** runs [lint-staged](https://github.com/lint-staged/lint-staged) (`.lintstagedrc.mjs`)
  on staged files only:
  - ESLint `--fix` for web scripts,
  - Prettier for all supported files,
  - Ruff lint `--fix` and Ruff format for Python files.
- **commit-msg** runs [commitlint](https://commitlint.js.org/) with the Conventional Commits
  preset (`.commitlintrc.json`).

The full test suite is not run on commit, to keep commits fast. CI runs it.

### Commit message format

```text
<type>(<optional scope>): <short imperative summary>
```

- **Types:** `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`,
  `chore`, `revert`.
- **Suggested scopes:** `web`, `api`, `contracts`, `config`, `ci`, `deps`, `docs`.
- The header must be 72 characters or fewer. Use the body for the "why".
- Breaking changes: add `!` after the type/scope (`feat(api)!: …`) and a `BREAKING CHANGE:`
  footer.

Test a message without committing:

```bash
echo "feat(web): add task list" | pnpm exec commitlint
```

### Releases

Releases are automatic, driven by the commit messages that reach `main`
([`release.yml`](../.github/workflows/release.yml), using
[release-please](https://github.com/googleapis/release-please)):

1. Each push to `main` opens or updates a **release pull request** that bumps the version and
   adds a `CHANGELOG.md` entry: `fix` bumps the patch (`0.1.0` → `0.1.1`), `feat` the minor
   (`0.2.0`), and a breaking change (`feat!:` or a `BREAKING CHANGE:` footer) the major
   (`1.0.0`). `docs`, `chore`, `ci`, and the like alone don't start a release.
2. Merging it tags `vX.Y.Z`, creates the GitHub release, and the tag publishes container images
   ([Using the published images](deployment.md#using-the-published-images)).

One version covers the repository: the root `package.json`, `apps/web/package.json`,
`apps/api/package.json`, `apps/api/pyproject.toml` (and `uv.lock`), tracked in
`.release-please-manifest.json`. Don't edit these versions or the changelog by hand. After a
release, merge `main` back into `dev`.

For the release pull request to run CI and the tag to publish images, add a fine-grained
personal access token (this repository; contents and pull requests: read and write) as the
`RELEASE_PLEASE_TOKEN` Actions secret. Without it the workflow falls back to `GITHUB_TOKEN`,
whose events start no other workflows.

## Dependencies

- JS: `pnpm --filter @orbit/web add <pkg>` (or `add -D` for dev dependencies). Versions are
  pinned exactly.
- Python: run `uv add <pkg>` (or `uv add --dev <pkg>`) from `apps/api`.
- Commit lockfile changes together with the manifest change.
- pnpm 11 blocks dependency install scripts by default. If a new dependency needs one, approve
  it explicitly under `allowBuilds` in `pnpm-workspace.yaml`.

## Troubleshooting

- **`ERR_PNPM_IGNORED_BUILDS` after changing `allowBuilds`:** pnpm caches earlier decisions in
  `node_modules/.modules.yaml`. Remove `node_modules` and run `pnpm install` again.
- **Hooks not running:** run `pnpm install` (which runs `husky`) and check that
  `git config core.hooksPath` prints `.husky/_`.
- **`DatabaseSchemaError … Run pnpm db:migrate` at startup:** the database is missing or
  behind the code. Run `pnpm db:migrate`.
- **`DatabaseUnavailableError` at startup:** the selected database could not be opened or
  reached. Check `ORBIT_SQLITE_PATH` (its folder must be writable), or check that
  `ORBIT_DATABASE_URL` is correct and the server is reachable. Orbit will not fall back to the
  other mode.
- **Every request returns 401 in cloud mode:** check that the project uses asymmetric JWT
  signing keys, and that `ORBIT_SUPABASE_URL` matches the project the web app signs in to.
- **"Orbit can't check your session":** the web app reached neither the API nor its database.
  Start the API (`pnpm dev:api`) and choose **Try again**; your session is kept.
- **Port already in use:** stop the other process, or set `ORBIT_API_PORT` / run
  `pnpm --filter @orbit/web exec next dev --port 3001` and update `ORBIT_CORS_ORIGINS`.
