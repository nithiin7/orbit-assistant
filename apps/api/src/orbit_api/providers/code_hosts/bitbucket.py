"""Bitbucket Cloud repositories through the 2.0 API, with an Atlassian API token (read scopes
for account, repositories, and pull requests) and the account email it belongs to."""

import base64
import re
from dataclasses import replace
from typing import Final
from urllib.parse import quote

import httpx2

from orbit_api.providers.code_hosts.http import (
    HostHttp,
    as_list,
    as_object,
    count,
    full_name,
    json_of,
    text,
    timestamp,
    web_url,
)
from orbit_api.services.projects.models import (
    MAX_README_BYTES,
    MAX_REMOTE_REPOSITORIES,
    HostAuthError,
    HostCredentials,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
    NewRepository,
    OwnerRequiredError,
    RemoteMetric,
    RemoteRef,
    RemoteRepository,
    UsernameRequiredError,
)

API_URL: Final = "https://api.bitbucket.org/2.0"
# A branch name safe to put in a path once quoted; no `..` parts.
_BRANCH: Final = re.compile(r"^(?!.*\.\.)[A-Za-z0-9._/-]{1,255}$")


class BitbucketHost:
    def __init__(self, http: HostHttp, api_url: str = API_URL) -> None:
        self._http = http
        self._base = api_url.rstrip("/")

    async def account_name(self, credentials: HostCredentials) -> str:
        body = as_object(json_of(await self._get(credentials, f"{self._base}/user")))
        return text(body.get("display_name"), 200) or text(body.get("nickname"), 200) or "Bitbucket"

    async def repositories(self, credentials: HostCredentials) -> list[RemoteRepository]:
        found: list[RemoteRepository] = []
        url: str | None = f"{self._base}/repositories"
        params: dict[str, str | list[str]] | None = {
            "role": "member",
            "pagelen": "100",
            "sort": "-updated_on",
        }
        while url is not None and len(found) < MAX_REMOTE_REPOSITORIES:
            body = as_object(json_of(await self._get(credentials, url, params)))
            found.extend(
                repository
                for item in as_list(body.get("values"))
                if (repository := parse_repository(item)) is not None
            )
            next_url = body.get("next")
            url, params = (next_url if isinstance(next_url, str) else None), None
        return found[:MAX_REMOTE_REPOSITORIES]

    async def repository(self, credentials: HostCredentials, ref: RemoteRef) -> RemoteRepository:
        if ref.kind != "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        url = f"{self._base}/repositories/{ref.full_name}"
        found = parse_repository(json_of(await self._get(credentials, url)))
        if found is None:
            raise HostNotFoundError
        try:
            pulls = as_object(
                json_of(
                    await self._get(
                        credentials, f"{url}/pullrequests", {"state": "OPEN", "pagelen": "1"}
                    )
                )
            )
        except (HostAuthError, HostNotFoundError, HostUnavailableError):
            # The token may lack the pull request scope; the repository is still worth showing.
            return found
        open_pulls = count(pulls.get("size"))
        if open_pulls is None:
            return found
        return replace(found, metrics=(RemoteMetric("open_pull_requests", open_pulls),))

    async def create_repository(
        self, credentials: HostCredentials, new: NewRepository
    ) -> RemoteRepository:
        if new.kind != "repository":
            raise NameTakenError
        if not new.owner:
            raise OwnerRequiredError
        response = await self._http.post(
            self._base,
            f"{self._base}/repositories/{new.owner}/{new.name.lower()}",
            headers=_headers(credentials),
            body={"scm": "git", "is_private": new.private, "description": new.description},
        )
        found = parse_repository(json_of(response))
        if found is None:
            raise HostUnavailableError
        return found

    async def readme(
        self, credentials: HostCredentials, ref: RemoteRef, branch: str | None
    ) -> bytes | None:
        if ref.kind != "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        if branch is None or not _BRANCH.match(branch):
            return None
        try:
            return await self._http.get_bytes(
                self._base,
                f"{self._base}/repositories/{ref.full_name}/src/{quote(branch, safe='')}/README.md",
                headers=_headers(credentials),
                limit=MAX_README_BYTES + 1,
            )
        except HostNotFoundError:
            return None

    async def _get(
        self,
        credentials: HostCredentials,
        url: str,
        params: dict[str, str | list[str]] | None = None,
    ) -> httpx2.Response:
        return await self._http.get(self._base, url, headers=_headers(credentials), params=params)


def _headers(credentials: HostCredentials) -> dict[str, str]:
    if not credentials.username:
        raise UsernameRequiredError
    pair = f"{credentials.username}:{credentials.token}".encode()
    return {
        "Authorization": f"Basic {base64.b64encode(pair).decode()}",
        "Accept": "application/json",
    }


def parse_repository(value: object) -> RemoteRepository | None:
    body = as_object(value)
    name = full_name(body.get("full_name"))
    html_url = web_url(as_object(as_object(body.get("links")).get("html")).get("href"))
    if name is None or html_url is None:
        return None
    return RemoteRepository(
        host="bitbucket",
        kind="repository",
        full_name=name,
        name=text(body.get("name"), 120) or name.split("/")[1][:120],
        description=text(body.get("description"), 2000) or "",
        private=body.get("is_private") is True,
        html_url=html_url,
        homepage_url=web_url(body.get("website")),
        default_branch=text(as_object(body.get("mainbranch")).get("name"), 255),
        language=text(body.get("language"), 100),
        pushed_at=timestamp(body.get("updated_on")),
    )
