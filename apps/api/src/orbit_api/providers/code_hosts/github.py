"""GitHub repositories through the REST API, with a personal access token (fine-grained with
read-only Metadata access, or classic with `repo` for private repositories)."""

from typing import Final

import httpx2

from orbit_api.providers.code_hosts.http import (
    HostHttp,
    as_list,
    as_object,
    count,
    full_name,
    json_of,
    next_link,
    text,
    timestamp,
    web_url,
)
from orbit_api.services.projects.models import (
    MAX_README_BYTES,
    MAX_REMOTE_REPOSITORIES,
    HostCredentials,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
    NewRepository,
    RemoteMetric,
    RemoteRef,
    RemoteRepository,
)

API_URL: Final = "https://api.github.com"


class GitHubHost:
    def __init__(self, http: HostHttp, api_url: str = API_URL) -> None:
        self._http = http
        self._base = api_url.rstrip("/")

    async def account_name(self, credentials: HostCredentials) -> str:
        body = as_object(json_of(await self._get(credentials, "/user")))
        return text(body.get("login"), 200) or "GitHub"

    async def repositories(self, credentials: HostCredentials) -> list[RemoteRepository]:
        found: list[RemoteRepository] = []
        url: str | None = f"{self._base}/user/repos"
        params: dict[str, str | list[str]] | None = {
            "per_page": "100",
            "sort": "pushed",
            "affiliation": "owner,collaborator,organization_member",
        }
        while url is not None and len(found) < MAX_REMOTE_REPOSITORIES:
            response = await self._http.get(
                self._base, url, headers=_headers(credentials), params=params
            )
            found.extend(
                repository
                for item in as_list(json_of(response))
                if (repository := parse_repository(item)) is not None
            )
            url, params = next_link(response), None
        return found[:MAX_REMOTE_REPOSITORIES]

    async def repository(self, credentials: HostCredentials, ref: RemoteRef) -> RemoteRepository:
        if ref.kind != "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        found = parse_repository(json_of(await self._get(credentials, f"/repos/{ref.full_name}")))
        if found is None:
            raise HostNotFoundError
        return found

    async def create_repository(
        self, credentials: HostCredentials, new: NewRepository
    ) -> RemoteRepository:
        if new.kind != "repository":
            raise NameTakenError
        path = f"/orgs/{new.owner}/repos" if new.owner else "/user/repos"
        response = await self._http.post(
            self._base,
            f"{self._base}{path}",
            headers=_headers(credentials),
            body={"name": new.name, "description": new.description, "private": new.private},
        )
        found = parse_repository(json_of(response))
        if found is None:
            raise HostUnavailableError
        return found

    async def readme(
        self, credentials: HostCredentials, ref: RemoteRef, branch: str | None
    ) -> bytes | None:
        del branch  # GitHub serves the default branch's README.
        if ref.kind != "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        headers = {**_headers(credentials), "Accept": "application/vnd.github.raw+json"}
        try:
            return await self._http.get_bytes(
                self._base,
                f"{self._base}/repos/{ref.full_name}/readme",
                headers=headers,
                limit=MAX_README_BYTES + 1,
            )
        except HostNotFoundError:
            return None

    async def _get(self, credentials: HostCredentials, path: str) -> httpx2.Response:
        return await self._http.get(
            self._base, f"{self._base}{path}", headers=_headers(credentials)
        )


def _headers(credentials: HostCredentials) -> dict[str, str]:
    return {
        "Authorization": f"Bearer {credentials.token}",
        "Accept": "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
    }


def parse_repository(value: object) -> RemoteRepository | None:
    body = as_object(value)
    name = full_name(body.get("full_name"))
    html_url = web_url(body.get("html_url"))
    if name is None or html_url is None:
        return None
    metrics = [
        RemoteMetric(key, found)
        for key, field in (
            ("stars", "stargazers_count"),
            ("forks", "forks_count"),
            ("open_issues", "open_issues_count"),
        )
        if (found := count(body.get(field))) is not None
    ]
    return RemoteRepository(
        host="github",
        kind="repository",
        full_name=name,
        name=text(body.get("name"), 120) or name.split("/")[1][:120],
        description=text(body.get("description"), 2000) or "",
        private=body.get("private") is True,
        html_url=html_url,
        homepage_url=web_url(body.get("homepage")),
        default_branch=text(body.get("default_branch"), 255),
        language=text(body.get("language"), 100),
        pushed_at=timestamp(body.get("pushed_at")),
        topics=tuple(
            topic for item in as_list(body.get("topics")) if (topic := text(item, 30)) is not None
        ),
        metrics=tuple(metrics),
    )
