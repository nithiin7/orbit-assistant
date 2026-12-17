"""Every code host adapter, sharing one HTTP client."""

import httpx2

from orbit_api.providers.code_hosts.bitbucket import BitbucketHost
from orbit_api.providers.code_hosts.github import GitHubHost
from orbit_api.providers.code_hosts.http import HostHttp
from orbit_api.providers.code_hosts.huggingface import HuggingFaceHost
from orbit_api.services.projects.models import CodeHost
from orbit_api.services.projects.remote import CodeHostClient


class HttpCodeHosts:
    def __init__(self, transport: httpx2.AsyncBaseTransport | None = None) -> None:
        self._http = HostHttp(transport)
        self._hosts: dict[CodeHost, CodeHostClient] = {
            "github": GitHubHost(self._http),
            "bitbucket": BitbucketHost(self._http),
            "huggingface": HuggingFaceHost(self._http),
        }

    def client(self, host: CodeHost) -> CodeHostClient:
        return self._hosts[host]

    async def aclose(self) -> None:
        await self._http.aclose()
