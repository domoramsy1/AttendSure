# AttendSure Backend - Unified Official Document Exporters (.pdf, .xls, .csv, .doc, .json)
# File: D:\AttendSure_V3\backend\apps\reports\exports\office_exports.py

from __future__ import annotations

import io
import json
import re
from typing import Any

from django.utils import timezone
from django.utils.html import escape
from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER, TA_JUSTIFY, TA_LEFT
from reportlab.lib.pagesizes import A4, LEGAL, landscape
from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
from reportlab.lib.units import inch
from reportlab.lib.utils import simpleSplit
from reportlab.platypus import (
    Flowable,
    Image as RLImage,
    KeepTogether,
    LongTable,
    PageBreak,
    Paragraph,
    SimpleDocTemplate,
    Spacer,
    Table,
    TableStyle,
)

from common.time_utils import format_datetime_12h
from ..printables import get_qr_pdf_ops, sanitize_csv_cell
from .pdf_base import (
    BORDER_HEX,
    NAVY_HEX,
    SLATE_BG_HEX,
    _STRIPE_BG_HEX,
    _XML_CTRL_RE,
    _append_deped_header,
    _append_report_signatory_block,
    _fast_pdf_cell,
    _make_pdf_styles,
    _p_safe,
    _resolve_dmos_logos,
    _resolve_local_logo_path,
    build_dmos_canvas_maker,
    get_cached_pdf_image_payload,
    logo_to_data_uri,
    make_cached_rl_image,
    resolve_dmos_logo_data_uris,
)

PDF_MIME = "application/pdf"
XLS_MIME = "application/vnd.ms-excel; charset=utf-8"
CSV_MIME = "text/csv; charset=utf-8"
DOC_MIME = "application/msword; charset=utf-8"
JSON_MIME = "application/json; charset=utf-8"

CANONICAL_EXPORT_FORMATS = ("pdf", "xls", "csv", "doc", "json")


def _clean_sheet_name(raw: str) -> str:
    cleaned = re.sub(r"[\[\]\*\?/\\:'\"]", "", str(raw or "Report")).strip()
    return cleaned[:31] or "Report"


def _safe_excel_cell_html(val: Any) -> str:
    safe_text = sanitize_csv_cell(val)
    return escape(safe_text).replace("\n", "<br/>")


def _safe_doc_cell_html(val: Any) -> str:
    text = "" if val is None else str(val)
    return escape(text).replace("\n", "<br/>")


def render_json_bytes(payload: Any) -> bytes:
    """Serialize any structured report payload as clean UTF-8 JSON bytes for .json downloads."""
    return json.dumps(payload, indent=2, ensure_ascii=False, default=str).encode("utf-8")


def render_dmos_html_header(
    school: dict[str, Any] | None,
    title: str,
    subtitle: str = "",
    extra_lines: list[str] | None = None,
) -> str:
    """Table-based DepEd DMOS 3-logo letterhead compatible with MS Word, MS Excel, and Print."""
    meta = school or {}
    uris = resolve_dmos_logo_data_uris(meta)
    left_img = (
        f"<img src='{uris['left']}' width='64' height='64' "
        f"style='width:64px;height:64px;object-fit:contain;display:block;' alt='DepEd Seal' />"
        if uris["left"]
        else ""
    )
    right_img = (
        f"<img src='{uris['right']}' width='86' height='56' "
        f"style='width:86px;height:56px;object-fit:contain;display:block;margin-left:auto;' alt='DepEd Logo' />"
        if uris["right"]
        else ""
    )

    school_name = escape(str(meta.get("school_name") or "DepEd Public High School").strip())
    region = str(meta.get("region") or "").strip()
    division = str(meta.get("division") or "").strip()
    district = str(meta.get("district") or "").strip()
    school_id = str(meta.get("school_id") or "").strip()
    school_year = str(meta.get("school_year") or meta.get("academic_year") or "").strip()

    org_line = " &bull; ".join(escape(p) for p in (region, division, district) if p)
    id_line_parts = [
        f"School ID: <b>{escape(school_id)}</b>" if school_id else "",
        f"School Year: <b>{escape(school_year)}</b>" if school_year else "",
    ]
    id_line = " &nbsp;|&nbsp; ".join(p for p in id_line_parts if p)

    extras_html = "".join(
        f"<div style='font-size:9pt;color:#334155;margin-top:2px;'>{escape(line)}</div>"
        for line in (extra_lines or [])
        if str(line or "").strip()
    )
    subtitle_html = (
        f"<div style='font-size:9.5pt;color:#1e293b;margin-top:3px;font-weight:600;'>{escape(subtitle)}</div>"
        if str(subtitle or "").strip()
        else ""
    )

    return (
        "<table style='width:100%;border-collapse:collapse;border:none;margin-bottom:8px;'>"
        "<tr>"
        f"<td style='width:90px;border:none;vertical-align:middle;text-align:left;padding:2px;'>{left_img}</td>"
        "<td style='border:none;vertical-align:middle;text-align:center;padding:2px 8px;'>"
        "<div style='font-size:8.5pt;font-weight:700;text-transform:uppercase;color:#1e293b;'>Republic of the Philippines</div>"
        "<div style='font-size:12pt;font-weight:800;text-transform:uppercase;color:#004B87;'>Department of Education</div>"
        + (f"<div style='font-size:8.5pt;color:#334155;'>{org_line}</div>" if org_line else "")
        + f"<div style='font-size:11pt;font-weight:800;color:#0f172a;margin-top:2px;'>{school_name}</div>"
        + (f"<div style='font-size:8.5pt;color:#475569;margin-top:1px;'>{id_line}</div>" if id_line else "")
        + "</td>"
        f"<td style='width:96px;border:none;vertical-align:middle;text-align:right;padding:2px;'>{right_img}</td>"
        "</tr>"
        "</table>"
        "<div style='background:#004B87;color:#ffffff;text-align:center;padding:6px 10px;"
        "font-size:11pt;font-weight:800;text-transform:uppercase;letter-spacing:0.4px;margin-bottom:6px;'>"
        f"{escape(title)}"
        "</div>"
        f"{subtitle_html}"
        f"{extras_html}"
    )


def render_dmos_html_footer(
    school: dict[str, Any] | None,
    generated_at: str = "",
    reference_code: str = "",
) -> str:
    """Table-based DepEd DMOS footer with bottom-left official school emblem and contact info."""
    meta = school or {}
    uris = resolve_dmos_logo_data_uris(meta)
    footer_img = (
        f"<img src='{uris['footer']}' width='38' height='38' "
        f"style='width:38px;height:38px;object-fit:contain;display:block;' alt='School Emblem' />"
        if uris["footer"]
        else ""
    )
    address = str(meta.get("school_address") or "").strip()
    contact = str(meta.get("school_contact") or "").strip()
    email = str(meta.get("school_email") or "").strip()

    detail_lines: list[str] = []
    if address:
        detail_lines.append(f"<b>Address:</b> {escape(address)}")
    contact_bits = []
    if contact:
        contact_bits.append(f"<b>Contact No.:</b> {escape(contact)}")
    if email:
        contact_bits.append(f"<b>Email:</b> {escape(email)}")
    if contact_bits:
        detail_lines.append(" &nbsp;|&nbsp; ".join(contact_bits))

    stamp_parts = [
        f"Generated: {escape(generated_at)}" if generated_at else "",
        f"Ref: {escape(reference_code)}" if reference_code else "",
        "AttendSure Official School Export",
    ]
    stamp_line = " &bull; ".join(p for p in stamp_parts if p)

    return (
        "<table style='width:100%;border-collapse:collapse;border-top:1.5px solid #004B87;margin-top:14px;padding-top:6px;'>"
        "<tr>"
        + (
            f"<td style='width:46px;border:none;vertical-align:middle;padding:6px 6px 2px 0;'>{footer_img}</td>"
            if footer_img
            else ""
        )
        + "<td style='border:none;vertical-align:middle;text-align:left;padding:6px 4px 2px 0;font-size:8pt;color:#334155;'>"
        + ("<br/>".join(detail_lines) if detail_lines else f"<b>{escape(str(meta.get('school_name') or 'AttendSure School'))}</b>")
        + "</td>"
        + f"<td style='border:none;vertical-align:middle;text-align:right;padding:6px 0 2px 8px;font-size:7.5pt;color:#64748b;'>{stamp_line}</td>"
        "</tr>"
        "</table>"
    )


def _render_signatories_html(signatories: dict[str, Any] | None) -> str:
    if not signatories:
        return ""
    prep_name = str(signatories.get("prepared_by_name") or "").strip()
    prep_title = str(signatories.get("prepared_by_title") or "Prepared By").strip()
    app_name = str(signatories.get("approved_by_name") or "").strip()
    app_title = str(signatories.get("approved_by_title") or "School Principal").strip()
    prep_disp = escape(prep_name.upper()) if prep_name else "&nbsp;"
    app_disp = escape(app_name.upper()) if app_name else "&nbsp;"
    return (
        "<table style='width:100%;border-collapse:collapse;border:none;margin-top:20px;'>"
        "<tr>"
        "<td style='width:48%;border:none;padding:4px 12px 24px 0;font-size:8.5pt;color:#334155;'>Prepared / Verified by:</td>"
        "<td style='width:4%;border:none;'></td>"
        "<td style='width:48%;border:none;padding:4px 0 24px 12px;font-size:8.5pt;color:#334155;'>Noted / Approved by:</td>"
        "</tr>"
        "<tr>"
        f"<td style='border:none;border-bottom:1px solid #0f172a;text-align:center;font-weight:700;font-size:9.5pt;padding-bottom:2px;'>{prep_disp}</td>"
        "<td style='border:none;'></td>"
        f"<td style='border:none;border-bottom:1px solid #0f172a;text-align:center;font-weight:700;font-size:9.5pt;padding-bottom:2px;'>{app_disp}</td>"
        "</tr>"
        "<tr>"
        f"<td style='border:none;text-align:center;font-size:8pt;color:#475569;padding-top:3px;'>{escape(prep_title)}</td>"
        "<td style='border:none;'></td>"
        f"<td style='border:none;text-align:center;font-size:8pt;color:#475569;padding-top:3px;'>{escape(app_title)}</td>"
        "</tr>"
        "</table>"
    )


def _render_html_data_table(
    headers: list[str],
    rows: list[list[Any]],
    *,
    excel_mode: bool = False,
    footer_row: list[Any] | None = None,
    section_heading: str = "",
    empty_message: str = "No records matched the selected filters.",
) -> str:
    cell_fn = _safe_excel_cell_html if excel_mode else _safe_doc_cell_html
    heading_html = (
        f"<h3 style='margin:12px 0 4px;font-size:10pt;color:#004B87;text-transform:uppercase;'>{escape(section_heading)}</h3>"
        if section_heading
        else ""
    )
    th_cells = "".join(
        f"<th style='background:#004B87;color:#ffffff;font-weight:700;border:1px solid #94a3b8;padding:5px 6px;font-size:8.5pt;text-align:left;'>{cell_fn(h)}</th>"
        for h in headers
    )
    body_parts: list[str] = []
    if rows:
        for idx, row in enumerate(rows):
            bg = "#f8fafc" if idx % 2 == 1 else "#ffffff"
            tds = "".join(
                f"<td style='border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;background:{bg};mso-number-format:\"\\@\";'>{cell_fn(c)}</td>"
                if excel_mode
                else f"<td style='border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;background:{bg};'>{cell_fn(c)}</td>"
                for c in row
            )
            body_parts.append(f"<tr>{tds}</tr>")
    else:
        body_parts.append(
            f"<tr><td colspan='{max(1, len(headers))}' style='border:1px solid #cbd5e1;padding:10px;text-align:center;font-style:italic;color:#64748b;'>{escape(empty_message)}</td></tr>"
        )
    if footer_row:
        ftds = "".join(
            f"<td style='border:1px solid #94a3b8;padding:5px 6px;font-size:8.5pt;font-weight:700;background:#e2e8f0;color:#0f172a;'>{cell_fn(c)}</td>"
            for c in footer_row
        )
        body_parts.append(f"<tr>{ftds}</tr>")
    return (
        f"{heading_html}"
        "<table style='width:100%;border-collapse:collapse;margin-top:6px;margin-bottom:10px;'>"
        f"<thead><tr>{th_cells}</tr></thead>"
        f"<tbody>{''.join(body_parts)}</tbody>"
        "</table>"
    )


def render_xls_bytes(
    *,
    sheet_title: str,
    title: str,
    subtitle_lines: list[str] | None = None,
    headers: list[str] | None = None,
    rows: list[list[Any]] | None = None,
    school: dict[str, Any] | None = None,
    footer_row: list[Any] | None = None,
    generated_at: str = "",
    extra_tables: list[dict[str, Any]] | None = None,
    body_html: str | None = None,
    omit_dmos_chrome: bool = False,
) -> bytes:
    """Build an offline-safe MS Excel (.xls) workbook with DMOS 3-logo header/footer (omitted for statutory CSC forms) and formula sanitization."""
    ws_name = escape(_clean_sheet_name(sheet_title))
    gen_str = generated_at or format_datetime_12h(timezone.localtime())
    header_html = (
        ""
        if omit_dmos_chrome
        else render_dmos_html_header(
            school,
            title,
            subtitle=(subtitle_lines[0] if subtitle_lines else ""),
            extra_lines=(subtitle_lines[1:] if subtitle_lines and len(subtitle_lines) > 1 else []),
        )
    )

    if body_html is not None:
        content_html = body_html
    else:
        blocks: list[str] = []
        if headers is not None and rows is not None:
            blocks.append(
                _render_html_data_table(
                    headers,
                    rows,
                    excel_mode=True,
                    footer_row=footer_row,
                )
            )
        for tbl in extra_tables or []:
            blocks.append(
                _render_html_data_table(
                    tbl.get("headers") or [],
                    tbl.get("rows") or [],
                    excel_mode=True,
                    footer_row=tbl.get("footer_row"),
                    section_heading=str(tbl.get("heading") or ""),
                )
            )
        content_html = "".join(blocks)

    footer_html = "" if omit_dmos_chrome else render_dmos_html_footer(school, generated_at=gen_str)
    doc_html = (
        "\ufeff"
        "<html xmlns:o='urn:schemas-microsoft-com:office:office' "
        "xmlns:x='urn:schemas-microsoft-com:office:excel' "
        "xmlns='http://www.w3.org/TR/REC-html40'>"
        "<head><meta charset='UTF-8' />"
        "<!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets>"
        f"<x:ExcelWorksheet><x:Name>{ws_name}</x:Name>"
        "<x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions>"
        "</x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]-->"
        "<style>"
        "body{font-family:Calibri,Arial,sans-serif;font-size:10pt;color:#0f172a;background:#ffffff;}"
        "table{border-collapse:collapse;}"
        "td,th{vertical-align:middle;}"
        "</style></head><body>"
        f"{header_html}{content_html}{footer_html}"
        "</body></html>"
    )
    return doc_html.encode("utf-8")


def render_doc_bytes(
    *,
    title: str,
    subtitle_lines: list[str] | None = None,
    headers: list[str] | None = None,
    rows: list[list[Any]] | None = None,
    school: dict[str, Any] | None = None,
    metadata_pairs: list[tuple[str, str]] | None = None,
    summary_items: list[tuple[str, Any]] | None = None,
    footer_row: list[Any] | None = None,
    signatories: dict[str, Any] | None = None,
    generated_at: str = "",
    reference_code: str = "",
    landscape_mode: bool = False,
    extra_tables: list[dict[str, Any]] | None = None,
    body_html: str | None = None,
    omit_dmos_chrome: bool = False,
) -> bytes:
    """Build an offline-safe MS Word (.doc) document with DMOS 3-logo header/footer (omitted for statutory CSC forms)."""
    gen_str = generated_at or format_datetime_12h(timezone.localtime())
    page_decl = "size: 297mm 210mm; mso-page-orientation: landscape; margin: 12mm;" if landscape_mode else "size: 210mm 297mm; margin: 14mm;"

    header_html = (
        ""
        if omit_dmos_chrome
        else render_dmos_html_header(
            school,
            title,
            subtitle=(subtitle_lines[0] if subtitle_lines else ""),
            extra_lines=(subtitle_lines[1:] if subtitle_lines and len(subtitle_lines) > 1 else []),
        )
    )

    meta_html = ""
    if metadata_pairs:
        m_rows: list[str] = []
        pairs = list(metadata_pairs)
        for i in range(0, len(pairs), 2):
            k1, v1 = pairs[i]
            k2, v2 = pairs[i + 1] if i + 1 < len(pairs) else ("", "")
            m_rows.append(
                "<tr>"
                f"<td style='width:18%;background:#f1f5f9;font-weight:700;border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;'>{escape(str(k1))}</td>"
                f"<td style='width:32%;border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;'>{escape(str(v1))}</td>"
                f"<td style='width:18%;background:#f1f5f9;font-weight:700;border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;'>{escape(str(k2))}</td>"
                f"<td style='width:32%;border:1px solid #cbd5e1;padding:4px 6px;font-size:8.5pt;'>{escape(str(v2))}</td>"
                "</tr>"
            )
        meta_html = f"<table style='width:100%;border-collapse:collapse;margin:6px 0 8px;'>{''.join(m_rows)}</table>"

    summary_html = ""
    if summary_items:
        cols = "".join(
            "<td style='border:1px solid #cbd5e1;background:#f8fafc;padding:6px 8px;text-align:center;'>"
            f"<div style='font-size:7.5pt;color:#475569;text-transform:uppercase;font-weight:700;'>{escape(str(lbl))}</div>"
            f"<div style='font-size:11pt;font-weight:800;color:#004B87;margin-top:2px;'>{escape(str(val))}</div>"
            "</td>"
            for lbl, val in summary_items
        )
        summary_html = f"<table style='width:100%;border-collapse:collapse;margin:6px 0 10px;'><tr>{cols}</tr></table>"

    if body_html is not None:
        content_html = body_html
    else:
        blocks: list[str] = []
        if headers is not None and rows is not None:
            blocks.append(
                _render_html_data_table(
                    headers,
                    rows,
                    excel_mode=False,
                    footer_row=footer_row,
                )
            )
        for tbl in extra_tables or []:
            blocks.append(
                _render_html_data_table(
                    tbl.get("headers") or [],
                    tbl.get("rows") or [],
                    excel_mode=False,
                    footer_row=tbl.get("footer_row"),
                    section_heading=str(tbl.get("heading") or ""),
                )
            )
        content_html = "".join(blocks)

    sig_html = "" if omit_dmos_chrome else _render_signatories_html(signatories)
    footer_html = (
        ""
        if omit_dmos_chrome
        else render_dmos_html_footer(school, generated_at=gen_str, reference_code=reference_code)
    )

    doc_html = (
        "\ufeff"
        "<html xmlns:o='urn:schemas-microsoft-com:office:office' "
        "xmlns:w='urn:schemas-microsoft-com:office:word' "
        "xmlns='http://www.w3.org/TR/REC-html40'>"
        "<head><meta charset='UTF-8' />"
        f"<title>{escape(title)}</title>"
        "<!--[if gte mso 9]><xml><w:WordDocument><w:View>Print</w:View><w:Zoom>100</w:Zoom></w:WordDocument></xml><![endif]-->"
        "<style>"
        f"@page Section1 {{ {page_decl} }}"
        "div.Section1 { page: Section1; }"
        "body{font-family:Arial,Helvetica,sans-serif;font-size:9.5pt;color:#0f172a;background:#ffffff;margin:0;}"
        "table{border-collapse:collapse;width:100%;}"
        "tr{page-break-inside:avoid;}"
        "</style></head><body><div class='Section1'>"
        f"{header_html}{meta_html}{summary_html}{content_html}{sig_html}{footer_html}"
        "</div></body></html>"
    )
    return doc_html.encode("utf-8")


_COMPACT_STYLES_CACHE: dict[bool, tuple[ParagraphStyle, ParagraphStyle, ParagraphStyle]] = {}


def _get_compact_table_styles(is_wide: bool) -> tuple[ParagraphStyle, ParagraphStyle, ParagraphStyle]:
    cached = _COMPACT_STYLES_CACHE.get(is_wide)
    if cached is not None:
        return cached
    styles = _make_pdf_styles()
    compact_th = ParagraphStyle(
        "CompactTHWide" if is_wide else "CompactTHStd",
        parent=styles["th"],
        fontSize=6.2 if is_wide else 7.4,
        leading=7.5 if is_wide else 9.0,
    )
    compact_cell = ParagraphStyle(
        "CompactCellWide" if is_wide else "CompactCellStd",
        parent=styles["cell"],
        fontSize=6.0 if is_wide else 7.4,
        leading=7.3 if is_wide else 9.2,
    )
    compact_bold = ParagraphStyle(
        "CompactBoldWide" if is_wide else "CompactBoldStd",
        parent=styles["cell_bold"],
        fontSize=6.0 if is_wide else 7.4,
        leading=7.3 if is_wide else 9.2,
    )
    triple = (compact_th, compact_cell, compact_bold)
    _COMPACT_STYLES_CACHE[is_wide] = triple
    return triple


def render_generic_table_pdf(
    *,
    title: str,
    subtitle: str,
    headers: list[str],
    rows: list[list[Any]],
    school: dict[str, Any] | None,
    col_weights: list[float] | None = None,
    summary_items: list[tuple[str, Any]] | None = None,
    metadata_pairs: list[tuple[str, str]] | None = None,
    footer_row: list[Any] | None = None,
    extra_tables: list[dict[str, Any]] | None = None,
    signatories: dict[str, Any] | None = None,
    generated_at: str = "",
    footer_label: str = "",
    landscape_mode: bool = True,
    legal_landscape: bool = False,
    empty_message: str = "No records matched the selected filters.",
) -> bytes:
    """Build an official ReportLab PDF with canonical DMOS 3-logo header, footer, extra tables, and Page X of Y."""
    buf = io.BytesIO()
    if legal_landscape:
        page_size = landscape(LEGAL)
    else:
        page_size = landscape(A4) if landscape_mode else A4
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=0.35 * inch,
        rightMargin=0.35 * inch,
        topMargin=0.35 * inch,
        bottomMargin=0.65 * inch,
        title=title,
        author="AttendSure",
    )
    content_width = page_size[0] - (0.7 * inch)
    styles = _make_pdf_styles()
    is_wide = len(headers) > 13
    compact_th, compact_cell, compact_bold = _get_compact_table_styles(is_wide)
    cell_font_size = 6.0 if is_wide else 7.4

    story: list[Any] = []
    school_meta = school or {}
    gen_str = generated_at or format_datetime_12h(timezone.localtime())

    _append_deped_header(story, styles, school_meta, title, subtitle, content_width)

    if metadata_pairs:
        m_rows: list[list[Any]] = []
        pairs = list(metadata_pairs)
        for i in range(0, len(pairs), 2):
            k1, v1 = pairs[i]
            k2, v2 = pairs[i + 1] if i + 1 < len(pairs) else ("", "")
            m_rows.append(
                [
                    _p_safe(k1, styles["cell_bold"]),
                    _p_safe(v1, styles["cell"]),
                    _p_safe(k2, styles["cell_bold"]),
                    _p_safe(v2, styles["cell"]),
                ]
            )
        m_tbl = Table(
            m_rows,
            colWidths=[content_width * 0.16, content_width * 0.34, content_width * 0.16, content_width * 0.34],
        )
        m_tbl.setStyle(
            TableStyle(
                [
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                    ("BACKGROUND", (0, 0), (0, -1), colors.HexColor(SLATE_BG_HEX)),
                    ("BACKGROUND", (2, 0), (2, -1), colors.HexColor(SLATE_BG_HEX)),
                    ("LEFTPADDING", (0, 0), (-1, -1), 5),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                    ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                ]
            )
        )
        story.append(m_tbl)
        story.append(Spacer(1, 6))

    if summary_items:
        s_row = [_p_safe(f"{lbl}: {val}", styles["cell_bold"]) for lbl, val in summary_items]
        s_tbl = Table([s_row], colWidths=[content_width / max(1, len(s_row))] * len(s_row))
        s_tbl.setStyle(
            TableStyle(
                [
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(SLATE_BG_HEX)),
                    ("TOPPADDING", (0, 0), (-1, -1), 4),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ]
            )
        )
        story.append(s_tbl)
        story.append(Spacer(1, 7))

    col_count = max(1, len(headers))
    if col_weights and len(col_weights) == col_count and sum(col_weights) > 0:
        total_w = float(sum(col_weights))
        col_widths = [content_width * (float(w) / total_w) for w in col_weights]
    else:
        col_widths = [content_width / col_count] * col_count

    pad_x = 2.0 if col_count > 13 else 3.5
    col_avail_widths = [max(12.0, cw - (2.0 * pad_x)) for cw in col_widths]
    col_plain_limits = [
        max(6, int(aw / (cell_font_size * 0.62)))
        for aw in col_avail_widths
    ]
    tbl_rows: list[list[Any]] = [[_p_safe(h, compact_th) for h in headers]]
    tbl_cmds: list[Any] = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), cell_font_size),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), pad_x),
        ("RIGHTPADDING", (0, 0), (-1, -1), pad_x),
        ("TOPPADDING", (0, 0), (-1, -1), 2.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 2.5),
    ]
    if rows:
        for r in rows:
            padded = list(r)[:col_count] + [""] * max(0, col_count - len(r))
            tbl_rows.append(
                [
                    _fast_pdf_cell(
                        c,
                        compact_cell,
                        max_plain_len=col_plain_limits[ci],
                        col_width=col_avail_widths[ci],
                    )
                    for ci, c in enumerate(padded)
                ]
            )
        tbl_cmds.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    else:
        tbl_rows.append([_p_safe(empty_message, styles["cell_center"])] + [""] * (col_count - 1))
        tbl_cmds.append(("SPAN", (0, 1), (-1, 1)))
        tbl_cmds.append(("TOPPADDING", (0, 1), (-1, 1), 12))
        tbl_cmds.append(("BOTTOMPADDING", (0, 1), (-1, 1), 12))

    if footer_row:
        padded_f = list(footer_row)[:col_count] + [""] * max(0, col_count - len(footer_row))
        tbl_rows.append(
            [
                _fast_pdf_cell(
                    c,
                    compact_bold,
                    max_plain_len=col_plain_limits[ci],
                    col_width=col_avail_widths[ci],
                )
                for ci, c in enumerate(padded_f)
            ]
        )
        tbl_cmds.append(("BACKGROUND", (0, -1), (-1, -1), colors.HexColor(SLATE_BG_HEX)))
        tbl_cmds.append(("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"))

    tbl = LongTable(tbl_rows, colWidths=col_widths, repeatRows=1)
    tbl.setStyle(TableStyle(tbl_cmds))
    story.append(tbl)

    for extra in extra_tables or []:
        ex_headers = extra.get("headers") or []
        ex_rows = extra.get("rows") or []
        if not ex_headers:
            continue
        story.append(Spacer(1, 10))
        heading = str(extra.get("heading") or "").strip()
        if heading:
            story.append(_p_safe(heading, styles["section_heading"]))
            story.append(Spacer(1, 3))
        ex_cols = max(1, len(ex_headers))
        ex_widths = (
            [content_width * 0.55] + [content_width * 0.45 / max(1, ex_cols - 1)] * (ex_cols - 1)
            if ex_cols >= 2
            else [content_width]
        )
        ex_data: list[list[Any]] = [[_p_safe(h, styles["th"]) for h in ex_headers]]
        ex_cmds: list[Any] = [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
            ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
            ("FONTSIZE", (0, 1), (-1, -1), 7.6),
            ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
            ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 3),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
        ]
        for r_idx, er in enumerate(ex_rows, start=1):
            padded_er = list(er)[:ex_cols] + [""] * max(0, ex_cols - len(er))
            ex_data.append([_fast_pdf_cell(c, styles["cell"]) for c in padded_er])
            if r_idx % 2 == 0:
                ex_cmds.append(("BACKGROUND", (0, r_idx), (-1, r_idx), colors.HexColor(_STRIPE_BG_HEX)))
        if extra.get("footer_row"):
            padded_ef = list(extra["footer_row"])[:ex_cols] + [""] * max(0, ex_cols - len(extra["footer_row"]))
            ex_data.append([_fast_pdf_cell(c, styles["cell_bold"]) for c in padded_ef])
            ex_cmds.append(("BACKGROUND", (0, -1), (-1, -1), colors.HexColor(SLATE_BG_HEX)))
            ex_cmds.append(("FONTNAME", (0, -1), (-1, -1), "Helvetica-Bold"))
        ex_tbl = Table(ex_data, colWidths=ex_widths, repeatRows=1)
        ex_tbl.setStyle(TableStyle(ex_cmds))
        story.append(KeepTogether([ex_tbl]))

    if signatories:
        _append_report_signatory_block(story, styles, signatories, content_width)

    foot_text = f"AttendSure  |  {footer_label or title}  |  Generated: {gen_str}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school_meta, foot_text))
    return buf.getvalue()


# ---------------------------------------------------------------------------
# Official DepEd Forms (SF1, SF2, SF4) & CSC Form No. 48 (DTR) Complete Builders
# ---------------------------------------------------------------------------


def build_sf1_export_bundle(data: dict[str, Any]) -> dict[str, Any]:
    """Complete 19-column DepEd SF1 School Register preserving every official DepEd field and summary box."""
    headers = [
        "#",
        "LRN",
        "Learner's Name",
        "Sex",
        "Birth Date",
        "Age",
        "Mother Tongue",
        "IP (Ethnic Group)",
        "Religion",
        "House #/Street/Sitio/Purok",
        "Barangay",
        "Municipality/City",
        "Province",
        "Father's Name",
        "Mother's Maiden Name",
        "Guardian Name",
        "Relationship",
        "Contact Number",
        "Remarks",
    ]
    rows: list[list[Any]] = []
    for group_label, group_rows in (
        ("MALE", data.get("males") or []),
        ("FEMALE", data.get("females") or []),
    ):
        for idx, r in enumerate(group_rows, start=1):
            rows.append(
                [
                    idx,
                    r.get("lrn", ""),
                    r.get("name", ""),
                    r.get("sex", "M" if group_label == "MALE" else "F"),
                    r.get("birth_date", ""),
                    r.get("age", ""),
                    r.get("mother_tongue", ""),
                    r.get("ethnic_group", ""),
                    r.get("religion", ""),
                    r.get("house_street_sitio") or "",
                    r.get("barangay") or "",
                    r.get("municipality_city") or "",
                    r.get("province") or "",
                    r.get("father_name", ""),
                    r.get("mother_maiden_name", ""),
                    r.get("guardian_name", ""),
                    r.get("guardian_relationship") or r.get("guardian_rel", ""),
                    r.get("guardian_contact", ""),
                    r.get("remarks", ""),
                ]
            )
    total_m = data.get("total_male", 0)
    total_f = data.get("total_female", 0)
    total_c = data.get("total_combined", 0)
    footer_row = [
        "",
        "TOTAL",
        f"TOTAL MALE: {total_m} | TOTAL FEMALE: {total_f} | TOTAL COMBINED: {total_c}",
        "", "", "", "", "", "", "", "", "", "", "", "", "", "", "", "",
    ]
    registered_table = {
        "heading": "SF1 Registered Learners Summary (BoSY / EoSY)",
        "headers": ["REGISTERED", "BoSY", "EoSY"],
        "rows": [
            ["MALE", total_m, ""],
            ["FEMALE", total_f, ""],
            ["TOTAL", total_c, ""],
        ],
    }
    sy = data.get("school_year") or data.get("academic_year") or ""
    grade_sec = f"{data.get('grade_level', '')} - {data.get('section_name', '')}".strip(" -")
    subtitle_lines = [
        f"Grade & Section: {grade_sec} | School Year: {sy} | Adviser: {data.get('adviser_name') or 'Unassigned'}",
    ]
    metadata_pairs = [
        ("School ID", str(data.get("school_id") or "—")),
        ("Region", str(data.get("region") or "—")),
        ("Division", str(data.get("division") or "—")),
        ("District", str(data.get("district") or "—")),
        ("School Name", str(data.get("school_name") or "—")),
        ("School Year", str(sy or "—")),
        ("Grade Level", str(data.get("grade_level") or "—")),
        ("Section", str(data.get("section_name") or "—")),
    ]
    signatories = {
        "prepared_by_name": data.get("adviser_name", ""),
        "prepared_by_title": "Class Adviser",
        "approved_by_name": data.get("principal_name") or data.get("school_head", ""),
        "approved_by_title": data.get("principal_title") or "School Principal",
    }
    return {
        "title": "School Form 1 (SF1) School Register",
        "sheet_title": f"SF1 {data.get('section_name', '')}",
        "subtitle_lines": subtitle_lines,
        "metadata_pairs": metadata_pairs,
        "headers": headers,
        "rows": rows,
        "footer_row": footer_row,
        "extra_tables": [registered_table],
        "signatories": signatories,
        "school": data,
        "legal_landscape": True,
        "col_weights": [
            0.022, 0.068, 0.115, 0.025, 0.052, 0.025, 0.048, 0.044, 0.045,
            0.068, 0.052, 0.058, 0.052, 0.072, 0.072, 0.068, 0.038, 0.048, 0.048,
        ],
    }


def _sf2_mark_label(raw_status: Any) -> str:
    code = str(raw_status or "").strip().upper()
    if code in ("ABSENT", "X"):
        return "X"
    if code in ("LATE", "TARDY", "L"):
        return "L"
    if code in ("CUTTING", "CUTTING_CLASSES", "C"):
        return "C"
    if code in ("EXCUSED", "E"):
        return "E"
    if code in ("PRESENT", "P"):
        return "P"
    return ""


def build_sf2_export_bundle(data: dict[str, Any]) -> dict[str, Any]:
    """Complete DepEd SF2 daily attendance grid + official monthly summary metrics."""
    school_days = data.get("school_days") or []
    day_headers = [
        f"{d.get('dayLetter', '')} {d.get('dateNumber', '')}".strip()
        for d in school_days
    ]
    headers = ["#", "LRN", "Learner's Name", "Sex", *day_headers, "Absent", "Late", "Remarks"]

    def _student_rows(items: list[dict[str, Any]], sex_label: str) -> list[list[Any]]:
        out: list[list[Any]] = []
        for idx, r in enumerate(items, start=1):
            att_map = r.get("attendance") or {}
            day_cells = [
                _sf2_mark_label(att_map.get(d.get("dateNumber")) or att_map.get(str(d.get("dateNumber"))))
                for d in school_days
            ]
            out.append(
                [
                    idx,
                    r.get("lrn", ""),
                    r.get("name", ""),
                    sex_label,
                    *day_cells,
                    r.get("total_absent", 0),
                    r.get("total_tardy", 0),
                    r.get("remarks", ""),
                ]
            )
        return out

    males = data.get("males") or []
    females = data.get("females") or []

    def _daily_present_counts(items: list[dict[str, Any]]) -> list[int]:
        counts: list[int] = []
        for d in school_days:
            day_num = d.get("dateNumber")
            cnt = 0
            for r in items:
                att_map = r.get("attendance") or {}
                mark = _sf2_mark_label(att_map.get(day_num) or att_map.get(str(day_num)))
                if mark in ("P", "L"):
                    cnt += 1
            counts.append(cnt)
        return counts

    male_daily = _daily_present_counts(males)
    female_daily = _daily_present_counts(females)
    combined_daily = [m + f for m, f in zip(male_daily, female_daily)]

    rows = [
        *_student_rows(males, "M"),
        [
            "",
            "SUBTOTAL",
            "MALE | TOTAL PER DAY",
            "M",
            *male_daily,
            sum(int(r.get("total_absent") or 0) for r in males),
            sum(int(r.get("total_tardy") or 0) for r in males),
            "",
        ],
        *_student_rows(females, "F"),
        [
            "",
            "SUBTOTAL",
            "FEMALE | TOTAL PER DAY",
            "F",
            *female_daily,
            sum(int(r.get("total_absent") or 0) for r in females),
            sum(int(r.get("total_tardy") or 0) for r in females),
            "",
        ],
    ]

    metrics = data.get("metrics") or {}
    m_reg = metrics.get("registered_end") or {}
    m_ada = metrics.get("average_daily_attendance") or {}
    m_pct = metrics.get("percentage_attendance") or {}
    m_june = metrics.get("enrolment_june") or {}
    m_late = metrics.get("late_enrolment") or {}
    m_enr_pct = metrics.get("percentage_enrolment") or {}
    m_consec = metrics.get("consecutive_5_absent_count") or metrics.get("consecutive_5") or {}
    m_drop = metrics.get("drop_out") or {}
    m_tout = metrics.get("transferred_out") or {}
    m_tin = metrics.get("transferred_in") or {}

    summary_table = {
        "heading": "SF2 Monthly Attendance Summary Metrics",
        "headers": ["Indicator", "Male", "Female", "Total"],
        "rows": [
            ["Enrolment as of 1st Friday of June", m_june.get("m", 0), m_june.get("f", 0), m_june.get("total", 0)],
            ["Late Enrolment during the Month", m_late.get("m", 0), m_late.get("f", 0), m_late.get("total", 0)],
            ["Registered Learners as of End of Month", m_reg.get("m", 0), m_reg.get("f", 0), m_reg.get("total", 0)],
            ["Percentage of Enrolment (%)", m_enr_pct.get("m") if m_enr_pct.get("m") is not None else "—", m_enr_pct.get("f") if m_enr_pct.get("f") is not None else "—", m_enr_pct.get("total") if m_enr_pct.get("total") is not None else "—"],
            ["Average Daily Attendance (ADA)", m_ada.get("m", 0), m_ada.get("f", 0), m_ada.get("total", 0)],
            ["Percentage of Attendance for the Month (%)", m_pct.get("m", 0), m_pct.get("f", 0), m_pct.get("total", 0)],
            ["Students Absent for 5 Consecutive Days", m_consec.get("m", 0), m_consec.get("f", 0), m_consec.get("total", 0)],
            ["Drop Out", m_drop.get("m", 0), m_drop.get("f", 0), m_drop.get("total", 0)],
            ["Transferred Out", m_tout.get("m", 0), m_tout.get("f", 0), m_tout.get("total", 0)],
            ["Transferred In", m_tin.get("m", 0), m_tin.get("f", 0), m_tin.get("total", 0)],
        ],
    }

    footer_row = [
        "",
        "TOTAL",
        f"COMBINED | TOTAL PER DAY (Registered: {m_reg.get('total', len(males) + len(females))} | M: {m_reg.get('m', len(males))}, F: {m_reg.get('f', len(females))})",
        "",
        *combined_daily,
        sum(int(r.get("total_absent") or 0) for r in (males + females)),
        sum(int(r.get("total_tardy") or 0) for r in (males + females)),
        f"ADA: {m_ada.get('total', 0)} ({m_pct.get('total', 0)}%)",
    ]
    sy = data.get("school_year") or data.get("academic_year") or ""
    grade_sec = f"{data.get('grade_level', '')} - {data.get('section_name', '')}".strip(" -")
    subtitle_lines = [
        f"Grade & Section: {grade_sec} | Month: {data.get('month', '')} {data.get('year', '')} | School Year: {sy}",
        f"Adviser: {data.get('adviser_name') or 'Unassigned'} | Legend: P=Present, X=Absent, L=Late, C=Cutting, E=Excused",
    ]
    signatories = {
        "prepared_by_name": data.get("adviser_name", ""),
        "prepared_by_title": "Class Adviser",
        "approved_by_name": data.get("principal_name") or data.get("school_head", ""),
        "approved_by_title": data.get("principal_title") or "School Principal",
    }
    day_w = 0.45 / max(1, len(school_days)) if school_days else 0.0
    col_weights = [0.03, 0.09, 0.16, 0.03, *[day_w for _ in school_days], 0.06, 0.06, 0.12]
    metadata_pairs = [
        ("School ID", str(data.get("school_id") or "—")),
        ("School Year", str(sy or "—")),
        ("Report for Month of", f"{data.get('month', '')} {data.get('year', '')}".strip()),
        ("Name of School", str(data.get("school_name") or "—")),
        ("Grade Level", str(data.get("grade_level") or "—")),
        ("Section", str(data.get("section_name") or "—")),
    ]
    return {
        "title": "School Form 2 (SF2) Daily Attendance Report of Learners",
        "sheet_title": f"SF2 {data.get('section_name', '')}",
        "subtitle_lines": subtitle_lines,
        "metadata_pairs": metadata_pairs,
        "headers": headers,
        "rows": rows,
        "footer_row": footer_row,
        "extra_tables": [summary_table],
        "signatories": signatories,
        "school": data,
        "legal_landscape": True,
        "col_weights": col_weights,
        "summary_items": [
            ("Registered (End)", m_reg.get("total", len(males) + len(females))),
            ("Daily Average", m_ada.get("total", 0)),
            ("% Attendance", f"{m_pct.get('total', 0)}%"),
            ("5+ Consec. Absences", m_consec.get("total", 0)),
            ("Drop Out", m_drop.get("total", 0)),
        ],
    }


def _t3(d: dict[str, Any] | None) -> tuple[Any, Any, Any]:
    if not isinstance(d, dict):
        return (0, 0, 0)
    return (d.get("m", 0), d.get("f", 0), d.get("total", 0))


def build_sf4_export_bundle(data: dict[str, Any]) -> dict[str, Any]:
    """Complete 39-column DepEd SF4 Monthly Learner Movement and Attendance Report."""
    headers = [
        "Grade Level",
        "Section",
        "Adviser",
        "Reg M", "Reg F", "Reg T",
        "ADA M", "ADA F", "ADA T",
        "% Att M", "% Att F", "% Att T",
        "DO Prev M", "DO Prev F", "DO Prev T",
        "DO Mo M", "DO Mo F", "DO Mo T",
        "DO Cum M", "DO Cum F", "DO Cum T",
        "TO Prev M", "TO Prev F", "TO Prev T",
        "TO Mo M", "TO Mo F", "TO Mo T",
        "TO Cum M", "TO Cum F", "TO Cum T",
        "TI Prev M", "TI Prev F", "TI Prev T",
        "TI Mo M", "TI Mo F", "TI Mo T",
        "TI Cum M", "TI Cum F", "TI Cum T",
    ]

    def _make_row(grade: str, sec_name: str, adviser: str, rec: dict[str, Any]) -> list[Any]:
        return [
            grade,
            sec_name,
            adviser,
            *_t3(rec.get("registered_end")),
            *_t3(rec.get("daily_average")),
            *_t3(rec.get("attendance_percentage")),
            *_t3(rec.get("dropped_out_prev")),
            *_t3(rec.get("dropped_out_month")),
            *_t3(rec.get("dropped_out_cumulative")),
            *_t3(rec.get("transferred_out_prev")),
            *_t3(rec.get("transferred_out_month")),
            *_t3(rec.get("transferred_out_cumulative")),
            *_t3(rec.get("transferred_in_prev")),
            *_t3(rec.get("transferred_in_month")),
            *_t3(rec.get("transferred_in_cumulative")),
        ]

    rows: list[list[Any]] = []
    for grp in data.get("grade_groups") or []:
        gname = grp.get("grade_level", "")
        for sec in grp.get("sections") or []:
            rows.append(_make_row(gname, sec.get("section_name", ""), sec.get("adviser_name", ""), sec))
        if grp.get("subtotal"):
            rows.append(_make_row(f"{gname} SUBTOTAL", "", "", grp["subtotal"]))

    if data.get("non_graded_summary"):
        rows.append(_make_row("NON-GRADED", "Summary", "", data["non_graded_summary"]))

    tot = data.get("total_summary") or {}
    footer_row = _make_row("GRAND TOTAL", "All Grades", "", tot)

    # Legal Landscape PDF columns preserving 100% of all 39 official SF4 figures (M/F/T triplets — zero dropped fields)
    pdf_headers = [
        "Grade", "Section", "Adviser",
        "Reg (M/F/T)", "ADA (M/F/T)", "% Att (M/F/T)",
        "DO Prev (M/F/T)", "DO Mo (M/F/T)", "DO Cum (M/F/T)",
        "TO Prev (M/F/T)", "TO Mo (M/F/T)", "TO Cum (M/F/T)",
        "TI Prev (M/F/T)", "TI Mo (M/F/T)", "TI Cum (M/F/T)",
    ]

    def _fmt_t(d: dict[str, Any] | None) -> str:
        m, f, t = _t3(d)
        return f"{m}/{f}/{t}"

    def _make_pdf_row(grade: str, sec_name: str, adviser: str, rec: dict[str, Any]) -> list[Any]:
        return [
            grade,
            sec_name,
            adviser,
            _fmt_t(rec.get("registered_end")),
            _fmt_t(rec.get("daily_average")),
            _fmt_t(rec.get("attendance_percentage")),
            _fmt_t(rec.get("dropped_out_prev")),
            _fmt_t(rec.get("dropped_out_month")),
            _fmt_t(rec.get("dropped_out_cumulative")),
            _fmt_t(rec.get("transferred_out_prev")),
            _fmt_t(rec.get("transferred_out_month")),
            _fmt_t(rec.get("transferred_out_cumulative")),
            _fmt_t(rec.get("transferred_in_prev")),
            _fmt_t(rec.get("transferred_in_month")),
            _fmt_t(rec.get("transferred_in_cumulative")),
        ]

    pdf_rows: list[list[Any]] = []
    for grp in data.get("grade_groups") or []:
        gname = grp.get("grade_level", "")
        for sec in grp.get("sections") or []:
            pdf_rows.append(_make_pdf_row(gname, sec.get("section_name", ""), sec.get("adviser_name", ""), sec))
        if grp.get("subtotal"):
            pdf_rows.append(_make_pdf_row(f"{gname} SUBTOTAL", "", "", grp["subtotal"]))
    if data.get("non_graded_summary"):
        pdf_rows.append(_make_pdf_row("NON-GRADED", "Summary", "", data["non_graded_summary"]))
    pdf_footer = _make_pdf_row("GRAND TOTAL", "All Grades", "", tot)

    sy = data.get("school_year") or data.get("academic_year") or ""
    subtitle_lines = [
        f"Month of {data.get('month', '')} {data.get('year', '')} | School Year: {sy}",
    ]
    metadata_pairs = [
        ("School ID", str(data.get("school_id") or "—")),
        ("Region", str(data.get("region") or "—")),
        ("Division", str(data.get("division") or "—")),
        ("District", str(data.get("district") or "—")),
        ("School Name", str(data.get("school_name") or "—")),
        ("School Year", str(sy or "—")),
        ("Report for Month of", f"{data.get('month', '')} {data.get('year', '')}".strip()),
        ("School Head", str(data.get("principal_name") or data.get("school_head") or "—")),
    ]
    signatories = {
        "prepared_by_name": data.get("principal_name") or data.get("school_head", ""),
        "prepared_by_title": data.get("principal_title") or "School Principal",
        "approved_by_name": data.get("division") or "Schools Division Superintendent",
        "approved_by_title": "Division Office / Submitted To",
    }
    return {
        "title": "School Form 4 (SF4) Monthly Learner's Movement and Attendance",
        "sheet_title": f"SF4 {data.get('month', '')} {data.get('year', '')}",
        "subtitle_lines": subtitle_lines,
        "metadata_pairs": metadata_pairs,
        "headers": headers,
        "rows": rows,
        "footer_row": footer_row,
        "pdf_headers": pdf_headers,
        "pdf_rows": pdf_rows,
        "pdf_footer_row": pdf_footer,
        "legal_landscape": True,
        "col_weights": [0.06, 0.07, 0.11, 0.063, 0.063, 0.068, 0.062, 0.062, 0.062, 0.062, 0.062, 0.062, 0.062, 0.062, 0.062],
        "signatories": signatories,
        "school": data,
        "summary_items": [
            ("Registered", (tot.get("registered_end") or {}).get("total", 0)),
            ("Daily Average", (tot.get("daily_average") or {}).get("total", 0)),
            ("% Attendance", f"{(tot.get('attendance_percentage') or {}).get('total', 0)}%"),
            ("Dropped Out (Cum)", (tot.get("dropped_out_cumulative") or {}).get("total", 0)),
            ("Trans Out / In", f"{(tot.get('transferred_out_cumulative') or {}).get('total', 0)} / {(tot.get('transferred_in_cumulative') or {}).get('total', 0)}"),
        ],
    }


_CSC_48_INSTRUCTIONS_PARAGRAPHS = [
    "Civil Service Form No. 48, after completion, should be filed in the records of the Bureau or Office which submits the monthly report on Civil Service Form No. 3 to the Bureau of Civil Service.",
    "In lieu of the above, court interpreters and stenographers who accompany the judges of the Court of First Instance will fill out the daily time reports on this form in triplicate, after which they should be approved by the judge with whom service has been rendered, or by an officer of the Department of Justice authorized to do so. The original should be forwarded promptly after the end of the month to the Bureau of Civil Service, thru the Department of Justice; the duplicate kept in the Department of Justice; and the triplicate, in the office of the Clerk of Court where service was rendered.",
    'In the space provided for the purpose on the other side will be indicated the office hours the employee is required to observe, as for example, "Regular days, 8:00 to 12:00 and 1:00 to 4:00; Saturdays 8:00 to 1:00."',
    "Attention is invited to paragraph 3, Civil Service Rule XV, Executive Order No. 5, series of 1909, which reads as follows:",
]
_CSC_48_RULE_XV_QUOTE = (
    '"Each chief of a Bureau or Office shall require a daily record of attendance of all the officers and employees '
    "under him entitled to leave or absence or vacation (including teachers) to be kept on the proper form and also a "
    "systematic office record showing for each day all absences from duty from any cause whatever. At the beginning of "
    "each month he shall report to the Commissioner on the proper form of all absences from any cause whatever, "
    "including the exact amount of undertime of each person for each day. Officers or employees serving in the field or "
    "on the water need not be required to keep a daily record, but all absences of such employees must be included in "
    "the monthly report of changes and absences. Falsification of time records will render the offending officers or "
    'employee liable to summary removal from the service and criminal prosecution."'
)


def render_csc_form_48_pdf(data: dict[str, Any]) -> bytes:
    """
    Pure statutory Civil Service Form No. 48 (Daily Time Record) ReportLab PDF.
    Strictly preserves official CSC Form No. 48 front and back instructions with ZERO unauthorized
    DepEd headers, footers, or extra non-CSC text.
    """
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=0.85 * inch,
        rightMargin=0.85 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.45 * inch,
        title=f"Civil Service Form No. 48 - {data.get('teacher_name') or 'Daily Time Record'}",
        author="Civil Service Form No. 48",
    )
    content_width = A4[0] - (1.7 * inch)
    base = getSampleStyleSheet()["Normal"]

    st_meta = ParagraphStyle("CscMeta", parent=base, fontName="Times-Italic", fontSize=8.5, leading=10, alignment=TA_LEFT)
    st_title = ParagraphStyle("CscTitle", parent=base, fontName="Times-Bold", fontSize=13, leading=15, alignment=TA_CENTER)
    st_div = ParagraphStyle("CscDiv", parent=base, fontName="Times-Roman", fontSize=9, leading=11, alignment=TA_CENTER)
    st_name = ParagraphStyle("CscName", parent=base, fontName="Times-Bold", fontSize=11, leading=13, alignment=TA_CENTER)
    st_cap = ParagraphStyle("CscCap", parent=base, fontName="Times-Italic", fontSize=8, leading=9.5, alignment=TA_CENTER)
    st_body = ParagraphStyle("CscBody", parent=base, fontName="Times-Roman", fontSize=8.5, leading=10.5, alignment=TA_LEFT)
    st_cert = ParagraphStyle("CscCert", parent=base, fontName="Times-Italic", fontSize=8, leading=10, alignment=TA_JUSTIFY)
    st_th = ParagraphStyle("CscTh", parent=base, fontName="Helvetica-Bold", fontSize=7.2, leading=8.5, alignment=TA_CENTER)
    st_td = ParagraphStyle("CscTd", parent=base, fontName="Helvetica", fontSize=7.2, leading=8.4, alignment=TA_CENTER)
    st_td_bold = ParagraphStyle("CscTdB", parent=base, fontName="Helvetica-Bold", fontSize=7.5, leading=8.8, alignment=TA_CENTER)
    st_draft = ParagraphStyle(
        "CscDraft",
        parent=base,
        fontName="Helvetica-Bold",
        fontSize=8.5,
        leading=10,
        alignment=TA_CENTER,
        textColor=colors.HexColor("#B91C1C"),
    )
    st_inst_title = ParagraphStyle("CscInstT", parent=base, fontName="Times-Bold", fontSize=12, leading=14, alignment=TA_CENTER)
    st_inst_p = ParagraphStyle("CscInstP", parent=base, fontName="Times-Roman", fontSize=9.5, leading=13, alignment=TA_JUSTIFY)
    st_inst_q = ParagraphStyle(
        "CscInstQ",
        parent=base,
        fontName="Times-Italic",
        fontSize=9,
        leading=12.5,
        alignment=TA_JUSTIFY,
        leftIndent=14,
        rightIndent=10,
    )

    school = data.get("school") or {}
    approved = bool(data.get("dept_head_approved"))
    show_totals = bool(data.get("has_complete_totals"))
    raw_ut_h = data.get("total_undertime_hours")
    raw_ut_m = data.get("total_undertime_minutes")
    total_ut_h = str(raw_ut_h) if (show_totals and raw_ut_h not in ("", None)) else ""
    total_ut_m = str(raw_ut_m) if (show_totals and raw_ut_m not in ("", None)) else ""
    teacher_name = str(data.get("teacher_name") or "").strip().upper()
    month_label = str(data.get("month") or "").strip()
    year_label = str(data.get("year") or "").strip()
    reg_hours = str(data.get("regular_hours") or data.get("regular_days_hours") or "").strip()
    sat_hours = str(data.get("saturday_hours") or data.get("saturdays_hours") or "").strip()
    school_head = str(data.get("school_head") or school.get("principal_name") or "").strip().upper()
    school_head_title = str(data.get("school_head_title") or school.get("principal_title") or "In Charge").strip()

    story: list[Any] = []
    if not approved:
        draft_tbl = Table([[_p_safe("DRAFT — PENDING DEPARTMENT HEAD APPROVAL", st_draft)]], colWidths=[content_width])
        draft_tbl.setStyle(
            TableStyle(
                [
                    ("BOX", (0, 0), (-1, -1), 1.0, colors.HexColor("#B91C1C")),
                    ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor("#FEF2F2")),
                    ("TOPPADDING", (0, 0), (-1, -1), 3),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ]
            )
        )
        story.append(draft_tbl)
        story.append(Spacer(1, 5))

    story.append(_p_safe("Civil Service Form No. 48", st_meta))
    story.append(_p_safe("DAILY TIME RECORD", st_title))
    story.append(_p_safe("-----o0o-----", st_div))
    story.append(Spacer(1, 4))

    name_tbl = Table([[_p_safe(teacher_name or " ", st_name)]], colWidths=[content_width])
    name_tbl.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 2),
                ("TOPPADDING", (0, 0), (-1, 0), 2),
            ]
        )
    )
    story.append(name_tbl)
    story.append(_p_safe("(Name)", st_cap))
    story.append(Spacer(1, 4))

    story.append(
        Paragraph(
            f"For the month of <b><u>&nbsp;{escape(month_label)}&nbsp;</u></b>, {escape(year_label)}",
            st_body,
        )
    )
    story.append(Spacer(1, 2))
    hrs_tbl = Table(
        [
            [
                Paragraph("Official hours for arrival<br/>and departure", st_body),
                Paragraph(
                    f"Regular days: <u>{escape(reg_hours or '____________________')}</u><br/>"
                    f"Saturdays: <u>{escape(sat_hours or '____________________')}</u>",
                    st_body,
                ),
            ]
        ],
        colWidths=[content_width * 0.42, content_width * 0.58],
    )
    hrs_tbl.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0)]))
    story.append(hrs_tbl)
    story.append(Spacer(1, 4))

    # 31-day CSC Form No. 48 Grid
    raw_rows = {int(r["day"]): r for r in (data.get("rows") or []) if r.get("day")}
    grid: list[list[Any]] = [
        [
            _p_safe("Day", st_th),
            _p_safe("A.M.", st_th),
            "",
            _p_safe("P.M.", st_th),
            "",
            _p_safe("Undertime", st_th),
            "",
        ],
        [
            "",
            _p_safe("Arrival", st_th),
            _p_safe("Departure", st_th),
            _p_safe("Arrival", st_th),
            _p_safe("Departure", st_th),
            _p_safe("Hours", st_th),
            _p_safe("Minutes", st_th),
        ],
    ]
    grid_cmds: list[Any] = [
        ("GRID", (0, 0), (-1, -1), 0.6, colors.black),
        ("BOX", (0, 0), (-1, -1), 1.0, colors.black),
        ("SPAN", (0, 0), (0, 1)),
        ("SPAN", (1, 0), (2, 0)),
        ("SPAN", (3, 0), (4, 0)),
        ("SPAN", (5, 0), (6, 0)),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
        ("TOPPADDING", (0, 0), (-1, -1), 1.6),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 1.6),
        ("LEFTPADDING", (0, 0), (-1, -1), 2),
        ("RIGHTPADDING", (0, 0), (-1, -1), 2),
    ]
    for day_num in range(1, 32):
        r = raw_rows.get(day_num) or {}
        has_viol = bool(r.get("is_loafing") and not r.get("loafing_excused"))
        day_lbl = f"{day_num} (!)" if has_viol else str(day_num)
        uh = r.get("undertime_hours")
        um = r.get("undertime_minutes")
        uh_str = "" if uh in ("", None) else str(uh)
        um_str = "" if um in ("", None) else str(um)
        grid.append(
            [
                _p_safe(day_lbl, st_td_bold if has_viol else st_td),
                _p_safe(r.get("am_arrival") or "", st_td),
                _p_safe(r.get("am_departure") or "", st_td),
                _p_safe(r.get("pm_arrival") or "", st_td),
                _p_safe(r.get("pm_departure") or "", st_td),
                _p_safe(uh_str, st_td),
                _p_safe(um_str, st_td),
            ]
        )
        if has_viol:
            row_idx = day_num + 1
            grid_cmds.append(("BACKGROUND", (0, row_idx), (-1, row_idx), colors.HexColor("#FEE2E2")))

    tot_row_idx = len(grid)
    grid.append(
        [
            _p_safe("TOTAL", st_td_bold),
            "", "", "", "",
            _p_safe(total_ut_h, st_td_bold),
            _p_safe(total_ut_m, st_td_bold),
        ]
    )
    grid_cmds.append(("SPAN", (0, tot_row_idx), (4, tot_row_idx)))

    col_w = [
        content_width * 0.10,
        content_width * 0.16,
        content_width * 0.16,
        content_width * 0.16,
        content_width * 0.16,
        content_width * 0.13,
        content_width * 0.13,
    ]
    dtr_tbl = Table(grid, colWidths=col_w)
    dtr_tbl.setStyle(TableStyle(grid_cmds))
    story.append(dtr_tbl)
    story.append(Spacer(1, 6))

    story.append(
        _p_safe(
            "I certify on my honor that the above is a true and correct report of the hours of work performed, "
            "record of which was made daily at the time of arrival and departure from office.",
            st_cert,
        )
    )
    story.append(Spacer(1, 14))
    emp_sig = Table([[""]], colWidths=[content_width * 0.75])
    emp_sig.setStyle(TableStyle([("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black)]))
    story.append(emp_sig)
    story.append(Spacer(1, 8))
    story.append(_p_safe("VERIFIED as to the prescribed office hours:", st_meta))
    story.append(Spacer(1, 10))
    head_sig = Table([[_p_safe(school_head or " ", st_name)]], colWidths=[content_width * 0.75])
    head_sig.setStyle(
        TableStyle(
            [
                ("LINEBELOW", (0, 0), (-1, 0), 0.8, colors.black),
                ("BOTTOMPADDING", (0, 0), (-1, 0), 1.5),
            ]
        )
    )
    story.append(head_sig)
    story.append(_p_safe(school_head_title, st_cap))
    story.append(Spacer(1, 4))
    story.append(_p_safe("(See Instructions on back)", st_cap))

    # Page 2 — Official Back Instructions
    story.append(PageBreak())
    story.append(_p_safe("INSTRUCTIONS", st_inst_title))
    story.append(Spacer(1, 8))
    for p_text in _CSC_48_INSTRUCTIONS_PARAGRAPHS:
        story.append(_p_safe(p_text, st_inst_p))
        story.append(Spacer(1, 6))
    story.append(_p_safe(_CSC_48_RULE_XV_QUOTE, st_inst_q))

    doc.build(story)
    return buf.getvalue()


def build_dtr_export_bundle(data: dict[str, Any]) -> dict[str, Any]:
    """
    Pure statutory Civil Service Form No. 48 (DTR) bundle honoring strict no-total and approval rules.
    Strictly preserves official CSC Form No. 48 with ZERO unauthorized DepEd headers or footers.
    """
    school = data.get("school") or {}
    show_totals = bool(data.get("has_complete_totals"))
    raw_ut_h = data.get("total_undertime_hours")
    raw_ut_m = data.get("total_undertime_minutes")
    total_ut_h = raw_ut_h if (show_totals and raw_ut_h not in ("", None)) else ""
    total_ut_m = raw_ut_m if (show_totals and raw_ut_m not in ("", None)) else ""

    headers = [
        "Day",
        "A.M. Arrival",
        "A.M. Departure",
        "P.M. Arrival",
        "P.M. Departure",
        "Undertime Hours",
        "Undertime Minutes",
    ]
    rows: list[list[Any]] = []
    rows_html_parts: list[str] = []
    xls_rows_html_parts: list[str] = []
    for r in data.get("rows") or []:
        has_violation = bool(r.get("is_loafing") and not r.get("loafing_excused"))
        row_style = " style='background:#fee2e2;color:#dc2626;font-weight:700'" if has_violation else ""
        day_mark = f"{r['day']} (!)" if has_violation else str(r["day"])
        uh = r.get("undertime_hours")
        um = r.get("undertime_minutes")
        uh_str = "" if uh in ("", None) else str(uh)
        um_str = "" if um in ("", None) else str(um)
        rows.append(
            [
                r["day"],
                r.get("am_arrival") or "",
                r.get("am_departure") or "",
                r.get("pm_arrival") or "",
                r.get("pm_departure") or "",
                uh_str,
                um_str,
            ]
        )
        rows_html_parts.append(
            f"<tr{row_style}>"
            f"<td>{escape(day_mark)}</td>"
            f"<td>{escape(r.get('am_arrival') or '')}</td>"
            f"<td>{escape(r.get('am_departure') or '')}</td>"
            f"<td>{escape(r.get('pm_arrival') or '')}</td>"
            f"<td>{escape(r.get('pm_departure') or '')}</td>"
            f"<td>{escape(uh_str)}</td>"
            f"<td>{escape(um_str)}</td>"
            "</tr>"
        )
        xls_rows_html_parts.append(
            f"<tr{row_style}>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(day_mark)}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(r.get('am_arrival') or '')}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(r.get('am_departure') or '')}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(r.get('pm_arrival') or '')}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(r.get('pm_departure') or '')}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(uh_str)}</td>"
            f"<td style='border:1px solid #000;text-align:center;mso-number-format:\"\\@\";'>{_safe_excel_cell_html(um_str)}</td>"
            "</tr>"
        )

    footer_row = ["TOTAL", "", "", "", "", str(total_ut_h), str(total_ut_m)]
    approved = bool(data.get("dept_head_approved"))
    draft_banner = (
        ""
        if approved
        else "<div style='border:1.5px solid #b91c1c;background:#fef2f2;color:#b91c1c;font-weight:800;"
        "text-align:center;padding:4px 8px;margin-bottom:8px;font-size:8.5pt;'>"
        "DRAFT — PENDING DEPARTMENT HEAD APPROVAL</div>"
    )
    school_head = escape(str(data.get("school_head") or school.get("principal_name") or ""))
    school_head_title = escape(str(data.get("school_head_title") or school.get("principal_title") or "In Charge"))
    reg_hours = escape(str(data.get("regular_hours") or data.get("regular_days_hours") or ""))
    sat_hours = escape(str(data.get("saturday_hours") or data.get("saturdays_hours") or ""))
    teacher_name_esc = escape(str(data.get("teacher_name") or ""))
    month_esc = escape(str(data.get("month") or ""))
    year_esc = escape(str(data.get("year") or ""))

    instructions_html = (
        "<div class='sheet' style='page-break-before:always;margin-top:18px;'>"
        "<div class='center title' style='border-bottom:1px solid #000;padding-bottom:4px;margin-bottom:8px;'>INSTRUCTIONS</div>"
        + "".join(
            f"<p style='font-size:9px;text-align:justify;line-height:1.45;margin:6px 0;'>{escape(p)}</p>"
            for p in _CSC_48_INSTRUCTIONS_PARAGRAPHS
        )
        + f"<p style='font-size:8.5px;font-style:italic;text-align:justify;line-height:1.45;margin:8px 10px;'>{escape(_CSC_48_RULE_XV_QUOTE)}</p>"
        + "</div>"
    )

    # Note: Keep exact "TOTAL</td><td>{total_ut_h}</td><td>{total_ut_m}</td></tr>" markup for test contract parity.
    csc_front_body = (
        f"{draft_banner}"
        "<div class='sheet' style='max-width:540px;margin:0 auto;border:1px solid #000;padding:14px 16px;background:#fff;font-family:\"Times New Roman\",Times,serif;color:#000;'>"
        "<div style='text-align:left;font-style:italic;font-size:8.5px;'>Civil Service Form No. 48</div>"
        "<div style='text-align:center;font-size:14px;font-weight:900;letter-spacing:0.6px;'>DAILY TIME RECORD</div>"
        "<div style='text-align:center;font-size:9px;'>-----o0o-----</div>"
        f"<div style='text-align:center;margin-top:8px;border-bottom:1px solid #000;font-weight:700;text-transform:uppercase;min-height:16px;'>{teacher_name_esc}</div>"
        "<div style='text-align:center;font-style:italic;font-size:8.5px;'>(Name)</div>"
        f"<div style='margin-top:6px;border-bottom:1px solid #000;padding-bottom:2px;font-size:9.5px;'>For the month of <b><u>&nbsp;{month_esc}&nbsp;</u></b>, {year_esc}</div>"
        "<table style='width:100%;border:none;margin-top:4px;font-size:8.5px;'><tr>"
        "<td style='width:45%;border:none;text-align:left;'>Official hours for arrival<br/>and departure</td>"
        f"<td style='width:55%;border:none;text-align:left;'>Regular days: <u>{reg_hours}</u><br/>Saturdays: <u>{sat_hours}</u></td>"
        "</tr></table>"
        "<table class='dtr-grid' style='width:100%;border-collapse:collapse;margin-top:6px;font-family:Arial,sans-serif;font-size:9px;'><thead>"
        "<tr><th rowspan='2' style='border:1px solid #000;padding:2.5px 4px;'>Day</th><th colspan='2' style='border:1px solid #000;padding:2.5px 4px;'>A.M.</th><th colspan='2' style='border:1px solid #000;padding:2.5px 4px;'>P.M.</th><th colspan='2' style='border:1px solid #000;padding:2.5px 4px;'>Undertime</th></tr>"
        "<tr><th style='border:1px solid #000;padding:2.5px 4px;'>Arrival</th><th style='border:1px solid #000;padding:2.5px 4px;'>Departure</th><th style='border:1px solid #000;padding:2.5px 4px;'>Arrival</th><th style='border:1px solid #000;padding:2.5px 4px;'>Departure</th><th style='border:1px solid #000;padding:2.5px 4px;'>Hours</th><th style='border:1px solid #000;padding:2.5px 4px;'>Minutes</th></tr>"
        "</thead><tbody>"
        f"{''.join(rows_html_parts)}"
        f"<tr style='font-weight:800'><td colspan='5' style='border:1px solid #000;text-align:right;padding-right:8px'>TOTAL</td><td>{escape(str(total_ut_h))}</td><td>{escape(str(total_ut_m))}</td></tr>"
        "</tbody></table>"
        "<div style='margin-top:8px;font-size:8.5px;font-style:italic;text-align:justify;line-height:1.35;'>I certify on my honor that the above is a true and correct report of the hours of work performed, record of which was made daily at the time of arrival and departure from office.</div>"
        "<div style='margin-top:18px;border-bottom:1px solid #000;width:82%;margin-left:auto;margin-right:auto;min-height:14px;'></div>"
        "<div style='font-style:italic;margin-top:8px;font-size:8.5px;'>VERIFIED as to the prescribed office hours:</div>"
        f"<div style='margin-top:16px;border-bottom:1px solid #000;width:82%;margin-left:auto;margin-right:auto;min-height:14px;text-align:center;font-weight:700;text-transform:uppercase;'>{school_head}</div>"
        f"<div style='text-align:center;font-size:8.5px;font-weight:700;margin-top:2px;'>{school_head_title}</div>"
        "<div style='text-align:center;font-style:italic;font-size:8px;margin-top:4px;'>(See Instructions on back)</div>"
        "</div>"
    )

    csc_xls_body = (
        f"{draft_banner}"
        "<table style='width:100%;border-collapse:collapse;font-family:\"Times New Roman\",Times,serif;'>"
        "<tr><td colspan='7' style='border:none;font-style:italic;font-size:9pt;'>Civil Service Form No. 48</td></tr>"
        "<tr><td colspan='7' style='border:none;text-align:center;font-size:13pt;font-weight:900;'>DAILY TIME RECORD</td></tr>"
        "<tr><td colspan='7' style='border:none;text-align:center;font-size:9pt;'>-----o0o-----</td></tr>"
        f"<tr><td colspan='7' style='border:none;border-bottom:1px solid #000;text-align:center;font-weight:700;text-transform:uppercase;'>{_safe_excel_cell_html(data.get('teacher_name') or '')}</td></tr>"
        "<tr><td colspan='7' style='border:none;text-align:center;font-style:italic;font-size:8.5pt;'>(Name)</td></tr>"
        f"<tr><td colspan='7' style='border:none;font-size:9.5pt;'>For the month of <b>{_safe_excel_cell_html(data.get('month') or '')}</b>, {_safe_excel_cell_html(data.get('year') or '')}</td></tr>"
        f"<tr><td colspan='3' style='border:none;font-size:8.5pt;'>Official hours for arrival and departure</td><td colspan='4' style='border:none;font-size:8.5pt;'>Regular days: {_safe_excel_cell_html(data.get('regular_hours') or data.get('regular_days_hours') or '')}<br/>Saturdays: {_safe_excel_cell_html(data.get('saturday_hours') or data.get('saturdays_hours') or '')}</td></tr>"
        "<tr><th rowspan='2' style='border:1px solid #000;text-align:center;'>Day</th><th colspan='2' style='border:1px solid #000;text-align:center;'>A.M.</th><th colspan='2' style='border:1px solid #000;text-align:center;'>P.M.</th><th colspan='2' style='border:1px solid #000;text-align:center;'>Undertime</th></tr>"
        "<tr><th style='border:1px solid #000;text-align:center;'>Arrival</th><th style='border:1px solid #000;text-align:center;'>Departure</th><th style='border:1px solid #000;text-align:center;'>Arrival</th><th style='border:1px solid #000;text-align:center;'>Departure</th><th style='border:1px solid #000;text-align:center;'>Hours</th><th style='border:1px solid #000;text-align:center;'>Minutes</th></tr>"
        f"{''.join(xls_rows_html_parts)}"
        f"<tr style='font-weight:800;'><td colspan='5' style='border:1px solid #000;text-align:right;'>TOTAL</td><td style='border:1px solid #000;text-align:center;'>{_safe_excel_cell_html(total_ut_h)}</td><td style='border:1px solid #000;text-align:center;'>{_safe_excel_cell_html(total_ut_m)}</td></tr>"
        "<tr><td colspan='7' style='border:none;font-style:italic;font-size:8.5pt;padding-top:8px;'>I certify on my honor that the above is a true and correct report of the hours of work performed, record of which was made daily at the time of arrival and departure from office.</td></tr>"
        "<tr><td colspan='7' style='border:none;height:18px;border-bottom:1px solid #000;'></td></tr>"
        "<tr><td colspan='7' style='border:none;font-style:italic;font-size:8.5pt;padding-top:6px;'>VERIFIED as to the prescribed office hours:</td></tr>"
        f"<tr><td colspan='7' style='border:none;border-bottom:1px solid #000;text-align:center;font-weight:700;text-transform:uppercase;padding-top:12px;'>{_safe_excel_cell_html(data.get('school_head') or school.get('principal_name') or '')}</td></tr>"
        f"<tr><td colspan='7' style='border:none;text-align:center;font-size:8.5pt;font-weight:700;'>{_safe_excel_cell_html(data.get('school_head_title') or school.get('principal_title') or 'In Charge')}</td></tr>"
        "<tr><td colspan='7' style='border:none;text-align:center;font-style:italic;font-size:8pt;'>(See Instructions on back)</td></tr>"
        "</table>"
    )

    html = (
        f"<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        f"<title>Civil Service Form No. 48 - {teacher_name_esc}</title>"
        "<style>"
        "@page { size: A4 portrait; margin: 12mm; }"
        "body{font-family:'Times New Roman',Times,serif;font-size:10px;color:#000;background:#fff;margin:14px}"
        ".sheet{max-width:540px;margin:0 auto;border:1px solid #000;padding:14px 16px;background:#fff}"
        ".center{text-align:center}.title{font-size:14px;font-weight:900;letter-spacing:0.6px}"
        "table.dtr-grid{width:100%;border-collapse:collapse;margin-top:6px;font-family:Arial,sans-serif;font-size:9px}"
        "table.dtr-grid th,table.dtr-grid td{border:1px solid #000;padding:2.5px 4px;text-align:center}"
        "</style></head><body>"
        f"{csc_front_body}"
        f"{instructions_html}"
        "</body></html>"
    )

    return {
        "title": "Civil Service Form No. 48 — Daily Time Record",
        "sheet_title": f"DTR {data.get('month', '')} {data.get('year', '')}",
        "subtitle_lines": [],
        "headers": headers,
        "rows": rows,
        "footer_row": footer_row,
        "html": html,
        "doc_body_html": f"{csc_front_body}{instructions_html}",
        "xls_body_html": csc_xls_body,
        "omit_dmos_chrome": True,
        "school": school,
        "col_weights": [0.08, 0.16, 0.16, 0.16, 0.16, 0.14, 0.14],
    }


def build_sardo_export_bundle(payload: dict[str, Any]) -> dict[str, Any]:
    """Structured tabular + metadata bundle for 30-Day SARDO Risk List (.xls, .csv, .doc, .json)."""
    school = payload.get("school") or {}
    summary = payload.get("summary") or {}
    filters = payload.get("filters") or {}
    students = payload.get("students") or []
    headers = [
        "#",
        "LRN",
        "Student Full Name",
        "Grade & Section",
        "Homeroom Adviser",
        "30-Day Absences",
        "30-Day Late",
        "Consecutive Absences",
        "Risk Score",
        "Risk Status",
        "Guardian Name",
        "Guardian Contact",
        "4Ps Beneficiary",
        "Recommended Action",
    ]
    rows = [
        [
            idx,
            s.get("lrn", ""),
            s.get("full_name", ""),
            s.get("section_label", ""),
            s.get("adviser_name", "Unassigned"),
            s.get("absences_30d", 0),
            s.get("lates_30d", 0),
            s.get("consecutive_absences", 0),
            f"{s.get('risk_score', 0)}/100",
            s.get("risk_label") or s.get("risk_level", ""),
            s.get("guardian_name", ""),
            s.get("guardian_contact", ""),
            "Yes" if s.get("is_4ps_beneficiary") else "No",
            s.get("recommended_intervention", ""),
        ]
        for idx, s in enumerate(students, start=1)
    ]
    return {
        "title": "30-Day SARDO Risk List",
        "sheet_title": "30-Day SARDO Risk List",
        "subtitle_lines": [
            f"Reporting Window: {payload.get('window_display', '')} | Filters: {filters.get('summary_text', 'All At-Risk Students')}",
            f"Total Flagged: {summary.get('total_flagged', len(students))} | Critical SARDO: {summary.get('critical_sardo_count', 0)} | Early Warning: {summary.get('early_warning_count', 0)}",
        ],
        "headers": headers,
        "rows": rows,
        "summary_items": [
            ("Total Flagged", summary.get("total_flagged", len(students))),
            ("Critical SARDO", summary.get("critical_sardo_count", 0)),
            ("Early Warning", summary.get("early_warning_count", 0)),
        ],
        "signatories": payload.get("signatories") or {},
        "school": school,
        "generated_at": payload.get("generated_at", ""),
    }


def build_loafing_export_bundle(payload: dict[str, Any]) -> dict[str, Any]:
    """Structured tabular + metadata bundle for Loafing & Campus Monitoring Incident Report."""
    school = payload.get("school") or {}
    summary = payload.get("summary") or {}
    filters = payload.get("filters") or {}
    incidents = payload.get("incidents") or []
    headers = [
        "#",
        "Detected Date & Time",
        "Incident Type",
        "Person Involved",
        "Role / Context",
        "Details / Remarks",
        "Status",
        "Reviewed By",
        "Resolved Date & Time",
    ]
    rows = [
        [
            idx,
            inc.get("detected_at_display", "—"),
            inc.get("incident_type_label", ""),
            inc.get("person_name", "Unknown"),
            inc.get("person_context", ""),
            inc.get("details_text", ""),
            inc.get("status_label") or inc.get("status", ""),
            inc.get("reviewed_by_name", "—"),
            inc.get("resolved_at_display", "—"),
        ]
        for idx, inc in enumerate(incidents, start=1)
    ]
    return {
        "title": "Loafing and Campus Monitoring Incident Report",
        "sheet_title": "Loafing Incidents",
        "subtitle_lines": [
            f"Date Range: {payload.get('date_range_display', 'All Recorded Dates')} | Filters: {filters.get('summary_text', 'All Incidents')}",
            f"Total: {summary.get('total_incidents', len(incidents))} | Open Alerts: {summary.get('open_count', 0)} | Reviewed / Closed: {summary.get('resolved_count', 0)}",
        ],
        "headers": headers,
        "rows": rows,
        "summary_items": [
            ("Total Incidents", summary.get("total_incidents", len(incidents))),
            ("Open Alerts", summary.get("open_count", 0)),
            ("Reviewed / Closed", summary.get("resolved_count", 0)),
        ],
        "signatories": payload.get("signatories") or {},
        "school": school,
        "generated_at": payload.get("generated_at", ""),
    }


def build_division_export_bundle(payload: dict[str, Any], school: dict[str, Any]) -> dict[str, Any]:
    """Structured DepEd Division Data Export bundle for .pdf, .xls, .csv, .doc, .json."""
    schools_list = payload.get("schools") or []
    school_id = (
        schools_list[0].get("schoolId", "")
        if schools_list
        else school.get("school_id", "")
    )
    window = payload.get("reportingWindow") or {}
    school_year = window.get("schoolYear") or school.get("school_year", "")
    counts = payload.get("recordCounts") or {}

    headers = [
        "Event Date",
        "Learner ID",
        "Section Identifier",
        "Attendance Status",
        "Reason",
        "School ID",
        "School Year",
    ]
    rows: list[list[Any]] = []
    for evt in payload.get("studentSchoolAttendanceEvents") or []:
        section_ident = evt.get("sectionIdentifier") or (evt.get("sectionReference") or {}).get("sectionIdentifier", "")
        raw_desc = str(evt.get("attendanceEventCategoryDescriptor") or "")
        readable_status = raw_desc.split("#")[-1] if "#" in raw_desc else raw_desc
        rows.append(
            [
                evt.get("eventDate", ""),
                (evt.get("studentReference") or {}).get("studentUniqueId", ""),
                section_ident,
                readable_status,
                evt.get("attendanceEventReason", ""),
                school_id,
                school_year,
            ]
        )

    privacy_label = "RA 10173 Masked / Pseudonymized" if payload.get("privacyMode") == "GDPR_PSEUDONYMIZED" else "Standard Official"
    return {
        "title": "DepEd Division Attendance Data Export",
        "sheet_title": "Division Export",
        "subtitle_lines": [
            f"Reporting Window: {window.get('startDate', '')} to {window.get('endDate', '')} ({window.get('days', 30)} days) | School Year: {school_year}",
            f"Privacy Mode: {privacy_label} | Sections: {counts.get('sections', 0)} | Students: {counts.get('students', 0)} | Staff: {counts.get('staffs', 0)} | Attendance Events: {counts.get('studentSchoolAttendanceEvents', len(rows))}",
        ],
        "headers": headers,
        "rows": rows,
        "summary_items": [
            ("Sections", counts.get("sections", 0)),
            ("Students", counts.get("students", 0)),
            ("Enrollments", counts.get("studentSectionAssociations", 0)),
            ("Staff", counts.get("staffs", 0)),
            ("Daily Events", counts.get("studentSchoolAttendanceEvents", len(rows))),
        ],
        "signatories": {
            "prepared_by_name": school.get("principal_name", ""),
            "prepared_by_title": school.get("principal_title", "School Principal"),
            "approved_by_name": school.get("division", ""),
            "approved_by_title": "Schools Division Office",
        },
        "school": school,
        "col_weights": [0.13, 0.17, 0.14, 0.16, 0.18, 0.10, 0.12],
    }


def build_print_pack_office_bundle(payload: dict[str, Any]) -> dict[str, Any]:
    """Structured headers/rows/title for PrintPack .xls, .doc, and .pdf exports."""
    pack_type = payload["pack_type"]
    school = payload.get("school") or {}
    generated_at = payload.get("generated_at") or format_datetime_12h(timezone.localtime())
    generated_by = payload.get("generated_by") or ""
    signatories = {
        "prepared_by_name": generated_by,
        "prepared_by_title": "Prepared By",
        "approved_by_name": school.get("principal_name") or school.get("school_head", ""),
        "approved_by_title": school.get("principal_title") or "School Principal",
    }

    if pack_type == "CLASS_SCHEDULE":
        headers = ["Schedule Code", "Teacher", "Employee ID", "Grade & Section", "Subject Code", "Subject Title", "Days", "Time Range", "Room", "Weekly Hours", "School Year"]
        rows = [
            [
                p["schedule_code"], p["teacher_name"], p["employee_id"], p["section_label"],
                p["subject_code"], p["subject_title"], p["day_label"], p["time_range"],
                p["room_name"], f"{p['weekly_hours']:.2f}", p["school_year"],
            ]
            for p in payload.get("periods") or []
        ]
        s = payload.get("summary") or {}
        return {
            "title": "Official Teacher & Class Schedules",
            "sheet_title": "Class Schedules",
            "subtitle_lines": [f"Total Periods: {s.get('total_periods', len(rows))} | Teachers: {s.get('total_teachers', 0)} | Sections: {s.get('total_sections', 0)} | Weekly Hours: {s.get('total_weekly_hours', 0)}"],
            "headers": headers,
            "rows": rows,
            "signatories": signatories,
            "school": school,
            "generated_at": generated_at,
            "col_weights": [0.08, 0.14, 0.08, 0.12, 0.08, 0.14, 0.08, 0.11, 0.07, 0.05, 0.05],
        }

    if pack_type == "CLASS_LIST":
        headers = ["Section", "Adviser", "Room", "School Year", "#", "LRN", "Student Name", "Sex", "Birth Date", "Guardian", "Contact", "QR Status", "Attendance"]
        rows = []
        for cl in payload.get("class_lists") or []:
            for idx, st in enumerate(cl.get("students") or [], start=1):
                rows.append([
                    cl["section_label"], cl["adviser_name"], cl["room_name"], cl["school_year"],
                    idx, st["lrn"], st["full_name"], st["sex"], st["birth_date"],
                    st["guardian_name"], st["guardian_contact"], st["qr_status"], st["today_status"],
                ])
        s = payload.get("summary") or {}
        return {
            "title": "Official Section Class List",
            "sheet_title": "Class Lists",
            "subtitle_lines": [f"Sections: {s.get('total_sections', 0)} | Students: {s.get('total_students', len(rows))} (Male: {s.get('total_males', 0)}, Female: {s.get('total_females', 0)})"],
            "headers": headers,
            "rows": rows,
            "signatories": signatories,
            "school": school,
            "generated_at": generated_at,
            "col_weights": [0.10, 0.10, 0.06, 0.07, 0.03, 0.09, 0.15, 0.05, 0.07, 0.09, 0.07, 0.06, 0.06],
        }

    if pack_type == "QR_ID_CARDS":
        headers = ["School Name", "School Year", "Grade & Section", "Adviser", "LRN", "Student Name", "Sex", "QR Status", "Signed QR Payload"]
        rows = [
            [
                c["school_name"], c["school_year"], c["grade_section"], c["adviser_name"],
                c["lrn"], c["full_name"], c["sex"], c["qr_status"], c["qr_payload"],
            ]
            for c in payload.get("cards") or []
        ]
        return {
            "title": "Official Student QR ID Cards Directory",
            "sheet_title": "Student QR ID Cards",
            "subtitle_lines": [f"Total QR ID Cards: {len(rows)}"],
            "headers": headers,
            "rows": rows,
            "signatories": signatories,
            "school": school,
            "generated_at": generated_at,
            "col_weights": [0.12, 0.08, 0.12, 0.11, 0.10, 0.15, 0.05, 0.07, 0.20],
        }

    if pack_type == "TEACHER_DIRECTORY":
        headers = ["Employee ID", "Full Name", "Role", "Position", "Department", "Teaching Status", "Advisory Sections", "Classes", "Weekly Hours", "Contact", "Email", "Phone Binding"]
        rows = [
            [
                t["employee_id"], t["full_name"], t["role"], t["position"], t["department"],
                t["teaching_status"], t["advisory_label"], t["scheduled_periods_count"],
                t["weekly_hours"], t["contact_number"], t["email"], t["phone_status"],
            ]
            for t in payload.get("teachers") or []
        ]
        s = payload.get("summary") or {}
        return {
            "title": "School Teacher & Staff Directory",
            "sheet_title": "Teacher Directory",
            "subtitle_lines": [f"Total Staff: {s.get('total_teachers', len(rows))} | Teaching: {s.get('teaching_staff', 0)} | Non-Teaching: {s.get('non_teaching_staff', 0)} | Phones Bound: {s.get('bound_phones', 0)}"],
            "headers": headers,
            "rows": rows,
            "signatories": signatories,
            "school": school,
            "generated_at": generated_at,
            "col_weights": [0.08, 0.13, 0.07, 0.09, 0.09, 0.08, 0.11, 0.05, 0.06, 0.08, 0.09, 0.07],
        }

    # COMPLETE_TEACHER_PACKET
    headers = ["Record Type", "Teacher", "Employee ID", "Grade & Section", "Code / LRN", "Subject / Student Name", "Days / Sex", "Time / Birth Date", "Room / Contact", "Hours / Status"]
    rows = []
    for pkt in payload.get("packets") or []:
        for p in pkt.get("periods") or []:
            rows.append([
                "SCHEDULE", pkt["teacher_name"], pkt["employee_id"], p["section_label"],
                p["subject_code"], p["subject_title"], p["day_label"], p["time_range"],
                p["room_name"], f"{p['weekly_hours']} hrs",
            ])
        for cl in pkt.get("class_lists") or []:
            for st in cl.get("students") or []:
                rows.append([
                    "CLASS_LIST", pkt["teacher_name"], pkt["employee_id"], cl["section_label"],
                    st["lrn"], st["full_name"], st["sex"], st["birth_date"],
                    st["guardian_contact"], st["today_status"],
                ])
    s = payload.get("summary") or {}
    return {
        "title": "Complete Teacher Schedule & Class List Packet",
        "sheet_title": "Teacher Packet",
        "subtitle_lines": [f"Packets: {s.get('total_packets', 0)} | Periods: {s.get('total_periods', 0)} | Sections: {s.get('total_sections', 0)} | Students: {s.get('total_students', 0)}"],
        "headers": headers,
        "rows": rows,
        "signatories": signatories,
        "school": school,
        "generated_at": generated_at,
        "col_weights": [0.08, 0.13, 0.08, 0.11, 0.10, 0.16, 0.08, 0.10, 0.08, 0.08],
    }


_QR_NAVY_COLOR = colors.HexColor(NAVY_HEX)
_QR_BORDER_COLOR = colors.HexColor("#64748B")
_QR_SUBTLE_BORDER = colors.HexColor(BORDER_HEX)
_QR_TEXT_DARK = colors.HexColor("#0F172A")
_QR_TEXT_MUTED = colors.HexColor("#475569")
_QR_SUBHEAD_LIGHT = colors.HexColor("#DBEAFE")


class _QrCardPairRow(Flowable):
    """
    Ultra-fast ReportLab Flowable rendering 1 or 2 Student QR ID Cards directly onto the canvas.
    Avoids triple-nested Tables, QrCodeWidget Drawings, and duplicate image XObjects (~30x faster).
    """

    def __init__(
        self,
        cards: list[dict[str, Any]],
        content_width: float,
        logo_reader: Any = None,
        card_height: float = 148.0,
        row_gap: float = 8.0,
    ) -> None:
        super().__init__()
        self._cards = cards
        self._content_width = content_width
        self._logo_reader = logo_reader
        self._card_height = card_height
        self._row_gap = row_gap
        self.width = content_width
        self.height = card_height + row_gap

    @staticmethod
    def _clean(val: Any) -> str:
        return _XML_CTRL_RE.sub("", str(val if val is not None else "")).strip()

    def _draw_single_card(self, canv, card: dict[str, Any], x: float, y: float, card_w: float, card_h: float) -> None:
        navy = _QR_NAVY_COLOR
        border_col = _QR_BORDER_COLOR
        subtle_border = _QR_SUBTLE_BORDER
        text_dark = _QR_TEXT_DARK
        text_muted = _QR_TEXT_MUTED

        # Dashed cut border
        canv.saveState()
        canv.setFillColor(colors.white)
        canv.setStrokeColor(border_col)
        canv.setLineWidth(0.9)
        canv.setDash(3, 2)
        canv.roundRect(x, y, card_w, card_h, 5, stroke=1, fill=1)
        canv.setDash()

        # Navy top header bar
        header_h = 28.0
        header_y = y + card_h - header_h
        canv.setFillColor(navy)
        canv.rect(x + 0.6, header_y, card_w - 1.2, header_h - 0.6, stroke=0, fill=1)

        text_left = x + 8.0
        if self._logo_reader is not None:
            emblem_size = 20.0
            emblem_x = x + 7.0
            emblem_y = header_y + (header_h - emblem_size) / 2.0
            canv.setFillColor(colors.white)
            canv.roundRect(emblem_x - 1.0, emblem_y - 1.0, emblem_size + 2.0, emblem_size + 2.0, 2.5, stroke=0, fill=1)
            try:
                canv.drawImage(
                    self._logo_reader,
                    emblem_x,
                    emblem_y,
                    width=emblem_size,
                    height=emblem_size,
                    preserveAspectRatio=True,
                    mask="auto",
                )
            except Exception:
                pass
            text_left = emblem_x + emblem_size + 6.0

        school_name = self._clean(card.get("school_name") or "AttendSure School")
        avail_head_w = max(40.0, (x + card_w - 6.0) - text_left)
        head_lines = simpleSplit(school_name, "Helvetica-Bold", 7.3, avail_head_w)
        head_title = head_lines[0] if head_lines else school_name[:40]
        canv.setFillColor(colors.white)
        canv.setFont("Helvetica-Bold", 7.3)
        canv.drawString(text_left, header_y + 15.5, head_title)
        canv.setFillColor(_QR_SUBHEAD_LIGHT)
        canv.setFont("Helvetica-Bold", 6.2)
        canv.drawString(text_left, header_y + 6.0, "OFFICIAL STUDENT QR ID")

        # Body area: left student info, right crisp vector QR code
        body_top = header_y - 6.0
        qr_box_size = 92.0
        qr_box_x = x + card_w - qr_box_size - 9.0
        qr_box_y = y + (header_y - y - qr_box_size) / 2.0

        # QR white frame + cached unit-space vector QR operators (zero per-module Python loop)
        canv.setFillColor(colors.white)
        canv.setStrokeColor(subtle_border)
        canv.setLineWidth(0.6)
        canv.roundRect(qr_box_x, qr_box_y, qr_box_size, qr_box_size, 3, stroke=1, fill=1)

        module_count, qr_pdf_ops = get_qr_pdf_ops(str(card.get("qr_payload") or ""))
        quiet = 3.0
        inner_size = qr_box_size - 6.0
        cell_size = inner_size / float(module_count + (quiet * 2.0))
        origin_x = qr_box_x + 3.0 + (quiet * cell_size)
        top_y = qr_box_y + 3.0 + inner_size - (quiet * cell_size)

        canv.saveState()
        canv.setFillColor(colors.black)
        canv.translate(origin_x, top_y)
        canv.scale(cell_size, -cell_size)
        canv._code.append(qr_pdf_ops)
        canv.restoreState()

        # Left text details
        info_x = x + 9.0
        info_w = max(60.0, qr_box_x - info_x - 8.0)
        cursor_y = body_top - 9.0

        full_name = self._clean(card.get("full_name") or "")
        name_lines = simpleSplit(full_name, "Helvetica-Bold", 8.6, info_w)[:2]
        canv.setFillColor(text_dark)
        canv.setFont("Helvetica-Bold", 8.6)
        for line in name_lines:
            canv.drawString(info_x, cursor_y, line)
            cursor_y -= 10.5

        grade_sec = self._clean(card.get("grade_section") or "")
        sec_lines = simpleSplit(grade_sec, "Helvetica", 7.4, info_w)[:2]
        canv.setFillColor(text_muted)
        canv.setFont("Helvetica", 7.4)
        for line in sec_lines:
            canv.drawString(info_x, cursor_y, line)
            cursor_y -= 9.5

        cursor_y -= 2.0
        lrn_text = f"LRN: {self._clean(card.get('lrn') or '')}"
        canv.setFillColor(navy)
        canv.setFont("Helvetica-Bold", 7.8)
        canv.drawString(info_x, cursor_y, lrn_text[:28])
        cursor_y -= 11.5

        adviser_raw = f"Adviser: {self._clean(card.get('adviser_name') or 'Unassigned')}"
        adv_lines = simpleSplit(adviser_raw, "Helvetica", 6.8, info_w)[:2]
        canv.setFillColor(text_muted)
        canv.setFont("Helvetica", 6.8)
        for line in adv_lines:
            canv.drawString(info_x, cursor_y, line)
            cursor_y -= 8.8

        sy_val = self._clean(card.get("school_year") or "")
        if sy_val:
            canv.setFont("Helvetica", 6.6)
            canv.drawString(info_x, max(y + 18.0, cursor_y), f"SY {sy_val}"[:28])

        canv.setFillColor(navy)
        canv.setFont("Helvetica-Bold", 6.0)
        canv.drawString(info_x, y + 7.5, "SIGNED ATTENDSURE QR ID")
        canv.restoreState()

    def draw(self) -> None:
        gap = 10.0
        card_w = (self._content_width - gap) / 2.0
        y_base = self._row_gap
        for idx, card in enumerate(self._cards[:2]):
            x_pos = idx * (card_w + gap)
            self._draw_single_card(self.canv, card, x_pos, y_base, card_w, self._card_height)


def build_print_pack_pdf(payload: dict[str, Any]) -> bytes:
    """Build official ReportLab PDF for any PrintPack type (with real scannable QR cards & DMOS logos)."""
    pack_type = payload["pack_type"]
    school = payload.get("school") or {}
    generated_at = payload.get("generated_at") or format_datetime_12h(timezone.localtime())

    if pack_type == "QR_ID_CARDS":
        buf = io.BytesIO()
        doc = SimpleDocTemplate(
            buf,
            pagesize=A4,
            leftMargin=0.45 * inch,
            rightMargin=0.45 * inch,
            topMargin=0.45 * inch,
            bottomMargin=0.65 * inch,
            title="Official Student QR ID Cards",
            author="AttendSure",
        )
        content_width = A4[0] - (0.9 * inch)
        styles = _make_pdf_styles()
        story: list[Any] = []
        cards = payload.get("cards") or []
        _append_deped_header(
            story,
            styles,
            school,
            "OFFICIAL STUDENT QR ID CARDS",
            f"Total ID Cards: {len(cards)} | Cut along dashed borders",
            content_width,
        )
        left_logo_path, _, school_logo_path = _resolve_dmos_logos(school)
        card_logo_path = school_logo_path or left_logo_path
        logo_payload = get_cached_pdf_image_payload(card_logo_path, max_dim=120) if card_logo_path else None
        logo_reader = logo_payload[3] if logo_payload else None

        if not cards:
            story.append(_p_safe("No students matched your filter for QR ID cards.", styles["cell_center"]))
        else:
            for i in range(0, len(cards), 2):
                story.append(
                    _QrCardPairRow(
                        cards=cards[i : i + 2],
                        content_width=content_width,
                        logo_reader=logo_reader,
                    )
                )

        foot_text = f"AttendSure  |  Student QR ID Cards ({len(cards)})  |  Generated: {generated_at}"
        doc.build(story, canvasmaker=build_dmos_canvas_maker(school, foot_text))
        return buf.getvalue()

    bundle = build_print_pack_office_bundle(payload)
    return render_generic_table_pdf(
        title=bundle["title"],
        subtitle=bundle["subtitle_lines"][0] if bundle["subtitle_lines"] else "",
        headers=bundle["headers"],
        rows=bundle["rows"],
        school=school,
        col_weights=bundle.get("col_weights"),
        signatories=bundle.get("signatories"),
        generated_at=generated_at,
        footer_label=bundle["sheet_title"],
        landscape_mode=True,
    )
