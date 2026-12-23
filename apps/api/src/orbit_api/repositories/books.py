"""Books, their highlights, and the workspace's lookup setting. Every query is filtered by
workspace, so callers cannot reach other workspaces' rows."""

import uuid
from typing import Any, cast

from sqlalchemy import delete, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from orbit_api.db.models import BookHighlightModel, BookModel, BookSettingsModel
from orbit_api.repositories.transaction import flush
from orbit_api.services.books.models import (
    Book,
    BookFormat,
    BookNotFoundError,
    BookStatus,
    Highlight,
    HighlightNotFoundError,
    Progress,
)


def _to_book(model: BookModel) -> Book:
    progress = None
    if model.current_page is not None:
        progress = Progress(page=model.current_page)
    elif model.progress_percent is not None:
        progress = Progress(percent=model.progress_percent)
    return Book(
        id=model.id,
        workspace_id=model.workspace_id,
        title=model.title,
        authors=tuple(str(author) for author in model.authors),
        published_year=model.published_year,
        page_count=model.page_count,
        # The table's CHECK constraints limit `format` and `status` to these values.
        format=cast(BookFormat, model.format),
        description=model.description,
        subjects=tuple(str(subject) for subject in model.subjects),
        status=cast(BookStatus, model.status),
        progress=progress,
        rating=model.rating,
        notes=model.notes,
        recommended_by=model.recommended_by,
        source_id=model.source_id,
        cover_blob_id=model.cover_blob_id,
        position=model.position,
        started_at=model.started_at,
        finished_at=model.finished_at,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


def _fields(book: Book) -> dict[str, Any]:
    """The columns a book's fields set, apart from its identity."""
    return {
        "title": book.title,
        "authors": list(book.authors),
        "published_year": book.published_year,
        "page_count": book.page_count,
        "format": book.format,
        "description": book.description,
        "subjects": list(book.subjects),
        "status": book.status,
        "current_page": book.progress.page if book.progress else None,
        "progress_percent": book.progress.percent if book.progress else None,
        "rating": book.rating,
        "notes": book.notes,
        "recommended_by": book.recommended_by,
        "source_id": book.source_id,
        "cover_blob_id": book.cover_blob_id,
        "position": book.position,
        "started_at": book.started_at,
        "finished_at": book.finished_at,
        "updated_at": book.updated_at,
    }


class SqlBookRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, book: Book) -> None:
        self._session.add(
            BookModel(
                id=book.id,
                workspace_id=book.workspace_id,
                created_at=book.created_at,
                **_fields(book),
            )
        )
        await flush(self._session)

    async def get(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book | None:
        model = await self._get_model(workspace_id, book_id)
        return _to_book(model) if model else None

    async def all(self, workspace_id: uuid.UUID) -> list[Book]:
        models = await self._session.scalars(
            select(BookModel)
            .where(BookModel.workspace_id == workspace_id)
            .order_by(BookModel.position, BookModel.created_at, BookModel.id)
        )
        return [_to_book(model) for model in models]

    async def find_source(self, workspace_id: uuid.UUID, source_id: str) -> uuid.UUID | None:
        return await self._session.scalar(
            select(BookModel.id).where(
                BookModel.workspace_id == workspace_id, BookModel.source_id == source_id
            )
        )

    async def source_ids(self, workspace_id: uuid.UUID) -> dict[str, uuid.UUID]:
        rows = await self._session.execute(
            select(BookModel.source_id, BookModel.id).where(
                BookModel.workspace_id == workspace_id, BookModel.source_id.is_not(None)
            )
        )
        return {source_id: book_id for source_id, book_id in rows if source_id is not None}

    async def position_bounds(self, workspace_id: uuid.UUID) -> tuple[int, int] | None:
        row = (
            await self._session.execute(
                select(func.min(BookModel.position), func.max(BookModel.position)).where(
                    BookModel.workspace_id == workspace_id
                )
            )
        ).one()
        lowest, highest = cast(tuple[int | None, int | None], tuple(row))
        if lowest is None or highest is None:
            return None
        return lowest, highest

    async def save(self, book: Book) -> None:
        model = await self._get_model(book.workspace_id, book.id)
        if model is None:
            raise BookNotFoundError
        for name, value in _fields(book).items():
            setattr(model, name, value)
        await flush(self._session)

    async def delete(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> Book | None:
        model = await self._get_model(workspace_id, book_id)
        if model is None:
            return None
        book = _to_book(model)
        # Highlights go too: explicitly, since SQLite may run without foreign keys enforced.
        await self._session.execute(
            delete(BookHighlightModel).where(
                BookHighlightModel.book_id == book_id,
                BookHighlightModel.workspace_id == workspace_id,
            )
        )
        await self._session.execute(
            delete(BookModel).where(BookModel.id == book_id, BookModel.workspace_id == workspace_id)
        )
        return book

    async def _get_model(self, workspace_id: uuid.UUID, book_id: uuid.UUID) -> BookModel | None:
        return await self._session.scalar(
            select(BookModel).where(BookModel.id == book_id, BookModel.workspace_id == workspace_id)
        )


def _to_highlight(model: BookHighlightModel) -> Highlight:
    return Highlight(
        id=model.id,
        workspace_id=model.workspace_id,
        book_id=model.book_id,
        text=model.text,
        page=model.page,
        note=model.note,
        created_at=model.created_at,
        updated_at=model.updated_at,
    )


class SqlHighlightRepository:
    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def add(self, highlight: Highlight) -> None:
        self._session.add(
            BookHighlightModel(
                id=highlight.id,
                workspace_id=highlight.workspace_id,
                book_id=highlight.book_id,
                text=highlight.text,
                page=highlight.page,
                note=highlight.note,
                created_at=highlight.created_at,
                updated_at=highlight.updated_at,
            )
        )
        await flush(self._session)

    async def get(self, workspace_id: uuid.UUID, highlight_id: uuid.UUID) -> Highlight | None:
        model = await self._get_model(workspace_id, highlight_id)
        return _to_highlight(model) if model else None

    async def all(
        self, workspace_id: uuid.UUID, book_id: uuid.UUID | None = None
    ) -> list[Highlight]:
        statement = select(BookHighlightModel).where(
            BookHighlightModel.workspace_id == workspace_id
        )
        if book_id is not None:
            statement = statement.where(BookHighlightModel.book_id == book_id)
        models = await self._session.scalars(
            statement.order_by(BookHighlightModel.created_at.desc(), BookHighlightModel.id)
        )
        return [_to_highlight(model) for model in models]

    async def save(self, highlight: Highlight) -> None:
        model = await self._get_model(highlight.workspace_id, highlight.id)
        if model is None:
            raise HighlightNotFoundError
        model.text = highlight.text
        model.page = highlight.page
        model.note = highlight.note
        model.updated_at = highlight.updated_at
        await flush(self._session)

    async def delete(self, workspace_id: uuid.UUID, highlight_id: uuid.UUID) -> bool:
        result = await self._session.execute(
            delete(BookHighlightModel).where(
                BookHighlightModel.id == highlight_id,
                BookHighlightModel.workspace_id == workspace_id,
            )
        )
        return bool(getattr(result, "rowcount", 0))

    async def _get_model(
        self, workspace_id: uuid.UUID, highlight_id: uuid.UUID
    ) -> BookHighlightModel | None:
        return await self._session.scalar(
            select(BookHighlightModel).where(
                BookHighlightModel.id == highlight_id,
                BookHighlightModel.workspace_id == workspace_id,
            )
        )


class SqlBookSettings:
    """A workspace's Books settings; no row means lookup is off."""

    def __init__(self, session: AsyncSession) -> None:
        self._session = session

    async def enabled(self, workspace_id: uuid.UUID) -> bool:
        model = await self._session.get(BookSettingsModel, workspace_id)
        return model is not None and model.lookup_enabled

    async def set_enabled(self, workspace_id: uuid.UUID, enabled: bool) -> None:
        model = await self._session.get(BookSettingsModel, workspace_id)
        if model is None:
            self._session.add(BookSettingsModel(workspace_id=workspace_id, lookup_enabled=enabled))
        else:
            model.lookup_enabled = enabled
        await flush(self._session)
