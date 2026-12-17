"""Hugging Face models, datasets, and Spaces through the Hub API, with a read access token.
The account's own repositories and those of its organizations are listed."""

from datetime import UTC, datetime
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
    owner,
    timestamp,
)
from orbit_api.services.projects.models import (
    MAX_README_BYTES,
    MAX_REMOTE_REPOSITORIES,
    HostCredentials,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
    NewRepository,
    RemoteKind,
    RemoteMetric,
    RemoteRef,
    RemoteRepository,
)

HUB_URL: Final = "https://huggingface.co"
_NEVER: Final = datetime.min.replace(tzinfo=UTC)
# The organizations whose repositories a listing includes.
MAX_ORGANIZATIONS: Final = 10
_PATHS: Final[dict[RemoteKind, str]] = {"model": "models", "dataset": "datasets", "space": "spaces"}
_PAGES: Final[dict[RemoteKind, str]] = {"model": "", "dataset": "datasets/", "space": "spaces/"}
_EXPAND: Final[dict[RemoteKind, list[str]]] = {
    "model": ["private", "likes", "downloads", "lastModified"],
    "dataset": ["private", "likes", "downloads", "lastModified"],
    "space": ["private", "likes", "lastModified"],
}


class HuggingFaceHost:
    def __init__(self, http: HostHttp, hub_url: str = HUB_URL) -> None:
        self._http = http
        self._base = hub_url.rstrip("/")

    async def account_name(self, credentials: HostCredentials) -> str:
        name, _ = await self._whoami(credentials)
        return name

    async def repositories(self, credentials: HostCredentials) -> list[RemoteRepository]:
        name, organizations = await self._whoami(credentials)
        found: list[RemoteRepository] = []
        for author in (name, *organizations[:MAX_ORGANIZATIONS]):
            for kind, path in _PATHS.items():
                url: str | None = f"{self._base}/api/{path}"
                params: dict[str, str | list[str]] | None = {
                    "author": author,
                    "limit": "100",
                    "expand": _EXPAND[kind],
                }
                while url is not None and len(found) < MAX_REMOTE_REPOSITORIES:
                    response = await self._get(credentials, url, params)
                    found.extend(
                        repository
                        for item in as_list(json_of(response))
                        if (repository := self._parse(kind, item)) is not None
                    )
                    url, params = next_link(response), None
        found.sort(key=lambda repository: repository.pushed_at or _NEVER, reverse=True)
        return found[:MAX_REMOTE_REPOSITORIES]

    async def repository(self, credentials: HostCredentials, ref: RemoteRef) -> RemoteRepository:
        if ref.kind == "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        url = f"{self._base}/api/{_PATHS[ref.kind]}/{ref.full_name}"
        found = self._parse(ref.kind, json_of(await self._get(credentials, url)))
        if found is None:
            raise HostNotFoundError
        return found

    async def create_repository(
        self, credentials: HostCredentials, new: NewRepository
    ) -> RemoteRepository:
        if new.kind == "repository":
            raise NameTakenError
        body: dict[str, object] = {"type": new.kind, "name": new.name, "private": new.private}
        if new.owner:
            body["organization"] = new.owner
        if new.kind == "space":
            body["sdk"] = new.sdk or "static"
        await self._http.post(
            self._base,
            f"{self._base}/api/repos/create",
            headers={"Authorization": f"Bearer {credentials.token}"},
            body=body,
        )
        owner = new.owner or (await self._whoami(credentials))[0]
        return await self.repository(credentials, RemoteRef(new.kind, f"{owner}/{new.name}"))

    async def readme(
        self, credentials: HostCredentials, ref: RemoteRef, branch: str | None
    ) -> bytes | None:
        del branch  # Hugging Face repositories use `main`.
        if ref.kind == "repository" or full_name(ref.full_name) is None:
            raise HostNotFoundError
        try:
            data = await self._http.get_bytes(
                self._base,
                f"{self._base}/{_PAGES[ref.kind]}{ref.full_name}/resolve/main/README.md",
                headers={"Authorization": f"Bearer {credentials.token}"},
                limit=MAX_README_BYTES + 1,
            )
        except HostNotFoundError:
            return None
        return without_front_matter(data)

    async def _whoami(self, credentials: HostCredentials) -> tuple[str, list[str]]:
        body = as_object(json_of(await self._get(credentials, f"{self._base}/api/whoami-v2")))
        name = owner(body.get("name"))
        if name is None:
            raise HostUnavailableError
        organizations = [
            organization
            for item in as_list(body.get("orgs"))
            if (organization := owner(as_object(item).get("name"))) is not None
        ]
        return name, organizations

    async def _get(
        self,
        credentials: HostCredentials,
        url: str,
        params: dict[str, str | list[str]] | None = None,
    ) -> httpx2.Response:
        return await self._http.get(
            self._base,
            url,
            headers={"Authorization": f"Bearer {credentials.token}"},
            params=params,
        )

    def _parse(self, kind: RemoteKind, value: object) -> RemoteRepository | None:
        body = as_object(value)
        name = full_name(body.get("id"))
        if name is None:
            return None
        metrics = [
            RemoteMetric(key, found)
            for key in ("likes", "downloads")
            if (found := count(body.get(key))) is not None
        ]
        return RemoteRepository(
            host="huggingface",
            kind=kind,
            full_name=name,
            name=name.split("/")[1][:120],
            description="",
            private=body.get("private") is True,
            html_url=f"{HUB_URL}/{_PAGES[kind]}{name}",
            homepage_url=None,
            default_branch="main",
            language=None,
            pushed_at=timestamp(body.get("lastModified")),
            metrics=tuple(metrics),
        )


def without_front_matter(data: bytes) -> bytes:
    """A model card without the YAML block of metadata at its top."""
    if not data.startswith(b"---\n"):
        return data
    end = data.find(b"\n---\n", 4)
    return data if end == -1 else data[end + 5 :].lstrip(b"\n")
