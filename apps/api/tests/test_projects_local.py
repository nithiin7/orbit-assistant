"""Projects from git repositories on this computer: the allowed folders, finding repositories,
importing them, and git stats. Uses real git repositories in a temporary folder."""

import asyncio
import subprocess
from collections.abc import Iterator
from pathlib import Path
from typing import Any

import pytest
from fastapi.testclient import TestClient

from orbit_api.config import Settings
from orbit_api.main import create_app
from orbit_api.providers.git.local import LocalGit, clone
from orbit_api.services.projects.local import clean_remote
from orbit_api.services.projects.models import CloneFailedError
from tests.support import FAST_PASSWORD_HASHER, bearer, sign_up

WORKSPACES = "/api/v1/workspaces"

Headers = dict[str, str]
Json = dict[str, Any]


def git(path: Path, *args: str) -> None:
    subprocess.run(
        ["git", "-c", "user.name=Test", "-c", "user.email=test@example.com", *args],
        cwd=path,
        check=True,
        capture_output=True,
    )


def make_repo(path: Path, origin: str | None = None, files: dict[str, str] | None = None) -> Path:
    path.mkdir(parents=True)
    git(path, "init", "-q", "-b", "main")
    for name, content in (files or {"README.md": "# Hello\n"}).items():
        (path / name).write_text(content)
    git(path, "add", ".")
    git(path, "commit", "-q", "-m", "First commit")
    if origin:
        git(path, "remote", "add", "origin", origin)
    return path


@pytest.fixture
def code(tmp_path: Path) -> Path:
    folder = (tmp_path / "code").resolve()
    folder.mkdir()
    return folder


class CloningGit(LocalGit):
    """Git as usual, except clones come from local repositories named in `sources` (tests
    have no network)."""

    def __init__(self) -> None:
        self.sources: dict[str, Path] = {}
        self.cloned: list[tuple[str, Path]] = []

    async def clone(self, url: str, target: Path) -> None:
        self.cloned.append((url, target))
        if url not in self.sources:
            raise CloneFailedError
        git(self.sources[url].parent, "clone", "-q", str(self.sources[url]), str(target))


def client_for(
    settings: Settings, roots: list[Path], git_reader: LocalGit | None = None
) -> Iterator[TestClient]:
    app = create_app(
        settings.model_copy(update={"local_open_registration": True, "projects_roots": roots})
    )
    app.state.password_hasher = FAST_PASSWORD_HASHER
    if git_reader is not None:
        app.state.git = git_reader
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def cloning() -> CloningGit:
    return CloningGit()


@pytest.fixture
def client(migrated_settings: Settings, code: Path, cloning: CloningGit) -> Iterator[TestClient]:
    yield from client_for(migrated_settings, [code], cloning)


@pytest.fixture
def ada(client: TestClient) -> Headers:
    return bearer(sign_up(client, email="ada@example.com", display_name="Ada"))


@pytest.fixture
def ws(client: TestClient, ada: Headers) -> str:
    workspace: Json = client.get(WORKSPACES, headers=ada).json()["workspaces"][0]
    return f"{WORKSPACES}/{workspace['id']}/projects"


def send(
    client: TestClient, method: str, url: str, headers: Headers, body: Json | None, status: int
) -> Json:
    response = client.request(method, url, json=body, headers=headers)
    assert response.status_code == status, response.text
    result: Json = response.json()
    return result


def test_reports_the_allowed_folders(client: TestClient, ws: str, ada: Headers, code: Path) -> None:
    found = send(client, "GET", f"{ws}/local/status", ada, None, 200)

    assert found == {"enabled": True, "roots": [str(code)], "git_available": True}


def test_finds_repositories_and_skips_the_rest(
    client: TestClient, ws: str, ada: Headers, code: Path
) -> None:
    make_repo(code / "app", origin="https://ada:secret-token@github.com/ada/app.git")
    make_repo(code / "work" / "client" / "site", origin="git@bitbucket.org:team/site.git")
    make_repo(code / "app" / "packages" / "inner")  # inside another repository
    make_repo(code / "node_modules" / "dep")
    make_repo(code / ".hidden" / "secret")
    (code / "notes").mkdir()

    found = send(client, "POST", f"{ws}/local/scan", ada, {"folder": str(code)}, 200)

    assert found["repositories"] == [
        {
            "path": str(code / "app"),
            "name": "app",
            "repo_url": "https://github.com/ada/app.git",
            "project_id": None,
        },
        {
            "path": str(code / "work" / "client" / "site"),
            "name": "site",
            "repo_url": "git@bitbucket.org:team/site.git",
            "project_id": None,
        },
    ]


@pytest.mark.parametrize("folder", ["relative/path", "~"])
def test_refuses_folders_it_may_not_read(
    client: TestClient, ws: str, ada: Headers, folder: str
) -> None:
    send(client, "POST", f"{ws}/local/scan", ada, {"folder": folder}, 422)


def test_refuses_folders_outside_the_allowed_ones(
    client: TestClient, ws: str, ada: Headers, code: Path, tmp_path: Path
) -> None:
    outside = make_repo(tmp_path / "elsewhere")
    (code / "link").symlink_to(outside)

    for folder in (str(outside), str(code / "link"), str(code / "missing")):
        send(client, "POST", f"{ws}/local/scan", ada, {"folder": folder}, 422)
    body = {"folders": [str(code / "link")]}
    send(client, "POST", f"{ws}/local/import", ada, body, 422)


def test_imports_repositories_once(client: TestClient, ws: str, ada: Headers, code: Path) -> None:
    app = make_repo(code / "app", origin="https://ada:secret-token@github.com/ada/app.git")
    site = make_repo(code / "site")

    added = send(
        client, "POST", f"{ws}/local/import", ada, {"folders": [str(app), str(site)]}, 201
    )["projects"]

    assert [(p["name"], p["local_path"], p["repo_url"]) for p in added] == [
        ("app", str(app), "https://github.com/ada/app.git"),
        ("site", str(site), None),
    ]
    again = send(client, "POST", f"{ws}/local/import", ada, {"folders": [str(app)]}, 201)
    assert again["projects"] == []
    scanned = send(client, "POST", f"{ws}/local/scan", ada, {"folder": str(code)}, 200)
    assert [repo["project_id"] for repo in scanned["repositories"]] == [p["id"] for p in added]


def test_importing_a_plain_folder_adds_nothing(
    client: TestClient, ws: str, ada: Headers, code: Path
) -> None:
    app = make_repo(code / "app")
    plain = code / "plain"
    plain.mkdir()

    body = {"folders": [str(app), str(plain)]}
    send(client, "POST", f"{ws}/local/import", ada, body, 422)

    assert send(client, "GET", ws, ada, None, 200)["projects"] == []


def test_reads_git_stats(client: TestClient, ws: str, ada: Headers, code: Path) -> None:
    app = make_repo(code / "app", files={"main.py": "print(1)\n", "util.py": "", "app.ts": ""})
    (app / "scratch.txt").write_text("not committed")
    project = send(client, "POST", f"{ws}/local/import", ada, {"folders": [str(app)]}, 201)[
        "projects"
    ][0]

    stats = send(client, "GET", f"{ws}/{project['id']}/git", ada, None, 200)

    assert stats["branch"] == "main"
    assert stats["commit_count"] == 1
    assert stats["last_commit"]["subject"] == "First commit"
    assert stats["uncommitted"] == 1
    assert (stats["ahead"], stats["behind"]) == (None, None)
    assert len(stats["weekly_commits"]) == 12
    assert stats["weekly_commits"][-1] == 1
    assert stats["languages"] == [
        {"language": "Python", "files": 2},
        {"language": "TypeScript", "files": 1},
    ]
    assert stats["file_count"] == 3


def test_git_stats_need_an_allowed_repository(
    client: TestClient, ws: str, ada: Headers, tmp_path: Path, code: Path
) -> None:
    bare = send(client, "POST", ws, ada, {"name": "No folder"}, 201)
    send(client, "GET", f"{ws}/{bare['id']}/git", ada, None, 409)

    outside = make_repo(tmp_path / "elsewhere")
    elsewhere = send(client, "POST", ws, ada, {"name": "Away", "local_path": str(outside)}, 201)
    send(client, "GET", f"{ws}/{elsewhere['id']}/git", ada, None, 422)

    (code / "plain").mkdir()
    plain = send(client, "POST", ws, ada, {"name": "Plain", "local_path": str(code / "plain")}, 201)
    send(client, "GET", f"{ws}/{plain['id']}/git", ada, None, 422)


def test_another_workspace_cant_read_the_stats(
    client: TestClient, ws: str, ada: Headers, code: Path
) -> None:
    app = make_repo(code / "app")
    project = send(client, "POST", f"{ws}/local/import", ada, {"folders": [str(app)]}, 201)[
        "projects"
    ][0]
    grace = bearer(sign_up(client, email="grace@example.com", display_name="Grace"))
    theirs: Json = client.get(WORKSPACES, headers=grace).json()["workspaces"][0]

    url = f"{WORKSPACES}/{theirs['id']}/projects/{project['id']}/git"
    send(client, "GET", url, grace, None, 404)


def test_no_allowed_folders_turns_it_off(migrated_settings: Settings, code: Path) -> None:
    for client in client_for(migrated_settings, []):
        headers = bearer(sign_up(client, email="ada@example.com", display_name="Ada"))
        workspace: Json = client.get(WORKSPACES, headers=headers).json()["workspaces"][0]
        url = f"{WORKSPACES}/{workspace['id']}/projects"

        status = send(client, "GET", f"{url}/local/status", headers, None, 200)
        assert status["enabled"] is False
        send(client, "POST", f"{url}/local/scan", headers, {"folder": str(code)}, 409)


def test_cloud_mode_allows_no_folders_by_default(migrated_settings: Settings) -> None:
    local = migrated_settings.model_copy(update={"projects_roots": None})
    assert local.project_roots == [Path.home().resolve()]
    cloud = local.model_copy(update={"storage_mode": "cloud"})
    assert cloud.project_roots == []


@pytest.mark.parametrize(
    ("remote", "cleaned"),
    [
        ("https://user:token@github.com/me/app.git", "https://github.com/me/app.git"),
        ("https://github.com:8443/me/app?x=1#y", "https://github.com:8443/me/app"),
        ("git@github.com:me/app.git", "git@github.com:me/app.git"),
        ("/srv/git/app.git", None),
        ("file:///srv/git/app.git", None),
        ("ssh://git@host/app.git", None),
        ("", None),
        (None, None),
    ],
)
def test_cleans_remote_addresses(remote: str | None, cleaned: str | None) -> None:
    assert clean_remote(remote) == cleaned


def test_reads_the_readme_from_the_folder(
    client: TestClient, ws: str, ada: Headers, code: Path, tmp_path: Path
) -> None:
    app = make_repo(code / "app", files={"README.md": "# App\n\nHello.\n"})
    project = send(client, "POST", f"{ws}/local/import", ada, {"folders": [str(app)]}, 201)[
        "projects"
    ][0]

    readme = send(client, "GET", f"{ws}/{project['id']}/readme", ada, None, 200)

    assert readme == {
        "source": "folder",
        "name": "README.md",
        "content": "# App\n\nHello.\n",
        "truncated": False,
        "html_url": None,
    }


def test_a_long_readme_is_cut_at_a_line(
    client: TestClient, ws: str, ada: Headers, code: Path
) -> None:
    line = "x" * 99 + "\n"
    app = make_repo(code / "app", files={"README.md": line * 3000})
    project = send(client, "POST", ws, ada, {"name": "App", "local_path": str(app)}, 201)

    readme = send(client, "GET", f"{ws}/{project['id']}/readme", ada, None, 200)

    assert readme["truncated"] is True
    assert readme["content"].endswith("x")
    assert len(readme["content"]) <= 256 * 1024


def test_a_readme_linking_outside_the_folders_is_not_read(
    client: TestClient, ws: str, ada: Headers, code: Path, tmp_path: Path
) -> None:
    secret = tmp_path / "secret.md"
    secret.write_text("private\n")
    app = make_repo(code / "app", files={"notes.txt": "hi"})
    (app / "README.md").symlink_to(secret)
    project = send(client, "POST", ws, ada, {"name": "App", "local_path": str(app)}, 201)

    response = client.get(f"{ws}/{project['id']}/readme", headers=ada)

    assert response.status_code == 404
    assert "private" not in response.text


def test_no_readme_is_404(client: TestClient, ws: str, ada: Headers, code: Path) -> None:
    (code / "plain").mkdir()
    plain = send(client, "POST", ws, ada, {"name": "Plain", "local_path": str(code / "plain")}, 201)
    bare = send(client, "POST", ws, ada, {"name": "Bare"}, 201)

    send(client, "GET", f"{ws}/{plain['id']}/readme", ada, None, 404)
    send(client, "GET", f"{ws}/{bare['id']}/readme", ada, None, 404)


# Cloning

REMOTE = "https://github.com/ada/app.git"


def test_clones_into_a_new_folder_and_uses_it(
    client: TestClient, ws: str, ada: Headers, code: Path, tmp_path: Path, cloning: CloningGit
) -> None:
    cloning.sources[REMOTE] = make_repo(tmp_path / "source" / "app")
    project = send(client, "POST", ws, ada, {"name": "App", "repo_url": REMOTE}, 201)

    cloned = send(client, "POST", f"{ws}/{project['id']}/clone", ada, {"folder": str(code)}, 200)

    assert cloned["local_path"] == str(code / "app")
    assert (code / "app" / "README.md").read_text() == "# Hello\n"
    assert cloning.cloned == [(REMOTE, code / "app")]
    send(client, "POST", f"{ws}/{project['id']}/clone", ada, {"folder": str(code)}, 409)


def test_clone_uses_a_given_name_and_never_overwrites(
    client: TestClient, ws: str, ada: Headers, code: Path, tmp_path: Path, cloning: CloningGit
) -> None:
    cloning.sources[REMOTE] = make_repo(tmp_path / "source" / "app")
    project = send(client, "POST", ws, ada, {"name": "App", "repo_url": REMOTE}, 201)
    (code / "taken").mkdir()
    url = f"{ws}/{project['id']}/clone"

    send(client, "POST", url, ada, {"folder": str(code), "name": "taken"}, 409)
    for bad in ("..", "a/b", "../escape", ""):
        send(client, "POST", url, ada, {"folder": str(code), "name": bad}, 422)
    send(client, "POST", url, ada, {"folder": str(tmp_path), "name": "x"}, 422)  # Outside.
    assert cloning.cloned == []

    cloned = send(client, "POST", url, ada, {"folder": str(code), "name": "my-app"}, 200)
    assert cloned["local_path"] == str(code / "my-app")


def test_clone_needs_an_https_or_ssh_address(
    client: TestClient, ws: str, ada: Headers, code: Path, cloning: CloningGit
) -> None:
    bare = send(client, "POST", ws, ada, {"name": "Bare"}, 201)
    plain = send(client, "POST", ws, ada, {"name": "Http", "repo_url": "http://example.com/a"}, 201)

    send(client, "POST", f"{ws}/{bare['id']}/clone", ada, {"folder": str(code)}, 409)
    send(client, "POST", f"{ws}/{plain['id']}/clone", ada, {"folder": str(code)}, 409)
    assert cloning.cloned == []


def test_a_failed_clone_changes_nothing(
    client: TestClient, ws: str, ada: Headers, code: Path, cloning: CloningGit
) -> None:
    project = send(
        client, "POST", ws, ada, {"name": "Gone", "repo_url": "git@github.com:ada/gone.git"}, 201
    )

    response = client.post(f"{ws}/{project['id']}/clone", json={"folder": str(code)}, headers=ada)

    assert response.status_code == 422
    assert "SSH key" in response.json()["detail"]
    assert send(client, "GET", f"{ws}/{project['id']}", ada, None, 200)["local_path"] is None


def test_another_workspace_cant_clone(
    client: TestClient, ws: str, ada: Headers, code: Path, cloning: CloningGit
) -> None:
    project = send(client, "POST", ws, ada, {"name": "App", "repo_url": REMOTE}, 201)
    grace = bearer(sign_up(client, email="grace@example.com", display_name="Grace"))
    theirs: Json = client.get(WORKSPACES, headers=grace).json()["workspaces"][0]

    url = f"{WORKSPACES}/{theirs['id']}/projects/{project['id']}/clone"
    send(client, "POST", url, grace, {"folder": str(code)}, 404)
    assert cloning.cloned == []


@pytest.mark.parametrize(
    "url",
    ["file:///etc", "/tmp/somewhere", "ext::sh -c touch% /tmp/pwned", "--upload-pack=touch x"],
)
def test_real_clone_refuses_local_and_command_transports(tmp_path: Path, url: str) -> None:
    source = make_repo(tmp_path / "source")
    target = tmp_path / "target"

    with pytest.raises(CloneFailedError):
        asyncio.run(clone(url if "somewhere" not in url else str(source), target))

    assert not target.exists()
