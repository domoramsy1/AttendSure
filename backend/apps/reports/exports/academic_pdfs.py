# AttendSure Backend - Academic Record & Attendance History PDF Exporters
# File: D:\AttendSure_V3\backend\apps\reports\exports\academic_pdfs.py

from __future__ import annotations

import io
from typing import Any

from django.utils import timezone
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import inch
from reportlab.platypus import LongTable, SimpleDocTemplate, Spacer, Table, TableStyle

from common.time_utils import format_datetime_12h
from .pdf_base import (
    BORDER_HEX,
    NAVY_HEX,
    SLATE_BG_HEX,
    _STRIPE_BG_HEX,
    _append_deped_header,
    _append_signatory_block,
    _fast_pdf_cell,
    _make_pdf_styles,
    _p,
    build_dmos_canvas_maker,
)


def build_student_academic_record_pdf(payload: dict[str, Any], section_mode: str = "full") -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=0.45 * inch,
        rightMargin=0.45 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.65 * inch,
    )
    content_width = A4[0] - (0.9 * inch)
    styles = _make_pdf_styles()
    story: list[Any] = []

    school = payload.get("school", {})
    stu = payload.get("student", {})
    curr = payload.get("current_enrollment")
    sy_label = (curr.get("school_year_label") if curr else "") or school.get("school_year", "")

    doc_title = (
        "STUDENT MULTI-YEAR ACADEMIC HISTORY (SF10-ALIGNED)"
        if section_mode == "history"
        else "STUDENT ENROLLMENT & CLASS LOAD RECORD"
    )
    _append_deped_header(story, styles, school, doc_title, sy_label, content_width)

    # Student General Information Grid
    age_val = stu.get("age")
    age_label = f"{age_val} yrs" if age_val not in (None, "") else "—"
    info_rows: list[list[Any]] = [
        [
            _p("LRN (12 Digits):", styles["cell_bold"]),
            _p(stu.get("lrn", "—"), styles["cell"]),
            _p("Student Full Name:", styles["cell_bold"]),
            _p(stu.get("full_name", "—"), styles["cell_bold"]),
        ],
        [
            _p("Sex / Age:", styles["cell_bold"]),
            _p(f"{stu.get('sex') or '—'} / {age_label}", styles["cell"]),
            _p("Date of Birth:", styles["cell_bold"]),
            _p(stu.get("birth_date_display", "—"), styles["cell"]),
        ],
        [
            _p("Home Address:", styles["cell_bold"]),
            _p(stu.get("home_address", "—"), styles["cell"]),
            _p("Contact Number:", styles["cell_bold"]),
            _p(stu.get("contact_number", "—"), styles["cell"]),
        ],
    ]
    if curr:
        info_rows.extend(
            [
                [
                    _p("Education Level:", styles["cell_bold"]),
                    _p(curr.get("education_level", "—"), styles["cell"]),
                    _p("Grade & Section:", styles["cell_bold"]),
                    _p(curr.get("section_label", "—"), styles["cell_bold"]),
                ],
                [
                    _p("Homeroom Adviser:", styles["cell_bold"]),
                    _p(curr.get("adviser_name", "—"), styles["cell"]),
                    _p("Enrollment Status:", styles["cell_bold"]),
                    _p(curr.get("enrollment_status_label", "—"), styles["cell_bold"]),
                ],
            ]
        )
        if curr.get("is_shs"):
            info_rows.append(
                [
                    _p("SHS Curriculum / Track:", styles["cell_bold"]),
                    _p(f"{curr.get('curriculum_label', '')} — {curr.get('shs_track', '')}", styles["cell"]),
                    _p(f"{curr.get('shs_strand_or_cluster_label', 'Strand')} / Semester:", styles["cell_bold"]),
                    _p(f"{curr.get('shs_strand_or_cluster', '—')} ({curr.get('semester_label', '')})", styles["cell"]),
                ]
            )

    info_tbl = Table(
        info_rows,
        colWidths=[content_width * 0.19, content_width * 0.31, content_width * 0.19, content_width * 0.31],
    )
    info_tbl.setStyle(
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
    story.append(info_tbl)
    story.append(Spacer(1, 10))

    # Section A: Current Class Load Slip
    if section_mode in ("full", "slip") and curr:
        story.append(
            _p(
                f"Enrolled Subjects & Class Schedule — {curr.get('school_year_label', '')} ({curr.get('semester_label', '')})",
                styles["section_heading"],
            )
        )
        story.append(Spacer(1, 4))

        subj_rows: list[list[Any]] = [
            [
                _p("#", styles["th_center"]),
                _p("Subject Code", styles["th"]),
                _p("Learning Area / Subject Title", styles["th"]),
                _p("Type", styles["th"]),
                _p("Section", styles["th"]),
                _p("Days & Time / Room", styles["th"]),
                _p("Subject Teacher", styles["th"]),
            ]
        ]
        subjects = curr.get("subjects") or []
        if subjects:
            for s in subjects:
                subj_rows.append(
                    [
                        _p(s.get("row_number", ""), styles["cell_center"]),
                        _p(s.get("subject_code", ""), styles["cell_bold"]),
                        _p(s.get("subject_title", ""), styles["cell"]),
                        _p(s.get("subject_type", "Core"), styles["cell"]),
                        _p(s.get("section_name", ""), styles["cell"]),
                        _p(s.get("days_time_room", "—"), styles["cell"]),
                        _p(s.get("teacher_name", "Unassigned"), styles["cell"]),
                    ]
                )
        else:
            subj_rows.append(
                [
                    _p("—", styles["cell_center"]),
                    _p("No scheduled subjects found for this enrollment.", styles["cell"]),
                    "",
                    "",
                    "",
                    "",
                    "",
                ]
            )
        subj_rows.append(
            [
                "",
                _p("TOTAL ENROLLED SUBJECTS", styles["cell_bold"]),
                _p(str(curr.get("total_subjects", 0)), styles["cell_bold"]),
                "",
                "",
                "",
                "",
            ]
        )

        load_tbl = Table(
            subj_rows,
            colWidths=[
                content_width * 0.05,
                content_width * 0.12,
                content_width * 0.25,
                content_width * 0.10,
                content_width * 0.11,
                content_width * 0.21,
                content_width * 0.16,
            ],
            repeatRows=1,
        )
        load_style_cmds = [
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
            ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor(SLATE_BG_HEX)),
            ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ("RIGHTPADDING", (0, 0), (-1, -1), 4),
            ("TOPPADDING", (0, 0), (-1, -1), 3.5),
            ("BOTTOMPADDING", (0, 0), (-1, -1), 3.5),
        ]
        if not subjects:
            load_style_cmds.append(("SPAN", (1, 1), (-1, 1)))
        load_tbl.setStyle(TableStyle(load_style_cmds))
        story.append(load_tbl)
        story.append(Spacer(1, 10))

    # Section B: Multi-Year Academic History (SF10-Aligned)
    if section_mode in ("full", "history"):
        story.append(_p("Multi-Year Academic Record / History (SF10-Aligned)", styles["section_heading"]))
        story.append(Spacer(1, 4))
        groups = payload.get("academic_history") or []
        if not groups:
            story.append(_p("No historical school year enrollment records found.", styles["cell"]))
        for grp in groups:
            story.append(_p(grp.get("group_header", ""), styles["cell_bold"]))
            story.append(Spacer(1, 2))
            h_rows: list[list[Any]] = [
                [
                    _p("#", styles["th_center"]),
                    _p("School Year & Term", styles["th"]),
                    _p("Subject Code", styles["th"]),
                    _p("Learning Area / Subject Title", styles["th"]),
                    _p("Section", styles["th"]),
                    _p("Subject Teacher", styles["th"]),
                    _p("Final Remark / Status", styles["th"]),
                ]
            ]
            for s in grp.get("subjects") or []:
                h_rows.append(
                    [
                        _p(s.get("row_number", ""), styles["cell_center"]),
                        _p(s.get("school_year_term", ""), styles["cell"]),
                        _p(s.get("subject_code", ""), styles["cell_bold"]),
                        _p(s.get("subject_title", ""), styles["cell"]),
                        _p(s.get("section_name", ""), styles["cell"]),
                        _p(s.get("teacher_name", "Unassigned"), styles["cell"]),
                        _p(s.get("final_remark", "Enrolled"), styles["cell_bold"]),
                    ]
                )
            h_rows.append(
                [
                    "",
                    _p(f"Total Subjects: {grp.get('total_subjects', 0)}", styles["cell_bold"]),
                    "",
                    _p(f"Adviser: {grp.get('adviser_name', 'Unassigned')}", styles["cell"]),
                    "",
                    _p("Overall Remark:", styles["cell_bold"]),
                    _p(grp.get("overall_remark", "Enrolled"), styles["cell_bold"]),
                ]
            )
            h_tbl = Table(
                h_rows,
                colWidths=[
                    content_width * 0.05,
                    content_width * 0.18,
                    content_width * 0.11,
                    content_width * 0.25,
                    content_width * 0.11,
                    content_width * 0.16,
                    content_width * 0.14,
                ],
                repeatRows=1,
            )
            h_tbl.setStyle(
                TableStyle(
                    [
                        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E3A5F")),
                        ("BACKGROUND", (0, -1), (-1, -1), colors.HexColor(SLATE_BG_HEX)),
                        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                        ("VALIGN", (0, 0), (-1, -1), "TOP"),
                        ("LEFTPADDING", (0, 0), (-1, -1), 4),
                        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                        ("TOPPADDING", (0, 0), (-1, -1), 3),
                        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                    ]
                )
            )
            story.append(h_tbl)
            story.append(Spacer(1, 8))

    _append_signatory_block(
        story,
        styles,
        payload.get("signatories", {}),
        payload.get("generated_at", ""),
        payload.get("lrn_reference_code", ""),
        content_width,
    )
    footer_left = f"AttendSure  |  Student Academic Record  |  LRN: {stu.get('lrn', '')}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school, footer_left))
    return buf.getvalue()


def build_bulk_academic_directory_pdf(payload: dict[str, Any], filter_summary: str) -> bytes:
    buf = io.BytesIO()
    page_size = landscape(A4)
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=0.4 * inch,
        rightMargin=0.4 * inch,
        topMargin=0.4 * inch,
        bottomMargin=0.65 * inch,
    )
    content_width = page_size[0] - (0.8 * inch)
    styles = _make_pdf_styles()
    story: list[Any] = []

    school = payload.get("school", {})
    _append_deped_header(
        story,
        styles,
        school,
        "STUDENT ACADEMIC RECORDS & ENROLLMENT DIRECTORY",
        filter_summary,
        content_width,
    )

    rows: list[list[Any]] = [
        [
            _p("#", styles["th_center"]),
            _p("LRN", styles["th"]),
            _p("Student Full Name", styles["th"]),
            _p("Sex", styles["th_center"]),
            _p("Level / Grade & Section", styles["th"]),
            _p("School Year", styles["th"]),
            _p("Adviser", styles["th"]),
            _p("Subjects", styles["th_center"]),
            _p("Status", styles["th"]),
        ]
    ]
    col_widths = [
        content_width * 0.04,
        content_width * 0.12,
        content_width * 0.21,
        content_width * 0.06,
        content_width * 0.18,
        content_width * 0.10,
        content_width * 0.14,
        content_width * 0.06,
        content_width * 0.09,
    ]
    avail_widths = [max(12.0, cw - 8.0) for cw in col_widths]
    limits = [max(6, int(aw / 4.7)) for aw in avail_widths]

    students = payload.get("students") or []
    for idx, s in enumerate(students, start=1):
        rows.append(
            [
                str(idx),
                _fast_pdf_cell(s.get("lrn", ""), styles["cell"], max_plain_len=limits[1], col_width=avail_widths[1]),
                _fast_pdf_cell(s.get("full_name", ""), styles["cell_bold"], max_plain_len=limits[2], col_width=avail_widths[2]),
                _fast_pdf_cell(s.get("sex", ""), styles["cell_center"], max_plain_len=limits[3], col_width=avail_widths[3]),
                _fast_pdf_cell(f"{s.get('section_label', '')} ({s.get('education_level', '')})", styles["cell"], max_plain_len=limits[4], col_width=avail_widths[4]),
                _fast_pdf_cell(s.get("school_year_label", ""), styles["cell"], max_plain_len=limits[5], col_width=avail_widths[5]),
                _fast_pdf_cell(s.get("adviser_name", "Unassigned"), styles["cell"], max_plain_len=limits[6], col_width=avail_widths[6]),
                str(s.get("enrolled_subjects_count", 0)),
                _fast_pdf_cell(s.get("enrollment_status_label", ""), styles["cell"], max_plain_len=limits[8], col_width=avail_widths[8]),
            ]
        )
    if not students:
        rows.append([_p("No student academic records matched the selected filter.", styles["cell"]), "", "", "", "", "", "", "", ""])

    tbl = LongTable(
        rows,
        colWidths=col_widths,
        repeatRows=1,
    )
    tbl_style_cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTNAME", (2, 1), (2, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, -1), 7.6),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("ALIGN", (0, 1), (0, -1), "CENTER"),
        ("ALIGN", (3, 1), (3, -1), "CENTER"),
        ("ALIGN", (7, 1), (7, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]
    if students:
        tbl_style_cmds.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    if len(rows) == 2 and all(cell == "" for cell in rows[1][1:]):
        tbl_style_cmds.append(("SPAN", (0, 1), (-1, 1)))
    tbl.setStyle(TableStyle(tbl_style_cmds))
    story.append(tbl)
    _append_signatory_block(
        story,
        styles,
        {
            "prepared_by_name": payload.get("generated_by") or "",
            "prepared_by_title": "Homeroom Adviser / School Registrar",
            "approved_by_name": school.get("principal_name", ""),
            "approved_by_title": school.get("principal_title", "School Principal"),
        },
        payload.get("generated_at") or format_datetime_12h(timezone.localtime()),
        f"TOTAL-{len(students)}",
        content_width,
    )
    footer_left = f"AttendSure  |  Student Academic Directory  |  Total: {len(students)}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school, footer_left))
    return buf.getvalue()


def build_personal_attendance_pdf(payload: dict[str, Any]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=0.45 * inch,
        rightMargin=0.45 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.65 * inch,
    )
    content_width = A4[0] - (0.9 * inch)
    styles = _make_pdf_styles()
    story: list[Any] = []

    school = payload.get("school", {})
    u = payload.get("user_info", {})
    f = payload.get("filters", {})
    s = payload.get("summary", {})

    _append_deped_header(
        story,
        styles,
        school,
        "PERSONAL ATTENDANCE HISTORY REPORT",
        f"Range: {f.get('date_range_label', 'All Time')} | Status Filter: {f.get('status', 'ALL')}",
        content_width,
    )

    meta_tbl = Table(
        [
            [
                _p("Name:", styles["cell_bold"]),
                _p(u.get("full_name", "—"), styles["cell_bold"]),
                _p("Employee ID:", styles["cell_bold"]),
                _p(u.get("employee_id", "—"), styles["cell"]),
            ],
            [
                _p("Position / Role:", styles["cell_bold"]),
                _p(f"{u.get('position', '')} ({u.get('role', '')})", styles["cell"]),
                _p("Department:", styles["cell_bold"]),
                _p(u.get("department", "—"), styles["cell"]),
            ],
            [
                _p("First Recorded Date:", styles["cell_bold"]),
                _p(s.get("first_recorded_display", "—"), styles["cell"]),
                _p("Attendance Rate:", styles["cell_bold"]),
                _p(
                    f"{s.get('attendance_rate', 0)}% ({s.get('total_days_logged', 0)} days logged | "
                    f"Present: {s.get('present_count', 0)}, Late: {s.get('late_count', 0)}, "
                    f"Early Out: {s.get('early_out_count', 0)}, On Leave: {s.get('leave_count', 0)}, "
                    f"Absent: {s.get('absent_count', 0)})",
                    styles["cell_bold"],
                ),
            ],
        ],
        colWidths=[content_width * 0.18, content_width * 0.32, content_width * 0.18, content_width * 0.32],
    )
    meta_tbl.setStyle(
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
    story.append(meta_tbl)
    story.append(Spacer(1, 8))

    rows: list[list[Any]] = [
        [
            _p("Date", styles["th"]),
            _p("Day", styles["th"]),
            _p("School Year", styles["th"]),
            _p("Time In", styles["th_center"]),
            _p("Time Out", styles["th_center"]),
            _p("Verification Method", styles["th"]),
            _p("Status", styles["th_center"]),
            _p("Remarks", styles["th"]),
        ]
    ]
    col_widths_personal = [
        content_width * 0.12,
        content_width * 0.07,
        content_width * 0.12,
        content_width * 0.10,
        content_width * 0.10,
        content_width * 0.18,
        content_width * 0.10,
        content_width * 0.21,
    ]
    p_limits = [max(6, int((cw - 8.0) / 4.7)) for cw in col_widths_personal]
    records = payload.get("records") or []
    for r in records:
        rows.append(
            [
                _fast_pdf_cell(r.get("date_display", ""), styles["cell"], max_plain_len=p_limits[0]),
                _fast_pdf_cell(r.get("day_short", ""), styles["cell"], max_plain_len=p_limits[1]),
                _fast_pdf_cell(r.get("school_year", ""), styles["cell"], max_plain_len=p_limits[2]),
                _fast_pdf_cell(r.get("time_in", "-"), styles["cell_center"], max_plain_len=p_limits[3]),
                _fast_pdf_cell(r.get("time_out", "-"), styles["cell_center"], max_plain_len=p_limits[4]),
                _fast_pdf_cell(r.get("verification_method", ""), styles["cell"], max_plain_len=p_limits[5]),
                _fast_pdf_cell(r.get("status_label", ""), styles["cell_center"], max_plain_len=p_limits[6]),
                _fast_pdf_cell(r.get("remarks", "-"), styles["cell"], max_plain_len=p_limits[7]),
            ]
        )
    if not records:
        rows.append([_p("No attendance records matched the selected filter.", styles["cell"]), "", "", "", "", "", "", ""])

    tbl = LongTable(
        rows,
        colWidths=col_widths_personal,
        repeatRows=1,
    )
    tbl_style_cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTSIZE", (0, 1), (-1, -1), 7.6),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("ALIGN", (3, 1), (4, -1), "CENTER"),
        ("ALIGN", (6, 1), (6, -1), "CENTER"),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]
    if records:
        tbl_style_cmds.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    if len(rows) == 2 and all(cell == "" for cell in rows[1][1:]):
        tbl_style_cmds.append(("SPAN", (0, 1), (-1, 1)))
    tbl.setStyle(TableStyle(tbl_style_cmds))
    story.append(tbl)
    _append_signatory_block(
        story,
        styles,
        {
            "prepared_by_name": u.get("full_name", ""),
            "prepared_by_title": "Employee / Teacher Signature",
            "approved_by_name": school.get("principal_name", ""),
            "approved_by_title": school.get("principal_title", "School Principal"),
        },
        payload.get("generated_at", ""),
        f"EMP-{u.get('employee_id', 'USER')}",
        content_width,
    )
    footer_left = f"AttendSure  |  Personal Attendance History  |  {u.get('full_name', '')}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school, footer_left))
    return buf.getvalue()


def build_student_attendance_history_pdf(payload: dict[str, Any]) -> bytes:
    buf = io.BytesIO()
    page_size = landscape(A4)
    doc = SimpleDocTemplate(
        buf,
        pagesize=page_size,
        leftMargin=0.4 * inch,
        rightMargin=0.4 * inch,
        topMargin=0.4 * inch,
        bottomMargin=0.65 * inch,
    )
    content_width = page_size[0] - (0.8 * inch)
    styles = _make_pdf_styles()
    story: list[Any] = []

    school = payload.get("school", {})
    f = payload.get("filters", {})
    s = payload.get("summary", {})
    view_mode = payload.get("view_mode", "summary")

    _append_deped_header(
        story,
        styles,
        school,
        "STUDENT ATTENDANCE HISTORY REPORT (SF2-ALIGNED)",
        f"Section: {f.get('section_label', 'All')} | Period: {f.get('date_range_label', 'All Time')} | Status: {f.get('status', 'ALL')}",
        content_width,
    )

    sum_tbl = Table(
        [
            [
                _p(f"Students: {s.get('total_students', 0)}", styles["cell_bold"]),
                _p(f"Total Logs: {s.get('total_logs', 0)}", styles["cell_bold"]),
                _p(f"Present: {s.get('present_count', 0)}", styles["cell_bold"]),
                _p(f"Late: {s.get('late_count', 0)}", styles["cell_bold"]),
                _p(f"Absent: {s.get('absent_count', 0)}", styles["cell_bold"]),
                _p(f"Excused: {s.get('excused_count', 0)}", styles["cell_bold"]),
                _p(f"Attendance Rate: {s.get('attendance_rate', 0)}%", styles["cell_bold"]),
            ]
        ],
        colWidths=[content_width / 7.0] * 7,
    )
    sum_tbl.setStyle(
        TableStyle(
            [
                ("BACKGROUND", (0, 0), (-1, -1), colors.HexColor(SLATE_BG_HEX)),
                ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                ("TOPPADDING", (0, 0), (-1, -1), 4),
                ("BOTTOMPADDING", (0, 0), (-1, -1), 4),
                ("LEFTPADDING", (0, 0), (-1, -1), 4),
            ]
        )
    )
    story.append(sum_tbl)
    story.append(Spacer(1, 8))

    if view_mode == "daily":
        col_widths = [
            content_width * 0.12,
            content_width * 0.11,
            content_width * 0.20,
            content_width * 0.06,
            content_width * 0.14,
            content_width * 0.08,
            content_width * 0.08,
            content_width * 0.11,
            content_width * 0.10,
        ]
        d_avail = [max(12.0, cw - 8.0) for cw in col_widths]
        d_limits = [max(6, int(aw / 4.7)) for aw in d_avail]
        rows: list[list[Any]] = [
            [
                _p("Date", styles["th"]),
                _p("LRN", styles["th"]),
                _p("Student Name", styles["th"]),
                _p("Sex", styles["th_center"]),
                _p("Grade & Section", styles["th"]),
                _p("Time In", styles["th_center"]),
                _p("Status", styles["th_center"]),
                _p("Recorded By", styles["th"]),
                _p("Remarks", styles["th"]),
            ]
        ]
        daily_logs = payload.get("daily_logs") or []
        for r in daily_logs:
            rows.append(
                [
                    _fast_pdf_cell(f"{r.get('date_display', '')} ({r.get('day_of_week', '')})", styles["cell"], max_plain_len=d_limits[0], col_width=d_avail[0]),
                    _fast_pdf_cell(r.get("lrn", ""), styles["cell"], max_plain_len=d_limits[1], col_width=d_avail[1]),
                    _fast_pdf_cell(r.get("full_name", ""), styles["cell_bold"], max_plain_len=d_limits[2], col_width=d_avail[2]),
                    _fast_pdf_cell(r.get("sex", ""), styles["cell_center"], max_plain_len=d_limits[3], col_width=d_avail[3]),
                    _fast_pdf_cell(r.get("section_label", ""), styles["cell"], max_plain_len=d_limits[4], col_width=d_avail[4]),
                    _fast_pdf_cell(r.get("time_in", "-"), styles["cell_center"], max_plain_len=d_limits[5], col_width=d_avail[5]),
                    _fast_pdf_cell(r.get("status_label", ""), styles["cell_center"], max_plain_len=d_limits[6], col_width=d_avail[6]),
                    _fast_pdf_cell(r.get("recorded_by", ""), styles["cell"], max_plain_len=d_limits[7], col_width=d_avail[7]),
                    _fast_pdf_cell(r.get("remarks", "-"), styles["cell"], max_plain_len=d_limits[8], col_width=d_avail[8]),
                ]
            )
        if not daily_logs:
            rows.append([_p("No attendance logs matched the selected filter.", styles["cell"]), "", "", "", "", "", "", "", ""])
        has_data_rows = bool(daily_logs)
        center_cols = (3, 5, 6)
        bold_col = 2
    else:
        col_widths = [
            content_width * 0.04,
            content_width * 0.12,
            content_width * 0.24,
            content_width * 0.06,
            content_width * 0.18,
            content_width * 0.06,
            content_width * 0.06,
            content_width * 0.06,
            content_width * 0.06,
            content_width * 0.06,
            content_width * 0.06,
        ]
        s_avail = [max(12.0, cw - 8.0) for cw in col_widths]
        s_limits = [max(6, int(aw / 4.7)) for aw in s_avail]
        rows = [
            [
                _p("#", styles["th_center"]),
                _p("LRN", styles["th"]),
                _p("Student Name", styles["th"]),
                _p("Sex", styles["th_center"]),
                _p("Grade & Section", styles["th"]),
                _p("Days", styles["th_center"]),
                _p("Present", styles["th_center"]),
                _p("Late", styles["th_center"]),
                _p("Absent", styles["th_center"]),
                _p("Excused", styles["th_center"]),
                _p("Rate (%)", styles["th_center"]),
            ]
        ]
        student_summaries = payload.get("student_summaries") or []
        for idx, r in enumerate(student_summaries, start=1):
            rows.append(
                [
                    str(idx),
                    _fast_pdf_cell(r.get("lrn", ""), styles["cell"], max_plain_len=s_limits[1], col_width=s_avail[1]),
                    _fast_pdf_cell(r.get("full_name", ""), styles["cell_bold"], max_plain_len=s_limits[2], col_width=s_avail[2]),
                    _fast_pdf_cell(r.get("sex", ""), styles["cell_center"], max_plain_len=s_limits[3], col_width=s_avail[3]),
                    _fast_pdf_cell(r.get("section_label", ""), styles["cell"], max_plain_len=s_limits[4], col_width=s_avail[4]),
                    str(r.get("total_days", 0)),
                    str(r.get("present_count", 0)),
                    str(r.get("late_count", 0)),
                    str(r.get("absent_count", 0)),
                    str(r.get("excused_count", 0)),
                    f"{r.get('attendance_rate', 0)}%",
                ]
            )
        if not student_summaries:
            rows.append([_p("No student attendance summaries matched the selected filter.", styles["cell"]), "", "", "", "", "", "", "", "", "", ""])
        has_data_rows = bool(student_summaries)
        center_cols = (0, 3, 5, 6, 7, 8, 9, 10)
        bold_col = 2

    tbl = LongTable(rows, colWidths=col_widths, repeatRows=1)
    tbl_style_cmds = [
        ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor(NAVY_HEX)),
        ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
        ("FONTNAME", (0, 1), (-1, -1), "Helvetica"),
        ("FONTNAME", (bold_col, 1), (bold_col, -1), "Helvetica-Bold"),
        ("FONTSIZE", (0, 1), (-1, -1), 7.6),
        ("TEXTCOLOR", (0, 1), (-1, -1), colors.HexColor("#0F172A")),
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LEFTPADDING", (0, 0), (-1, -1), 4),
        ("RIGHTPADDING", (0, 0), (-1, -1), 4),
        ("TOPPADDING", (0, 0), (-1, -1), 3),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
    ]
    for cc in center_cols:
        tbl_style_cmds.append(("ALIGN", (cc, 1), (cc, -1), "CENTER"))
    if has_data_rows:
        tbl_style_cmds.append(
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor(_STRIPE_BG_HEX)])
        )
    if len(rows) == 2 and all(cell == "" for cell in rows[1][1:]):
        tbl_style_cmds.append(("SPAN", (0, 1), (-1, 1)))
    tbl.setStyle(TableStyle(tbl_style_cmds))
    story.append(tbl)
    _append_signatory_block(
        story,
        styles,
        payload.get("signatories", {}),
        payload.get("generated_at", ""),
        f"ATT-{view_mode.upper()}",
        content_width,
    )
    footer_left = f"AttendSure  |  Student Attendance History ({view_mode.title()})  |  Generated: {payload.get('generated_at', '')}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school, footer_left))
    return buf.getvalue()


def build_student_timeline_pdf(payload: dict[str, Any]) -> bytes:
    buf = io.BytesIO()
    doc = SimpleDocTemplate(
        buf,
        pagesize=A4,
        leftMargin=0.45 * inch,
        rightMargin=0.45 * inch,
        topMargin=0.45 * inch,
        bottomMargin=0.65 * inch,
    )
    content_width = A4[0] - (0.9 * inch)
    styles = _make_pdf_styles()
    story: list[Any] = []

    school = payload.get("school", {})
    stu = payload.get("student", {})
    f = payload.get("filters", {})
    s = payload.get("summary", {})

    _append_deped_header(
        story,
        styles,
        school,
        "INDIVIDUAL STUDENT ATTENDANCE TIMELINE",
        f"Period: {f.get('date_range_label', 'All Time')} | Status: {f.get('status', 'ALL')}",
        content_width,
    )

    info_tbl = Table(
        [
            [
                _p("Student Name:", styles["cell_bold"]),
                _p(stu.get("full_name", "—"), styles["cell_bold"]),
                _p("LRN:", styles["cell_bold"]),
                _p(stu.get("lrn", "—"), styles["cell"]),
            ],
            [
                _p("Grade & Section:", styles["cell_bold"]),
                _p(stu.get("section_label", "—"), styles["cell"]),
                _p("Homeroom Adviser:", styles["cell_bold"]),
                _p(stu.get("adviser_name", "—"), styles["cell"]),
            ],
            [
                _p("First Recorded Date:", styles["cell_bold"]),
                _p(s.get("first_recorded_display", "—"), styles["cell"]),
                _p("Summary Totals:", styles["cell_bold"]),
                _p(
                    f"Present: {s.get('present_count', 0)} | Late: {s.get('late_count', 0)} | "
                    f"Absent: {s.get('absent_count', 0)} | Excused: {s.get('excused_count', 0)} "
                    f"({s.get('attendance_rate', 0)}%)",
                    styles["cell_bold"],
                ),
            ],
        ],
        colWidths=[content_width * 0.19, content_width * 0.31, content_width * 0.19, content_width * 0.31],
    )
    info_tbl.setStyle(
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
    story.append(info_tbl)
    story.append(Spacer(1, 8))

    groups = payload.get("grouped_timeline") or []
    if not groups:
        story.append(_p("No attendance logs found for this student in the selected range.", styles["cell"]))

    for grp in groups:
        story.append(
            _p(
                f"{grp.get('group_header', '')}  —  Present: {grp.get('present_count', 0)}, "
                f"Late: {grp.get('late_count', 0)}, Absent: {grp.get('absent_count', 0)}, "
                f"Excused: {grp.get('excused_count', 0)}",
                styles["section_heading"],
            )
        )
        story.append(Spacer(1, 3))
        rows: list[list[Any]] = [
            [
                _p("Date", styles["th"]),
                _p("Day", styles["th"]),
                _p("Section", styles["th"]),
                _p("Time In", styles["th_center"]),
                _p("Status", styles["th_center"]),
                _p("Recorded By", styles["th"]),
                _p("Remarks", styles["th"]),
            ]
        ]
        for r in grp.get("records") or []:
            rows.append(
                [
                    _p(r.get("date_display", ""), styles["cell"]),
                    _p(r.get("day_short", ""), styles["cell"]),
                    _p(r.get("section_label", ""), styles["cell"]),
                    _p(r.get("time_in", "—"), styles["cell_center"]),
                    _p(r.get("status_label", ""), styles["cell_center"]),
                    _p(r.get("recorded_by", ""), styles["cell"]),
                    _p(r.get("remarks", "—"), styles["cell"]),
                ]
            )
        tbl = Table(
            rows,
            colWidths=[
                content_width * 0.14,
                content_width * 0.08,
                content_width * 0.18,
                content_width * 0.11,
                content_width * 0.11,
                content_width * 0.18,
                content_width * 0.20,
            ],
            repeatRows=1,
        )
        tbl.setStyle(
            TableStyle(
                [
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#1E3A5F")),
                    ("GRID", (0, 0), (-1, -1), 0.5, colors.HexColor(BORDER_HEX)),
                    ("VALIGN", (0, 0), (-1, -1), "TOP"),
                    ("LEFTPADDING", (0, 0), (-1, -1), 4),
                    ("RIGHTPADDING", (0, 0), (-1, -1), 4),
                    ("TOPPADDING", (0, 0), (-1, -1), 3),
                    ("BOTTOMPADDING", (0, 0), (-1, -1), 3),
                ]
            )
        )
        story.append(tbl)
        story.append(Spacer(1, 8))

    _append_signatory_block(
        story,
        styles,
        payload.get("signatories", {}),
        payload.get("generated_at", ""),
        f"LRN-{stu.get('lrn', '')}",
        content_width,
    )
    footer_left = f"AttendSure  |  Student Attendance Timeline  |  LRN: {stu.get('lrn', '')}"
    doc.build(story, canvasmaker=build_dmos_canvas_maker(school, footer_left))
    return buf.getvalue()
