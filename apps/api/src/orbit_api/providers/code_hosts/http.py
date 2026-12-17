"""HTTP plumbing shared by the code host adapters: one client, error mapping, pagination, and
lenient readers for the hosts' JSON.

Requests go only to the host's own API address. A token is never sent anywhere else: redirects
and "next page" addresses are followed only when they stay on that address. Errors never carry
tokens or response bodies.
"""

import re
from collections.abc import Mapping
from datetime import datetime
from typing import Final, cast

import httpx2

from orbit_api.services.projects.models import (
    FULL_NAME,
    HostAuthError,
    HostNotFoundError,
    HostUnavailableError,
    NameTakenError,
)

type Json = dict[str, object]

TIMEOUT: Final = httpx2.Timeout(20.0, connect=5.0)
USER_AGENT: Final = "Orbit (self-hosted personal assistant)"
MAX_REDIRECTS: Final = 2
OWNER: Final = re.compile(r"^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$")
_NEXT_LINK: Final = re.compile(r'<([^>]+)>\s*;\s*rel="?next"?')


class HostHttp:
    """One HTTP client for every code host. Close it on shutdown."""

    def __init__(self, transport: httpx2.AsyncBaseTransport | None = None) -> None:
        self._client = httpx2.AsyncClient(
            timeout=TIMEOUT,
            transport=transport,
            follow_redirects=False,
            headers={"User-Agent": USER_AGENT},
        )

    async def get(
        self,
        base: str,
        url: str,
        *,
        headers: Mapping[str, str],
        params: Mapping[str, str | list[str]] | None = None,
    ) -> httpx2.Response:
        """GET `url`, which must start with `base`; return a 200 response or raise."""
        for _ in range(MAX_REDIRECTS + 1):
            if not url.startswith(base + "/"):
                # Never send the token to another address.
                raise HostUnavailableError
            try:
                response = await self._client.get(url, headers=headers, params=params)
            except httpx2.HTTPError:
                raise HostUnavailableError from None
            if response.status_code in (301, 302, 307, 308):
                # A renamed repository; the parameters are part of the new address.
                url, params = response.headers.get("location", ""), None
                continue
            _raise_for(response)
            return response
        raise HostUnavailableError

    async def get_bytes(
        self, base: str, url: str, *, headers: Mapping[str, str], limit: int
    ) -> bytes:
        """GET a file under `base`, reading at most `limit` bytes of it; raise like `get`.
        The rest of a longer file is never downloaded."""
        for _ in range(MAX_REDIRECTS + 1):
            if not url.startswith(base + "/"):
                raise HostUnavailableError
            try:
                async with self._client.stream("GET", url, headers=headers) as response:
                    if response.status_code in (301, 302, 307, 308):
                        url = response.headers.get("location", "")
                        continue
                    _raise_for(response)
                    data = bytearray()
                    async for chunk in response.aiter_bytes():
                        data.extend(chunk)
                        if len(data) >= limit:
                            break
                    return bytes(data[:limit])
            except httpx2.HTTPError:
                raise HostUnavailableError from None
        raise HostUnavailableError

    async def post(
        self, base: str, url: str, *, headers: Mapping[str, str], body: Json
    ) -> httpx2.Response:
        """POST JSON to `url` under `base`, never following redirects; return a 200 or 201
        response. 400, 409, and 422 (a taken or refused name) raise `NameTakenError`."""
        if not url.startswith(base + "/"):
            raise HostUnavailableError
        try:
            response = await self._client.post(url, headers=headers, json=body)
        except httpx2.HTTPError:
            raise HostUnavailableError from None
        if response.status_code == 201:
            return response
        if response.status_code in (400, 409, 422):
            raise NameTakenError
        _raise_for(response)
        return response

    async def aclose(self) -> None:
        await self._client.aclose()


def _raise_for(response: httpx2.Response) -> None:
    code = response.status_code
    if code == 200:
        return
    if code == 429 or (code == 403 and response.headers.get("x-ratelimit-remaining") == "0"):
        raise HostUnavailableError
    if code in (401, 403):
        raise HostAuthError
    if code in (404, 410):
        raise HostNotFoundError
    raise HostUnavailableError


def json_of(response: httpx2.Response) -> object:
    try:
        return response.json()
    except ValueError:
        raise HostUnavailableError from None


def next_link(response: httpx2.Response) -> str | None:
    """The `rel="next"` address in a `Link` header, if any."""
    match = _NEXT_LINK.search(response.headers.get("link", ""))
    return match.group(1) if match else None


def as_object(value: object) -> Json:
    return cast(Json, value) if isinstance(value, dict) else {}


def as_list(value: object) -> list[object]:
    return cast(list[object], value) if isinstance(value, list) else []


def text(value: object, limit: int) -> str | None:
    return value.strip()[:limit] or None if isinstance(value, str) else None


def count(value: object) -> int | None:
    return value if isinstance(value, int) and not isinstance(value, bool) and value >= 0 else None


def timestamp(value: object) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError:
        return None
    return parsed if parsed.tzinfo is not None else None


def web_url(value: object) -> str | None:
    """An http(s) address, or `None`."""
    found = text(value, 2048)
    return found if found and re.match(r"^https?://[^\s]+$", found) else None


def full_name(value: object) -> str | None:
    found = text(value, 301)
    return found if found and FULL_NAME.match(found) else None


def owner(value: object) -> str | None:
    """An account or organization name."""
    found = text(value, 101)
    return found if found and OWNER.match(found) else None
