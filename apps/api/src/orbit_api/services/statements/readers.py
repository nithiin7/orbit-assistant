"""Turning a statement file into rows of text cells: CSV or delimited text, Excel, or PDF.

The file's type comes from its contents, never its name. Files stay in memory and are never
stored, and a PDF's password is used only to open it here.

A PDF has no table, only characters placed on a page. Characters are grouped into lines by their
height on the page and into cells by the gaps between them; each cell then goes under the header
it sits beneath, judged by its real position rather than by counting characters.
"""

import csv
import io
import re
from collections.abc import Iterator
from dataclasses import dataclass
from datetime import date, datetime
from decimal import Decimal
from typing import Any, Final, Literal, cast
from zipfile import BadZipFile

import openpyxl
import xlrd
from openpyxl.utils.exceptions import InvalidFileException
from pdfminer.high_level import extract_pages
from pdfminer.layout import LTChar, LTContainer, LTItem, LTPage
from pdfminer.pdfdocument import PDFPasswordIncorrect
from pdfminer.psexceptions import PSException
from xlrd.biffh import XLRDError

from orbit_api.services.statements.columns import classify, match_columns

MAX_STATEMENT_BYTES: Final = 5 * 1024 * 1024
MAX_PDF_PAGES: Final = 100
MAX_TABLE_ROWS: Final = 20_000

StatementSource = Literal["text", "excel", "pdf"]

_DELIMITERS: Final = (",", "\t", ";", "|")
_NUMBER: Final = re.compile(
    r"^[-(]?(?:₹|rs\.?|inr)?\s*\d[\d,]*(?:\.\d+)?\)?(?:\s*(?:cr|dr))?$", re.IGNORECASE
)
# Lines that end a page's transactions and aren't part of any row.
_PAGE_FURNITURE: Final = re.compile(
    r"^\s*(page\s*\d+|page\s+no|total\b|grand total|legends?\b|this is (a )?(computer|system)"
    r"|\*+\s*end of|statement summary)",
    re.IGNORECASE,
)
# Gaps, as a share of the font size: wider than a word space splits words, and wider than
# about a character splits cells.
_WORD_GAP: Final = 0.2
_CELL_GAP: Final = 1.0
# Some banks stack a header's words over lines ("Withdrawal" above "Amount (INR)").
_HEADER_LINES: Final = 3
# A description-only line further below the row above it than this many font sizes isn't part
# of that row: it's a footer or closing text.
_CONTINUATION_GAP: Final = 2.0


class StatementUnreadableError(Exception):
    """The file isn't a statement Orbit can read. `message` is safe to show."""

    def __init__(self, message: str) -> None:
        super().__init__(message)
        self.message = message


class StatementPasswordRequiredError(Exception):
    """The PDF is locked and no password was given."""


class StatementPasswordWrongError(Exception):
    """The password given doesn't open the PDF."""


@dataclass(frozen=True, slots=True)
class StatementTable:
    source: StatementSource
    rows: list[list[str]]


def read_statement(data: bytes, password: str | None = None) -> StatementTable:
    if b"%PDF-" in data[:1024]:
        return StatementTable("pdf", _read_pdf(data, password))
    if data.startswith(b"PK\x03\x04"):
        return StatementTable("excel", _read_xlsx(data))
    if data.startswith(b"\xd0\xcf\x11\xe0"):
        return StatementTable("excel", _read_xls(data))
    return StatementTable("text", _read_text(data))


def _limited(rows: list[list[str]]) -> list[list[str]]:
    if len(rows) > MAX_TABLE_ROWS:
        raise StatementUnreadableError("This statement is too long. Import a shorter period.")
    if not rows:
        raise StatementUnreadableError("This file has no transactions to read.")
    return rows


# Text


def _read_text(data: bytes) -> list[list[str]]:
    if b"\x00" in data[:4096]:
        raise StatementUnreadableError("Orbit can read PDF, Excel, and CSV statements.")
    try:
        text = data.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = data.decode("cp1252", errors="replace")
    lines = [line for line in text.splitlines() if line.strip()]
    delimiter = max(_DELIMITERS, key=lambda mark: sum(line.count(mark) for line in lines[:50]))
    try:
        rows = [[cell.strip() for cell in row] for row in csv.reader(lines, delimiter=delimiter)]
    except csv.Error:
        raise StatementUnreadableError("Orbit couldn't read this file.") from None
    return _limited([row for row in rows if any(row)])


# Excel


def _excel_cell(value: object) -> str:
    match value:
        case None | bool():
            return ""
        case datetime():
            return value.date().isoformat()
        case date():
            return value.isoformat()
        case float() | int() | Decimal():
            return format(Decimal(str(value)), "f")
        case _:
            return str(value).strip()


def _read_xlsx(data: bytes) -> list[list[str]]:
    try:
        book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    except (InvalidFileException, BadZipFile, KeyError, OSError, ValueError):
        raise StatementUnreadableError("Orbit couldn't read this Excel file.") from None
    try:
        rows: list[list[str]] = []
        for values in cast(Any, book.worksheets[0]).iter_rows(values_only=True):
            cells = [_excel_cell(value) for value in cast(tuple[object, ...], values)]
            if any(cells):
                rows.append(cells)
            if len(rows) > MAX_TABLE_ROWS:
                break
    finally:
        book.close()
    return _limited(rows)


def _read_xls(data: bytes) -> list[list[str]]:
    try:
        book: Any = xlrd.open_workbook(file_contents=data)  # pyright: ignore[reportUnknownMemberType]
    except XLRDError as error:
        if "encrypted" in str(error).lower():
            raise StatementUnreadableError(
                "This Excel file is password-protected. Remove the password in Excel, or import "
                "the PDF statement instead."
            ) from None
        raise StatementUnreadableError("Orbit couldn't read this Excel file.") from None
    sheet: Any = book.sheet_by_index(0)
    rows: list[list[str]] = []
    for index in range(min(sheet.nrows, MAX_TABLE_ROWS + 1)):
        cells = [_xls_cell(book, cell) for cell in sheet.row(index)]
        if any(cells):
            rows.append(cells)
    return _limited(rows)


def _xls_cell(book: Any, cell: Any) -> str:
    if cell.ctype == xlrd.XL_CELL_DATE:
        when: datetime = xlrd.xldate_as_datetime(cell.value, book.datemode)  # pyright: ignore[reportUnknownMemberType]
        return when.date().isoformat()
    return "" if cell.ctype == xlrd.XL_CELL_ERROR else _excel_cell(cell.value)


# PDF


@dataclass(frozen=True, slots=True)
class _Cell:
    """Text and its horizontal extent on the page, in points."""

    start: float
    end: float
    text: str

    @property
    def is_number(self) -> bool:
        return _NUMBER.match(self.text) is not None


@dataclass(frozen=True, slots=True)
class _Line:
    """One line of text: its height on the page (larger is higher), font size, and cells."""

    y: float
    size: float
    cells: list[_Cell]


def _pages(data: bytes, password: str | None) -> list[LTPage]:
    def load(secret: str) -> list[LTPage]:
        return list(extract_pages(io.BytesIO(data), password=secret, maxpages=MAX_PDF_PAGES + 1))

    try:
        try:
            # A PDF locked only against editing opens without a password.
            return load("")
        except PDFPasswordIncorrect:
            if not password:
                raise StatementPasswordRequiredError from None
        try:
            return load(password)
        except PDFPasswordIncorrect:
            raise StatementPasswordWrongError from None
    except (PSException, ValueError, KeyError, TypeError, IndexError, AttributeError, OSError):
        raise StatementUnreadableError("Orbit couldn't read this PDF.") from None


def _read_pdf(data: bytes, password: str | None) -> list[list[str]]:
    pages = _pages(data, password)
    if len(pages) > MAX_PDF_PAGES:
        raise StatementUnreadableError("This statement is too long. Import a shorter period.")
    lines_by_page = [_lines(page) for page in pages]
    if not any(lines_by_page):
        raise StatementUnreadableError(
            "This PDF is a scanned image, so Orbit can't read its text. Download the statement "
            "from your bank's website instead."
        )
    return _limited(_pdf_rows(lines_by_page))


def _chars(item: LTItem) -> Iterator[LTChar]:
    if isinstance(item, LTChar):
        yield item
    elif isinstance(item, LTContainer):
        for child in cast(LTContainer[LTItem], item):
            yield from _chars(child)


def _lines(page: LTPage) -> list[_Line]:
    """The page's lines from top to bottom, each split into cells."""
    chars = sorted(
        (char for char in _chars(page) if char.get_text().strip()),
        key=lambda char: (-round(char.y0), char.x0),
    )
    rows: list[list[LTChar]] = []
    for char in chars:
        if rows and abs(rows[-1][0].y0 - char.y0) <= max(char.size, 1) * 0.3:
            rows[-1].append(char)
        else:
            rows.append([char])
    return [
        _Line(
            row[0].y0,
            max(max(char.size, 1) for char in row),
            _split(sorted(row, key=lambda char: char.x0)),
        )
        for row in rows
    ]


def _split(row: list[LTChar]) -> list[_Cell]:
    cells: list[_Cell] = []
    text = row[0].get_text()
    start, end = row[0].x0, row[0].x1
    for char in row[1:]:
        gap = char.x0 - end
        size = max(char.size, 1)
        if gap > size * _CELL_GAP:
            cells.append(_Cell(start, end, text))
            text, start = char.get_text(), char.x0
        else:
            text += (" " if gap > size * _WORD_GAP else "") + char.get_text()
        end = max(end, char.x1)
    cells.append(_Cell(start, end, text))
    return cells


def _is_header(cells: list[_Cell]) -> bool:
    return match_columns([cell.text for cell in cells]) is not None


def _overlap(column: _Cell, cell: _Cell) -> float:
    return min(column.end, cell.end) - max(column.start, cell.start)


def _column_of(cell: _Cell, header: list[_Cell]) -> int:
    """The header cell this cell sits under. Amounts are usually right-aligned, so a number goes
    under the amount column whose right edge is nearest, unless it sits only under another
    column (a serial number)."""

    def overlap(index: int) -> float:
        return _overlap(header[index], cell)

    if cell.is_number:
        numeric = [
            index
            for index, column in enumerate(header)
            if (kind := classify(column.text)) is not None
            and kind[0] in ("withdrawal", "deposit", "amount", "balance")
        ]
        under = [index for index in range(len(header)) if overlap(index) > 0]
        if numeric and not (under and all(index not in numeric for index in under)):
            return min(numeric, key=lambda index: abs(header[index].end - cell.end))

    def distance(index: int) -> float:
        column = header[index]
        return abs((column.start + column.end) - (cell.start + cell.end))

    best = max(range(len(header)), key=overlap)
    return best if overlap(best) > 0 else min(range(len(header)), key=distance)


def _stack(columns: list[_Cell], cells: list[_Cell]) -> list[_Cell]:
    """Columns with a lower line's cells added: a cell joins the column above it that it
    overlaps, or starts a column of its own."""
    stacked = list(columns)
    for cell in cells:
        above = next(
            (
                index
                for index, column in enumerate(columns)
                if min(column.end, cell.end) > max(column.start, cell.start)
            ),
            None,
        )
        if above is None:
            stacked.append(cell)
        else:
            column = stacked[above]
            stacked[above] = _Cell(
                min(column.start, cell.start),
                max(column.end, cell.end),
                f"{column.text} {cell.text}",
            )
    return sorted(stacked, key=lambda column: column.start)


def _header_at(lines: list[_Line], index: int) -> tuple[list[_Cell], int] | None:
    """The header that starts at this line and how many lines it takes. A stack of lines is a
    header only if none of its lower lines is a header alone, so a title above the real header
    never joins it."""
    columns: list[_Cell] = []
    for used, line in enumerate(lines[index : index + _HEADER_LINES], 1):
        if used > 1 and _is_header(line.cells):
            return None
        columns = _stack(columns, line.cells)
        if _is_header(columns):
            return columns, used
    return None


def _widened(header: list[_Cell], lines: list[_Line]) -> list[_Cell]:
    """The header with each column stretched over the text that sits under it alone, up to the
    page's footer. A header can be narrower than its column ("Transaction Remarks" centred over
    long narrations), and a short line of that text would otherwise fall nearer the next one."""
    starts = [column.start for column in header]
    ends = [column.end for column in header]
    for line in lines:
        if _PAGE_FURNITURE.match(" ".join(cell.text for cell in line.cells)):
            break
        for cell in line.cells:
            under = [i for i, column in enumerate(header) if _overlap(column, cell) > 0]
            if not cell.is_number and len(under) == 1:
                starts[under[0]] = min(starts[under[0]], cell.start)
                ends[under[0]] = max(ends[under[0]], cell.end)
    return [
        _Cell(start, end, column.text)
        for start, end, column in zip(starts, ends, header, strict=True)
    ]


def _grid(line: _Line, header: list[_Cell]) -> list[str]:
    grid = [""] * len(header)
    for cell in line.cells:
        position = _column_of(cell, header)
        grid[position] = f"{grid[position]} {cell.text}".strip()
    return grid


def _only_description(grid: list[str], description: int) -> bool:
    return all(not text for index, text in enumerate(grid) if index != description)


def _pdf_rows(pages: list[list[_Line]]) -> list[list[str]]:
    """One grid under the first header found. Lines above the header (bank and account
    details) and page footers are left out; each page uses its own header when it repeats it.

    A line with only description text continues the row above it, as long narrations do, if it
    sits close below. ICICI starts a narration just above its date, so a description line less
    than a line's height above a dated row whose own description is empty begins that row."""
    rows: list[list[str]] = []
    header: list[_Cell] | None = None
    description = 0
    for lines in pages:
        in_table = header is not None
        # The last line on this page that belongs to the table, header included.
        previous: _Line | None = None
        lead = ""
        index = 0
        while index < len(lines):
            line = lines[index]
            found = _header_at(lines, index)
            if found is not None:
                cells, used = found
                if header is None:
                    rows.append([cell.text for cell in cells])
                header, in_table = _widened(cells, lines[index + used :]), True
                columns = match_columns([cell.text for cell in cells])
                description = columns.description if columns is not None else 0
                previous, lead = lines[index + used - 1], ""
                index += used
                continue
            index += 1
            if header is None or not in_table:
                continue
            if _PAGE_FURNITURE.match(" ".join(cell.text for cell in line.cells)):
                in_table = False
                continue
            grid = _grid(line, header)
            if _only_description(grid, description):
                following = _grid(lines[index], header) if index < len(lines) else None
                if (
                    following is not None
                    and not following[description]
                    and not _only_description(following, description)
                    and line.y - lines[index].y < lines[index].size
                ):
                    lead = f"{lead} {grid[description]}".strip()
                    previous = line
                    continue
                if previous is None or previous.y - line.y > line.size * _CONTINUATION_GAP:
                    previous = None
                    continue
            elif lead:
                grid[description] = f"{lead} {grid[description]}".strip()
                lead = ""
            previous = line
            rows.append(grid)
    if header is None:
        raise StatementUnreadableError(
            "Orbit couldn't find the transaction table in this PDF. Try the bank's Excel or CSV "
            "download if it has one."
        )
    return rows
