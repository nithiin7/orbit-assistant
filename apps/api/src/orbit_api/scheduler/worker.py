"""The reminder worker: polls the database for due occurrences and delivers them. It also
takes each workspace's month-end net worth snapshots (at most hourly), checks budgets (every
few minutes: closing finished periods and sending threshold alerts), and sweeps the attachment
store for files no metadata references (every few hours), and keeps AI retrieval indexes up to
date for people who turned indexing on (every `ORBIT_AI_INDEX_INTERVAL_SECONDS`), runs
external integrations' synchronization (every `ORBIT_INTEGRATIONS_POLL_SECONDS`), and runs the
personal agent's workflows, triggers, monitoring, and executions (every poll), records due
auto-debit SIP installments (every few minutes), and refreshes market prices while market data
is on (every `ORBIT_MARKET_DATA_REFRESH_HOURS`), and refreshes projects' numbers from their code
hosts (every few minutes, each project at most every few hours), so Orbit has one scheduler
rather than several.

It holds no schedule in memory. Each poll reads due work from the database, so a restart loses
nothing, and any number of workers (the one embedded in each API process, plus standalone
`orbit-worker` processes) can run against the same database without duplicating deliveries.
The guarantees are described in `orbit_api.services.reminders.delivery`.
"""

import asyncio
import contextlib
import logging
import uuid
from collections import Counter
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.api.agent_tools import tool_factory
from orbit_api.config import Settings
from orbit_api.db.columns import utc_now
from orbit_api.db.database import Database
from orbit_api.repositories.agent_services import build_agent
from orbit_api.repositories.ai import SqlAiSettingsRepository
from orbit_api.repositories.ai_services import build_ai
from orbit_api.repositories.backup import SqlBackupRecords, build_backup_service
from orbit_api.repositories.briefings import SqlBriefingSettings, build_briefing_service
from orbit_api.repositories.budgets import build_budget_service
from orbit_api.repositories.calendar import build_calendar_service
from orbit_api.repositories.commitments import build_commitment_service
from orbit_api.repositories.documents import build_document_reminders, referenced_blob_ids
from orbit_api.repositories.fitness import referenced_photo_blob_ids
from orbit_api.repositories.garage import build_garage_reminders
from orbit_api.repositories.habits import build_habit_service
from orbit_api.repositories.integrations import build_integrations
from orbit_api.repositories.investments import (
    SqlSnapshotRepository,
    build_investment_service,
    build_net_worth_service,
    workspaces_with_holdings,
)
from orbit_api.repositories.medications import build_medication_reminders
from orbit_api.repositories.notifications import SqlNotificationRepository
from orbit_api.repositories.people import build_people_reminders
from orbit_api.repositories.projects import build_remote_project_service, remotes_due
from orbit_api.repositories.push import build_push_service
from orbit_api.repositories.reminders import SqlOccurrenceRepository, SqlReminderRepository
from orbit_api.repositories.transaction import SqlTransaction
from orbit_api.repositories.trips import build_trip_reminders
from orbit_api.repositories.voice import SqlVoiceHistoryRepository
from orbit_api.services.agent.automation import AutomationService
from orbit_api.services.agent.engine import LEASE
from orbit_api.services.ai.indexing import IndexRun, permitted_types
from orbit_api.services.ai.providers import ProviderFactory
from orbit_api.services.integrations.connectors import ConnectorRegistry
from orbit_api.services.investments.valuation import PriceFeed
from orbit_api.services.projects.models import REMOTE_REFRESH_AFTER
from orbit_api.services.projects.remote import CodeHosts
from orbit_api.services.push.models import PushSender
from orbit_api.services.reminders.delivery import (
    DEFAULT_MAX_ATTEMPTS,
    DeliveryResult,
    ReminderDelivery,
    ReminderFollowUp,
)
from orbit_api.services.reminders.models import ClaimedOccurrence, OccurrenceStatus, Reminder
from orbit_api.services.voice.service import purge_spoken_history
from orbit_api.system.attachment_store import FileAttachmentStore
from orbit_api.system.backup_store import FileArchiveStore

logger = logging.getLogger(__name__)

DEFAULT_BATCH_SIZE = 50
# Long enough for any single delivery; a worker that dies holding a claim delays that occurrence
# by at most this much.
DEFAULT_LEASE = timedelta(minutes=2)
# How often the worker checks for month-end net worth snapshots to take. Taking one is
# idempotent, so a check that finds nothing to do costs one query per workspace.
DEFAULT_SNAPSHOT_INTERVAL = timedelta(hours=1)
# How often the worker checks budgets. Alerts are recorded per period and threshold, so a check
# never repeats one; this only bounds how soon after spending an alert arrives.
DEFAULT_BUDGET_INTERVAL = timedelta(minutes=5)
# How often the worker looks for unreferenced files, and how old one must be to be deleted: an
# upload writes its file a moment before its metadata commits, so younger files are left alone.
DEFAULT_SWEEP_INTERVAL = timedelta(hours=6)
# How often spoken conversations past their owner's retention are deleted.
DEFAULT_VOICE_PURGE_INTERVAL = timedelta(hours=1)
SWEEP_MIN_AGE = timedelta(hours=1)
# Synchronization runs taken per check, and how often imported files are checked for changes.
INTEGRATION_BATCH = 10
DEFAULT_FILE_CHECK_INTERVAL = timedelta(hours=6)
# How often the worker looks for automatic backups that are due, and tidies up after backups
# and restores (interrupted runs, expired uploads, temporary files).
DEFAULT_BACKUP_INTERVAL = timedelta(minutes=1)
BACKUP_HOUSEKEEPING_INTERVAL = timedelta(hours=1)
# How often the worker looks for auto-debit SIP installments that are due. A NAV is published
# the evening of its date, so an installment is recorded within this long of it appearing.
DEFAULT_SIP_INTERVAL = timedelta(minutes=15)
# How often the worker looks for briefings whose preparation time has come. A briefing is
# prepared once a day, so this bounds how late after the chosen time it appears.
DEFAULT_BRIEFING_INTERVAL = timedelta(minutes=5)
# How often the worker looks for imported projects whose code host numbers are stale, and how
# many it refreshes per check (each one is a request to the host with the person's token).
DEFAULT_REMOTE_INTERVAL = timedelta(minutes=15)
REMOTE_BATCH = 20
# Agent executions advanced per poll, and how often old agent history is purged.
AGENT_BATCH = 5
AGENT_PURGE_INTERVAL = timedelta(hours=1)


class ManagedFollowUp:
    """Hands a delivered managed reminder to the record that manages it: a calendar event's
    alert, a habit's or routine's reminder time, a document, a person, a vehicle, a trip, a
    medication, or a financial commitment."""

    def __init__(
        self,
        calendar: ReminderFollowUp,
        commitments: ReminderFollowUp,
        habits: ReminderFollowUp,
        documents: ReminderFollowUp,
        people: ReminderFollowUp,
        garage: ReminderFollowUp,
        trips: ReminderFollowUp,
        medications: ReminderFollowUp,
    ) -> None:
        self._calendar = calendar
        self._commitments = commitments
        self._habits = habits
        self._documents = documents
        self._people = people
        self._garage = garage
        self._trips = trips
        self._medications = medications

    async def after_delivery(self, reminder: Reminder, now: datetime) -> None:
        link = reminder.commitment
        if link is not None and link.kind == "calendar_alert":
            await self._calendar.after_delivery(reminder, now)
        elif link is not None and link.kind == "habit_reminder":
            await self._habits.after_delivery(reminder, now)
        elif link is not None and link.kind == "document":
            await self._documents.after_delivery(reminder, now)
        elif link is not None and link.kind == "person":
            await self._people.after_delivery(reminder, now)
        elif link is not None and link.kind == "vehicle":
            await self._garage.after_delivery(reminder, now)
        elif link is not None and link.kind == "trip":
            await self._trips.after_delivery(reminder, now)
        elif link is not None and link.kind == "medication":
            await self._medications.after_delivery(reminder, now)
        else:
            await self._commitments.after_delivery(reminder, now)


@dataclass(frozen=True, slots=True)
class AiIndexing:
    """What the worker needs to index: the settings (for the file store and the AI secret
    key) and the provider factory."""

    settings: Settings
    providers: ProviderFactory
    interval: timedelta | None = None


@dataclass(frozen=True, slots=True)
class IntegrationSync:
    """What the worker needs to synchronize integrations: the settings (secret key, file store,
    limits) and the provider connectors."""

    settings: Settings
    connectors: ConnectorRegistry
    interval: timedelta | None = None
    file_check_interval: timedelta = DEFAULT_FILE_CHECK_INTERVAL


@dataclass(frozen=True, slots=True)
class BackupJobs:
    """What the worker needs to run automatic backups: the settings (backup and attachment
    folders, limits)."""

    settings: Settings
    interval: timedelta = DEFAULT_BACKUP_INTERVAL


@dataclass(frozen=True, slots=True)
class AgentJobs:
    """What the worker needs to run the personal agent: the settings, the AI providers it
    reasons with, and the connectors its email tool reads through."""

    settings: Settings
    providers: ProviderFactory
    connectors: ConnectorRegistry | None = None
    batch_size: int = AGENT_BATCH


@dataclass(frozen=True, slots=True)
class MarketData:
    """What the worker needs for market data: the settings (whether it's on, how often to
    refresh) and the feed."""

    settings: Settings
    feed: PriceFeed
    interval: timedelta | None = None


@dataclass(frozen=True, slots=True)
class RemoteRefresh:
    """What the worker needs to refresh imported projects from GitHub, Bitbucket, and Hugging
    Face: the settings (for the token key) and the hosts."""

    settings: Settings
    hosts: CodeHosts
    interval: timedelta = DEFAULT_REMOTE_INTERVAL
    batch_size: int = REMOTE_BATCH


@dataclass(frozen=True, slots=True)
class WorkerReport:
    """What one poll did."""

    claimed: int = 0
    results: Counter[DeliveryResult] = field(default_factory=Counter[DeliveryResult])


class ReminderWorker:
    def __init__(
        self,
        database: Database,
        *,
        clock: Callable[[], datetime] = utc_now,
        batch_size: int = DEFAULT_BATCH_SIZE,
        lease: timedelta = DEFAULT_LEASE,
        max_attempts: int = DEFAULT_MAX_ATTEMPTS,
        snapshot_interval: timedelta = DEFAULT_SNAPSHOT_INTERVAL,
        budget_interval: timedelta = DEFAULT_BUDGET_INTERVAL,
        files: FileAttachmentStore | None = None,
        sweep_interval: timedelta = DEFAULT_SWEEP_INTERVAL,
        ai: AiIndexing | None = None,
        integrations: IntegrationSync | None = None,
        backups: BackupJobs | None = None,
        agents: AgentJobs | None = None,
        market: MarketData | None = None,
        remotes: RemoteRefresh | None = None,
        sip_interval: timedelta = DEFAULT_SIP_INTERVAL,
        briefing_interval: timedelta = DEFAULT_BRIEFING_INTERVAL,
        push: PushSender | None = None,
    ) -> None:
        self._database = database
        self._push = push
        self._briefing_interval = briefing_interval
        self._briefings_checked_at: datetime | None = None
        self._market = market
        self._remotes = remotes
        self._remotes_checked_at: datetime | None = None
        self._prices_refreshed_at: datetime | None = None
        self._sip_interval = sip_interval
        self._sips_checked_at: datetime | None = None
        self._agents = agents
        self._agents_purged_at: datetime | None = None
        self._backups = backups
        self._backups_checked_at: datetime | None = None
        self._backups_tidied_at: datetime | None = None
        self._ai = ai
        self._integrations = integrations
        self._integrations_checked_at: datetime | None = None
        self._files_checked_at: datetime | None = None
        self._indexed_at: datetime | None = None
        self._files = files
        self._sweep_interval = sweep_interval
        self._swept_at: datetime | None = None
        self._voice_purged_at: datetime | None = None
        self._snapshot_interval = snapshot_interval
        self._snapshots_checked_at: datetime | None = None
        self._budget_interval = budget_interval
        self._budgets_checked_at: datetime | None = None
        self._clock = clock
        self._batch_size = batch_size
        self._lease = lease
        self._max_attempts = max_attempts

    async def run_once(self) -> WorkerReport:
        """Claim up to one batch of due occurrences and process each in its own transaction."""
        now = self._clock()
        async with self._database.session() as session:
            claims = await SqlOccurrenceRepository(session).claim_due(
                now, now + self._lease, self._batch_size
            )
            await session.commit()

        results: Counter[DeliveryResult] = Counter()
        delivered: list[ClaimedOccurrence] = []
        for claim in claims:
            result = await self._process(claim)
            results[result] += 1
            if result == "delivered":
                delivered.append(claim)
        # After the whole batch, so a slow push service can't outlast the other claims' leases.
        for claim in delivered:
            await self._push_reminder(claim)
        if claims:
            # IDs and counts only: reminder titles are personal data.
            logger.info("Processed %d reminder occurrence(s): %s", len(claims), dict(results))
        return WorkerReport(claimed=len(claims), results=results)

    async def take_snapshots(self) -> int:
        """Take the previous month's net worth snapshot for every workspace with finance data
        that doesn't have one yet, each in its own transaction; return how many were taken."""
        today = self._clock().date()
        async with self._database.session() as session:
            workspaces = await SqlSnapshotRepository(session).workspaces_with_finance()
        taken = 0
        for workspace_id in workspaces:
            async with self._database.session() as session:
                try:
                    service = build_net_worth_service(session, self._clock)
                    taken += await service.close_month(workspace_id, today)
                except Exception:
                    # Deliberate boundary: one workspace's failure must not stop the others;
                    # the next check retries it. IDs only: values are personal data.
                    await session.rollback()
                    logger.exception("Taking net worth snapshots for %s failed.", workspace_id)
        if taken:
            logger.info("Took %d month-end net worth snapshot(s).", taken)
        return taken

    async def _maybe_take_snapshots(self) -> None:
        now = self._clock()
        last = self._snapshots_checked_at
        if last is not None and now - last < self._snapshot_interval:
            return
        self._snapshots_checked_at = now
        try:
            await self.take_snapshots()
        except Exception:
            # Deliberate boundary: snapshots must never stop reminder delivery.
            logger.exception("Checking net worth snapshots failed; retrying later.")

    async def check_budgets(self) -> tuple[int, int]:
        """Close finished budget periods and send threshold alerts in every workspace with an
        active budget, each in its own transaction and on the owner's local date; return how
        many periods were closed and alerts sent."""
        async with self._database.session() as session:
            owners = await build_budget_service(session, self._clock).owners()
        closed = alerts = 0
        now = self._clock()
        for owner in owners:
            today = now.astimezone(ZoneInfo(owner.timezone or "UTC")).date()
            async with self._database.session() as session:
                try:
                    report = await build_budget_service(session, self._clock).check(owner, today)
                    closed += report.closed
                    alerts += report.alerts
                except Exception:
                    # Deliberate boundary: one workspace's failure must not stop the others;
                    # the next check retries it. IDs only: amounts are personal data.
                    await session.rollback()
                    logger.exception("Checking budgets for %s failed.", owner.workspace_id)
        if closed or alerts:
            logger.info("Closed %d budget period(s); sent %d budget alert(s).", closed, alerts)
        return closed, alerts

    async def _maybe_check_budgets(self) -> None:
        now = self._clock()
        last = self._budgets_checked_at
        if last is not None and now - last < self._budget_interval:
            return
        self._budgets_checked_at = now
        try:
            await self.check_budgets()
        except Exception:
            # Deliberate boundary: budgets must never stop reminder delivery.
            logger.exception("Checking budgets failed; retrying later.")

    async def prepare_briefings(self) -> int:
        """Prepare today's briefing for everyone whose chosen time has come and who has none
        yet, each in its own session, so one person's failure never stops another's; return
        how many were prepared. Needs the attachment store, which fitness reads through."""
        if self._files is None:
            return 0
        async with self._database.session() as session:
            scheduled = await SqlBriefingSettings(session).scheduled()
        prepared = 0
        for entry in scheduled:
            async with self._database.session() as session:
                try:
                    service = build_briefing_service(session, self._files, self._clock)
                    was_prepared = await service.prepare_if_due(entry)
                except Exception:
                    # Deliberate boundary: one briefing failing must not stop the others; the
                    # next check retries it. IDs only: briefings hold personal data.
                    await session.rollback()
                    logger.exception(
                        "Preparing the briefing for %s in %s failed.",
                        entry.user_id,
                        entry.workspace_id,
                    )
                    continue
            if was_prepared:
                prepared += 1
                await self._push_briefing(entry.user_id)
        if prepared:
            logger.info("Prepared %d daily briefing(s).", prepared)
        return prepared

    async def _maybe_prepare_briefings(self) -> None:
        now = self._clock()
        last = self._briefings_checked_at
        if last is not None and now - last < self._briefing_interval:
            return
        self._briefings_checked_at = now
        try:
            await self.prepare_briefings()
        except Exception:
            # Deliberate boundary: briefings must never stop reminder delivery.
            logger.exception("Preparing briefings failed; retrying later.")

    async def sweep_files(self) -> int:
        """Delete stored files that no note attachment, document version, or progress photo
        references and that are older than `SWEEP_MIN_AGE`, such as leftovers of a crash
        mid-upload or of a file deletion that failed; return how many."""
        if self._files is None:
            return 0
        async with self._database.session() as session:
            referenced = await referenced_blob_ids(session)
            referenced |= await referenced_photo_blob_ids(session)
        removed = await self._files.sweep(referenced, self._clock() - SWEEP_MIN_AGE)
        if removed:
            logger.info("Removed %d unreferenced file(s) from the attachment store.", removed)
        return removed

    async def _maybe_sweep_files(self) -> None:
        now = self._clock()
        last = self._swept_at
        if last is not None and now - last < self._sweep_interval:
            return
        self._swept_at = now
        try:
            await self.sweep_files()
        except Exception:
            # Deliberate boundary: housekeeping must never stop reminder delivery.
            logger.exception("Sweeping unreferenced files failed; retrying later.")

    async def purge_voice_history(self) -> int:
        """Delete spoken conversations older than their owner's voice retention."""
        async with self._database.session() as session:
            removed = await purge_spoken_history(
                SqlVoiceHistoryRepository(session), SqlTransaction(session), self._clock()
            )
        if removed:
            logger.info("Deleted %d spoken conversation(s) past retention.", removed)
        return removed

    async def _maybe_purge_voice_history(self) -> None:
        now = self._clock()
        last = self._voice_purged_at
        if last is not None and now - last < DEFAULT_VOICE_PURGE_INTERVAL:
            return
        self._voice_purged_at = now
        try:
            await self.purge_voice_history()
        except Exception:
            # Deliberate boundary: housekeeping must never stop reminder delivery.
            logger.exception("Deleting expired voice history failed; retrying later.")

    async def index_ai(self) -> IndexRun:
        """Reconcile and index a batch for every workspace whose owner has AI indexing on.
        Each workspace runs in its own sessions; one failing never stops the others."""
        if self._ai is None or not self._ai.settings.ai_enabled:
            return IndexRun()
        async with self._database.session() as session:
            targets = await SqlAiSettingsRepository(session).indexing_workspaces()
        queued = removed = indexed = failed = 0
        for user_id, workspace_id in targets:
            async with self._database.session() as session:
                try:
                    ai = build_ai(session, self._ai.settings, self._ai.providers, clock=self._clock)
                    settings = await ai.config.settings(user_id)
                    embedder = await ai.config.embedding_provider(settings, workspace_id)
                    if embedder is None or not permitted_types(settings.modules):
                        continue
                    reconciled = await ai.index.reconcile(
                        workspace_id, settings.modules, embedder.embedding_key
                    )
                    run = await ai.index.process(workspace_id, embedder)
                    queued += reconciled.queued
                    removed += reconciled.removed + run.removed
                    indexed += run.indexed
                    failed += run.failed
                except Exception:
                    # Deliberate boundary: one workspace's failure must not stop the others;
                    # the next check retries it. IDs only: content is personal data.
                    await session.rollback()
                    logger.exception("AI indexing for workspace %s failed.", workspace_id)
        if indexed or failed or removed:
            logger.info(
                "AI index: %d queued, %d indexed, %d failed, %d removed.",
                queued,
                indexed,
                failed,
                removed,
            )
        return IndexRun(queued=queued, removed=removed, indexed=indexed, failed=failed)

    async def _maybe_index_ai(self) -> None:
        if self._ai is None:
            return
        now = self._clock()
        interval = self._ai.interval or timedelta(
            seconds=self._ai.settings.ai_index_interval_seconds
        )
        if self._indexed_at is not None and now - self._indexed_at < interval:
            return
        self._indexed_at = now
        try:
            await self.index_ai()
        except Exception:
            # Deliberate boundary: indexing must never stop reminder delivery.
            logger.exception("AI indexing failed; retrying later.")

    async def sync_integrations(self) -> int:
        """Queue due synchronizations, then run a batch of queued ones, each in its own session,
        so one provider's failure never blocks another's; return how many ran."""
        config = self._integrations
        if config is None or not config.settings.integrations_enabled:
            return 0
        async with self._database.session() as session:
            runner = build_integrations(
                session, config.settings, config.connectors, self._clock
            ).runner
            await runner.schedule_due()
            now = self._clock()
            last = self._files_checked_at
            if last is None or now - last >= config.file_check_interval:
                self._files_checked_at = now
                await runner.queue_file_checks()
            claims = await runner.claim(INTEGRATION_BATCH)
        for run in claims:
            async with self._database.session() as session:
                try:
                    integrations = build_integrations(
                        session, config.settings, config.connectors, self._clock
                    )
                    await integrations.runner.process(run)
                    continue
                except Exception as exc:
                    # Deliberate boundary: an unexpected failure is recorded on the run and
                    # retried with backoff; it must not stop other runs. Type only: no content.
                    await session.rollback()
                    error = type(exc).__name__
                    logger.warning("Integration run %s failed: %s", run.id, error, exc_info=exc)
            async with self._database.session() as session:
                try:
                    runner = build_integrations(
                        session, config.settings, config.connectors, self._clock
                    ).runner
                    await runner.record_crash(run.id, error)
                except Exception:
                    # Deliberate boundary: the lease expires and the run is claimed again.
                    logger.exception("Recording the failure of integration run %s failed.", run.id)
        if claims:
            logger.info("Ran %d integration synchronization(s).", len(claims))
        return len(claims)

    async def _maybe_sync_integrations(self) -> None:
        config = self._integrations
        if config is None:
            return
        now = self._clock()
        interval = config.interval or timedelta(seconds=config.settings.integrations_poll_seconds)
        last = self._integrations_checked_at
        if last is not None and now - last < interval:
            return
        self._integrations_checked_at = now
        try:
            await self.sync_integrations()
        except Exception:
            # Deliberate boundary: integrations must never stop reminder delivery.
            logger.exception("Integration synchronization failed; retrying later.")

    async def run_backups(self) -> int:
        """Run every automatic backup that's due, each in its own session, so one workspace's
        failure never stops another's; return how many ran. A backup another worker already
        claimed is skipped."""
        config = self._backups
        if config is None:
            return 0
        async with self._database.session() as session:
            due = await SqlBackupRecords(session).due_settings(self._clock())
        ran = 0
        for settings, workspace in due:
            async with self._database.session() as session:
                try:
                    service = build_backup_service(session, config.settings, self._clock)
                    if await service.run_scheduled(settings, workspace) is not None:
                        ran += 1
                except Exception:
                    # Deliberate boundary: a failure is recorded on the backup and retried; it
                    # must not stop other workspaces' backups. IDs only.
                    await session.rollback()
                    logger.exception("Automatic backup for workspace %s failed.", workspace.id)
        if ran:
            logger.info("Ran %d automatic backup(s).", ran)
        return ran

    async def tidy_backups(self) -> None:
        """Fail interrupted backups and restores, expire unused uploads, and remove temporary
        files left by a crash."""
        config = self._backups
        if config is None:
            return
        async with self._database.session() as session:
            await build_backup_service(session, config.settings, self._clock).housekeeping()
        await FileArchiveStore(config.settings.backups_dir).sweep_temporary(
            BACKUP_HOUSEKEEPING_INTERVAL.total_seconds() * 6
        )

    async def _maybe_run_backups(self) -> None:
        config = self._backups
        if config is None:
            return
        now = self._clock()
        last = self._backups_tidied_at
        if last is None or now - last >= BACKUP_HOUSEKEEPING_INTERVAL:
            self._backups_tidied_at = now
            try:
                await self.tidy_backups()
            except Exception:
                # Deliberate boundary: housekeeping must never stop reminder delivery.
                logger.exception("Backup housekeeping failed; retrying later.")
        last = self._backups_checked_at
        if last is not None and now - last < config.interval:
            return
        self._backups_checked_at = now
        try:
            await self.run_backups()
        except Exception:
            # Deliberate boundary: backups must never stop reminder delivery.
            logger.exception("Checking automatic backups failed; retrying later.")

    def _automation(self, session: AsyncSession, config: AgentJobs) -> AutomationService:
        return build_agent(
            session,
            config.settings,
            config.providers,
            tool_factory,
            connectors=config.connectors,
            clock=self._clock,
        ).automation

    async def run_agents(self) -> int:
        """The agent's jobs: expire approvals, start due schedules and triggered workflows,
        monitor, purge old history, then advance a batch of executions, each in its own
        session so one failure never stops another; return how many were advanced."""
        config = self._agents
        if config is None or not config.settings.agent_enabled:
            return 0
        jobs: list[tuple[str, Callable[[AutomationService], Awaitable[int]]]] = [
            ("expiring approvals", lambda a: a.expire_approvals()),
            ("starting scheduled workflows", lambda a: a.run_schedules()),
            ("checking workflow triggers", lambda a: a.check_triggers()),
            ("monitoring", lambda a: a.monitor()),
        ]
        now = self._clock()
        if self._agents_purged_at is None or now - self._agents_purged_at >= AGENT_PURGE_INTERVAL:
            self._agents_purged_at = now
            jobs.append(("purging agent history", lambda a: a.purge()))
        for name, job in jobs:
            async with self._database.session() as session:
                try:
                    await job(self._automation(session, config))
                except Exception:
                    # Deliberate boundary: one agent job failing must not stop the others or
                    # reminder delivery; each retries on the next poll. IDs only in logs.
                    await session.rollback()
                    logger.exception("Agent job failed: %s.", name)
        async with self._database.session() as session:
            claims = await self._automation(session, config).claim(LEASE, config.batch_size)
        for execution in claims:
            async with self._database.session() as session:
                try:
                    await self._automation(session, config).engine.advance(execution)
                    continue
                except Exception as exc:
                    # Deliberate boundary: an unexpected failure is retried from the last
                    # checkpoint (its uncommitted step is discarded), then fails the run.
                    await session.rollback()
                    error = type(exc).__name__
                    logger.warning(
                        "Agent execution %s failed: %s", execution.id, error, exc_info=exc
                    )
            async with self._database.session() as session:
                try:
                    await self._automation(session, config).record_crash(execution.id, error)
                except Exception:
                    # Deliberate boundary: the lease expires and the run is claimed again.
                    logger.exception("Recording the failure of execution %s failed.", execution.id)
        if claims:
            logger.info("Advanced %d agent execution(s).", len(claims))
        return len(claims)

    async def _maybe_run_agents(self) -> None:
        if self._agents is None:
            return
        try:
            await self.run_agents()
        except Exception:
            # Deliberate boundary: the agent must never stop reminder delivery.
            logger.exception("Running agent jobs failed; retrying later.")

    def _feed(self) -> PriceFeed | None:
        market = self._market
        return market.feed if market is not None and market.settings.market_data_enabled else None

    async def record_sips(self) -> int:
        """Record due auto-debit SIP installments in every workspace that has such a SIP, on
        the owner's local date, each workspace in its own session; return how many."""
        async with self._database.session() as session:
            owners = await build_investment_service(session, self._clock).auto_debit_owners()
        feed = self._feed()
        recorded = failed = 0
        now = self._clock()
        for owner in owners:
            today = now.astimezone(ZoneInfo(owner.timezone or "UTC")).date()
            async with self._database.session() as session:
                try:
                    service = build_investment_service(session, self._clock)
                    run = await service.record_due_sips(
                        owner, today, feed if owner.market_data else None
                    )
                    recorded += run.recorded
                    failed += run.failed
                except Exception:
                    # Deliberate boundary: one workspace's failure must not stop the others;
                    # the next check retries it. IDs only: amounts are personal data.
                    await session.rollback()
                    logger.exception("Recording auto-debit SIPs for %s failed.", owner.workspace_id)
        if recorded or failed:
            logger.info("Recorded %d auto-debit SIP installment(s); %d failed.", recorded, failed)
        return recorded

    async def _maybe_record_sips(self) -> None:
        now = self._clock()
        last = self._sips_checked_at
        if last is not None and now - last < self._sip_interval:
            return
        self._sips_checked_at = now
        try:
            await self.record_sips()
        except Exception:
            # Deliberate boundary: SIPs must never stop reminder delivery.
            logger.exception("Recording auto-debit SIPs failed; retrying later.")

    async def refresh_prices(self) -> int:
        """Fetch recent prices for every workspace's holdings while market data is on, each
        workspace in its own session; return how many holdings were updated."""
        feed = self._feed()
        if feed is None:
            return 0
        async with self._database.session() as session:
            workspaces = await workspaces_with_holdings(session)
        today = self._clock().date()
        updated = failed = 0
        for workspace_id in workspaces:
            async with self._database.session() as session:
                try:
                    service = build_investment_service(session, self._clock)
                    result = await service.refresh_prices(workspace_id, feed, today)
                    updated += result.updated
                    failed += result.failed
                except Exception:
                    # Deliberate boundary: one workspace's failure must not stop the others.
                    await session.rollback()
                    logger.exception("Refreshing prices for %s failed.", workspace_id)
        if updated or failed:
            logger.info(
                "Refreshed prices of %d holding(s); %d couldn't be fetched.", updated, failed
            )
        return updated

    async def _maybe_refresh_prices(self) -> None:
        market = self._market
        if market is None or not market.settings.market_data_enabled:
            return
        now = self._clock()
        interval = market.interval or timedelta(hours=market.settings.market_data_refresh_hours)
        if self._prices_refreshed_at is not None and now - self._prices_refreshed_at < interval:
            return
        self._prices_refreshed_at = now
        try:
            await self.refresh_prices()
        except Exception:
            # Deliberate boundary: prices must never stop reminder delivery.
            logger.exception("Refreshing prices failed; retrying later.")

    async def refresh_remotes(self) -> int:
        """Refresh the stalest imported projects whose host still has a connected account, each
        in its own session; return how many were refreshed. A host's refusal is recorded on the
        project, not raised."""
        remotes = self._remotes
        if remotes is None:
            return 0
        now = self._clock()
        async with self._database.session() as session:
            due = await remotes_due(session, now - REMOTE_REFRESH_AFTER, remotes.batch_size)
        refreshed = 0
        for workspace_id, project_id in due:
            async with self._database.session() as session:
                try:
                    service = build_remote_project_service(
                        session, remotes.hosts, remotes.settings, self._clock
                    )
                    await service.sync(workspace_id, project_id)
                    refreshed += 1
                except Exception:
                    # Deliberate boundary: one project's failure must not stop the others.
                    await session.rollback()
                    logger.exception("Refreshing project %s from its host failed.", project_id)
        if refreshed:
            logger.info("Refreshed %d project(s) from their code hosts.", refreshed)
        return refreshed

    async def _maybe_refresh_remotes(self) -> None:
        remotes = self._remotes
        if remotes is None:
            return
        now = self._clock()
        last = self._remotes_checked_at
        if last is not None and now - last < remotes.interval:
            return
        self._remotes_checked_at = now
        try:
            await self.refresh_remotes()
        except Exception:
            # Deliberate boundary: code hosts must never stop reminder delivery.
            logger.exception("Refreshing projects from code hosts failed; retrying later.")

    async def run(self, stop: asyncio.Event, poll_interval: float) -> None:
        """Poll until `stop` is set. A poll in progress finishes first, so shutdown never
        abandons a claimed occurrence mid-transaction."""
        logger.info("Reminder worker started; polling every %g s.", poll_interval)
        while not stop.is_set():
            try:
                report = await self.run_once()
            except Exception:
                # Deliberate boundary: a failed poll (for example, the database being briefly
                # unreachable) must not stop the worker. Claimed work is recovered by lease.
                logger.exception("Reminder worker poll failed; retrying after the interval.")
                report = WorkerReport()
            if report.claimed >= self._batch_size:
                continue  # More may be due: drain the backlog before sleeping.
            await self._maybe_take_snapshots()
            await self._maybe_check_budgets()
            await self._maybe_prepare_briefings()
            await self._maybe_sweep_files()
            await self._maybe_purge_voice_history()
            await self._maybe_index_ai()
            await self._maybe_sync_integrations()
            await self._maybe_run_backups()
            await self._maybe_run_agents()
            await self._maybe_refresh_prices()
            await self._maybe_record_sips()
            await self._maybe_refresh_remotes()
            # Sleep until the next poll, waking early when asked to stop.
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=poll_interval)
        logger.info("Reminder worker stopped.")

    async def status(self) -> dict[OccurrenceStatus, int]:
        """Occurrences by status, for operators."""
        async with self._database.session() as session:
            return await SqlOccurrenceRepository(session).count_by_status()

    async def retry_failed(self) -> int:
        """Make every failed occurrence pending again; return how many."""
        async with self._database.session() as session:
            count = await SqlOccurrenceRepository(session).retry_failed(self._clock())
            await session.commit()
            return count

    async def _push_reminder(self, claim: ClaimedOccurrence) -> None:
        """Copy a delivered reminder to its recipients' devices. Best effort: the in-app
        notification is already committed."""
        if self._push is None:
            return
        try:
            async with self._database.session() as session:
                notifications = await SqlNotificationRepository(session).for_occurrence(claim.id)
                service = build_push_service(session, self._push)
                for notification in notifications:
                    await service.notify_reminder(notification)
        except Exception:
            # Deliberate boundary: push must never stop reminder delivery. IDs only.
            logger.exception("Sending push notifications for occurrence %s failed.", claim.id)

    async def _push_briefing(self, user_id: uuid.UUID) -> None:
        if self._push is None:
            return
        try:
            async with self._database.session() as session:
                await build_push_service(session, self._push).notify_briefing(user_id)
        except Exception:
            # Deliberate boundary: the briefing is prepared; only its notification failed.
            logger.exception("Sending the briefing push notification to %s failed.", user_id)

    async def _process(self, claim: ClaimedOccurrence) -> DeliveryResult:
        async with self._database.session() as session:
            try:
                return await self._delivery(session).deliver(claim)
            except Exception as exc:
                # Deliberate boundary: one occurrence's failure is recorded and retried, and
                # must not stop the rest of the batch. Only the error's type is kept.
                await session.rollback()
                error = type(exc).__name__
                logger.warning(
                    "Delivering reminder occurrence %s failed (attempt %d): %s",
                    claim.id,
                    claim.attempts,
                    error,
                    exc_info=exc,
                )

        async with self._database.session() as session:
            try:
                return await self._delivery(session).record_failure(claim, error)
            except Exception:
                # Deliberate boundary: if even recording fails, the lease expires and another
                # poll claims the occurrence again.
                logger.exception("Recording the failure of occurrence %s failed.", claim.id)
                return "skipped"

    def _delivery(self, session: AsyncSession) -> ReminderDelivery:
        return ReminderDelivery(
            SqlReminderRepository(session),
            SqlOccurrenceRepository(session),
            SqlNotificationRepository(session),
            SqlTransaction(session),
            clock=self._clock,
            max_attempts=self._max_attempts,
            # Loan, subscription, and bill reminders move on to the next payment once delivered;
            # event alerts move on to the next occurrence; habit and routine reminders to the
            # next due day; document reminders to the next expiry, renewal, or review alert;
            # people reminders to the person's next date.
            follow_up=ManagedFollowUp(
                build_calendar_service(session, self._clock),
                build_commitment_service(session, self._clock),
                build_habit_service(session, self._clock).reminders,
                build_document_reminders(session, self._clock),
                build_people_reminders(session, self._clock),
                build_garage_reminders(session, self._clock),
                build_trip_reminders(session, self._clock),
                build_medication_reminders(session, self._clock),
            ),
        )
