"""FastAPI dependencies shared by routers: database sessions, settings, and services."""

from collections.abc import AsyncIterator
from datetime import timedelta
from typing import Annotated

from fastapi import Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api import __version__
from orbit_api.config import Settings
from orbit_api.db.database import Database
from orbit_api.repositories.accounts import SqlAccountRepository, SqlLocalAuthRepository
from orbit_api.repositories.achievements import SqlAchievementMetrics, SqlAchievementRecords
from orbit_api.repositories.agent_services import AgentServices, build_agent
from orbit_api.repositories.ai_services import AiServices, build_ai
from orbit_api.repositories.app_lock import build_app_lock_service
from orbit_api.repositories.avatars import SqlAvatarRepository, SqlCoverRepository
from orbit_api.repositories.backup import build_backup_service
from orbit_api.repositories.bookmarks import SqlBookmarkRepository, SqlBookmarkSettings
from orbit_api.repositories.books import SqlBookRepository, SqlBookSettings, SqlHighlightRepository
from orbit_api.repositories.briefings import build_briefing_service, build_briefing_snoozes
from orbit_api.repositories.budgets import build_budget_service
from orbit_api.repositories.calendar import (
    build_calendar_preference_service,
    build_calendar_service,
)
from orbit_api.repositories.capture import build_capture_services
from orbit_api.repositories.commitments import build_commitment_service
from orbit_api.repositories.dashboard import SqlDashboardRepository
from orbit_api.repositories.documents import build_document_service
from orbit_api.repositories.finance import (
    SqlFinanceAccountRepository,
    SqlFinanceCategoryRepository,
    SqlFinanceTransactionRepository,
)
from orbit_api.repositories.fitness import build_fitness
from orbit_api.repositories.focus import SqlFocusRepository
from orbit_api.repositories.garage import build_garage_service
from orbit_api.repositories.goals import build_goal_service
from orbit_api.repositories.habits import build_habit_service, build_routine_service
from orbit_api.repositories.integrations import Integrations, build_integrations
from orbit_api.repositories.investments import (
    build_asset_service,
    build_investment_service,
    build_net_worth_service,
)
from orbit_api.repositories.links import SqlRecordLinkRepository
from orbit_api.repositories.medications import build_medication_service
from orbit_api.repositories.notes import build_attachment_service, build_note_service
from orbit_api.repositories.notifications import SqlNotificationRepository
from orbit_api.repositories.people import build_ledger_service, build_people_service
from orbit_api.repositories.places import SqlPlaceRepository, SqlPlaceSettings
from orbit_api.repositories.planning import build_planning_service
from orbit_api.repositories.projects import SqlProjectRepository, build_remote_project_service
from orbit_api.repositories.push import build_push_service
from orbit_api.repositories.reminders import (
    SqlOccurrenceRepository,
    SqlReminderRepository,
    build_task_service,
)
from orbit_api.repositories.reviews import build_weekly_review_service
from orbit_api.repositories.search.history import build_search_history
from orbit_api.repositories.search.providers import build_universal_search
from orbit_api.repositories.shopping import SqlShoppingItemRepository, SqlShoppingListRepository
from orbit_api.repositories.statements import build_statement_service
from orbit_api.repositories.system import SqlSystemHealth, SqlSystemSettings
from orbit_api.repositories.tasks import SqlTaskRepository
from orbit_api.repositories.transaction import SqlTransaction
from orbit_api.repositories.trips import build_trip_service
from orbit_api.repositories.voice import VoiceServices, build_voice
from orbit_api.repositories.watchlist import SqlLookupSettings, SqlWatchItemRepository
from orbit_api.repositories.workspaces import SqlWorkspaceRepository
from orbit_api.services.accounts.service import AccountService
from orbit_api.services.achievements.service import AchievementService
from orbit_api.services.app_lock.models import DeviceAuthenticator
from orbit_api.services.app_lock.service import AppLockService
from orbit_api.services.avatars.service import MAX_COVER_BYTES, AvatarService
from orbit_api.services.backup.service import BackupService
from orbit_api.services.bookmarks.service import BookmarkService, LinkFetcher
from orbit_api.services.books.service import BookCatalog, BookService
from orbit_api.services.briefings.service import BriefingService
from orbit_api.services.briefings.snoozes import BriefingSnoozes
from orbit_api.services.budgets.service import BudgetService
from orbit_api.services.calendar.service import CalendarPreferenceService, CalendarService
from orbit_api.services.commitments.service import CommitmentService
from orbit_api.services.dashboard.service import DashboardService
from orbit_api.services.dashboard.today import DailyOverviewService
from orbit_api.services.documents.service import DocumentService
from orbit_api.services.finance.service import FinanceService
from orbit_api.services.fitness.overview import Fitness
from orbit_api.services.focus.service import FocusService
from orbit_api.services.garage.service import GarageService
from orbit_api.services.goals.service import GoalService
from orbit_api.services.habits.routines import RoutineService
from orbit_api.services.habits.service import HabitService
from orbit_api.services.investments.assets import AssetService
from orbit_api.services.investments.service import InvestmentService
from orbit_api.services.links.service import RecordLinkService
from orbit_api.services.local_auth.service import LocalAuthService, PasswordHasher
from orbit_api.services.local_auth.throttle import SignInThrottle
from orbit_api.services.medications.service import MedicationService
from orbit_api.services.networth.service import NetWorthService
from orbit_api.services.notes.attachments import AttachmentService
from orbit_api.services.notes.service import NoteService
from orbit_api.services.notifications.service import NotificationService
from orbit_api.services.people.ledger import PeopleLedgerService
from orbit_api.services.people.service import PeopleService
from orbit_api.services.places.service import Geocoder, PlaceService
from orbit_api.services.planning.service import PlanningService
from orbit_api.services.projects.local import GitInspector, LocalProjectService
from orbit_api.services.projects.readme import ReadmeService
from orbit_api.services.projects.remote import CodeHosts, RemoteProjectService
from orbit_api.services.projects.service import ProjectService
from orbit_api.services.push.models import PushSender
from orbit_api.services.push.service import PushService
from orbit_api.services.reminders.service import ReminderService
from orbit_api.services.reviews.service import WeeklyReviewService
from orbit_api.services.search.history import SearchHistoryService
from orbit_api.services.search.service import SearchService
from orbit_api.services.search.universal import UniversalSearchService
from orbit_api.services.shopping.service import ShoppingService
from orbit_api.services.statements.service import StatementImportService
from orbit_api.services.system.service import ReleaseFeed, SystemService
from orbit_api.services.tasks.service import TaskService
from orbit_api.services.trips.service import TripService
from orbit_api.services.voice.models import AudioProviderFactory
from orbit_api.services.watchlist.service import TitleCatalogs, WatchlistService
from orbit_api.services.workspaces.service import WorkspaceService
from orbit_api.system.attachment_store import FileAttachmentStore
from orbit_api.system.backup_store import FileArchiveStore
from orbit_api.system.file_manager import FileRevealer
from orbit_api.system.secrets import FernetSecretBox


async def get_session(request: Request) -> AsyncIterator[AsyncSession]:
    """One session per request, closed afterwards. Services commit explicitly; anything
    left uncommitted is rolled back when the session closes."""
    database: Database = request.app.state.database
    async with database.session() as session:
        yield session


SessionDep = Annotated[AsyncSession, Depends(get_session)]


def get_app_settings(request: Request) -> Settings:
    """The settings the running app was created with (not re-read from the environment)."""
    return request.app.state.settings


SettingsDep = Annotated[Settings, Depends(get_app_settings)]


def exposes_local_paths(settings: Settings) -> bool:
    """Whether the API may share and open folders on its own machine: only in local mode, which
    runs on the user's own computer. A production server keeps its filesystem layout to itself,
    and has no desktop to open."""
    return settings.storage_mode == "local" and not settings.is_production


def get_file_revealer(request: Request) -> FileRevealer:
    return request.app.state.file_revealer


FileRevealerDep = Annotated[FileRevealer, Depends(get_file_revealer)]


def get_password_hasher(request: Request) -> PasswordHasher:
    return request.app.state.password_hasher


def get_account_service(session: SessionDep) -> AccountService:
    return AccountService(
        SqlAccountRepository(session), SqlWorkspaceRepository(session), SqlTransaction(session)
    )


AccountServiceDep = Annotated[AccountService, Depends(get_account_service)]


def get_local_auth_service(
    session: SessionDep,
    settings: SettingsDep,
    account_service: AccountServiceDep,
    hasher: Annotated[PasswordHasher, Depends(get_password_hasher)],
) -> LocalAuthService:
    return LocalAuthService(
        accounts=SqlAccountRepository(session),
        credentials=SqlLocalAuthRepository(session),
        account_service=account_service,
        transaction=SqlTransaction(session),
        hasher=hasher,
        session_ttl=timedelta(hours=settings.local_session_ttl_hours),
        open_registration=settings.local_registration_open,
    )


LocalAuthServiceDep = Annotated[LocalAuthService, Depends(get_local_auth_service)]


def get_app_lock_service(
    request: Request,
    session: SessionDep,
    hasher: Annotated[PasswordHasher, Depends(get_password_hasher)],
) -> AppLockService:
    devices: DeviceAuthenticator = request.app.state.device_authenticator
    return build_app_lock_service(session, hasher, devices)


AppLockServiceDep = Annotated[AppLockService, Depends(get_app_lock_service)]


def get_sign_in_throttle(request: Request) -> SignInThrottle:
    return request.app.state.sign_in_throttle


SignInThrottleDep = Annotated[SignInThrottle, Depends(get_sign_in_throttle)]


def get_workspace_service(session: SessionDep) -> WorkspaceService:
    return WorkspaceService(SqlWorkspaceRepository(session), SqlTransaction(session))


WorkspaceServiceDep = Annotated[WorkspaceService, Depends(get_workspace_service)]


def get_avatar_service(session: SessionDep) -> AvatarService:
    return AvatarService(SqlAvatarRepository(session), SqlTransaction(session))


AvatarServiceDep = Annotated[AvatarService, Depends(get_avatar_service)]


def get_cover_service(session: SessionDep) -> AvatarService:
    return AvatarService(
        SqlCoverRepository(session), SqlTransaction(session), max_bytes=MAX_COVER_BYTES
    )


CoverServiceDep = Annotated[AvatarService, Depends(get_cover_service)]


def get_achievement_service(session: SessionDep) -> AchievementService:
    return AchievementService(
        SqlAchievementRecords(session), SqlAchievementMetrics(session), SqlTransaction(session)
    )


AchievementServiceDep = Annotated[AchievementService, Depends(get_achievement_service)]


def get_dashboard_service(session: SessionDep) -> DashboardService:
    return DashboardService(SqlDashboardRepository(session), SqlTransaction(session))


DashboardServiceDep = Annotated[DashboardService, Depends(get_dashboard_service)]


def get_task_service(session: SessionDep) -> TaskService:
    return build_task_service(session, SqlTransaction(session))


TaskServiceDep = Annotated[TaskService, Depends(get_task_service)]


def get_focus_service(session: SessionDep) -> FocusService:
    return FocusService(
        SqlFocusRepository(session), SqlTaskRepository(session), SqlTransaction(session)
    )


FocusServiceDep = Annotated[FocusService, Depends(get_focus_service)]


def get_shopping_service(session: SessionDep) -> ShoppingService:
    return ShoppingService(
        SqlShoppingListRepository(session),
        SqlShoppingItemRepository(session),
        SqlTransaction(session),
    )


ShoppingServiceDep = Annotated[ShoppingService, Depends(get_shopping_service)]


def get_reminder_service(session: SessionDep) -> ReminderService:
    return ReminderService(
        SqlReminderRepository(session),
        SqlOccurrenceRepository(session),
        SqlTaskRepository(session),
        SqlTransaction(session),
    )


ReminderServiceDep = Annotated[ReminderService, Depends(get_reminder_service)]


def get_notification_service(session: SessionDep) -> NotificationService:
    return NotificationService(SqlNotificationRepository(session), SqlTransaction(session))


NotificationServiceDep = Annotated[NotificationService, Depends(get_notification_service)]


def get_push_service(request: Request, session: SessionDep) -> PushService:
    sender: PushSender = getattr(request.app.state, "push_sender")  # noqa: B009
    return build_push_service(session, sender)


PushServiceDep = Annotated[PushService, Depends(get_push_service)]


def get_finance_service(session: SessionDep) -> FinanceService:
    return FinanceService(
        SqlFinanceAccountRepository(session),
        SqlFinanceCategoryRepository(session),
        SqlFinanceTransactionRepository(session),
        SqlTransaction(session),
    )


FinanceServiceDep = Annotated[FinanceService, Depends(get_finance_service)]


def get_commitment_service(session: SessionDep) -> CommitmentService:
    return build_commitment_service(session)


CommitmentServiceDep = Annotated[CommitmentService, Depends(get_commitment_service)]


def get_statement_service(session: SessionDep) -> StatementImportService:
    return build_statement_service(session)


StatementServiceDep = Annotated[StatementImportService, Depends(get_statement_service)]


def get_investment_service(session: SessionDep) -> InvestmentService:
    return build_investment_service(session)


InvestmentServiceDep = Annotated[InvestmentService, Depends(get_investment_service)]


def get_asset_service(session: SessionDep) -> AssetService:
    return build_asset_service(session)


AssetServiceDep = Annotated[AssetService, Depends(get_asset_service)]


def get_net_worth_service(session: SessionDep) -> NetWorthService:
    return build_net_worth_service(session)


NetWorthServiceDep = Annotated[NetWorthService, Depends(get_net_worth_service)]


def get_budget_service(session: SessionDep) -> BudgetService:
    return build_budget_service(session)


BudgetServiceDep = Annotated[BudgetService, Depends(get_budget_service)]


def get_goal_service(session: SessionDep) -> GoalService:
    return build_goal_service(session)


GoalServiceDep = Annotated[GoalService, Depends(get_goal_service)]


def get_planning_service(session: SessionDep) -> PlanningService:
    return build_planning_service(session)


PlanningServiceDep = Annotated[PlanningService, Depends(get_planning_service)]


def get_note_service(session: SessionDep) -> NoteService:
    return build_note_service(session)


NoteServiceDep = Annotated[NoteService, Depends(get_note_service)]


def get_attachment_store(settings: SettingsDep) -> FileAttachmentStore:
    return FileAttachmentStore(settings.attachments_dir)


AttachmentStoreDep = Annotated[FileAttachmentStore, Depends(get_attachment_store)]


def get_bookmark_service(
    request: Request, session: SessionDep, store: AttachmentStoreDep
) -> BookmarkService:
    # Tests replace the link preview client with a fake.
    fetcher: LinkFetcher = getattr(request.app.state, "link_previews")  # noqa: B009 - untyped State
    return BookmarkService(
        SqlBookmarkRepository(session),
        SqlTransaction(session),
        SqlBookmarkSettings(session),
        store,
        fetcher,
    )


BookmarkServiceDep = Annotated[BookmarkService, Depends(get_bookmark_service)]


def get_watchlist_service(
    request: Request, session: SessionDep, settings: SettingsDep, store: AttachmentStoreDep
) -> WatchlistService:
    # Tests replace the TMDB client with a fake.
    catalogs: TitleCatalogs = getattr(request.app.state, "tmdb")  # noqa: B009 - untyped State
    return WatchlistService(
        SqlWatchItemRepository(session),
        SqlLookupSettings(session),
        store,
        SqlTransaction(session),
        FernetSecretBox.from_settings(settings),
        catalogs,
    )


WatchlistServiceDep = Annotated[WatchlistService, Depends(get_watchlist_service)]


def get_book_service(
    request: Request, session: SessionDep, store: AttachmentStoreDep
) -> BookService:
    # Tests replace the Open Library client with a fake.
    catalog: BookCatalog = getattr(request.app.state, "open_library")  # noqa: B009 - untyped State
    return BookService(
        SqlBookRepository(session),
        SqlHighlightRepository(session),
        SqlBookSettings(session),
        store,
        SqlTransaction(session),
        catalog,
    )


BookServiceDep = Annotated[BookService, Depends(get_book_service)]


def get_place_service(request: Request, session: SessionDep, settings: SettingsDep) -> PlaceService:
    # Tests replace the geocoder with a fake.
    geocoder: Geocoder = getattr(request.app.state, "geocoder")  # noqa: B009 - untyped State
    return PlaceService(
        SqlPlaceRepository(session),
        SqlPlaceSettings(session),
        SqlTransaction(session),
        geocoder,
        online_maps_allowed=settings.online_maps_enabled,
    )


PlaceServiceDep = Annotated[PlaceService, Depends(get_place_service)]


def get_record_link_service(session: SessionDep) -> RecordLinkService:
    return RecordLinkService(SqlRecordLinkRepository(session), SqlTransaction(session))


RecordLinkServiceDep = Annotated[RecordLinkService, Depends(get_record_link_service)]


def get_system_service(
    request: Request, session: SessionDep, settings: SettingsDep
) -> SystemService:
    # Tests replace the release feed with a fake.
    feed: ReleaseFeed = getattr(request.app.state, "release_feed")  # noqa: B009 - untyped State
    return SystemService(
        SqlSystemSettings(session),
        SqlSystemHealth(session),
        SqlTransaction(session),
        feed,
        repository=settings.update_repository,
        current_version=__version__,
    )


SystemServiceDep = Annotated[SystemService, Depends(get_system_service)]


def get_people_service(session: SessionDep) -> PeopleService:
    return build_people_service(session)


PeopleServiceDep = Annotated[PeopleService, Depends(get_people_service)]


def get_people_ledger_service(session: SessionDep) -> PeopleLedgerService:
    return build_ledger_service(session)


PeopleLedgerServiceDep = Annotated[PeopleLedgerService, Depends(get_people_ledger_service)]


def get_archive_store(settings: SettingsDep) -> FileArchiveStore:
    return FileArchiveStore(settings.backups_dir)


ArchiveStoreDep = Annotated[FileArchiveStore, Depends(get_archive_store)]


def get_backup_service(session: SessionDep, settings: SettingsDep) -> BackupService:
    return build_backup_service(session, settings)


BackupServiceDep = Annotated[BackupService, Depends(get_backup_service)]


def get_attachment_service(session: SessionDep, store: AttachmentStoreDep) -> AttachmentService:
    return build_attachment_service(session, store)


AttachmentServiceDep = Annotated[AttachmentService, Depends(get_attachment_service)]


def get_document_service(session: SessionDep, store: AttachmentStoreDep) -> DocumentService:
    return build_document_service(session, store)


DocumentServiceDep = Annotated[DocumentService, Depends(get_document_service)]


def get_calendar_service(session: SessionDep) -> CalendarService:
    return build_calendar_service(session)


CalendarServiceDep = Annotated[CalendarService, Depends(get_calendar_service)]


def get_calendar_preference_service(session: SessionDep) -> CalendarPreferenceService:
    return build_calendar_preference_service(session)


CalendarPreferenceServiceDep = Annotated[
    CalendarPreferenceService, Depends(get_calendar_preference_service)
]


def get_habit_service(session: SessionDep) -> HabitService:
    return build_habit_service(session)


HabitServiceDep = Annotated[HabitService, Depends(get_habit_service)]


def get_routine_service(session: SessionDep) -> RoutineService:
    return build_routine_service(session)


RoutineServiceDep = Annotated[RoutineService, Depends(get_routine_service)]


def get_fitness(session: SessionDep, store: AttachmentStoreDep) -> Fitness:
    return build_fitness(session, store)


FitnessDep = Annotated[Fitness, Depends(get_fitness)]


def get_daily_overview_service(
    session: SessionDep,
    tasks: TaskServiceDep,
    calendar: CalendarServiceDep,
    reminders: ReminderServiceDep,
    habits: HabitServiceDep,
    documents: DocumentServiceDep,
    commitments: CommitmentServiceDep,
) -> DailyOverviewService:
    """The overview composes the modules' own services; it has no repository of its own."""
    return DailyOverviewService(
        tasks=tasks,
        calendar=calendar,
        reminders=reminders,
        habits=habits,
        documents=documents,
        payments=commitments,
        transaction=SqlTransaction(session),
    )


DailyOverviewServiceDep = Annotated[DailyOverviewService, Depends(get_daily_overview_service)]


def get_briefing_service(session: SessionDep, store: AttachmentStoreDep) -> BriefingService:
    """Briefings compose the modules' own services; only the snapshots have a repository."""
    return build_briefing_service(session, store)


BriefingServiceDep = Annotated[BriefingService, Depends(get_briefing_service)]


def get_briefing_snoozes(session: SessionDep) -> BriefingSnoozes:
    return build_briefing_snoozes(session)


BriefingSnoozesDep = Annotated[BriefingSnoozes, Depends(get_briefing_snoozes)]


def get_weekly_review_service(
    session: SessionDep, store: AttachmentStoreDep
) -> WeeklyReviewService:
    return build_weekly_review_service(session, store)


WeeklyReviewServiceDep = Annotated[WeeklyReviewService, Depends(get_weekly_review_service)]


def get_search_service(
    session: SessionDep,
    tasks: TaskServiceDep,
    notes: NoteServiceDep,
    calendar: CalendarServiceDep,
    documents: DocumentServiceDep,
    habits: HabitServiceDep,
    finance: FinanceServiceDep,
) -> SearchService:
    """Search composes the modules' own searches; there is no index."""
    return SearchService(
        tasks=tasks,
        notes=notes,
        events=calendar,
        documents=documents,
        habits=habits,
        transactions=finance,
        transaction=SqlTransaction(session),
    )


SearchServiceDep = Annotated[SearchService, Depends(get_search_service)]


def get_universal_search(session: SessionDep) -> UniversalSearchService:
    """Universal search reads the modules' tables through its own declarative sources
    (`repositories/search/catalog.py`); there is no index."""
    return build_universal_search(session)


UniversalSearchDep = Annotated[UniversalSearchService, Depends(get_universal_search)]


def get_search_history(session: SessionDep) -> SearchHistoryService:
    return build_search_history(session)


SearchHistoryDep = Annotated[SearchHistoryService, Depends(get_search_history)]


def get_ai_services(request: Request, session: SessionDep, settings: SettingsDep) -> AiServices:
    """The AI services on the request's session. Action proposals run through the modules' own
    request schemas and services (`api/ai_actions.py`)."""
    return build_ai_for(session, request.app.state)


def build_ai_for(session: AsyncSession, state: object) -> AiServices:
    # Imported here: `ai_actions` depends on the route schemas, which import this module's
    # neighbours; a top-level import would be circular.
    from orbit_api.api.ai_actions import ModuleActionExecutor, ModuleActionValidator

    app_settings: Settings = getattr(state, "settings")  # noqa: B009 - Starlette's State is untyped
    return build_ai(
        session,
        app_settings,
        getattr(state, "ai_providers"),  # noqa: B009
        validator=ModuleActionValidator(),
        executor=lambda modules: ModuleActionExecutor(
            tasks=modules.tasks,
            reminders=modules.reminders,
            calendar=modules.calendar,
            notes=modules.notes,
            documents=modules.documents,
            capture=build_capture_services(session, app_settings, SqlTransaction(session)),
        ),
    )


AiServicesDep = Annotated[AiServices, Depends(get_ai_services)]


def get_integrations(request: Request, session: SessionDep, settings: SettingsDep) -> Integrations:
    """The integration services on the request's session, over the app's shared connectors."""
    return build_integrations(session, settings, request.app.state.integration_connectors)


IntegrationsDep = Annotated[Integrations, Depends(get_integrations)]


def get_agent_services(request: Request, session: SessionDep) -> AgentServices:
    """The agent's services on the request's session. Tools run through the modules' own
    request schemas and services (`api/agent_tools.py`)."""
    return build_agent_for(session, request.app.state)


def build_agent_for(session: AsyncSession, state: object) -> AgentServices:
    # Imported here for the same reason as `build_ai_for`: `agent_tools` uses route schemas.
    from orbit_api.api.agent_tools import tool_factory

    app_settings: Settings = getattr(state, "settings")  # noqa: B009 - Starlette's State is untyped
    return build_agent(
        session,
        app_settings,
        getattr(state, "ai_providers"),  # noqa: B009
        tool_factory,
        connectors=getattr(state, "integration_connectors"),  # noqa: B009
    )


AgentServicesDep = Annotated[AgentServices, Depends(get_agent_services)]


def get_voice_services(request: Request, session: SessionDep, ai: AiServicesDep) -> VoiceServices:
    """The voice services on the request's session (the AI services' too), over the app's
    speech adapters; tests replace those with fakes."""
    factory: AudioProviderFactory = getattr(request.app.state, "voice_providers")  # noqa: B009 - untyped State
    return build_voice(session, ai.config, factory)


VoiceServicesDep = Annotated[VoiceServices, Depends(get_voice_services)]


def get_garage_service(session: SessionDep) -> GarageService:
    return build_garage_service(session)


GarageServiceDep = Annotated[GarageService, Depends(get_garage_service)]


def get_medication_service(session: SessionDep) -> MedicationService:
    return build_medication_service(session)


MedicationServiceDep = Annotated[MedicationService, Depends(get_medication_service)]


def get_trip_service(session: SessionDep) -> TripService:
    return build_trip_service(session)


TripServiceDep = Annotated[TripService, Depends(get_trip_service)]


def get_project_service(session: SessionDep) -> ProjectService:
    return ProjectService(SqlProjectRepository(session), SqlTransaction(session))


ProjectServiceDep = Annotated[ProjectService, Depends(get_project_service)]


def get_local_project_service(
    request: Request, projects: ProjectServiceDep, settings: SettingsDep
) -> LocalProjectService:
    # Tests replace the git reader with one pointed at temporary repositories.
    git: GitInspector = getattr(request.app.state, "git")  # noqa: B009 - untyped State
    return LocalProjectService(projects, git, settings.project_roots)


LocalProjectServiceDep = Annotated[LocalProjectService, Depends(get_local_project_service)]


def get_remote_project_service(
    request: Request, session: SessionDep, settings: SettingsDep
) -> RemoteProjectService:
    # Tests replace the code hosts with fakes.
    hosts: CodeHosts = getattr(request.app.state, "code_hosts")  # noqa: B009 - untyped State
    return build_remote_project_service(session, hosts, settings)


RemoteProjectServiceDep = Annotated[RemoteProjectService, Depends(get_remote_project_service)]


def get_readme_service(
    projects: ProjectServiceDep, local: LocalProjectServiceDep, remote: RemoteProjectServiceDep
) -> ReadmeService:
    return ReadmeService(projects, local, remote)


ReadmeServiceDep = Annotated[ReadmeService, Depends(get_readme_service)]
