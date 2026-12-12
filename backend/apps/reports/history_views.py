# AttendSure Backend - Academic Records & Attendance History API Views
# File: D:\AttendSure\backend\apps\reports\history_views.py

"""
Canonical /api/v1/reports/ endpoints for:
- Sorted & grouped Filter Metadata
- Student Academic Profile, Class Load Slip & Multi-Year SF10 History
- Full Personal Attendance History (Start of System Use -> Present)
- All-Students Attendance History & Individual Student Timeline

Unified downloadable formats: .pdf, .xls, .csv, .doc, .json ONLY.
"""

from __future__ import annotations

import math
from typing import Any

from django.utils import timezone
from rest_framework import renderers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from common import cache_utils
from common.audit import record_audit_log
from common.exceptions import AppError
from common.permissions import IsTeacherOrLeader
from common.validators import parse_positive_int
from .academic_records import (
    get_filter_metadata,
    get_student_academic_record,
    list_student_academic_directory,
)
from .attendance_history import (
    get_personal_attendance_history,
    get_student_attendance_history,
    get_student_individual_attendance_timeline,
)
from .document_exports import (
    CSV_MIME,
    DOC_MIME,
    JSON_MIME,
    PDF_MIME,
    XLS_MIME,
    build_bulk_academic_directory_pdf,
    build_cached_export_response,
    build_export_cache_key,
    build_file_response,
    build_personal_attendance_pdf,
    build_student_academic_record_pdf,
    build_student_attendance_history_pdf,
    build_student_timeline_pdf,
    get_or_build_cached_export,
    render_csv_bytes,
    render_doc_bytes,
    render_json_bytes,
    render_xls_bytes,
    resolve_export_scope_key,
    safe_download_filename,
    should_bypass_export_cache,
)


class _BinaryPassthroughRenderer(renderers.BaseRenderer):
    media_type = "*/*"
    format = "bin"
    charset = None
    render_style = "binary"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, bytearray, memoryview)):
            return bytes(data)
        if renderer_context and renderer_context.get("response") is not None:
            renderer_context["response"]["Content-Type"] = "application/json; charset=utf-8"
        return renderers.JSONRenderer().render(data, "application/json", renderer_context)


EXPORT_RENDERERS = [renderers.JSONRenderer, _BinaryPassthroughRenderer]


def _parse_opt_pos_int(raw: Any, name: str) -> int | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.upper() == "ALL":
        return None
    val = parse_positive_int(s)
    if val is None:
        raise AppError(f"INVALID_{name.upper()}", f"{name} must be a positive whole number.", 400)
    return val


def _parse_pagination(params: Any) -> tuple[int, int | None]:
    raw_page = str(params.get("page") or "1").strip()
    page = parse_positive_int(raw_page)
    if page is None:
        raise AppError("INVALID_PAGE", "Page must be a positive whole number.", 400)

    raw_size = str(params.get("page_size") or "25").strip().upper()
    if raw_size in ("ALL", "MAX"):
        return 1, None
    size_val = parse_positive_int(raw_size)
    if size_val is None:
        raise AppError("INVALID_PAGE_SIZE", "Page size must be a positive whole number or ALL.", 400)
    return page, min(500, size_val)


def _paginate_list(items: list[Any], page: int, page_size: int | None) -> dict[str, Any]:
    total = len(items)
    if page_size is None:
        return {
            "count": total,
            "total_pages": 1,
            "current_page": 1,
            "page_size": total or 25,
            "items": items,
        }
    total_pages = max(1, math.ceil(total / page_size)) if total > 0 else 1
    safe_page = min(page, total_pages)
    start = (safe_page - 1) * page_size
    return {
        "count": total,
        "total_pages": total_pages,
        "current_page": safe_page,
        "page_size": page_size,
        "items": items[start : start + page_size],
    }


def _parse_export_format(params: Any) -> str:
    """
    Returns '' for normal API JSON listing, or one of the 5 canonical download formats:
    'pdf', 'xls', 'csv', 'doc', 'json'. Rejects all other formats (including 'xlsx').
    """
    raw = str(params.get("export_format") or "").strip().lower()
    if not raw:
        return ""
    if raw == "excel":
        raw = "xls"
    elif raw == "word":
        raw = "doc"
    if raw not in ("pdf", "xls", "csv", "doc", "json"):
        raise AppError(
            "INVALID_EXPORT_FORMAT",
            "Export format must be one of: pdf, xls, csv, doc, or json.",
            400,
        )
    return raw


def _stamp() -> str:
    return timezone.localtime().strftime("%Y%m%d_%H%M")


class FilterMetadataView(APIView):
    """
    GET /api/v1/reports/filter-metadata/
    Returns role-scoped School Years (newest-first), Grade Levels (numeric 7-12, grouped JHS/SHS),
    and Sections (grouped by Grade Level, sorted A-Z with natural numeric tie-breaking).
    """

    permission_classes = [IsTeacherOrLeader]

    def get(self, request):
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        gl_id = _parse_opt_pos_int(request.query_params.get("grade_level_id"), "grade_level_id")
        include_hist = str(request.query_params.get("include_historical", "1")).strip().lower() not in (
            "0",
            "false",
            "no",
        )
        return Response(
            get_filter_metadata(
                user=request.user,
                school_year_id=sy_id,
                grade_level_id=gl_id,
                include_historical=include_hist,
            ),
            status=status.HTTP_200_OK,
        )


class StudentAcademicRecordListView(APIView):
    """
    GET /api/v1/reports/student-academic-records/
    Lists accessible students for Student Academic Records & supports bulk full-dataset
    .pdf, .xls, .csv, .doc, .json downloads.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = EXPORT_RENDERERS

    def get(self, request):
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        gl_id = _parse_opt_pos_int(request.query_params.get("grade_level_id"), "grade_level_id")
        sec_id = _parse_opt_pos_int(request.query_params.get("section_id"), "section_id")
        status_filter = str(request.query_params.get("status") or "ALL").strip()
        search = str(request.query_params.get("search") or "").strip()[:80]
        sort_mode = str(request.query_params.get("sort_mode") or "az").strip().lower()
        export_fmt = _parse_export_format(request.query_params)

        if export_fmt:
            # Includes user.id because bulk academic directory embeds signed-in user as Prepared by / generated_by
            cache_key = build_export_cache_key(
                "academic_directory",
                export_fmt,
                resolve_export_scope_key(request.user, include_user_signatory=True),
                {
                    "sy_id": sy_id,
                    "gl_id": gl_id,
                    "sec_id": sec_id,
                    "status": status_filter.upper(),
                    "search": search.lower(),
                    "sort_mode": sort_mode,
                },
                versions=("school", "attendance", "accounts"),
                include_today=True,
                host=cache_utils.request_cache_host(request),
            )
            bypass = should_bypass_export_cache(request)

            def _compute_acad_list_artifact() -> dict[str, Any]:
                payload = list_student_academic_directory(
                    user=request.user,
                    request=request,
                    school_year_id=sy_id,
                    grade_level_id=gl_id,
                    section_id=sec_id,
                    status_filter=status_filter,
                    search=search,
                    sort_mode=sort_mode,
                )
                students = payload["students"]
                school = payload["school"]
                base_name = f"AttendSure_Academic_Directory_{_stamp()}"
                meta = {"count": len(students)}

                if export_fmt == "json":
                    return {
                        "content": render_json_bytes(
                            {
                                "school": school,
                                "sort_mode": payload["sort_mode"],
                                "count": len(students),
                                "results": students,
                            }
                        ),
                        "content_type": JSON_MIME,
                        "filename": safe_download_filename(base_name, "json"),
                        "meta": meta,
                    }

                headers = [
                    "LRN",
                    "Student Full Name",
                    "Sex",
                    "Age",
                    "Education Level",
                    "Grade & Section",
                    "School Year",
                    "Homeroom Adviser",
                    "Curriculum / Track",
                    "Strand / Elective Cluster",
                    "Enrolled Subjects",
                    "School Years Logged",
                    "Enrollment Status",
                ]
                rows = [
                    [
                        s["lrn"],
                        s["full_name"],
                        s["sex"],
                        s["age"] if s["age"] is not None else "",
                        s["education_level"],
                        s["section_label"],
                        s["school_year_label"],
                        s["adviser_name"],
                        s["shs_track"] or s["education_level"],
                        s["shs_strand_or_cluster"] or "—",
                        s["enrolled_subjects_count"],
                        s["school_years_count"],
                        s["enrollment_status_label"],
                    ]
                    for s in students
                ]
                filter_bits = [f"Total Students: {len(students)}", f"Sort: {payload['sort_mode'].upper()}"]
                if status_filter and status_filter.upper() != "ALL":
                    filter_bits.append(f"Status: {status_filter}")
                if search:
                    filter_bits.append(f"Search: {search}")
                filter_summary = " | ".join(filter_bits)

                if export_fmt == "csv":
                    return {
                        "content": render_csv_bytes(headers, rows),
                        "content_type": CSV_MIME,
                        "filename": safe_download_filename(base_name, "csv"),
                        "meta": meta,
                    }
                if export_fmt == "xls":
                    return {
                        "content": render_xls_bytes(
                            sheet_title="Academic Records",
                            title="Student Academic Records & Enrollment Directory",
                            subtitle_lines=[filter_summary],
                            headers=headers,
                            rows=rows,
                            school=school,
                        ),
                        "content_type": XLS_MIME,
                        "filename": safe_download_filename(base_name, "xls"),
                        "meta": meta,
                    }
                if export_fmt == "doc":
                    return {
                        "content": render_doc_bytes(
                            title="Student Academic Records & Enrollment Directory",
                            subtitle_lines=[filter_summary],
                            headers=headers,
                            rows=rows,
                            school=school,
                            signatories={
                                "prepared_by_name": request.user.get_full_name() or request.user.username,
                                "prepared_by_title": "Homeroom Adviser / School Registrar",
                                "approved_by_name": school.get("principal_name", ""),
                                "approved_by_title": school.get("principal_title", "School Principal"),
                            },
                            landscape_mode=True,
                        ),
                        "content_type": DOC_MIME,
                        "filename": safe_download_filename(base_name, "doc"),
                        "meta": meta,
                    }
                pdf_payload = {
                    **payload,
                    "generated_by": request.user.get_full_name() or request.user.username,
                }
                return {
                    "content": build_bulk_academic_directory_pdf(pdf_payload, filter_summary),
                    "content_type": PDF_MIME,
                    "filename": safe_download_filename(base_name, "pdf"),
                    "meta": meta,
                }

            artifact = get_or_build_cached_export(
                cache_key, _compute_acad_list_artifact, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=sec_id or 0,
                action="EXPORT",
                new_data={
                    "report": "student_academic_records_bulk",
                    "format": export_fmt,
                    "count": artifact["meta"].get("count", 0),
                },
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
            )

        payload = list_student_academic_directory(
            user=request.user,
            request=request,
            school_year_id=sy_id,
            grade_level_id=gl_id,
            section_id=sec_id,
            status_filter=status_filter,
            search=search,
            sort_mode=sort_mode,
        )
        students = payload["students"]
        school = payload["school"]

        page, page_size = _parse_pagination(request.query_params)
        paged = _paginate_list(students, page, page_size)
        return Response(
            {
                "school": school,
                "sort_mode": payload["sort_mode"],
                "count": paged["count"],
                "total_pages": paged["total_pages"],
                "current_page": paged["current_page"],
                "page_size": paged["page_size"],
                "results": paged["items"],
            },
            status=status.HTTP_200_OK,
        )


class StudentAcademicRecordDetailView(APIView):
    """
    GET /api/v1/reports/student-academic-records/<student_id>/
    Returns Enrollment & Class Load Slip + Multi-Year Academic History (SF10-aligned)
    with .pdf, .xls, .csv, .doc, .json download support.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = EXPORT_RENDERERS

    def get(self, request, student_id: int):
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        semester = str(request.query_params.get("semester") or "ALL").strip().upper()
        history_order = str(request.query_params.get("history_order") or "asc").strip().lower()
        section_mode = str(request.query_params.get("section") or "full").strip().lower()
        if section_mode not in ("full", "slip", "history"):
            section_mode = "full"
        export_fmt = _parse_export_format(request.query_params)

        if export_fmt:
            cache_key = build_export_cache_key(
                "academic_record_detail",
                export_fmt,
                resolve_export_scope_key(request.user),
                {
                    "student_id": student_id,
                    "sy_id": sy_id,
                    "semester": semester,
                    "history_order": history_order,
                    "section_mode": section_mode,
                },
                versions=("school", "attendance", "accounts"),
                include_today=True,
                host=cache_utils.request_cache_host(request),
            )
            bypass = should_bypass_export_cache(request)

            def _compute_acad_detail_artifact() -> dict[str, Any]:
                payload = get_student_academic_record(
                    user=request.user,
                    student_id=student_id,
                    school_year_id=sy_id,
                    semester=semester,
                    history_order=history_order,
                    request=request,
                )
                stu = payload["student"]
                school = payload["school"]
                curr = payload.get("current_enrollment") or {}
                base_name = f"Academic_Record_{stu['lrn']}_{section_mode}_{_stamp()}"
                meta = {"lrn": stu["lrn"]}

                if export_fmt == "json":
                    return {
                        "content": render_json_bytes(payload),
                        "content_type": JSON_MIME,
                        "filename": safe_download_filename(base_name, "json"),
                        "meta": meta,
                    }
                if export_fmt == "pdf":
                    return {
                        "content": build_student_academic_record_pdf(payload, section_mode=section_mode),
                        "content_type": PDF_MIME,
                        "filename": safe_download_filename(base_name, "pdf"),
                        "meta": meta,
                    }

                slip_headers = [
                    "#",
                    "Subject Code",
                    "Learning Area / Subject Title",
                    "Subject Type",
                    "Section",
                    "Days & Time / Room",
                    "Subject Teacher",
                ]
                slip_rows = [
                    [
                        s["row_number"],
                        s["subject_code"],
                        s["subject_title"],
                        s["subject_type"],
                        s["section_name"],
                        s["days_time_room"],
                        s["teacher_name"],
                    ]
                    for s in (curr.get("subjects") or [])
                ]

                hist_headers = [
                    "#",
                    "School Year & Term",
                    "Grade Level",
                    "Subject Code",
                    "Learning Area / Subject Title",
                    "Section",
                    "Subject Teacher",
                    "Final Remark / Status",
                ]
                hist_rows: list[list[Any]] = []
                row_num = 1
                for grp in payload.get("academic_history") or []:
                    for s in grp.get("subjects") or []:
                        hist_rows.append(
                            [
                                row_num,
                                s.get("school_year_term", grp["group_header"]),
                                grp["grade_level_name"],
                                s["subject_code"],
                                s["subject_title"],
                                s["section_name"],
                                s["teacher_name"],
                                s["final_remark"],
                            ]
                        )
                        row_num += 1

                age_disp = f"{stu.get('age')} yrs" if stu.get("age") not in (None, "") else "—"
                meta_pairs = [
                    ("Student Full Name", stu.get("full_name", "—")),
                    ("LRN (12 Digits)", stu.get("lrn", "—")),
                    ("Sex / Age", f"{stu.get('sex') or '—'} / {age_disp}"),
                    ("Date of Birth", stu.get("birth_date_display", "—")),
                    ("Grade & Section", curr.get("section_label", "—")),
                    ("Homeroom Adviser", curr.get("adviser_name", "—")),
                ]

                if section_mode == "slip":
                    title = f"Student Enrollment & Class Load Record — {stu['full_name']} (LRN: {stu['lrn']})"
                    sub_lines = [
                        f"School Year: {curr.get('school_year_label', '')} | {curr.get('section_label', '')} | Adviser: {curr.get('adviser_name', '')}"
                    ]
                    primary_headers, primary_rows = slip_headers, slip_rows
                    extra_tables: list[dict[str, Any]] = []
                elif section_mode == "history":
                    title = f"Multi-Year Academic History — {stu['full_name']} (LRN: {stu['lrn']})"
                    sub_lines = [
                        f"Terms Logged: {payload['total_terms']} | Generated: {payload['generated_at']}"
                    ]
                    primary_headers, primary_rows = hist_headers, hist_rows
                    extra_tables = []
                else:
                    title = f"Complete Student Academic Record — {stu['full_name']} (LRN: {stu['lrn']})"
                    sub_lines = [
                        f"Current: {curr.get('school_year_label', '—')} • {curr.get('section_label', '—')} | Terms Logged: {payload['total_terms']}"
                    ]
                    primary_headers = [
                        "Record Section",
                        "School Year & Term",
                        "Grade & Section",
                        "Subject Code",
                        "Learning Area / Subject Title",
                        "Schedule / Subject Type",
                        "Subject Teacher",
                        "Status / Remark",
                    ]
                    primary_rows = [
                        [
                            "Current Class Load",
                            curr.get("school_year_label", ""),
                            curr.get("section_label", ""),
                            s["subject_code"],
                            s["subject_title"],
                            f"{s['subject_type']} • {s['days_time_room']}".strip(" •"),
                            s["teacher_name"],
                            curr.get("enrollment_status_label", "Enrolled"),
                        ]
                        for s in (curr.get("subjects") or [])
                    ] + [
                        [
                            "Academic History",
                            s.get("school_year_term", grp["group_header"]),
                            f"{grp['grade_level_name']} - {s['section_name']}",
                            s["subject_code"],
                            s["subject_title"],
                            s.get("subject_type", "Subject"),
                            s["teacher_name"],
                            s["final_remark"],
                        ]
                        for grp in (payload.get("academic_history") or [])
                        for s in (grp.get("subjects") or [])
                    ]
                    extra_tables = [
                        {
                            "heading": f"Current Enrollment & Class Load ({curr.get('school_year_label', '')})",
                            "headers": slip_headers,
                            "rows": slip_rows,
                        },
                        {
                            "heading": "Multi-Year Academic History (SF10-Aligned)",
                            "headers": hist_headers,
                            "rows": hist_rows,
                        },
                    ]

                if export_fmt == "csv":
                    return {
                        "content": render_csv_bytes(primary_headers, primary_rows),
                        "content_type": CSV_MIME,
                        "filename": safe_download_filename(base_name, "csv"),
                        "meta": meta,
                    }
                if export_fmt == "xls":
                    return {
                        "content": render_xls_bytes(
                            sheet_title="Academic Record",
                            title=title,
                            subtitle_lines=sub_lines,
                            headers=(None if extra_tables else primary_headers),
                            rows=(None if extra_tables else primary_rows),
                            extra_tables=extra_tables,
                            school=school,
                            generated_at=payload.get("generated_at", ""),
                        ),
                        "content_type": XLS_MIME,
                        "filename": safe_download_filename(base_name, "xls"),
                        "meta": meta,
                    }
                return {
                    "content": render_doc_bytes(
                        title=title,
                        subtitle_lines=sub_lines,
                        headers=(None if extra_tables else primary_headers),
                        rows=(None if extra_tables else primary_rows),
                        extra_tables=extra_tables,
                        metadata_pairs=meta_pairs,
                        school=school,
                        signatories=payload.get("signatories") or {},
                        generated_at=payload.get("generated_at", ""),
                        reference_code=payload.get("lrn_reference_code", ""),
                    ),
                    "content_type": DOC_MIME,
                    "filename": safe_download_filename(base_name, "doc"),
                    "meta": meta,
                }

            artifact = get_or_build_cached_export(
                cache_key, _compute_acad_detail_artifact, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=student_id,
                action="EXPORT",
                new_data={
                    "report": "student_academic_record",
                    "section": section_mode,
                    "format": export_fmt,
                    "lrn": artifact["meta"].get("lrn", ""),
                },
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
            )

        payload = get_student_academic_record(
            user=request.user,
            student_id=student_id,
            school_year_id=sy_id,
            semester=semester,
            history_order=history_order,
            request=request,
        )
        return Response(payload, status=status.HTTP_200_OK)


class MyAttendanceHistoryView(APIView):
    """
    GET /api/v1/reports/my-attendance-history/
    Complete Personal Attendance History (Start of System Use -> Present)
    with .pdf, .xls, .csv, .doc, .json downloads.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = EXPORT_RENDERERS

    def get(self, request):
        range_preset = str(request.query_params.get("range_preset") or "all_time").strip()
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        start_date_raw = request.query_params.get("start_date")
        end_date_raw = request.query_params.get("end_date")
        status_filter = str(request.query_params.get("status") or "ALL").strip()
        export_fmt = _parse_export_format(request.query_params)

        if export_fmt:
            cache_key = build_export_cache_key(
                "my_attendance_history",
                export_fmt,
                f"u:{request.user.id}",
                {
                    "range_preset": range_preset,
                    "sy_id": sy_id,
                    "start_date": str(start_date_raw or "").strip(),
                    "end_date": str(end_date_raw or "").strip(),
                    "status": status_filter.upper(),
                },
                versions=("dtr", "campus", "school", "accounts"),
                include_today=True,
                host=cache_utils.request_cache_host(request),
            )
            bypass = should_bypass_export_cache(request)

            def _compute_my_att_artifact() -> dict[str, Any]:
                payload = get_personal_attendance_history(
                    user=request.user,
                    range_preset=range_preset,
                    school_year_id=sy_id,
                    start_date_raw=start_date_raw,
                    end_date_raw=end_date_raw,
                    status_filter=status_filter,
                    request=request,
                )
                all_records = payload["records"]
                school = payload["school"]
                u = payload["user_info"]
                s = payload["summary"]
                base_name = f"My_Attendance_History_{u.get('employee_id', 'user')}_{_stamp()}"
                meta = {
                    "teacher_id": u.get("teacher_id") or request.user.id,
                    "count": len(all_records),
                }
                if export_fmt == "json":
                    return {
                        "content": render_json_bytes(payload),
                        "content_type": JSON_MIME,
                        "filename": safe_download_filename(base_name, "json"),
                        "meta": meta,
                    }
                if export_fmt == "pdf":
                    return {
                        "content": build_personal_attendance_pdf(payload),
                        "content_type": PDF_MIME,
                        "filename": safe_download_filename(base_name, "pdf"),
                        "meta": meta,
                    }

                headers = [
                    "Date",
                    "Day of Week",
                    "School Year",
                    "Time In",
                    "Time Out",
                    "Verification Method",
                    "Status",
                    "Remarks",
                ]
                rows = [
                    [
                        r["date"],
                        r["day_of_week"],
                        r["school_year"],
                        r["time_in"],
                        r["time_out"],
                        r["verification_method"],
                        r["status_label"],
                        r["remarks"],
                    ]
                    for r in all_records
                ]
                sub_lines = [
                    f"Range: {payload['filters']['date_range_label']} | Status: {payload['filters']['status']}",
                    f"First Recorded: {s['first_recorded_display']} | Days Logged: {s['total_days_logged']} | "
                    f"Present: {s['present_count']} | Late: {s['late_count']} | Early Out: {s.get('early_out_count', 0)} | "
                    f"On Leave: {s.get('on_leave_count', 0)} | Absent: {s['absent_count']} | Rate: {s['attendance_rate']}%",
                ]
                if export_fmt == "csv":
                    return {
                        "content": render_csv_bytes(headers, rows),
                        "content_type": CSV_MIME,
                        "filename": safe_download_filename(base_name, "csv"),
                        "meta": meta,
                    }
                if export_fmt == "xls":
                    return {
                        "content": render_xls_bytes(
                            sheet_title="My Attendance",
                            title=f"Personal Attendance History — {u['full_name']} ({u['employee_id']})",
                            subtitle_lines=sub_lines,
                            headers=headers,
                            rows=rows,
                            school=school,
                            generated_at=payload.get("generated_at", ""),
                        ),
                        "content_type": XLS_MIME,
                        "filename": safe_download_filename(base_name, "xls"),
                        "meta": meta,
                    }
                return {
                    "content": render_doc_bytes(
                        title="Personal Attendance History Report",
                        subtitle_lines=sub_lines,
                        headers=headers,
                        rows=rows,
                        school=school,
                        metadata_pairs=[
                            ("Employee Name", u.get("full_name", "—")),
                            ("Employee ID", u.get("employee_id", "—")),
                            ("Position / Role", f"{u.get('position', '')} ({u.get('role', '')})"),
                            ("Department", u.get("department", "—")),
                        ],
                        summary_items=[
                            ("Days Logged", s["total_days_logged"]),
                            ("Present", s["present_count"]),
                            ("Late", s["late_count"]),
                            ("Early Out", s.get("early_out_count", 0)),
                            ("On Leave", s.get("on_leave_count", 0)),
                            ("Absent", s["absent_count"]),
                            ("Rate", f"{s['attendance_rate']}%"),
                        ],
                        signatories={
                            "prepared_by_name": u.get("full_name", ""),
                            "prepared_by_title": "Employee / Teacher Signature",
                            "approved_by_name": school.get("principal_name", ""),
                            "approved_by_title": school.get("principal_title", "School Principal"),
                        },
                        generated_at=payload.get("generated_at", ""),
                        reference_code=f"EMP-{u.get('employee_id', 'USER')}",
                    ),
                    "content_type": DOC_MIME,
                    "filename": safe_download_filename(base_name, "doc"),
                    "meta": meta,
                }

            artifact = get_or_build_cached_export(
                cache_key, _compute_my_att_artifact, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=artifact["meta"].get("teacher_id") or request.user.id,
                action="EXPORT",
                new_data={
                    "report": "my_attendance_history",
                    "format": export_fmt,
                    "count": artifact["meta"].get("count", 0),
                },
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
                cache_control="private, no-cache, must-revalidate",
            )

        payload = get_personal_attendance_history(
            user=request.user,
            range_preset=range_preset,
            school_year_id=sy_id,
            start_date_raw=start_date_raw,
            end_date_raw=end_date_raw,
            status_filter=status_filter,
            request=request,
        )
        all_records = payload["records"]
        school = payload["school"]

        page, page_size = _parse_pagination(request.query_params)
        paged = _paginate_list(all_records, page, page_size)
        return Response(
            {
                "school": school,
                "user_info": payload["user_info"],
                "filters": payload["filters"],
                "summary": payload["summary"],
                "message": payload.get("message", ""),
                "generated_at": payload["generated_at"],
                "count": paged["count"],
                "total_pages": paged["total_pages"],
                "current_page": paged["current_page"],
                "page_size": paged["page_size"],
                "records": paged["items"],
            },
            status=status.HTTP_200_OK,
        )


class StudentAttendanceHistoryListView(APIView):
    """
    GET /api/v1/reports/student-attendance-history/
    All-Students Attendance History (School-Wide / Class-List) from start of system use
    to present, with full-dataset .pdf, .xls, .csv, .doc, .json downloads.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = EXPORT_RENDERERS

    def get(self, request):
        view_mode = str(request.query_params.get("view_mode") or "summary").strip().lower()
        range_preset = str(request.query_params.get("range_preset") or "all_time").strip()
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        gl_id = _parse_opt_pos_int(request.query_params.get("grade_level_id"), "grade_level_id")
        sec_id = _parse_opt_pos_int(request.query_params.get("section_id"), "section_id")
        stu_id = _parse_opt_pos_int(request.query_params.get("student_id"), "student_id")
        month = _parse_opt_pos_int(request.query_params.get("month"), "month")
        year = _parse_opt_pos_int(request.query_params.get("year"), "year")
        quarter = _parse_opt_pos_int(request.query_params.get("quarter"), "quarter")
        start_date_raw = request.query_params.get("start_date")
        end_date_raw = request.query_params.get("end_date")
        status_filter = str(request.query_params.get("status") or "ALL").strip()
        search = str(request.query_params.get("search") or "").strip()[:80]
        sort_mode = str(request.query_params.get("sort_mode") or "az").strip().lower()
        export_fmt = _parse_export_format(request.query_params)

        if export_fmt:
            cache_key = build_export_cache_key(
                "student_attendance_history",
                export_fmt,
                resolve_export_scope_key(request.user),
                {
                    "view_mode": view_mode,
                    "range_preset": range_preset,
                    "sy_id": sy_id,
                    "gl_id": gl_id,
                    "sec_id": sec_id,
                    "stu_id": stu_id,
                    "month": month,
                    "year": year,
                    "quarter": quarter,
                    "start_date": str(start_date_raw or "").strip(),
                    "end_date": str(end_date_raw or "").strip(),
                    "status": status_filter.upper(),
                    "search": search.lower(),
                    "sort_mode": sort_mode,
                },
                versions=("attendance", "school", "campus", "accounts"),
                include_today=True,
                host=cache_utils.request_cache_host(request),
            )
            bypass = should_bypass_export_cache(request)

            def _compute_stu_att_hist_artifact() -> dict[str, Any]:
                payload = get_student_attendance_history(
                    user=request.user,
                    view_mode=view_mode,
                    range_preset=range_preset,
                    school_year_id=sy_id,
                    grade_level_id=gl_id,
                    section_id=sec_id,
                    student_id=stu_id,
                    month=month,
                    year=year,
                    quarter=quarter,
                    start_date_raw=start_date_raw,
                    end_date_raw=end_date_raw,
                    status_filter=status_filter,
                    search=search,
                    sort_mode=sort_mode,
                    request=request,
                )
                effective_mode = payload["view_mode"]
                active_list = (
                    payload["daily_logs"] if effective_mode == "daily" else payload["student_summaries"]
                )
                school = payload["school"]
                base_name = f"Student_Attendance_History_{effective_mode}_{_stamp()}"
                meta = {"view_mode": effective_mode, "count": len(active_list)}

                if export_fmt == "json":
                    return {
                        "content": render_json_bytes(payload),
                        "content_type": JSON_MIME,
                        "filename": safe_download_filename(base_name, "json"),
                        "meta": meta,
                    }
                if export_fmt == "pdf":
                    return {
                        "content": build_student_attendance_history_pdf(payload),
                        "content_type": PDF_MIME,
                        "filename": safe_download_filename(base_name, "pdf"),
                        "meta": meta,
                    }

                if effective_mode == "daily":
                    headers = [
                        "Date",
                        "Day",
                        "School Year",
                        "LRN",
                        "Student Full Name",
                        "Sex",
                        "Grade & Section",
                        "Time In",
                        "Status",
                        "Recorded By",
                        "Remarks",
                    ]
                    rows = [
                        [
                            r["date"],
                            r["day_of_week"],
                            r["school_year_label"],
                            r["lrn"],
                            r["full_name"],
                            r["sex"],
                            r["section_label"],
                            r["time_in"],
                            r["status_label"],
                            r["recorded_by"],
                            r["remarks"],
                        ]
                        for r in payload["daily_logs"]
                    ]
                else:
                    headers = [
                        "LRN",
                        "Student Full Name",
                        "Sex",
                        "Grade & Section",
                        "School Year",
                        "Homeroom Adviser",
                        "First Recorded Date",
                        "Total Days Logged",
                        "Present",
                        "Late",
                        "Absent",
                        "Excused",
                        "Attendance Rate (%)",
                    ]
                    rows = [
                        [
                            r["lrn"],
                            r["full_name"],
                            r["sex"],
                            r["section_label"],
                            r["school_year_label"],
                            r["adviser_name"],
                            r["first_recorded_date"] or "—",
                            r["total_days"],
                            r["present_count"],
                            r["late_count"],
                            r["absent_count"],
                            r["excused_count"],
                            r["attendance_rate"],
                        ]
                        for r in payload["student_summaries"]
                    ]

                f = payload["filters"]
                s = payload["summary"]
                sub_lines = [
                    f"Section: {f['section_label']} | Period: {f['date_range_label']} | Status: {f['status']}",
                    f"Students: {s['total_students']} | Logs: {s['total_logs']} | Present: {s['present_count']} | Late: {s['late_count']} | Absent: {s['absent_count']} | Excused: {s['excused_count']} | Rate: {s['attendance_rate']}%",
                ]
                if export_fmt == "csv":
                    return {
                        "content": render_csv_bytes(headers, rows),
                        "content_type": CSV_MIME,
                        "filename": safe_download_filename(base_name, "csv"),
                        "meta": meta,
                    }
                if export_fmt == "xls":
                    return {
                        "content": render_xls_bytes(
                            sheet_title="Student Attendance",
                            title="Student Attendance History Report (SF2-Aligned)",
                            subtitle_lines=sub_lines,
                            headers=headers,
                            rows=rows,
                            school=school,
                            generated_at=payload.get("generated_at", ""),
                        ),
                        "content_type": XLS_MIME,
                        "filename": safe_download_filename(base_name, "xls"),
                        "meta": meta,
                    }
                return {
                    "content": render_doc_bytes(
                        title="Student Attendance History Report (SF2-Aligned)",
                        subtitle_lines=sub_lines,
                        headers=headers,
                        rows=rows,
                        school=school,
                        summary_items=[
                            ("Students", s["total_students"]),
                            ("Total Logs", s["total_logs"]),
                            ("Present", s["present_count"]),
                            ("Late", s["late_count"]),
                            ("Absent", s["absent_count"]),
                            ("Excused", s["excused_count"]),
                            ("Rate", f"{s['attendance_rate']}%"),
                        ],
                        signatories=payload.get("signatories") or {},
                        generated_at=payload.get("generated_at", ""),
                        reference_code=f"ATT-{effective_mode.upper()}",
                        landscape_mode=True,
                    ),
                    "content_type": DOC_MIME,
                    "filename": safe_download_filename(base_name, "doc"),
                    "meta": meta,
                }

            artifact = get_or_build_cached_export(
                cache_key, _compute_stu_att_hist_artifact, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=sec_id or 0,
                action="EXPORT",
                new_data={
                    "report": "student_attendance_history",
                    "view_mode": artifact["meta"].get("view_mode", view_mode),
                    "format": export_fmt,
                    "count": artifact["meta"].get("count", 0),
                },
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
            )

        payload = get_student_attendance_history(
            user=request.user,
            view_mode=view_mode,
            range_preset=range_preset,
            school_year_id=sy_id,
            grade_level_id=gl_id,
            section_id=sec_id,
            student_id=stu_id,
            month=month,
            year=year,
            quarter=quarter,
            start_date_raw=start_date_raw,
            end_date_raw=end_date_raw,
            status_filter=status_filter,
            search=search,
            sort_mode=sort_mode,
            request=request,
        )

        effective_mode = payload["view_mode"]
        active_list = (
            payload["daily_logs"] if effective_mode == "daily" else payload["student_summaries"]
        )
        school = payload["school"]

        page, page_size = _parse_pagination(request.query_params)
        paged = _paginate_list(active_list, page, page_size)
        return Response(
            {
                "school": school,
                "view_mode": effective_mode,
                "filters": payload["filters"],
                "summary": payload["summary"],
                "signatories": payload["signatories"],
                "generated_at": payload["generated_at"],
                "count": paged["count"],
                "total_pages": paged["total_pages"],
                "current_page": paged["current_page"],
                "page_size": paged["page_size"],
                "student_summaries": paged["items"] if effective_mode == "summary" else [],
                "daily_logs": paged["items"] if effective_mode == "daily" else [],
            },
            status=status.HTTP_200_OK,
        )


class StudentAttendanceTimelineView(APIView):
    """
    GET /api/v1/reports/student-attendance-history/<student_id>/
    Individual Student Full Attendance Timeline (Start -> Present),
    grouped by School Year / Month with .pdf, .xls, .csv, .doc, .json download support.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = EXPORT_RENDERERS

    def get(self, request, student_id: int):
        sy_id = _parse_opt_pos_int(request.query_params.get("school_year_id"), "school_year_id")
        start_date_raw = request.query_params.get("start_date")
        end_date_raw = request.query_params.get("end_date")
        status_filter = str(request.query_params.get("status") or "ALL").strip()
        export_fmt = _parse_export_format(request.query_params)

        if export_fmt:
            cache_key = build_export_cache_key(
                "student_attendance_timeline",
                export_fmt,
                resolve_export_scope_key(request.user),
                {
                    "student_id": student_id,
                    "sy_id": sy_id,
                    "start_date": str(start_date_raw or "").strip(),
                    "end_date": str(end_date_raw or "").strip(),
                    "status": status_filter.upper(),
                },
                versions=("attendance", "school", "accounts"),
                include_today=True,
                host=cache_utils.request_cache_host(request),
            )
            bypass = should_bypass_export_cache(request)

            def _compute_timeline_artifact() -> dict[str, Any]:
                payload = get_student_individual_attendance_timeline(
                    user=request.user,
                    student_id=student_id,
                    school_year_id=sy_id,
                    start_date_raw=start_date_raw,
                    end_date_raw=end_date_raw,
                    status_filter=status_filter,
                    request=request,
                )
                stu = payload["student"]
                school = payload["school"]
                s = payload["summary"]
                base_name = f"Student_Attendance_Timeline_{stu['lrn']}_{_stamp()}"
                meta = {"lrn": stu["lrn"], "count": len(payload["records"])}

                if export_fmt == "json":
                    return {
                        "content": render_json_bytes(payload),
                        "content_type": JSON_MIME,
                        "filename": safe_download_filename(base_name, "json"),
                        "meta": meta,
                    }
                if export_fmt == "pdf":
                    return {
                        "content": build_student_timeline_pdf(payload),
                        "content_type": PDF_MIME,
                        "filename": safe_download_filename(base_name, "pdf"),
                        "meta": meta,
                    }

                headers = [
                    "Date",
                    "Day of Week",
                    "School Year",
                    "Grade & Section",
                    "Time In",
                    "Status",
                    "Recorded By",
                    "Remarks",
                ]
                rows = [
                    [
                        r["date"],
                        r["day_of_week"],
                        r["school_year_label"],
                        r["section_label"],
                        r["time_in"],
                        r["status_label"],
                        r["recorded_by"],
                        r["remarks"],
                    ]
                    for r in payload["records"]
                ]
                sub_lines = [
                    f"Section: {stu['section_label']} | Adviser: {stu['adviser_name']} | Range: {payload['filters']['date_range_label']}",
                    f"Present: {s['present_count']} | Late: {s['late_count']} | Absent: {s['absent_count']} | Excused: {s['excused_count']} | Rate: {s['attendance_rate']}%",
                ]
                if export_fmt == "csv":
                    return {
                        "content": render_csv_bytes(headers, rows),
                        "content_type": CSV_MIME,
                        "filename": safe_download_filename(base_name, "csv"),
                        "meta": meta,
                    }
                if export_fmt == "xls":
                    return {
                        "content": render_xls_bytes(
                            sheet_title="Attendance Timeline",
                            title=f"Student Attendance Timeline — {stu['full_name']} (LRN: {stu['lrn']})",
                            subtitle_lines=sub_lines,
                            headers=headers,
                            rows=rows,
                            school=school,
                            generated_at=payload.get("generated_at", ""),
                        ),
                        "content_type": XLS_MIME,
                        "filename": safe_download_filename(base_name, "xls"),
                        "meta": meta,
                    }
                return {
                    "content": render_doc_bytes(
                        title="Individual Student Attendance Timeline",
                        subtitle_lines=sub_lines,
                        headers=headers,
                        rows=rows,
                        school=school,
                        metadata_pairs=[
                            ("Student Name", stu.get("full_name", "—")),
                            ("LRN", stu.get("lrn", "—")),
                            ("Grade & Section", stu.get("section_label", "—")),
                            ("Homeroom Adviser", stu.get("adviser_name", "—")),
                        ],
                        summary_items=[
                            ("Days Logged", s.get("total_days_logged", len(rows))),
                            ("Present", s["present_count"]),
                            ("Late", s["late_count"]),
                            ("Absent", s["absent_count"]),
                            ("Excused", s["excused_count"]),
                            ("Rate", f"{s['attendance_rate']}%"),
                        ],
                        signatories=payload.get("signatories") or {},
                        generated_at=payload.get("generated_at", ""),
                        reference_code=f"LRN-{stu.get('lrn', '')}",
                    ),
                    "content_type": DOC_MIME,
                    "filename": safe_download_filename(base_name, "doc"),
                    "meta": meta,
                }

            artifact = get_or_build_cached_export(
                cache_key, _compute_timeline_artifact, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=student_id,
                action="EXPORT",
                new_data={
                    "report": "student_attendance_timeline",
                    "format": export_fmt,
                    "lrn": artifact["meta"].get("lrn", ""),
                    "count": artifact["meta"].get("count", 0),
                },
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
            )

        payload = get_student_individual_attendance_timeline(
            user=request.user,
            student_id=student_id,
            school_year_id=sy_id,
            start_date_raw=start_date_raw,
            end_date_raw=end_date_raw,
            status_filter=status_filter,
            request=request,
        )
        return Response(payload, status=status.HTTP_200_OK)
