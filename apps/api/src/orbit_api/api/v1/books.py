"""Books in a workspace. Every route authorizes the workspace through `WorkspaceDep` first."""

import uuid
from collections.abc import Generator
from contextlib import contextmanager
from typing import Annotated, Any

from fastapi import APIRouter, HTTPException, Path, Query, Response, status

from orbit_api.api.auth import WorkspaceDep
from orbit_api.api.dependencies import BookServiceDep
from orbit_api.schemas.books import (
    BookCoverParams,
    BookLookupRequest,
    BookLookupResponse,
    BookMatchesResponse,
    BookMatchResponse,
    BookResponse,
    BookSearchParams,
    BooksResponse,
    BookSuggestionResponse,
    BookSuggestionsResponse,
    CreateBookRequest,
    CreateHighlightRequest,
    HighlightListParams,
    HighlightResponse,
    HighlightsResponse,
    UpdateBookRequest,
    UpdateHighlightRequest,
)
from orbit_api.services.books.models import (
    BookNotFoundError,
    CatalogError,
    CatalogNotFoundError,
    Cover,
    DuplicateBookError,
    HighlightNotFoundError,
    InvalidBookError,
)
from orbit_api.services.books.service import LookupOffError

router = APIRouter(
    prefix="/workspaces/{workspace_id}/books",
    tags=["books"],
    responses={
        401: {"description": "Not signed in."},
        404: {
            "description": "The workspace, book, or highlight does not exist or is not accessible."
        },
    },
)

BookId = Annotated[uuid.UUID, Path(description="The book's ID.")]
HighlightId = Annotated[uuid.UUID, Path(description="The highlight's ID.")]

_IMAGE_CONTENT: dict[str, Any] = {"image/jpeg": {}, "image/png": {}}
_LOOKUP: dict[int | str, dict[str, Any]] = {
    409: {"description": "Open Library lookup is off for this workspace."},
    503: {"description": "Open Library couldn't be reached."},
}


@contextmanager
def book_errors() -> Generator[None]:
    """Map service errors to safe HTTP responses."""
    try:
        yield
    except BookNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Book not found.") from None
    except HighlightNotFoundError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Highlight not found.") from None
    except InvalidBookError as error:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, error.message) from None
    except DuplicateBookError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "This book is already on your reading list."
        ) from None
    except LookupOffError:
        raise HTTPException(
            status.HTTP_409_CONFLICT, "Book lookup is off. Turn it on in Settings → Books."
        ) from None
    except CatalogNotFoundError:
        raise HTTPException(
            status.HTTP_422_UNPROCESSABLE_CONTENT, "Open Library doesn't have that book."
        ) from None
    except CatalogError:
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE, "Open Library couldn't be reached. Try again."
        ) from None


def _image(cover: Cover, cache: str) -> Response:
    return Response(
        content=cover.data,
        media_type=cover.content_type,
        headers={
            "Cache-Control": cache,
            "X-Content-Type-Options": "nosniff",
            "Content-Security-Policy": "default-src 'none'",
        },
    )


# Lookup


@router.get("/lookup", summary="Get the book lookup setting")
async def get_lookup(workspace: WorkspaceDep, books: BookServiceDep) -> BookLookupResponse:
    return BookLookupResponse(enabled=await books.lookup(workspace.id))


@router.put("/lookup", summary="Turn book lookup on or off")
async def update_lookup(
    body: BookLookupRequest, workspace: WorkspaceDep, books: BookServiceDep
) -> BookLookupResponse:
    """With lookup on, this workspace sends search phrases, Open Library keys, and (for
    suggestions) the authors and subjects of looked-up books to Open Library. Covers are
    downloaded by the server, never by the browser."""
    return BookLookupResponse(enabled=await books.set_lookup(workspace.id, body.enabled))


@router.get("/search", summary="Find a book at Open Library", responses=_LOOKUP)
async def search_books(
    params: Annotated[BookSearchParams, Query()], workspace: WorkspaceDep, books: BookServiceDep
) -> BookMatchesResponse:
    """Only the search phrase leaves the server."""
    with book_errors():
        found = await books.search(workspace.id, params.q)
    return BookMatchesResponse(
        results=[BookMatchResponse.of(match, existing) for match, existing in found]
    )


@router.get("/suggestions", summary="Suggest books to read next", responses=_LOOKUP)
async def suggest_books(workspace: WorkspaceDep, books: BookServiceDep) -> BookSuggestionsResponse:
    """Popular books by the authors, and on the subjects, of the looked-up books this workspace
    liked, is reading, or read lately, minus books already on the list. Only those author names
    and subjects leave the server."""
    with book_errors():
        _, suggestions = await books.suggestions(workspace.id)
    return BookSuggestionsResponse(
        suggestions=[BookSuggestionResponse.of(suggestion) for suggestion in suggestions]
    )


@router.get(
    "/search/cover",
    summary="Get a search result's cover thumbnail",
    response_class=Response,
    responses={200: {"content": _IMAGE_CONTENT, "description": "The thumbnail."}, **_LOOKUP},
)
async def search_cover(
    params: Annotated[BookCoverParams, Query()], workspace: WorkspaceDep, books: BookServiceDep
) -> Response:
    """Fetched through the server, so the browser never contacts Open Library."""
    try:
        with book_errors():
            cover = await books.search_cover(workspace.id, params.id)
    except HTTPException as error:
        if error.status_code == status.HTTP_422_UNPROCESSABLE_CONTENT:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "Cover not found.") from None
        raise
    return _image(cover, "private, max-age=86400")


# Books


@router.get("/items", summary="List the reading list")
async def list_books(workspace: WorkspaceDep, books: BookServiceDep) -> BooksResponse:
    return BooksResponse(books=[BookResponse.of(book) for book in await books.books(workspace.id)])


@router.post(
    "/items",
    status_code=status.HTTP_201_CREATED,
    summary="Add a book",
    responses={
        409: {"description": "Already added, or lookup is off."},
        503: {"description": "Open Library couldn't be reached."},
    },
)
async def add_book(
    body: CreateBookRequest, workspace: WorkspaceDep, books: BookServiceDep
) -> BookResponse:
    """With `source_id`, the title, authors, details, and cover come from Open Library;
    otherwise from the request."""
    with book_errors():
        if body.source_id is not None:
            book = await books.add_from_lookup(workspace.id, body.source_id, body.to_draft())
        else:
            book = await books.add(workspace.id, body.to_draft())
    return BookResponse.of(book)


@router.get("/items/{book_id}", summary="Get a book")
async def get_book(book_id: BookId, workspace: WorkspaceDep, books: BookServiceDep) -> BookResponse:
    with book_errors():
        return BookResponse.of(await books.get(workspace.id, book_id))


@router.patch("/items/{book_id}", summary="Update a book")
async def update_book(
    book_id: BookId, body: UpdateBookRequest, workspace: WorkspaceDep, books: BookServiceDep
) -> BookResponse:
    with book_errors():
        return BookResponse.of(await books.update(workspace.id, book_id, body.to_changes()))


@router.post("/items/{book_id}/move-to-top", summary="Make a book the next to read")
async def move_to_top(
    book_id: BookId, workspace: WorkspaceDep, books: BookServiceDep
) -> BookResponse:
    with book_errors():
        return BookResponse.of(await books.move_to_top(workspace.id, book_id))


@router.get(
    "/items/{book_id}/cover",
    summary="Get a book's cover",
    response_class=Response,
    responses={
        200: {"content": _IMAGE_CONTENT, "description": "The cover."},
        204: {"description": "The book has no cover."},
    },
)
async def get_cover(book_id: BookId, workspace: WorkspaceDep, books: BookServiceDep) -> Response:
    with book_errors():
        cover = await books.cover(workspace.id, book_id)
    if cover is None:
        return Response(status_code=status.HTTP_204_NO_CONTENT)
    return _image(cover, "private, max-age=604800")


@router.delete("/items/{book_id}", status_code=status.HTTP_204_NO_CONTENT, summary="Remove a book")
async def delete_book(book_id: BookId, workspace: WorkspaceDep, books: BookServiceDep) -> Response:
    """Permanently remove a book, its highlights, and its cover."""
    with book_errors():
        await books.delete(workspace.id, book_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)


# Highlights


@router.get("/highlights", summary="List highlights")
async def list_highlights(
    params: Annotated[HighlightListParams, Query()], workspace: WorkspaceDep, books: BookServiceDep
) -> HighlightsResponse:
    with book_errors():
        found = await books.highlights(workspace.id, params.book_id)
    return HighlightsResponse(highlights=[HighlightResponse.of(item) for item in found])


@router.post(
    "/items/{book_id}/highlights", status_code=status.HTTP_201_CREATED, summary="Add a highlight"
)
async def add_highlight(
    book_id: BookId, body: CreateHighlightRequest, workspace: WorkspaceDep, books: BookServiceDep
) -> HighlightResponse:
    with book_errors():
        return HighlightResponse.of(
            await books.add_highlight(workspace.id, book_id, body.to_draft())
        )


@router.patch("/highlights/{highlight_id}", summary="Update a highlight")
async def update_highlight(
    highlight_id: HighlightId,
    body: UpdateHighlightRequest,
    workspace: WorkspaceDep,
    books: BookServiceDep,
) -> HighlightResponse:
    with book_errors():
        return HighlightResponse.of(
            await books.update_highlight(workspace.id, highlight_id, body.to_changes())
        )


@router.delete(
    "/highlights/{highlight_id}",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Delete a highlight",
)
async def delete_highlight(
    highlight_id: HighlightId, workspace: WorkspaceDep, books: BookServiceDep
) -> Response:
    with book_errors():
        await books.delete_highlight(workspace.id, highlight_id)
    return Response(status_code=status.HTTP_204_NO_CONTENT)
