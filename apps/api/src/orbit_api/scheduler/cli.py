"""`orbit-worker`: run the reminder worker on its own, or inspect and recover its queue.

    uv run orbit-worker               # poll until Ctrl+C or SIGTERM
    uv run orbit-worker --once        # process what is due now, then exit
    uv run orbit-worker status        # occurrences by status
    uv run orbit-worker retry-failed  # make failed occurrences pending again

It uses the same `ORBIT_*` settings and database as the API, and refuses to start if that
database is unreachable or not migrated.
"""

import argparse
import asyncio
import contextlib
import logging
import signal

from orbit_api.config import get_settings
from orbit_api.db.database import open_database
from orbit_api.providers.ai.registry import HttpProviderFactory
from orbit_api.providers.code_hosts.registry import HttpCodeHosts
from orbit_api.providers.integrations.registry import HttpConnectorRegistry
from orbit_api.providers.prices.feed import HttpPriceFeed
from orbit_api.providers.push.web_push import WebPushSender
from orbit_api.scheduler.worker import (
    AgentJobs,
    AiIndexing,
    BackupJobs,
    IntegrationSync,
    MarketData,
    ReminderWorker,
    RemoteRefresh,
)
from orbit_api.system.attachment_store import FileAttachmentStore


def main() -> None:
    parser = argparse.ArgumentParser(
        prog="orbit-worker", description="Deliver due reminders, or inspect the queue."
    )
    parser.add_argument(
        "command", nargs="?", default="run", choices=("run", "status", "retry-failed")
    )
    parser.add_argument("--once", action="store_true", help="run: poll once, then exit")
    args = parser.parse_args()

    settings = get_settings()
    logging.basicConfig(
        level=settings.log_level.upper(), format="%(asctime)s %(levelname)s %(name)s: %(message)s"
    )
    asyncio.run(_run(args.command, once=args.once, poll_interval=settings.scheduler_poll_seconds))


async def _run(command: str, *, once: bool, poll_interval: float) -> None:
    settings = get_settings()
    database = await open_database(settings)
    providers = HttpProviderFactory()
    connectors = HttpConnectorRegistry(settings)
    prices = HttpPriceFeed()
    code_hosts = HttpCodeHosts()
    worker = ReminderWorker(
        database,
        files=FileAttachmentStore(settings.attachments_dir),
        ai=AiIndexing(settings, providers),
        integrations=IntegrationSync(settings, connectors),
        backups=BackupJobs(settings),
        agents=AgentJobs(settings, providers, connectors),
        market=MarketData(settings, prices),
        remotes=RemoteRefresh(settings, code_hosts),
        push=WebPushSender.from_settings(settings),
    )
    try:
        match command:
            case "status":
                counts = await worker.status()
                for name, count in counts.items():
                    print(f"{name}: {count}")
                if not counts:
                    print("No reminder occurrences.")
            case "retry-failed":
                print(f"Made {await worker.retry_failed()} failed occurrence(s) pending again.")
            case _ if once:
                report = await worker.run_once()
                print(f"Claimed {report.claimed}: {dict(report.results)}")
            case _:
                stop = asyncio.Event()
                loop = asyncio.get_running_loop()
                for sig in (signal.SIGINT, signal.SIGTERM):
                    # Windows has no signal handlers: Ctrl+C raises KeyboardInterrupt instead.
                    with contextlib.suppress(NotImplementedError):
                        loop.add_signal_handler(sig, stop.set)
                await worker.run(stop, poll_interval)
    finally:
        await providers.aclose()
        await connectors.aclose()
        await prices.aclose()
        await code_hosts.aclose()
        await database.dispose()


if __name__ == "__main__":
    main()
