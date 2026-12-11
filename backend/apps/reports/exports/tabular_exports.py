# AttendSure Backend - CSV & Excel (.xlsx) Document Exporters
# File: D:\AttendSure_V3\backend\apps\reports\exports\tabular_exports.py

from __future__ import annotations

import csv
import io
import re
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.utils import get_column_letter

from ..printables import sanitize_csv_cell

_XML_CTRL_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def _safe_xlsx_text(value: Any) -> str:
    return _XML_CTRL_RE.sub("", sanitize_csv_cell(value))


def _safe_xlsx_cell(value: Any) -> Any:
    if isinstance(value, (int, float)) and not isinstance(value, bool):
        return value
    return _safe_xlsx_text(value)


def render_csv_bytes(
    headers: list[str],
    rows: list[list[Any]],
    *,
    footer_row: list[Any] | None = None,
    extra_tables: list[dict[str, Any]] | None = None,
) -> bytes:
    """Build a UTF-8 BOM CSV byte payload with OWASP formula injection protection."""
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow([sanitize_csv_cell(h) for h in headers])
    for row in rows:
        writer.writerow([sanitize_csv_cell(cell) for cell in row])
    if footer_row:
        writer.writerow([sanitize_csv_cell(cell) for cell in footer_row])
    for tbl in extra_tables or []:
        writer.writerow([])
        heading = str(tbl.get("heading") or "").strip()
        if heading:
            writer.writerow([sanitize_csv_cell(heading)])
        t_headers = tbl.get("headers") or []
        if t_headers:
            writer.writerow([sanitize_csv_cell(h) for h in t_headers])
        for r in tbl.get("rows") or []:
            writer.writerow([sanitize_csv_cell(cell) for cell in r])
        t_footer = tbl.get("footer_row")
        if t_footer:
            writer.writerow([sanitize_csv_cell(cell) for cell in t_footer])
    return ("\ufeff" + buf.getvalue()).encode("utf-8")


def render_xlsx_bytes(
    *,
    sheet_title: str,
    title: str,
    subtitle_lines: list[str],
    headers: list[str],
    rows: list[list[Any]],
    footer_row: list[Any] | None = None,
) -> bytes:
    """Build a clean, formatted OpenPyXL .xlsx workbook with sanitized cells."""
    wb = Workbook()
    ws = wb.active
    ws.title = re.sub(r"[\[\]\*\?/\\:]", "", sheet_title)[:31] or "Report"

    col_count = max(1, len(headers))
    navy_fill = PatternFill(start_color="004B87", end_color="004B87", fill_type="solid")
    sub_fill = PatternFill(start_color="F1F5F9", end_color="F1F5F9", fill_type="solid")
    thin_side = Side(style="thin", color="CBD5E1")
    border = Border(left=thin_side, right=thin_side, top=thin_side, bottom=thin_side)

    current_row = 1
    ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=col_count)
    title_cell = ws.cell(row=current_row, column=1, value=_safe_xlsx_text(title))
    title_cell.font = Font(name="Calibri", size=13, bold=True, color="FFFFFF")
    title_cell.fill = navy_fill
    title_cell.alignment = Alignment(horizontal="left", vertical="center")
    ws.row_dimensions[current_row].height = 24
    current_row += 1

    for line in subtitle_lines:
        ws.merge_cells(start_row=current_row, start_column=1, end_row=current_row, end_column=col_count)
        sub_cell = ws.cell(row=current_row, column=1, value=_safe_xlsx_text(line))
        sub_cell.font = Font(name="Calibri", size=9.5, italic=True, color="334155")
        sub_cell.fill = sub_fill
        current_row += 1

    current_row += 1
    header_row_idx = current_row
    for col_idx, header in enumerate(headers, start=1):
        cell = ws.cell(row=header_row_idx, column=col_idx, value=_safe_xlsx_text(header))
        cell.font = Font(name="Calibri", size=10, bold=True, color="FFFFFF")
        cell.fill = navy_fill
        cell.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
        cell.border = border
    ws.row_dimensions[header_row_idx].height = 22
    current_row += 1

    for row_vals in rows:
        for col_idx, val in enumerate(row_vals, start=1):
            clean_val = _safe_xlsx_cell(val)
            cell = ws.cell(row=current_row, column=col_idx, value=clean_val)
            cell.font = Font(name="Calibri", size=10, color="0F172A")
            cell.alignment = Alignment(vertical="center", wrap_text=True)
            cell.border = border
        current_row += 1

    if footer_row:
        for col_idx, val in enumerate(footer_row, start=1):
            clean_val = _safe_xlsx_cell(val)
            cell = ws.cell(row=current_row, column=col_idx, value=clean_val)
            cell.font = Font(name="Calibri", size=10, bold=True, color="004B87")
            cell.fill = sub_fill
            cell.border = border

    ws.freeze_panes = f"A{header_row_idx + 1}"

    # Auto-fit column widths sensibly
    for col_idx in range(1, col_count + 1):
        max_len = len(str(headers[col_idx - 1])) if col_idx <= len(headers) else 10
        for row_vals in rows[:200]:
            if col_idx <= len(row_vals):
                max_len = max(max_len, len(str(row_vals[col_idx - 1] or "")))
        ws.column_dimensions[get_column_letter(col_idx)].width = min(max(max_len + 4, 12), 42)

    out = io.BytesIO()
    wb.save(out)
    return out.getvalue()
