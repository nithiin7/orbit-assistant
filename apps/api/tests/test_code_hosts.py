"""The GitHub, Bitbucket, and Hugging Face adapters against recorded-style responses: parsing,
pagination, error mapping, and never sending a token anywhere but the host's API."""

import asyncio
import base64
import json
from collections.abc import Callable, Coroutine
from typing import Any

import httpx2
import pytest

from orbit_api.providers.code_hosts.bitbucket import BitbucketHost
from orbit_api.providers.code_hosts.github import GitHubHost
from orbit_api.providers.code_hosts.http import HostHttp
from orbit_api.providers.code_hosts.huggingface import HuggingFaceHost, without_front_matter
from orbit_api.services.projects.models import (
    MAX_README_BYTES,
    HostAuthError,
    HostCredentials,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
    NewRepository,
    OwnerRequiredError,
    RemoteMetric,
    RemoteRef,
    UsernameRequiredError,
)

TOKEN = HostCredentials("secret-token")
Handler = Callable[[httpx2.Request], httpx2.Response]


def http(handler: Handler) -> HostHttp:
    return HostHttp(httpx2.MockTransport(handler))


def run[T](coroutine: Coroutine[Any, Any, T]) -> T:
    return asyncio.run(coroutine)


GITHUB_REPO = {
    "full_name": "ada/app",
    "name": "app",
    "description": "An app",
    "private": True,
    "html_url": "https://github.com/ada/app",
    "homepage": "https://app.example.com",
    "default_branch": "main",
    "language": "TypeScript",
    "pushed_at": "2026-12-01T10:00:00Z",
    "topics": ["web", "nextjs"],
    "stargazers_count": 12,
    "forks_count": 3,
    "open_issues_count": 4,
}


# GitHub


def test_github_lists_every_page_and_parses_repositories() -> None:
    seen: list[httpx2.Request] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        if request.url.params.get("page") == "2":
            return httpx2.Response(200, json=[{**GITHUB_REPO, "full_name": "ada/two"}])
        link = '<https://api.github.com/user/repos?page=2>; rel="next"'
        return httpx2.Response(200, json=[GITHUB_REPO, {"bad": True}], headers={"link": link})

    found = run(GitHubHost(http(handler)).repositories(TOKEN))

    assert [repository.full_name for repository in found] == ["ada/app", "ada/two"]
    first = found[0]
    assert first.private is True
    assert first.homepage_url == "https://app.example.com"
    assert first.topics == ("web", "nextjs")
    assert first.pushed_at is not None and first.pushed_at.year == 2026
    assert first.metrics == (
        RemoteMetric("stars", 12),
        RemoteMetric("forks", 3),
        RemoteMetric("open_issues", 4),
    )
    assert all(request.headers["authorization"] == "Bearer secret-token" for request in seen)


def test_github_never_follows_a_next_page_to_another_address() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.host == "api.github.com"
        link = '<https://evil.example.com/steal>; rel="next"'
        return httpx2.Response(200, json=[GITHUB_REPO], headers={"link": link})

    with pytest.raises(HostUnavailableError):
        run(GitHubHost(http(handler)).repositories(TOKEN))


def test_github_follows_a_renamed_repository_on_the_api_only() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.path == "/repos/ada/old":
            return httpx2.Response(
                301, headers={"location": "https://api.github.com/repos/ada/app"}
            )
        if request.url.path == "/repos/ada/away":
            return httpx2.Response(301, headers={"location": "https://evil.example.com/x"})
        assert request.url.host == "api.github.com"
        return httpx2.Response(200, json=GITHUB_REPO)

    host = GitHubHost(http(handler))
    assert run(host.repository(TOKEN, RemoteRef("repository", "ada/old"))).full_name == "ada/app"
    with pytest.raises(HostUnavailableError):
        run(host.repository(TOKEN, RemoteRef("repository", "ada/away")))


@pytest.mark.parametrize(
    ("status", "headers", "error"),
    [
        (401, {}, HostAuthError),
        (403, {}, HostAuthError),
        (403, {"x-ratelimit-remaining": "0"}, HostUnavailableError),
        (429, {}, HostUnavailableError),
        (404, {}, HostNotFoundError),
        (500, {}, HostUnavailableError),
    ],
)
def test_github_maps_errors(status: int, headers: dict[str, str], error: type[Exception]) -> None:
    host = GitHubHost(http(lambda _: httpx2.Response(status, headers=headers, text="secret body")))

    with pytest.raises(error):
        run(host.account_name(TOKEN))


def test_github_refuses_bad_names_without_asking() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise AssertionError(request.url)

    host = GitHubHost(http(handler))
    for ref in (RemoteRef("repository", "../x"), RemoteRef("model", "ada/app")):
        with pytest.raises(HostNotFoundError):
            run(host.repository(TOKEN, ref))


def test_github_network_errors_are_unavailable() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        raise httpx2.ConnectError("down", request=request)

    with pytest.raises(HostUnavailableError):
        run(GitHubHost(http(handler)).account_name(TOKEN))


# Bitbucket

BITBUCKET_REPO = {
    "full_name": "team/site",
    "name": "Site",
    "description": "",
    "is_private": True,
    "links": {"html": {"href": "https://bitbucket.org/team/site"}},
    "website": "",
    "mainbranch": {"name": "develop"},
    "language": "python",
    "updated_on": "2026-11-30T08:00:00.000000+00:00",
}


def test_bitbucket_uses_the_email_and_token_and_follows_next() -> None:
    seen: list[httpx2.Request] = []
    expected = base64.b64encode(b"ada@example.com:secret-token").decode()

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append(request)
        if request.url.params.get("page") == "2":
            return httpx2.Response(200, json={"values": [{**BITBUCKET_REPO, "full_name": "t/b"}]})
        return httpx2.Response(
            200,
            json={
                "values": [BITBUCKET_REPO],
                "next": "https://api.bitbucket.org/2.0/repositories?page=2",
            },
        )

    found = run(
        BitbucketHost(http(handler)).repositories(
            HostCredentials("secret-token", "ada@example.com")
        )
    )

    assert [repository.full_name for repository in found] == ["team/site", "t/b"]
    assert found[0].default_branch == "develop"
    assert found[0].homepage_url is None
    assert all(request.headers["authorization"] == f"Basic {expected}" for request in seen)


def test_bitbucket_counts_open_pull_requests_when_it_can() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.url.path.endswith("/pullrequests"):
            return httpx2.Response(200, json={"size": 2})
        return httpx2.Response(200, json=BITBUCKET_REPO)

    credentials = HostCredentials("secret-token", "ada@example.com")
    found = run(
        BitbucketHost(http(handler)).repository(credentials, RemoteRef("repository", "team/site"))
    )
    assert found.metrics == (RemoteMetric("open_pull_requests", 2),)

    def no_scope(request: httpx2.Request) -> httpx2.Response:
        if request.url.path.endswith("/pullrequests"):
            return httpx2.Response(403)
        return httpx2.Response(200, json=BITBUCKET_REPO)

    found = run(
        BitbucketHost(http(no_scope)).repository(credentials, RemoteRef("repository", "team/site"))
    )
    assert found.metrics == ()


def test_bitbucket_needs_a_username() -> None:
    with pytest.raises(UsernameRequiredError):
        run(BitbucketHost(http(lambda _: httpx2.Response(200, json={}))).account_name(TOKEN))


# Hugging Face


def test_hugging_face_lists_models_datasets_and_spaces_of_the_account_and_its_orgs() -> None:
    asked: list[tuple[str, str]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.headers["authorization"] == "Bearer secret-token"
        if request.url.path == "/api/whoami-v2":
            return httpx2.Response(200, json={"name": "ada", "orgs": [{"name": "lab"}, {}]})
        author = request.url.params["author"]
        asked.append((request.url.path, author))
        if request.url.path == "/api/models" and author == "ada":
            return httpx2.Response(
                200,
                json=[
                    {
                        "id": "ada/tiny-model",
                        "private": False,
                        "likes": 5,
                        "downloads": 120,
                        "lastModified": "2026-12-02T00:00:00.000Z",
                    }
                ],
            )
        if request.url.path == "/api/spaces" and author == "lab":
            return httpx2.Response(
                200, json=[{"id": "lab/demo", "likes": 1, "lastModified": "2026-10-01T00:00:00Z"}]
            )
        return httpx2.Response(200, json=[])

    found = run(HuggingFaceHost(http(handler)).repositories(TOKEN))

    assert [(item.kind, item.full_name, item.html_url) for item in found] == [
        ("model", "ada/tiny-model", "https://huggingface.co/ada/tiny-model"),
        ("space", "lab/demo", "https://huggingface.co/spaces/lab/demo"),
    ]
    assert found[0].metrics == (RemoteMetric("likes", 5), RemoteMetric("downloads", 120))
    assert sorted(asked) == sorted(
        (f"/api/{kind}", author)
        for kind in ("models", "datasets", "spaces")
        for author in ("ada", "lab")
    )


def test_hugging_face_reads_one_repository_by_kind() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.path == "/api/datasets/ada/data"
        return httpx2.Response(200, json={"id": "ada/data", "private": True, "downloads": 9})

    found = run(HuggingFaceHost(http(handler)).repository(TOKEN, RemoteRef("dataset", "ada/data")))

    assert found.private is True
    assert found.html_url == "https://huggingface.co/datasets/ada/data"
    assert found.metrics == (RemoteMetric("downloads", 9),)


# READMEs


def test_github_reads_the_raw_readme_and_stops_at_the_limit() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.path == "/repos/ada/app/readme"
        assert request.headers["accept"] == "application/vnd.github.raw+json"
        return httpx2.Response(200, content=b"x" * (MAX_README_BYTES * 3))

    found = run(GitHubHost(http(handler)).readme(TOKEN, RemoteRef("repository", "ada/app"), None))

    assert found is not None and len(found) == MAX_README_BYTES + 1


def test_a_missing_readme_is_none() -> None:
    host = GitHubHost(http(lambda _: httpx2.Response(404)))

    assert run(host.readme(TOKEN, RemoteRef("repository", "ada/app"), None)) is None


def test_bitbucket_reads_the_readme_on_the_branch() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.raw_path == b"/2.0/repositories/team/site/src/feature%2Fdocs/README.md"
        return httpx2.Response(200, content=b"# Site\n")

    host = BitbucketHost(http(handler))
    credentials = HostCredentials("secret-token", "ada@example.com")
    ref = RemoteRef("repository", "team/site")

    assert run(host.readme(credentials, ref, "feature/docs")) == b"# Site\n"
    assert run(host.readme(credentials, ref, "../../user")) is None
    assert run(host.readme(credentials, ref, None)) is None


def test_hugging_face_reads_the_card_without_its_metadata() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.url.path == "/spaces/lab/demo/resolve/main/README.md"
        return httpx2.Response(200, content=b"---\ntitle: Demo\nsdk: gradio\n---\n\n# Demo\n")

    found = run(HuggingFaceHost(http(handler)).readme(TOKEN, RemoteRef("space", "lab/demo"), None))

    assert found == b"# Demo\n"
    assert without_front_matter(b"# No metadata\n") == b"# No metadata\n"
    assert without_front_matter(b"---\nunclosed\n") == b"---\nunclosed\n"


# Creating repositories


def test_github_creates_for_the_account_or_an_organization() -> None:
    seen: list[tuple[str, object]] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        seen.append((request.url.path, json.loads(request.content)))
        if request.url.path == "/orgs/lab/repos":
            return httpx2.Response(422, json={"message": "name already exists"})
        return httpx2.Response(201, json=GITHUB_REPO)

    host = GitHubHost(http(handler))
    made = run(host.create_repository(TOKEN, NewRepository("repository", "app", "An app")))

    assert made.full_name == "ada/app"
    assert seen == [("/user/repos", {"name": "app", "description": "An app", "private": True})]
    with pytest.raises(NameTakenError):
        run(host.create_repository(TOKEN, NewRepository("repository", "app", owner="lab")))


def test_bitbucket_creates_in_a_workspace() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        assert request.method == "POST"
        assert request.url.path == "/2.0/repositories/team/site"
        assert json.loads(request.content)["is_private"] is True
        return httpx2.Response(200, json=BITBUCKET_REPO)

    host = BitbucketHost(http(handler))
    credentials = HostCredentials("secret-token", "ada@example.com")

    made = run(
        host.create_repository(credentials, NewRepository("repository", "Site", owner="team"))
    )
    assert made.full_name == "team/site"
    with pytest.raises(OwnerRequiredError):
        run(host.create_repository(credentials, NewRepository("repository", "site")))


def test_hugging_face_creates_a_space_then_reads_it() -> None:
    posted: list[object] = []

    def handler(request: httpx2.Request) -> httpx2.Response:
        if request.method == "POST":
            posted.append(json.loads(request.content))
            return httpx2.Response(200, json={"url": "https://huggingface.co/spaces/ada/demo"})
        if request.url.path == "/api/whoami-v2":
            return httpx2.Response(200, json={"name": "ada", "orgs": []})
        assert request.url.path == "/api/spaces/ada/demo"
        return httpx2.Response(200, json={"id": "ada/demo", "private": True, "likes": 0})

    made = run(
        HuggingFaceHost(http(handler)).create_repository(
            TOKEN, NewRepository("space", "demo", sdk="gradio")
        )
    )

    assert posted == [{"type": "space", "name": "demo", "private": True, "sdk": "gradio"}]
    assert made.html_url == "https://huggingface.co/spaces/ada/demo"


def test_creating_never_follows_a_redirect() -> None:
    def handler(request: httpx2.Request) -> httpx2.Response:
        return httpx2.Response(302, headers={"location": "https://evil.example.com/"})

    with pytest.raises(HostUnavailableError):
        run(GitHubHost(http(handler)).create_repository(TOKEN, NewRepository("repository", "a")))
