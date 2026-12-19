"""Application factory and ASGI entry point."""

import asyncio
import logging
from collections.abc import AsyncGenerator, Sequence
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, Request
from fastapi.encoders import jsonable_encoder
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy.exc import InterfaceError, OperationalError
from sqlalchemy.exc import TimeoutError as PoolTimeoutError

from orbit_api import __version__
from orbit_api.api.auth import Authenticator, LocalAuthenticator, SupabaseAuthenticator
from orbit_api.api.v1 import router as v1_router
from orbit_api.auth.passwords import Argon2PasswordHasher
from orbit_api.auth.supabase import SupabaseTokenVerifier
from orbit_api.auth.webauthn import WebAuthnDevices
from orbit_api.config import Settings, get_settings
from orbit_api.db.columns import utc_now
from orbit_api.db.database import open_database
from orbit_api.observability import RequestContextMiddleware
from orbit_api.providers.ai.registry import HttpProviderFactory
from orbit_api.providers.books.open_library import OpenLibraryCatalog
from orbit_api.providers.code_hosts.registry import HttpCodeHosts
from orbit_api.providers.geo.nominatim import NominatimGeocoder
from orbit_api.providers.git.local import LocalGit
from orbit_api.providers.integrations.registry import HttpConnectorRegistry
from orbit_api.providers.media.tmdb import TmdbClient
from orbit_api.providers.prices.feed import HttpPriceFeed
from orbit_api.providers.push.web_push import WebPushSender
from orbit_api.providers.releases.github import GitHubReleaseFeed
from orbit_api.providers.voice.registry import HttpAudioProviderFactory
from orbit_api.providers.web.link_preview import LinkPreviewClient
from orbit_api.scheduler.worker import (
    AgentJobs,
    AiIndexing,
    BackupJobs,
    IntegrationSync,
    MarketData,
    ReminderWorker,
    RemoteRefresh,
)
from orbit_api.services.local_auth.throttle import SignInThrottle
from orbit_api.system.attachment_store import FileAttachmentStore
from orbit_api.system.file_manager import SystemFileRevealer

logger = logging.getLogger(__name__)

# Errors meaning the database could not be reached, as opposed to bugs in a query. asyncpg
# raises the built-in ConnectionError/TimeoutError (unwrapped by SQLAlchemy) when it cannot
# connect; the database is currently the API's only network dependency.
DATABASE_UNAVAILABLE_ERRORS = (
    OperationalError,
    InterfaceError,
    PoolTimeoutError,
    ConnectionError,
    TimeoutError,
)


def create_app(settings: Settings | None = None) -> FastAPI:
    """Build the FastAPI application from the given (or environment) settings."""
    settings = settings or get_settings()
    # Interactive API docs are a development aid; they are not served in production.
    docs_enabled = not settings.is_production

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
        # Fails startup if the selected database is unusable. There is deliberately no
        # fallback to another storage mode.
        database = await open_database(settings)
        app.state.database = database
        providers = app.state.ai_providers
        voices = app.state.voice_providers
        connectors = app.state.integration_connectors
        prices = app.state.price_feed
        tmdb = app.state.tmdb
        open_library = app.state.open_library
        geocoder = app.state.geocoder
        releases = app.state.release_feed
        code_hosts = app.state.code_hosts
        app.state.started_at = utc_now()
        stop = asyncio.Event()
        worker = None
        if settings.scheduler_embedded:
            worker = asyncio.create_task(
                ReminderWorker(
                    database,
                    files=FileAttachmentStore(settings.attachments_dir),
                    ai=AiIndexing(settings, providers),
                    integrations=IntegrationSync(settings, connectors),
                    backups=BackupJobs(settings),
                    agents=AgentJobs(settings, providers, connectors),
                    market=MarketData(settings, prices),
                    remotes=RemoteRefresh(settings, code_hosts),
                    push=app.state.push_sender,
                ).run(stop, settings.scheduler_poll_seconds)
            )
        try:
            yield
        finally:
            # Let a poll in progress finish its transactions before closing the database.
            stop.set()
            if worker is not None:
                await worker
            await providers.aclose()
            await voices.aclose()
            await connectors.aclose()
            await prices.aclose()
            await tmdb.aclose()
            await open_library.aclose()
            await geocoder.aclose()
            await releases.aclose()
            await code_hosts.aclose()
            await database.dispose()

    app = FastAPI(
        title="Orbit API",
        version=__version__,
        docs_url="/docs" if docs_enabled else None,
        redoc_url=None,
        openapi_url="/openapi.json" if docs_enabled else None,
        lifespan=lifespan,
    )
    app.state.settings = settings
    app.state.authenticator = _create_authenticator(settings)
    app.state.password_hasher = Argon2PasswordHasher()
    app.state.device_authenticator = WebAuthnDevices()
    app.state.sign_in_throttle = SignInThrottle()
    app.state.file_revealer = SystemFileRevealer()
    app.state.git = LocalGit()
    # One HTTP client for every AI provider call; tests replace the factory with fakes.
    app.state.ai_providers = HttpProviderFactory()
    # One HTTP client for speech (transcription, text-to-speech); tests replace it with fakes.
    app.state.voice_providers = HttpAudioProviderFactory()
    app.state.push_sender = WebPushSender.from_settings(settings)
    # One HTTP client for every Google and Microsoft call; tests replace it with fakes.
    app.state.integration_connectors = HttpConnectorRegistry(settings)
    # One HTTP client for market data; routes and workers gate it by server and workspace settings.
    app.state.price_feed = HttpPriceFeed()
    # One HTTP client for watchlist title lookup, used with each workspace's own TMDB key.
    app.state.tmdb = TmdbClient()
    # One HTTP client for book lookup, used only by workspaces that turn it on.
    app.state.open_library = OpenLibraryCatalog()
    # One HTTP client for place search, used only by workspaces that turn online maps on.
    app.state.geocoder = NominatimGeocoder(base_url=str(settings.geocoder_url))
    # Link previews for Saved, only for workspaces that turn them on. Opens a connection per
    # request, so there's nothing to close.
    app.state.link_previews = LinkPreviewClient()
    # Update notices, only once someone turns them on in Settings → System.
    app.state.release_feed = GitHubReleaseFeed()
    # GitHub, Bitbucket, and Hugging Face, only with tokens people connect in Projects.
    app.state.code_hosts = HttpCodeHosts()
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origins,
        allow_credentials=False,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID", "Retry-After"],
    )
    # Outermost, so every response (CORS preflights and errors included) has an ID and a log.
    app.add_middleware(RequestContextMiddleware)
    for error in DATABASE_UNAVAILABLE_ERRORS:
        app.add_exception_handler(error, _database_unavailable)
    app.add_exception_handler(RequestValidationError, _validation_failed)
    app.include_router(v1_router)
    return app


def _create_authenticator(settings: Settings) -> Authenticator:
    """Local accounts in local mode, Supabase Auth in cloud mode. Never both."""
    if settings.storage_mode == "cloud":
        return SupabaseAuthenticator(SupabaseTokenVerifier(settings.supabase_base_url))
    return LocalAuthenticator()


async def _validation_failed(request: Request, exc: Exception) -> JSONResponse:
    # FastAPI's default response echoes the submitted values, which may include passwords.
    # Report where and why validation failed, never what was sent.
    errors: Sequence[dict[str, Any]] = (
        exc.errors() if isinstance(exc, RequestValidationError) else ()
    )
    detail = [{key: error.get(key) for key in ("loc", "msg", "type")} for error in errors]
    return JSONResponse(status_code=422, content={"detail": jsonable_encoder(detail)})


async def _database_unavailable(request: Request, exc: Exception) -> JSONResponse:
    # Deliberate boundary: log the cause server-side and return a generic 503 so connection
    # details never reach the client.
    logger.error(
        "Database unavailable during %s %s", request.method, request.url.path, exc_info=exc
    )
    return JSONResponse(status_code=503, content={"detail": "The database is unavailable."})


app = create_app()
