# AttendSure Backend - 30-Day SARDO Risk List & Loafing Incident PDF Exporters
# File: D:\AttendSure_V3\backend\apps\reports\exports\risk_and_incident_pdfs.py

from __future__ import annotations

import io
from typing import Any

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.units import inch
from reportlab.platypus import LongTable, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

from .pdf_base import (
    BORDER_HEX,
    NAVY_HEX,
    SLATE_BG_HEX,
    _DANGER_BG_HEX,
    _DANGER_HEX,
    _INFO_HEX,
    _NumberedCanvas,
    _STRIPE_BG_HEX,
    _SUCCESS_BG_HEX,
    _SUCCESS_HEX,
    _WARNING_BG_HEX,
    _WARNING_HEX,
    _append_deped_header,
    _append_report_signatory_block,
    _fast_pdf_cell,
    _make_pdf_styles,
    _p_safe,
    _p_safe_colored_bold,
    _p_safe_two_lines,
    _school_header_subtitle,
)


def build_sardo_risk_list_pdf(payload: dict[str, Any]) -> bytes:
    """Build official A4 Landscape PDF for the 30-Day SARDO Risk List."""
    buf = io.BytesIO()
    page_size = landscape(A4)
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=0.4 * inch,
        rightMargin=0.4 * inch,
        topMargin=0.4 * inch,
        bottomMargin=0.65 * inch,
        title="30-Day SARDO Risk List",
        author="AttendSure",
    )
    content_width = page_size[0] - (0.8 * inch)
    styles = _make_pdf_styles()
    empty_style = ParagraphStyle(
        "SardoEmpty",
        parent=styles["cell_center"],
        fontName="Helvetica-Oblique",
        fontSize=8.5,
        textColor=colors.HexColor("#475569"),
    )
    story: list[Any] = []

    school = payload.get("school", {})
    filters = payload.get("filters", {})
    summary = payload.get("summary", {})
    students = payload.get("students") or []
    generated_at = str(payload.get("generated_at") or "")

    _append_deped_header(
        story,
        styles,
        school,
        "30-Day SARDO Risk List",
        _school_header_subtitle(school),
        content_width,
    )

    meta_tbl = Table(
        [
            [
                _p_safe("Active School Year:", styles["cell_bold"]),
                _p_safe(payload.get("school_year") or "—", styles["cell"]),
                _p_safe("30-Day Coverage Range:", styles["cell_bold"]),
                _p_safe(payload.get("coverage_range") or "Last 30 Days", styles["cell"]),
            ],
            [
                _p_safe("Applied Filters:", styles["cell_bold"]),
                _p_safe(filters.get("summary_text") or "All Students", styles["cell"]),
                _p_safe("Generated Date & Time:", styles["cell_bold"]),
                _p_safe(generated_at or "—", styles["cell"]),
            ],
        ],
        colWidths=[
            content_width * 0.14,
            content_width * 0.42,
            content_width * 0.17,
            content_width * 0.27,
        ],
    )
    meta_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor(SLATE_BG_HEX)),
                ("BACKGROUND", (2, 0), (2, -1), colors.HexColor(SLATE_BG_HEX)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
            ]
        )
    )
    story.append(meta_tbl)
    story.append(Spacer(1, 7))

    total_flagged = int(summary.get("total_flagged", len(students)))
    total_eval = int(summary.get("total_evaluated", 0))
    crit_count = int(summary.get("critical_sardo_count", 0))
    warn_count = int(summary.get("early_warning_count", 0))

    summary_tbl = Table(
        [
            [
                _p_safe_two_lines(
                    f"Total Flagged Students: {total_flagged}",
                    f"Evaluated {total_eval} active enrolled student(s)",
                    styles["cell_center"],
                ),
                Paragraph(
                    f'<font color="{_DANGER_HEX}"><b>Critical SARDO: {crit_count}</b></font>'
                    '<br/><font size="6.7" color="#475569">High dropout risk — immediate action</font>',
                    styles["cell_center"],
                ),
                Paragraph(
                    f'<font color="{_WARNING_HEX}"><b>Early Warning: {warn_count}</b></font>'
                    '<br/><font size="6.7" color="#475569">Adviser counseling &amp; follow-up</font>',
                    styles["cell_center"],
                ),
            ]
        ],
        colWidths=[content_width / 3.0] * 3,
    )
    summary_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("BACKGROUND", (0, 0), (0, 0), colors.HexColor(SLATE_BG_HEX)),
                ("BACKGROUND", (1, 0), (1, 0), colors.HexColor(_DANGER_BG_HEX)),
                ("BACKGROUND", (2, 0), (2, 0), colors.HexColor(_WARNING_BG_HEX)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
                ("LEFTPADDING", (0, 0), (-1, -1), 6),
                ("RIGHTPADDING", (0, 0), (-1, -1), 6),
            ]
        )
    )
    story.append(summary_tbl)
    story.append(Spacer(1, 8))

    rows: list[list[Any]] = [
        [
            _p_safe("#", styles["th_center"]),
            _p_safe("LRN", styles["th"]),
            _p_safe("Student Name", styles["th"]),
            _p_safe("Grade & Section", styles["th"]),
            _p_safe("Adviser", styles["th"]),
            _p_safe("Absences (30d)", styles["th_center"]),
            _p_safe("Cutting (30d)", styles["th_center"]),
            _p_safe("Late (30d)", styles["th_center"]),
            _p_safe("Risk Score", styles["th_center"]),
            _p_safe("Risk Level", styles["th_center"]),
        ]
    ]

    table_styles: list[Any] = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTNAME", (2, 1), (2, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, -1), 7.6),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (5, 1), (7, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]

    sardo_col_widths = [
        content_width * 0.04,
        content_width * 0.11,
        content_width * 0.19,
        content_width * 0.14,
        content_width * 0.14,
        content_width * 0.07,
        content_width * 0.07,
        content_width * 0.07,
        content_width * 0.07,
        content_width * 0.10,
    ]
    sardo_limits = [max(6, int((cw - 8.0) / 4.7)) for cw in sardo_col_widths]

    if students:
        for idx, st in enumerate(students, start=1):
            is_crit = str(st.get("risk_level") or "").upper() == "CRITICAL_SARDO"
            late_days = int(st.get("late_days_30d", 0))
            m_lates = int(st.get("morning_late_scans_30d", 0))
            late_display = f"{late_days} ({m_lates} AM)" if m_lates > 0 else str(late_days)
            risk_label = st.get("risk_level_label") or ("Critical SARDO" if is_crit else "Early Warning")
            risk_color = _DANGER_HEX if is_crit else _WARNING_HEX

            rows.append(
                [
                    str(idx),
                    _fast_pdf_cell(st.get("lrn") or "-", styles["cell"], max_plain_len=sardo_limits[1]),
                    _fast_pdf_cell(st.get("full_name") or "-", styles["cell_bold"], max_plain_len=sardo_limits[2]),
                    _fast_pdf_cell(st.get("section") or "-", styles["cell"], max_plain_len=sardo_limits[3]),
                    _fast_pdf_cell(st.get("adviser_name") or "Unassigned", styles["cell"], max_plain_len=sardo_limits[4]),
                    str(st.get("absent_days_30d", 0)),
                    str(st.get("cutting_days_30d", 0)),
                    _fast_pdf_cell(late_display, styles["cell_center"], max_plain_len=sardo_limits[7]),
                    _p_safe_colored_bold(f"{st.get('risk_score', 0)}%", styles["cell_center"], risk_color),
                    _p_safe_colored_bold(risk_label, styles["cell_center"], risk_color),
                ]
            )
        table_styles.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    else:
        rows.append(
            [
                _p_safe("No students flagged under the selected filters.", empty_style),
                "",
                "",
                "",
                "",
                "",
                "",
                "",
                "",
                "",
            ]
        )
        table_styles.extend(
            [
                ("SPAN", (0, 1), (-1, 1)),
                ("TOPPADDING", (0, 1), (-1, 1), 16),
                ("BOTTOMPADDING", (0, 1), (-1, 1), 16),
                ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor(_STRIPE_BG_HEX)),
            ]
        )

    tbl = LongTable(
        rows,
        colWidths=sardo_col_widths,
        repeatRows=1,
    )
    tbl.setStyle(TableStyle(table_styles))
    story.append(tbl)

    _append_report_signatory_block(story, styles, payload.get("signatories", {}), content_width)

    footer_left = f"AttendSure  |  30-Day SARDO Risk List  |  Generated: {generated_at}"
    doc.build(
        story,
        canvasmaker=lambda *a, **kw: _NumberedCanvas(
            *a, footer_left=footer_left, school=school, **kw
        ),
    )
    return buf.getvalue()


def build_loafing_incident_report_pdf(payload: dict[str, Any]) -> bytes:
    """Build official A4 Landscape PDF for the Loafing and Campus Monitoring Incident Report."""
    buf = io.BytesIO()
    page_size = landscape(A4)
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=0.4 * inch,
        rightMargin=0.4 * inch,
        topMargin=0.4 * inch,
        bottomMargin=0.65 * inch,
        title="Loafing and Campus Monitoring Incident Report",
        author="AttendSure",
    )
    content_width = page_size[0] - (0.8 * inch)
    styles = _make_pdf_styles()
    empty_style = ParagraphStyle(
        "LoafingEmpty",
        parent=styles["cell_center"],
        fontName="Helvetica-Oblique",
        fontSize=8.5,
        textColor=colors.HexColor("#475569"),
    )
    story: list[Any] = []

    school = payload.get("school", {})
    filters = payload.get("filters", {})
    summary = payload.get("summary", {})
    by_type = summary.get("by_type") or {}
    incidents = payload.get("incidents") or []
    generated_at = str(payload.get("generated_at") or "")

    _append_deped_header(
        story,
        styles,
        school,
        "Loafing and Campus Monitoring Incident Report",
        _school_header_subtitle(school),
        content_width,
    )

    meta_tbl = Table(
        [
            [
                _p_safe("Date Range:", styles["cell_bold"]),
                _p_safe(payload.get("date_range_display") or "All Recorded Dates", styles["cell"]),
                _p_safe("Generated Date & Time:", styles["cell_bold"]),
                _p_safe(generated_at or "—", styles["cell"]),
            ],
            [
                _p_safe("Applied Filters:", styles["cell_bold"]),
                _p_safe(filters.get("summary_text") or "All Incidents", styles["cell"]),
                "",
                "",
            ],
        ],
        colWidths=[
            content_width * 0.13,
            content_width * 0.43,
            content_width * 0.17,
            content_width * 0.27,
        ],
    )
    meta_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("BACKGROUND", (0, 0), (0, -1), colors.HexColor(SLATE_BG_HEX)),
                ("BACKGROUND", (2, 0), (2, 0), colors.HexColor(SLATE_BG_HEX)),
                ("SPAN", (1, 1), (3, 1)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("LEFTPADDING", (0, 0), (-1, -1), 5),
                ("RIGHTPADDING", (0, 0), (-1, -1), 5),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
            ]
        )
    )
    story.append(meta_tbl)
    story.append(Spacer(1, 7))

    total_inc = int(summary.get("total_incidents", len(incidents)))
    open_inc = int(summary.get("open_count", 0))
    resolved_inc = int(summary.get("resolved_count", 0))

    top_summary_tbl = Table(
        [
            [
                _p_safe_colored_bold(f"Total Incidents: {total_inc}", styles["cell_center"], NAVY_HEX),
                _p_safe_colored_bold(f"Open Alerts: {open_inc}", styles["cell_center"], _DANGER_HEX),
                _p_safe_colored_bold(f"Resolved Incidents: {resolved_inc}", styles["cell_center"], _SUCCESS_HEX),
            ]
        ],
        colWidths=[content_width / 3.0] * 3,
    )
    top_summary_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("BACKGROUND", (0, 0), (0, 0), colors.HexColor(SLATE_BG_HEX)),
                ("BACKGROUND", (1, 0), (1, 0), colors.HexColor(_DANGER_BG_HEX)),
                ("BACKGROUND", (2, 0), (2, 0), colors.HexColor(_SUCCESS_BG_HEX)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 4.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4.5),
            ]
        )
    )
    story.append(top_summary_tbl)

    type_summary_tbl = Table(
        [
            [
                _p_safe(
                    f"Teacher Outside School Boundary: {int(by_type.get('TEACHER_OUTSIDE_GEOFENCE', 0))}",
                    styles["cell_center"],
                ),
                _p_safe(
                    f"Teacher Phone Signal Lost: {int(by_type.get('TEACHER_SIGNAL_LOST', 0))}",
                    styles["cell_center"],
                ),
                _p_safe(
                    f"Student Class Cutting: {int(by_type.get('STUDENT_CUTTING_CLASS', 0))}",
                    styles["cell_center"],
                ),
                _p_safe(
                    f"Expired Pass: {int(by_type.get('EXPIRED_EXIT_PASS', 0))}",
                    styles["cell_center"],
                ),
            ]
        ],
        colWidths=[content_width / 4.0] * 4,
    )
    type_summary_tbl.setStyle(
        TableStyle(
            [
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(_STRIPE_BG_HEX)),
                ("VALIGN", (0, 0), (-1, -1), "MIDDLE"),
                ("TOPPADDING", (0, 0), (-1, -1), 3.5),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
                ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(type_summary_tbl)
    story.append(Spacer(1, 8))

    rows: list[list[Any]] = [
        [
            _p_safe("#", styles["th_center"]),
            _p_safe("Detected Date & Time", styles["th"]),
            _p_safe("Incident Type", styles["th"]),
            _p_safe("Person Involved", styles["th"]),
            _p_safe("Details / Remarks", styles["th"]),
            _p_safe("Status", styles["th_center"]),
            _p_safe("Reviewed By", styles["th"]),
            _p_safe("Resolved Date & Time", styles["th"]),
        ]
    ]

    table_styles: list[Any] = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTNAME", (2, 1), (2, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, -1), 7.6),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3.5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
    ]

    loaf_col_widths = [
        content_width * 0.04,
        content_width * 0.12,
        content_width * 0.14,
        content_width * 0.18,
        content_width * 0.23,
        content_width * 0.09,
        content_width * 0.10,
        content_width * 0.10,
    ]
    loaf_limits = [max(6, int((cw - 8.0) / 4.7)) for cw in loaf_col_widths]

    if incidents:
        for idx, inc in enumerate(incidents, start=1):
            st_code = str(inc.get("status") or "").upper()
            if st_code in ("OPEN", "CONFIRMED_LOAFING"):
                st_color = _DANGER_HEX
            elif st_code == "RETURNED":
                st_color = _SUCCESS_HEX
            elif st_code == "EXCUSED":
                st_color = _INFO_HEX
            else:
                st_color = "#0F172A"

            rows.append(
                [
                    str(idx),
                    _fast_pdf_cell(inc.get("detected_at_display") or "-", styles["cell"], max_plain_len=loaf_limits[1]),
                    _fast_pdf_cell(inc.get("incident_type_label") or "-", styles["cell_bold"], max_plain_len=loaf_limits[2]),
                    _p_safe_two_lines(
                        inc.get("person_name") or "Unknown",
                        inc.get("person_context") or "",
                        styles["cell"],
                    ),
                    _fast_pdf_cell(inc.get("details_text") or "-", styles["cell"], max_plain_len=loaf_limits[4]),
                    _p_safe_colored_bold(
                        inc.get("status_label") or st_code or "-",
                        styles["cell_center"],
                        st_color,
                    ),
                    _fast_pdf_cell(inc.get("reviewed_by_name") or "-", styles["cell"], max_plain_len=loaf_limits[6]),
                    _fast_pdf_cell(inc.get("resolved_at_display") or "-", styles["cell"], max_plain_len=loaf_limits[7]),
                ]
            )
        table_styles.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    else:
        rows.append(
            [
                _p_safe("No loafing incidents recorded for the selected filters.", empty_style),
                "",
                "",
                "",
                "",
                "",
                "",
                "",
            ]
        )
        table_styles.extend(
            [
                ("SPAN", (0, 1), (-1, 1)),
                ("TOPPADDING", (0, 1), (-1, 1), 16),
                ("BOTTOMPADDING", (0, 1), (-1, 1), 16),
                ("BACKGROUND", (0, 1), (-1, 1), colors.HexColor(_STRIPE_BG_HEX)),
            ]
        )

    tbl = LongTable(
        rows,
        colWidths=loaf_col_widths,
        repeatRows=1,
    )
    tbl.setStyle(TableStyle(table_styles))
    story.append(tbl)

    _append_report_signatory_block(story, styles, payload.get("signatories", {}), content_width)

    footer_left = f"AttendSure  |  Loafing Incident Report  |  Generated: {generated_at}"
    doc.build(
        story,
        canvasmaker=lambda *a, **kw: _NumberedCanvas(
            *a, footer_left=footer_left, school=school, **kw
        ),
    )
    return buf.getvalue()
