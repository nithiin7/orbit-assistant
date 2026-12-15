"""The weekly review: its week rules, the review read across real modules, the plan and where it
is pinned, and the AI-written summary with a scripted provider."""

import json
import uuid
from collections.abc import Iterator
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.services.fitness.models import (
    Activity,
    ActivityDraft,
    Owner,
    Profile,
    ProfileDraft,
    Targets,
)
from orbit_api.services.reviews.models import pinned_weeks, plannable_weeks, planning_week
from orbit_api.services.reviews.service import activity_week, snoozed_task_ids
from tests.ai_fakes import FakeProviderFactory, FakeState
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

WORKSPACES = "/api/v1/workspaces"
AI = "/api/v1/me/ai"

Headers = dict[str, str]
Json = dict[str, Any]

MONDAY = date(2030, 6, 10)


class TestWeekRules:
    def test_weekends_plan_the_coming_week_weekdays_this_one(self) -> None:
        assert planning_week(MONDAY) == MONDAY
        assert planning_week(MONDAY + timedelta(days=4)) == MONDAY  # Friday
        assert planning_week(MONDAY + timedelta(days=5)) == MONDAY + timedelta(days=7)
        assert planning_week(MONDAY + timedelta(days=6)) == MONDAY + timedelta(days=7)

    def test_only_this_week_and_the_next_can_be_planned(self) -> None:
        assert plannable_weeks(MONDAY + timedelta(days=2)) == (
            MONDAY,
            MONDAY + timedelta(days=7),
        )

    def test_a_plan_shows_in_its_week_and_from_the_weekend_before(self) -> None:
        assert pinned_weeks(MONDAY + timedelta(days=3)) == (MONDAY, MONDAY)
        saturday = MONDAY + timedelta(days=5)
        assert pinned_weeks(saturday) == (MONDAY, MONDAY + timedelta(days=7))

    def test_snoozed_task_keys_ignore_other_items(self) -> None:
        task = uuid.uuid4()
        keys = frozenset(
            {f"task:{task}", f"reminder:{uuid.uuid4()}", f"payment:{uuid.uuid4()}:2030-06-12"}
        )
        assert snoozed_task_ids(keys) == [task]

    def test_activity_counts_each_day_against_targets(self) -> None:
        owner = Owner(workspace_id=uuid.uuid4(), user_id=uuid.uuid4())
        now = datetime(2030, 6, 10, tzinfo=UTC)

        def entry(day: date, kind: Any, **fields: Any) -> Activity:
            return Activity(
                id=uuid.uuid4(),
                owner=owner,
                details=ActivityDraft(day=day, kind=kind, **fields),
                source="manual",
                created_at=now,
                updated_at=now,
            )

        profile = Profile(
            id=uuid.uuid4(),
            owner=owner,
            settings=ProfileDraft(targets=Targets(steps=5_000)),
            created_at=now,
            updated_at=now,
        )
        start = MONDAY
        week = activity_week(
            [
                entry(start, "steps", steps=3_000),
                entry(start, "steps", steps=2_500),
                entry(start + timedelta(days=1), "sleep", duration_s=8 * 3600),
                entry(start + timedelta(days=1), "run", duration_s=1800),
            ],
            profile,
            start,
            start + timedelta(days=6),
        )
        assert len(week.days) == 7
        assert (week.days[0].steps, week.days[1].sleep_s) == (5_500, 8 * 3600)
        # A set target is used, and the default for the one left unset.
        assert (week.steps_target, week.sleep_target_s) == (5_000, 8 * 3600)
        assert (week.steps_days_met, week.sleep_days_met) == (1, 1)


@pytest.fixture
def fake() -> FakeProviderFactory:
    return FakeProviderFactory(FakeState())


@pytest.fixture
def app(migrated_settings: Settings, fake: FakeProviderFactory) -> FastAPI:
    app = create_app(migrated_settings.model_copy(update={"local_open_registration": True}))
    app.state.password_hasher = FAST_PASSWORD_HASHER
    app.state.ai_providers = fake
    return app


@pytest.fixture
def client(app: FastAPI) -> Iterator[TestClient]:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def ada(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="ada@example.com", display_name="Ada"))


@pytest.fixture
def grace(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="grace@example.com", display_name="Grace"))


def personal(client: TestClient, headers: Headers) -> str:
    workspace: Json = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}"


@pytest.fixture
def ws(client: TestClient, ada: Headers) -> str:
    return personal(client, ada)


def today() -> date:
    return datetime.now(UTC).date()


def ok(response: Any, code: int = 200) -> Json:
    assert response.status_code == code, response.text
    body: Json = response.json()
    return body


def task(client: TestClient, ws: str, headers: Headers, title: str, **fields: Any) -> Json:
    return ok(client.post(f"{ws}/tasks", json={"title": title, **fields}, headers=headers), 201)


def review(client: TestClient, ws: str, headers: Headers) -> Json:
    return ok(client.get(f"{ws}/reviews/week", params={"timezone": "UTC"}, headers=headers))


def pinned(client: TestClient, ws: str, headers: Headers) -> Json:
    return ok(client.get(f"{ws}/reviews/pinned", params={"timezone": "UTC"}, headers=headers))


def plan(
    client: TestClient,
    ws: str,
    headers: Headers,
    priorities: list[Json],
    *,
    week: date | None = None,
    completed: bool = True,
) -> Any:
    if week is None:
        week = date.fromisoformat(review(client, ws, headers)["week_start"])
    return client.put(
        f"{ws}/reviews/plan",
        json={
            "week_start": str(week),
            "priorities": priorities,
            "completed": completed,
            "timezone": "UTC",
        },
        headers=headers,
    )


def priority(title: str = "", task_id: str | None = None, done: bool = False) -> Json:
    return {"title": title, "task_id": task_id, "done": done}


def enable_ai(client: TestClient, headers: Headers, modules: list[str] | None = None) -> None:
    provider = ok(
        client.post(f"{AI}/providers", json={"name": "Local", "kind": "ollama"}, headers=headers),
        201,
    )
    settings: Json = {"enabled": True, "chat_provider_id": provider["id"], "chat_model": "m"}
    if modules is not None:
        settings["modules"] = modules
    ok(client.patch(f"{AI}/settings", json=settings, headers=headers))


def seed(client: TestClient, ws: str, headers: Headers) -> dict[str, Json]:
    """A task finished today, one overdue, one due in three days, 12,345 steps today, and a
    bill of ₹4,321.00 due in three days."""
    soon = str(today() + timedelta(days=3))
    finished = task(client, ws, headers, "Ship the release")
    ok(client.post(f"{ws}/tasks/{finished['id']}/complete", headers=headers))
    overdue = task(client, ws, headers, "File taxes", due_date=str(today() - timedelta(days=2)))
    upcoming = task(client, ws, headers, "Book flights", due_date=soon)
    ok(
        client.post(
            f"{ws}/fitness/activities",
            json={"day": str(today()), "kind": "steps", "steps": 12_345},
            headers=headers,
        ),
        201,
    )
    ok(
        client.post(
            f"{ws}/finance/recurring-payments",
            json={
                "kind": "bill",
                "name": "Electricity",
                "provider": "Grid",
                "amount": 4_321_00,
                "frequency": "monthly",
                "next_due_date": soon,
            },
            headers=headers,
        ),
        201,
    )
    return {"finished": finished, "overdue": overdue, "upcoming": upcoming}


class TestReview:
    def test_reads_the_week_across_modules(self, client: TestClient, ws: str, ada: Headers) -> None:
        tasks = seed(client, ws, ada)
        snoozed = task(client, ws, ada, "Call the bank")
        until = (datetime.now(UTC) + timedelta(days=2)).isoformat()
        response = client.post(
            f"{ws}/briefings/snoozes",
            json={"key": f"task:{snoozed['id']}", "until": until},
            headers=ada,
        )
        assert response.status_code == 204, response.text

        body = review(client, ws, ada)

        assert body["unavailable"] == []
        assert body["plan"] is None
        back, clean, ahead = body["look_back"], body["clean_up"], body["look_ahead"]
        assert back["end"] == str(today())
        assert [t["title"] for t in back["completed"]["items"]] == ["Ship the release"]
        assert back["focus"] == {"focused_seconds": 0, "sessions": 0}
        assert back["activity"]["days"][-1]["steps"] == 12_345
        assert back["activity"]["steps_days_met"] == 1
        assert [t["id"] for t in clean["overdue"]["items"]] == [tasks["overdue"]["id"]]
        assert [t["title"] for t in clean["snoozed"]["items"]] == ["Call the bank"]
        assert ahead["start"] == str(today() + timedelta(days=1))
        assert [t["title"] for t in ahead["tasks"]["items"]] == ["Book flights"]
        assert [p["name"] for p in ahead["payments"]["items"]] == ["Electricity"]

    def test_another_persons_activity_stays_theirs(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        seed(client, ws, ada)
        theirs = personal(client, grace)
        body = review(client, theirs, grace)
        assert body["look_back"]["activity"]["steps_days_met"] == 0
        assert body["look_back"]["completed"]["total"] == 0
        assert client.get(f"{ws}/reviews/week", headers=grace).status_code == 404


class TestPlan:
    def test_saved_pinned_and_done_follows_the_task(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        picked = task(client, ws, ada, "Write the proposal")

        saved = ok(plan(client, ws, ada, [priority(task_id=picked["id"]), priority("Rest more")]))

        assert [p["title"] for p in saved["priorities"]] == ["Write the proposal", "Rest more"]
        assert saved["completed_at"] is not None
        ok(client.post(f"{ws}/tasks/{picked['id']}/complete", headers=ada))
        current = review(client, ws, ada)["plan"]
        assert [p["done"] for p in current["priorities"]] == [True, False]
        # It applies today: this week's plan, or on a weekend the coming week's.
        shown = pinned(client, ws, ada)["plan"]
        assert shown["week_start"] == current["week_start"]
        assert [p["title"] for p in shown["priorities"]] == ["Write the proposal", "Rest more"]

    def test_saving_again_replaces_and_can_reopen(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        first = ok(plan(client, ws, ada, [priority("One")]))
        second = ok(plan(client, ws, ada, [priority("Two", done=True)], completed=False))
        assert second["id"] == first["id"]
        assert [(p["title"], p["done"]) for p in second["priorities"]] == [("Two", True)]
        assert second["completed_at"] is None

    @pytest.mark.parametrize(
        ("priorities", "message"),
        [
            ([priority(str(n)) for n in range(4)], None),
            ([priority("  ")], "title"),
            ([priority(task_id=str(uuid.uuid4()))], "no longer exists"),
        ],
    )
    def test_rejects_bad_priorities(
        self,
        client: TestClient,
        ws: str,
        ada: Headers,
        priorities: list[Json],
        message: str | None,
    ) -> None:
        response = plan(client, ws, ada, priorities)
        assert response.status_code == 422
        if message is not None:
            assert message in response.json()["detail"]

    def test_only_this_week_or_the_next(self, client: TestClient, ws: str, ada: Headers) -> None:
        monday = today() - timedelta(days=today().weekday())
        assert plan(client, ws, ada, [], week=monday + timedelta(days=14)).status_code == 422
        assert plan(client, ws, ada, [], week=monday + timedelta(days=1)).status_code == 422
        assert plan(client, ws, ada, [], week=monday - timedelta(days=7)).status_code == 422
        assert plan(client, ws, ada, [], week=monday).status_code == 200

    def test_a_task_from_another_workspace_is_unknown(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        theirs = task(client, personal(client, grace), grace, "Grace's task")
        response = plan(client, ws, ada, [priority(task_id=theirs["id"])])
        assert response.status_code == 422

    def test_plans_are_per_person(
        self, client: TestClient, ws: str, ada: Headers, grace: Headers
    ) -> None:
        ok(plan(client, ws, ada, [priority("Ada's focus")]))
        theirs = personal(client, grace)
        assert pinned(client, theirs, grace) == {"plan": None}

    def test_pinned_in_the_daily_briefing(self, client: TestClient, ws: str, ada: Headers) -> None:
        monday = today() - timedelta(days=today().weekday())
        ok(plan(client, ws, ada, [priority("Finish the essay")], week=monday))

        briefing = ok(
            client.post(f"{ws}/briefings/today/regenerate", json={"timezone": "UTC"}, headers=ada)
        )

        assert briefing["content"]["week_priorities"] == [
            {"title": "Finish the essay", "task_id": None, "done": False}
        ]


def summary_reply(request: Any) -> str:
    return json.dumps({"headline": "A steady week", "summary": "You shipped the release."})


class TestSummary:
    def test_needs_ai_and_a_readable_module(
        self, client: TestClient, ws: str, ada: Headers
    ) -> None:
        url = f"{ws}/reviews/summary"
        assert client.post(url, json={"timezone": "UTC"}, headers=ada).status_code == 409
        enable_ai(client, ada, modules=["watchlist"])
        assert client.post(url, json={"timezone": "UTC"}, headers=ada).status_code == 403

    def test_written_without_amounts_or_measurements_and_kept(
        self, client: TestClient, ws: str, ada: Headers, fake: FakeProviderFactory
    ) -> None:
        seed(client, ws, ada)
        ok(plan(client, ws, ada, [priority("Sleep earlier")]))
        enable_ai(client, ada, modules=["tasks", "finance", "health"])
        fake.state.script = summary_reply

        saved = ok(client.post(f"{ws}/reviews/summary", json={"timezone": "UTC"}, headers=ada))

        narrative = saved["narrative"]
        assert narrative["headline"] == "A steady week"
        assert narrative["modules"] == ["tasks", "health", "finance"]
        assert [p["title"] for p in saved["priorities"]] == ["Sleep earlier"]
        prompt = fake.state.last_prompt()
        for expected in ("Ship the release", "File taxes", "Electricity", "Sleep earlier"):
            assert expected in prompt
        assert "met on 1 of 7 days" in prompt
        for withheld in ("4321", "4,321", "432100", "12345", "12,345"):
            assert withheld not in prompt
        assert review(client, ws, ada)["plan"]["narrative"] == narrative

    def test_modules_left_out_are_not_sent(
        self, client: TestClient, ws: str, ada: Headers, fake: FakeProviderFactory
    ) -> None:
        seed(client, ws, ada)
        enable_ai(client, ada)  # The defaults: no finance, no health.
        fake.state.script = summary_reply

        saved = ok(client.post(f"{ws}/reviews/summary", json={"timezone": "UTC"}, headers=ada))

        assert "finance" not in saved["narrative"]["modules"]
        prompt = fake.state.last_prompt()
        assert "Electricity" not in prompt and "steps target" not in prompt

    def test_an_unusable_reply_saves_nothing(
        self, client: TestClient, ws: str, ada: Headers, fake: FakeProviderFactory
    ) -> None:
        enable_ai(client, ada)
        fake.state.script = lambda request: "No JSON."
        response = client.post(f"{ws}/reviews/summary", json={"timezone": "UTC"}, headers=ada)
        assert response.status_code == 502
        assert review(client, ws, ada)["plan"] is None
