# AttendSure Backend - Reports API Views
# File: D:\AttendSure\backend\apps\reports\views.py

# D:\AttendSure\backend\apps\reports\views.py
import csv
import io
import re
from datetime import date
from django.http import HttpResponse, JsonResponse
from django.shortcuts import render
from django.template.loader import render_to_string
from django.utils import timezone
from django.utils.dateparse import parse_date
from django.utils.html import escape, strip_tags
from rest_framework import renderers, status
from rest_framework.response import Response
from rest_framework.views import APIView

from apps.accounts.selectors import (
    get_adviser_section_ids,
    get_dept_head_section_ids,
    get_teacher_section_ids,
    resolve_teacher_for_user,
)
from apps.accounts.services import unlock_all_locked_accounts
from apps.attendance.loafing_detector import detect_daily_student_loafing
from apps.school.selectors import get_school_metadata
from common import cache_utils
from common.audit import record_audit_log
from common.exceptions import AppError
from common.permissions import (
    IsSchoolLeader,
    IsTeacherOrLeader,
    get_user_role,
    is_admin_or_principal,
    is_department_head,
    is_school_leader,
)
from common.validators import parse_positive_int, require_json_object
from .document_exports import (
    CSV_MIME,
    DOC_MIME,
    JSON_MIME,
    PDF_MIME,
    XLS_MIME,
    build_cached_export_response,
    build_division_export_bundle,
    build_dtr_export_bundle,
    build_export_cache_key,
    build_file_response,
    build_loafing_export_bundle,
    build_loafing_incident_report_pdf,
    build_print_pack_office_bundle,
    build_print_pack_pdf,
    build_sardo_export_bundle,
    build_sardo_risk_list_pdf,
    build_sf1_export_bundle,
    build_sf2_export_bundle,
    build_sf4_export_bundle,
    get_or_build_cached_export,
    render_csc_form_48_pdf,
    render_csv_bytes,
    render_doc_bytes,
    render_generic_table_pdf,
    render_json_bytes,
    render_xls_bytes,
    resolve_dmos_logo_data_uris,
    resolve_export_scope_key,
    safe_download_filename,
    should_bypass_export_cache,
)
from .edfi import build_edfi_v6_export
from .printables import (
    apply_html_security_headers,
    build_print_pack_payload,
    parse_optional_positive_int,
    parse_positive_id_list,
    render_print_pack_csv,
    render_print_pack_html,
    sanitize_csv_cell,
)
from .selectors import (
    get_dashboard_overview,
    get_dropout_risk_report,
    get_loafing_incident_pdf_payload,
    get_monthly_dtr_data,
    get_sardo_risk_pdf_payload,
    get_sdg_impact_summary,
    get_system_status,
)
from .sf1 import generate_sf1_report
from .sf2 import generate_sf2_report, resolve_month
from .sf4 import generate_sf4_report


def _current_month_name() -> str:
    return timezone.localdate().strftime("%B")


_MAX_BIGINT = 9223372036854775807


def _is_pos_int(raw: object) -> bool:
    return parse_positive_int(raw) is not None


def _parse_int_param(
    raw, *, default: int, name: str, min_val: int, max_val: int
) -> int:
    if raw in (None, ""):
        return default
    raw_str = str(raw).strip()
    if len(raw_str) > 20:
        raise AppError(
            f"INVALID_{name.upper()}",
            f"{name} must be between {min_val} and {max_val}.",
            400,
        )
    try:
        val = int(raw_str)
    except (TypeError, ValueError):
        raise AppError(
            f"INVALID_{name.upper()}", f"{name} must be a whole number.", 400
        )
    if not (min_val <= val <= max_val):
        raise AppError(
            f"INVALID_{name.upper()}",
            f"{name} must be between {min_val} and {max_val}.",
            400,
        )
    return val


def _parse_month_int(raw, default: int) -> int:
    if raw in (None, ""):
        return default
    num, _ = resolve_month(raw)
    return num


def _authorize_section_access(user, section_id: int) -> bool:
    """
    Enforces strict DepEd SF1/SF2 section access:
    - ADMIN / PRINCIPAL: school-wide access.
    - DEPT_HEAD: strictly sections inside their own department.
    - TEACHER: strictly sections they advise as Homeroom Class Adviser.
    """
    if is_admin_or_principal(user):
        return True
    teacher = resolve_teacher_for_user(user)
    if not teacher:
        return False
    if is_department_head(user):
        return section_id in get_dept_head_section_ids(teacher)
    return bool(
        teacher.can_handle_classes and section_id in get_adviser_section_ids(teacher)
    )


class DashboardOverviewView(APIView):
    permission_classes = [IsTeacherOrLeader]

    def get(self, request):
        return Response(get_dashboard_overview(user=request.user, request=request))


class Sf1ReportView(APIView):
    permission_classes = [IsTeacherOrLeader]

    def get(self, request, pk: int | None = None):
        raw_id = pk or request.query_params.get("section_id")
        if not _is_pos_int(raw_id):
            return Response(
                {"error": "A valid section ID is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        sec_id = int(raw_id)
        if not _authorize_section_access(request.user, sec_id):
            return Response(
                {"error": "You do not have access to this class section."},
                status=status.HTTP_403_FORBIDDEN,
            )
        return Response(
            generate_sf1_report(
                section_id=sec_id,
                school_year=request.query_params.get("school_year"),
                request=request,
            )
        )


class _BinaryPassthroughRenderer(renderers.BaseRenderer):
    media_type = "*/*"
    format = "bin"
    charset = None
    render_style = "binary"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, bytearray, memoryview)):
            return bytes(data)
        return _render_json_error_fallback(data, renderer_context)


def _parse_canonical_download_format(raw: object, *, default: str = "pdf", allow_html: bool = False) -> str:
    fmt = str(raw or "").strip().lower()
    if not fmt:
        return default
    if fmt == "excel":
        fmt = "xls"
    elif fmt == "word":
        fmt = "doc"
    allowed = {"pdf", "xls", "csv", "doc", "json"}
    if allow_html:
        allowed.add("html")
    if fmt not in allowed:
        allowed_text = "pdf, xls, csv, doc, json" + (", or html" if allow_html else "")
        raise AppError(
            "INVALID_EXPORT_FORMAT",
            f"Export format must be one of: {allowed_text}.",
            400,
        )
    return fmt


def _render_bundle_artifact(
    *,
    export_fmt: str,
    bundle: dict,
    raw_payload: dict,
    base_name: str,
    pdf_bytes_override: bytes | None = None,
    landscape_mode: bool = True,
    meta: dict | None = None,
) -> dict:
    extra_meta = dict(meta or {})
    if export_fmt == "json":
        return {
            "content": render_json_bytes(raw_payload),
            "content_type": JSON_MIME,
            "filename": safe_download_filename(base_name, "json"),
            "meta": extra_meta,
        }
    if export_fmt == "csv":
        return {
            "content": render_csv_bytes(
                bundle["headers"],
                bundle["rows"],
                footer_row=bundle.get("footer_row"),
                extra_tables=bundle.get("extra_tables"),
            ),
            "content_type": CSV_MIME,
            "filename": safe_download_filename(base_name, "csv"),
            "meta": extra_meta,
        }
    if export_fmt == "xls":
        return {
            "content": render_xls_bytes(
                sheet_title=bundle.get("sheet_title") or "Report",
                title=bundle["title"],
                subtitle_lines=bundle.get("subtitle_lines") or [],
                headers=bundle["headers"],
                rows=bundle["rows"],
                footer_row=bundle.get("footer_row"),
                extra_tables=bundle.get("extra_tables"),
                school=bundle.get("school"),
                generated_at=bundle.get("generated_at", ""),
                body_html=bundle.get("xls_body_html"),
                omit_dmos_chrome=bool(bundle.get("omit_dmos_chrome")),
            ),
            "content_type": XLS_MIME,
            "filename": safe_download_filename(base_name, "xls"),
            "meta": extra_meta,
        }
    if export_fmt == "doc":
        return {
            "content": render_doc_bytes(
                title=bundle["title"],
                subtitle_lines=bundle.get("subtitle_lines") or [],
                headers=bundle["headers"],
                rows=bundle["rows"],
                metadata_pairs=bundle.get("metadata_pairs"),
                footer_row=bundle.get("footer_row"),
                extra_tables=bundle.get("extra_tables"),
                summary_items=bundle.get("summary_items"),
                signatories=bundle.get("signatories"),
                school=bundle.get("school"),
                generated_at=bundle.get("generated_at", ""),
                landscape_mode=landscape_mode,
                body_html=bundle.get("doc_body_html"),
                omit_dmos_chrome=bool(bundle.get("omit_dmos_chrome")),
            ),
            "content_type": DOC_MIME,
            "filename": safe_download_filename(base_name, "doc"),
            "meta": extra_meta,
        }
    pdf_data = (
        pdf_bytes_override
        if pdf_bytes_override is not None
        else render_generic_table_pdf(
            title=bundle["title"],
            subtitle=(bundle.get("subtitle_lines") or [""])[0],
            headers=bundle.get("pdf_headers") or bundle["headers"],
            rows=bundle.get("pdf_rows") if bundle.get("pdf_rows") is not None else bundle["rows"],
            metadata_pairs=bundle.get("metadata_pairs"),
            footer_row=bundle.get("pdf_footer_row") or bundle.get("footer_row"),
            extra_tables=bundle.get("extra_tables"),
            col_weights=bundle.get("col_weights"),
            summary_items=bundle.get("summary_items"),
            signatories=bundle.get("signatories"),
            school=bundle.get("school"),
            generated_at=bundle.get("generated_at", ""),
            footer_label=bundle.get("sheet_title") or bundle["title"],
            landscape_mode=landscape_mode,
            legal_landscape=bool(bundle.get("legal_landscape")),
        )
    )
    return {
        "content": pdf_data,
        "content_type": PDF_MIME,
        "filename": safe_download_filename(base_name, "pdf"),
        "meta": extra_meta,
    }


def _serve_bundle_download(
    *,
    export_fmt: str,
    bundle: dict,
    raw_payload: dict,
    base_name: str,
    pdf_bytes_override: bytes | None = None,
    landscape_mode: bool = True,
) -> HttpResponse:
    artifact = _render_bundle_artifact(
        export_fmt=export_fmt,
        bundle=bundle,
        raw_payload=raw_payload,
        base_name=base_name,
        pdf_bytes_override=pdf_bytes_override,
        landscape_mode=landscape_mode,
    )
    return build_file_response(
        artifact["content"],
        artifact["content_type"],
        artifact["filename"],
    )


class Sf1PrintView(APIView):
    permission_classes = [IsTeacherOrLeader]
    renderer_classes = [renderers.JSONRenderer, _BinaryPassthroughRenderer]

    def get(self, request):
        raw_id = request.query_params.get("section_id")
        if not _is_pos_int(raw_id):
            return Response(
                {"error": "A valid section ID is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        sec_id = int(raw_id)
        if not _authorize_section_access(request.user, sec_id):
            return Response(
                {"error": "You do not have access to this class section."},
                status=status.HTTP_403_FORBIDDEN,
            )

        school_year = request.query_params.get("school_year")
        raw_export_fmt = request.query_params.get("export_format")
        bypass = should_bypass_export_cache(request)
        scope_key = resolve_export_scope_key(request.user)
        host = cache_utils.request_cache_host(request)

        if raw_export_fmt:
            export_fmt = _parse_canonical_download_format(raw_export_fmt, default="pdf")
            cache_key = build_export_cache_key(
                "sf1_print",
                export_fmt,
                scope_key,
                {"section_id": sec_id, "school_year": str(school_year or "").strip()},
                versions=("school", "attendance"),
                include_today=False,
                host=host,
            )

            def _build_sf1_file() -> dict:
                context = generate_sf1_report(
                    section_id=sec_id,
                    school_year=school_year,
                    request=request,
                )
                bundle = build_sf1_export_bundle(context)
                return _render_bundle_artifact(
                    export_fmt=export_fmt,
                    bundle=bundle,
                    raw_payload=context,
                    base_name=f"SF1_{context.get('section_name', sec_id)}_{context.get('school_year', '')}",
                    landscape_mode=True,
                )

            artifact = get_or_build_cached_export(cache_key, _build_sf1_file, timeout=240, bypass=bypass)
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=sec_id,
                action="EXPORT",
                new_data={"report_name": "SF1", "export_format": export_fmt},
            )
            return build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
            )

        cache_key = build_export_cache_key(
            "sf1_print",
            "html",
            scope_key,
            {"section_id": sec_id, "school_year": str(school_year or "").strip()},
            versions=("school", "attendance"),
            include_today=False,
            host=host,
        )

        def _build_sf1_html() -> dict:
            context = generate_sf1_report(
                section_id=sec_id,
                school_year=school_year,
                request=request,
            )
            logo_uris = resolve_dmos_logo_data_uris(context)
            html_ctx = {
                **context,
                "left_logo_src": logo_uris["left"],
                "right_logo_src": logo_uris["right"],
                "footer_logo_src": logo_uris["footer"],
            }
            html = render_to_string("reports/sf1.html", html_ctx, request=request)
            return {
                "content": html.encode("utf-8"),
                "content_type": "text/html; charset=utf-8",
                "filename": "",
                "meta": {},
            }

        artifact = get_or_build_cached_export(cache_key, _build_sf1_html, timeout=240, bypass=bypass)
        record_audit_log(
            request=request,
            table_name="deped_reports",
            record_id=sec_id,
            action="PRINT",
            new_data={"report_name": "SF1", "export_format": "html"},
        )
        resp = build_cached_export_response(
            request,
            artifact["content"],
            artifact["content_type"],
            cache_key=cache_key,
        )
        return apply_html_security_headers(resp)


class Sf2ReportView(APIView):
    permission_classes = [IsTeacherOrLeader]

    def get(self, request, pk: int | None = None):
        raw_id = pk or request.query_params.get("section_id")
        if not _is_pos_int(raw_id):
            return Response(
                {"error": "A valid section ID is required."},
                status=status.HTTP_400_BAD_REQUEST,
            )
        sec_id = int(raw_id)
        if not _authorize_section_access(request.user, sec_id):
            return Response(
                {"error": "You do not have access to this class section."},
                status=status.HTTP_403_FORBIDDEN,
            )
        today = timezone.localdate()
        month = request.query_params.get("month") or _current_month_name()
        year = _parse_int_param(
            request.query_params.get("year"),
            default=today.year,
            name="year",
            min_val=1900,
            max_val=2100,
        )
        return Response(
            generate_sf2_report(
                section_id=sec_id, month_name=month, year=year, request=request
            )
        )


class Sf4ReportView(APIView):
    permission_classes = [IsSchoolLeader]

    def get(self, request):
        today = timezone.localdate()
        month = request.query_params.get("month") or _current_month_name()
        year = _parse_int_param(
            request.query_params.get("year"),
            default=today.year,
            name="year",
            min_val=1900,
            max_val=2100,
        )
        sy = request.query_params.get("school_year", "")
        return Response(
            generate_sf4_report(
                month_name=month, year=year, school_year=sy, request=request
            )
        )


class MonthlyDtrView(APIView):
    permission_classes = [IsTeacherOrLeader]

    def get(self, request, pk: int | None = None):
        today = timezone.localdate()
        month = _parse_month_int(request.query_params.get("month"), today.month)
        year = _parse_int_param(
            request.query_params.get("year"),
            default=today.year,
            name="year",
            min_val=1900,
            max_val=2100,
        )
        raw_tid = pk if pk is not None else request.query_params.get("teacher_id")
        t_id = _parse_optional_positive_id(raw_tid, name="teacher_id")
        list_only = str(request.query_params.get("list", "")).lower() in (
            "1",
            "true",
            "yes",
        )
        return Response(
            get_monthly_dtr_data(
                user=request.user,
                month=month,
                year=year,
                teacher_id=t_id,
                list_only=list_only,
                request=request,
            )
        )

    def post(self, request, pk: int | None = None):
        from .services import process_monthly_dtr_action

        body = require_json_object(request.data)
        today = timezone.localdate()
        month = _parse_month_int(body.get("month"), today.month)
        year = _parse_int_param(
            body.get("year"),
            default=today.year,
            name="year",
            min_val=1900,
            max_val=2100,
        )
        raw_tid = pk if pk is not None else body.get("teacher_id")
        if raw_tid is not None and str(raw_tid).strip() != "":
            t_id = parse_positive_int(raw_tid)
            if t_id is None:
                raise AppError("INVALID_TEACHER_ID", "Teacher ID must be a valid positive number.", 400)
        else:
            t_id = None

        result = process_monthly_dtr_action(
            request=request,
            action=str(body.get("action") or ""),
            month=month,
            year=year,
            teacher_id=t_id,
            data=body,
        )
        return Response(result, status=status.HTTP_200_OK)


def _render_json_error_fallback(data, renderer_context):
    if renderer_context and renderer_context.get("response") is not None:
        renderer_context["response"]["Content-Type"] = "application/json; charset=utf-8"
    return renderers.JSONRenderer().render(data, "application/json", renderer_context)


class _PassthroughCsvRenderer(renderers.BaseRenderer):
    media_type = "text/csv"
    format = "csv"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, str)):
            return data
        return _render_json_error_fallback(data, renderer_context)


class _PassthroughHtmlRenderer(renderers.BaseRenderer):
    media_type = "text/html"
    format = "html"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, str)):
            return data
        return _render_json_error_fallback(data, renderer_context)


class ReportExportView(APIView):
    """Builds complete official exports (.pdf, .xls, .csv, .doc, .json) and printable HTML for SF1, SF2, SF4, and CSC Form 48 (DTR)."""

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = [
        renderers.JSONRenderer,
        _PassthroughHtmlRenderer,
        _PassthroughCsvRenderer,
        _BinaryPassthroughRenderer,
    ]

    def _handle(self, request, params):
        today = timezone.localdate()
        default_month = _current_month_name()
        report_type = (
            str(params.get("report_type") or params.get("type") or "SF1")
            .strip()
            .upper()
        )
        year = _parse_int_param(
            params.get("year"),
            default=today.year,
            name="year",
            min_val=1900,
            max_val=2100,
        )
        raw_sec = params.get("section_id")
        sec_id = int(raw_sec) if _is_pos_int(raw_sec) else None

        raw_export_fmt = params.get("export_format")
        raw_fmt = params.get("format")
        wants_download = str(params.get("download") or "").strip().lower() in ("1", "true", "yes")
        explicit_fmt_raw = str(raw_export_fmt or raw_fmt or "").strip().lower()

        if explicit_fmt_raw:
            parsed_fmt = _parse_canonical_download_format(
                explicit_fmt_raw, default="html", allow_html=True
            )
        else:
            parsed_fmt = ""

        # If pdf, xls, csv, doc, OR explicit export_format=json / download=1 -> serve downloadable file!
        is_file_download = parsed_fmt in ("pdf", "xls", "csv", "doc") or (
            parsed_fmt == "json" and (bool(raw_export_fmt) or wants_download)
        )
        wants_json_html_wrap = (
            not is_file_download
            and (
                parsed_fmt == "json"
                or (
                    parsed_fmt != "html"
                    and "application/json" in str(request.headers.get("Accept") or "").lower()
                )
            )
        )
        action_mode = str(params.get("action_mode") or "").strip().upper()
        audit_action = action_mode if action_mode in ("PRINT", "EXPORT") else "EXPORT"
        bypass = should_bypass_export_cache(request)
        host = cache_utils.request_cache_host(request)
        allow_304 = request.method == "GET" and not wants_json_html_wrap
        effective_fmt = parsed_fmt if is_file_download else "html"

        def _finish_export(
            cache_key: str,
            compute_fn,
            *,
            record_id: int = 0,
            cache_control: str = "private, max-age=30, must-revalidate",
        ):
            artifact = get_or_build_cached_export(
                cache_key, compute_fn, timeout=240, bypass=bypass
            )
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=record_id,
                action=("EXPORT" if is_file_download else audit_action),
                new_data={
                    "report_name": report_type,
                    "export_format": (parsed_fmt if is_file_download else (parsed_fmt or "html")),
                },
            )
            if is_file_download:
                return build_cached_export_response(
                    request,
                    artifact["content"],
                    artifact["content_type"],
                    artifact["filename"],
                    cache_key=cache_key,
                    allow_304=allow_304,
                    cache_control=cache_control,
                )
            if wants_json_html_wrap:
                return Response(
                    {
                        "title": artifact["meta"].get("title", report_type),
                        "html": artifact["content"].decode("utf-8"),
                    }
                )
            resp = build_cached_export_response(
                request,
                artifact["content"],
                "text/html; charset=utf-8",
                cache_key=cache_key,
                allow_304=allow_304,
                cache_control=cache_control,
            )
            return apply_html_security_headers(resp)

        if report_type == "SF1":
            if not sec_id:
                raise AppError(
                    "SECTION_REQUIRED",
                    "A valid section ID is required for SF1 export.",
                    400,
                )
            if not _authorize_section_access(request.user, sec_id):
                raise AppError("FORBIDDEN", "You do not have access to this class section.", 403)
            sy_param = params.get("school_year")
            cache_key = build_export_cache_key(
                "report_sf1",
                effective_fmt,
                resolve_export_scope_key(request.user),
                {"section_id": sec_id, "school_year": str(sy_param or "").strip()},
                versions=("school", "attendance"),
                include_today=False,
                host=host,
            )

            def _compute_sf1() -> dict:
                context = generate_sf1_report(
                    section_id=sec_id,
                    school_year=sy_param,
                    request=request,
                )
                title = f"SF1_{context.get('section_name', sec_id)}"
                if is_file_download:
                    return _render_bundle_artifact(
                        export_fmt=parsed_fmt,
                        bundle=build_sf1_export_bundle(context),
                        raw_payload=context,
                        base_name=title,
                        landscape_mode=True,
                    )
                logo_uris = resolve_dmos_logo_data_uris(context)
                html_ctx = {
                    **context,
                    "left_logo_src": logo_uris["left"],
                    "right_logo_src": logo_uris["right"],
                    "footer_logo_src": logo_uris["footer"],
                }
                html = render_to_string("reports/sf1.html", html_ctx, request=request)
                return {
                    "content": html.encode("utf-8"),
                    "content_type": "text/html; charset=utf-8",
                    "filename": "",
                    "meta": {"title": title},
                }

            return _finish_export(cache_key, _compute_sf1, record_id=sec_id)

        if report_type == "SF2":
            if not sec_id:
                raise AppError(
                    "SECTION_REQUIRED",
                    "A valid section ID is required for SF2 export.",
                    400,
                )
            if not _authorize_section_access(request.user, sec_id):
                raise AppError("FORBIDDEN", "You do not have access to this class section.", 403)
            _, clean_month = resolve_month(params.get("month") or default_month)
            cache_key = build_export_cache_key(
                "report_sf2",
                effective_fmt,
                resolve_export_scope_key(request.user),
                {"section_id": sec_id, "month": clean_month, "year": year},
                versions=("school", "attendance", "campus"),
                include_today=True,
                host=host,
            )

            def _compute_sf2() -> dict:
                data = generate_sf2_report(
                    section_id=sec_id,
                    month_name=clean_month,
                    year=year,
                    request=request,
                )
                title = f"SF2_{data['section_name']}_{data['month']}_{data['year']}"
                bundle = build_sf2_export_bundle(data)
                if is_file_download:
                    return _render_bundle_artifact(
                        export_fmt=parsed_fmt,
                        bundle=bundle,
                        raw_payload=data,
                        base_name=title,
                        landscape_mode=True,
                    )
                html = render_doc_bytes(
                    title=bundle["title"],
                    subtitle_lines=bundle["subtitle_lines"],
                    metadata_pairs=bundle.get("metadata_pairs"),
                    headers=bundle["headers"],
                    rows=bundle["rows"],
                    footer_row=bundle["footer_row"],
                    extra_tables=bundle.get("extra_tables"),
                    summary_items=bundle.get("summary_items"),
                    signatories=bundle["signatories"],
                    school=bundle["school"],
                    landscape_mode=True,
                ).decode("utf-8").lstrip("\ufeff")
                return {
                    "content": html.encode("utf-8"),
                    "content_type": "text/html; charset=utf-8",
                    "filename": "",
                    "meta": {"title": title},
                }

            return _finish_export(cache_key, _compute_sf2, record_id=sec_id)

        if report_type == "SF4":
            if not is_school_leader(request.user):
                raise AppError(
                    "FORBIDDEN", "School leadership access is required for SF4 export.", 403
                )
            _, clean_month = resolve_month(params.get("month") or default_month)
            sy_param = params.get("school_year") or ""
            cache_key = build_export_cache_key(
                "report_sf4",
                effective_fmt,
                "leader",
                {"month": clean_month, "year": year, "school_year": str(sy_param).strip()},
                versions=("school", "attendance", "campus"),
                include_today=True,
                host=host,
            )

            def _compute_sf4() -> dict:
                data = generate_sf4_report(
                    month_name=clean_month,
                    year=year,
                    school_year=sy_param,
                    request=request,
                )
                title = f"SF4_{data['month']}_{data['year']}"
                bundle = build_sf4_export_bundle(data)
                if is_file_download:
                    return _render_bundle_artifact(
                        export_fmt=parsed_fmt,
                        bundle=bundle,
                        raw_payload=data,
                        base_name=title,
                        landscape_mode=True,
                    )
                html = render_doc_bytes(
                    title=bundle["title"],
                    subtitle_lines=bundle["subtitle_lines"],
                    metadata_pairs=bundle.get("metadata_pairs"),
                    headers=bundle["headers"],
                    rows=bundle["rows"],
                    footer_row=bundle["footer_row"],
                    summary_items=bundle.get("summary_items"),
                    signatories=bundle["signatories"],
                    school=bundle["school"],
                    landscape_mode=True,
                ).decode("utf-8").lstrip("\ufeff")
                return {
                    "content": html.encode("utf-8"),
                    "content_type": "text/html; charset=utf-8",
                    "filename": "",
                    "meta": {"title": title},
                }

            return _finish_export(cache_key, _compute_sf4, record_id=0)

        if report_type == "DTR":
            month_num = _parse_month_int(params.get("month"), today.month)
            t_id = _parse_optional_positive_id(params.get("teacher_id"), name="teacher_id")
            cache_key = build_export_cache_key(
                "report_dtr",
                effective_fmt,
                f"u:{request.user.id}",
                {"month": month_num, "year": year, "teacher_id": t_id},
                versions=("dtr", "campus", "school", "accounts"),
                include_today=True,
                host=host,
            )

            def _compute_dtr() -> dict:
                data = get_monthly_dtr_data(
                    user=request.user,
                    month=month_num,
                    year=year,
                    teacher_id=t_id,
                    request=request,
                )
                title = f"CSC_Form_48_{data['teacher_name']}_{data['month']}_{data['year']}"
                bundle = build_dtr_export_bundle(data)
                if is_file_download:
                    return _render_bundle_artifact(
                        export_fmt=parsed_fmt,
                        bundle=bundle,
                        raw_payload=data,
                        base_name=title,
                        landscape_mode=False,
                        pdf_bytes_override=(render_csc_form_48_pdf(data) if parsed_fmt == "pdf" else None),
                    )
                return {
                    "content": bundle["html"].encode("utf-8"),
                    "content_type": "text/html; charset=utf-8",
                    "filename": "",
                    "meta": {"title": title},
                }

            return _finish_export(
                cache_key,
                _compute_dtr,
                record_id=t_id or 0,
                cache_control="private, no-cache, must-revalidate",
            )

        safe_type = re.sub(r"[^A-Za-z0-9_-]+", "", report_type)[:32] or "UNKNOWN"
        raise AppError(
            "INVALID_REPORT_TYPE", f"Unsupported report type '{safe_type}'.", 400
        )

    def get(self, request):
        return self._handle(request, request.query_params)

    def post(self, request):
        return self._handle(request, require_json_object(request.data))


class PrintPackView(APIView):
    """
    Downloadable & printable pack generator for Class Schedules, Class Lists,
    Student QR ID Cards, Teacher Directory, and Complete Teacher Packets.
    Supports .pdf, .xls, .csv, .doc, .json (+ inline html for print preview)
    with strict RBAC scoping and AuditLog logging.
    """

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = [
        renderers.JSONRenderer,
        _PassthroughCsvRenderer,
        _PassthroughHtmlRenderer,
        _BinaryPassthroughRenderer,
    ]

    def _handle(self, request, params):
        raw_pack_type = str(params.get("pack_type") or "CLASS_SCHEDULE").strip().upper()
        raw_scope = str(params.get("scope") or "ALL").strip().upper()
        raw_fmt = str(params.get("export_format") or params.get("output") or "json").strip().lower()
        if raw_fmt == "excel":
            raw_fmt = "xls"
        elif raw_fmt == "word":
            raw_fmt = "doc"
        wants_download = str(params.get("download") or "").strip().lower() in ("1", "true", "yes")
        wants_json_wrap = str(params.get("wrap_json") or "").strip().lower() in ("1", "true", "yes")
        action_mode = str(params.get("action_mode") or "").strip().upper()
        audit_action = (
            action_mode
            if action_mode in ("PRINT", "EXPORT")
            else ("PRINT" if raw_fmt == "html" else "EXPORT")
        )

        # JSON API preview mode (non-download) uses cached build_print_pack_payload directly
        if raw_fmt == "json" and not wants_download:
            payload = build_print_pack_payload(request=request, params=params)
            record_audit_log(
                request=request,
                table_name="deped_reports",
                record_id=0,
                action=audit_action,
                new_data={
                    "pack_type": payload["pack_type"],
                    "scope": payload["scope"],
                    "export_format": payload["export_format"],
                    "summary": payload.get("summary", {}),
                },
            )
            return Response(payload, status=status.HTTP_200_OK)

        # Normalize filter params for deterministic export caching;
        # scope_key ALWAYS includes user.id because PrintPack embeds generated_by signatory and RBAC scope.
        norm_params = {
            "pack_type": raw_pack_type,
            "scope": raw_scope,
            "section_ids": sorted(parse_positive_id_list(params, "section_ids", "section_id")),
            "period_ids": sorted(parse_positive_id_list(params, "period_ids", "period_id")),
            "teacher_ids": sorted(parse_positive_id_list(params, "teacher_ids", "teacher_id")),
            "student_ids": sorted(parse_positive_id_list(params, "student_ids", "student_id")),
            "grade_level_id": parse_optional_positive_int(params, "grade_level_id"),
            "school_year": str(params.get("school_year") or "").strip()[:30],
            "attendance_date": str(params.get("attendance_date") or params.get("date") or "").strip(),
        }
        cache_key = build_export_cache_key(
            "print_pack",
            raw_fmt,
            resolve_export_scope_key(request.user, include_user_signatory=True),
            norm_params,
            versions=("school", "attendance", "campus", "accounts"),
            include_today=True,
            host=cache_utils.request_cache_host(request),
        )
        bypass = should_bypass_export_cache(request)

        def _compute_pack_artifact() -> dict:
            payload = build_print_pack_payload(request=request, params=params)
            pack_type = payload["pack_type"]
            export_format = payload["export_format"]
            scope = payload["scope"]
            stamp = timezone.localtime().strftime("%Y%m%d_%H%M")
            filename_base = f"AttendSure_{pack_type.lower()}_{stamp}"
            meta = {
                "pack_type": pack_type,
                "scope": scope,
                "export_format": export_format,
                "summary": payload.get("summary", {}),
                "title": filename_base,
            }

            if export_format == "html":
                html = render_print_pack_html(payload)
                return {
                    "content": html.encode("utf-8"),
                    "content_type": "text/html; charset=utf-8",
                    "filename": f"{filename_base}.html",
                    "meta": meta,
                }
            if export_format == "csv":
                csv_text = render_print_pack_csv(payload)
                return {
                    "content": csv_text.encode("utf-8"),
                    "content_type": CSV_MIME,
                    "filename": safe_download_filename(filename_base, "csv"),
                    "meta": meta,
                }
            if export_format == "pdf":
                return {
                    "content": build_print_pack_pdf(payload),
                    "content_type": PDF_MIME,
                    "filename": safe_download_filename(filename_base, "pdf"),
                    "meta": meta,
                }
            if export_format in ("xls", "doc"):
                bundle = build_print_pack_office_bundle(payload)
                return _render_bundle_artifact(
                    export_fmt=export_format,
                    bundle=bundle,
                    raw_payload=payload,
                    base_name=filename_base,
                    landscape_mode=True,
                    meta=meta,
                )
            return {
                "content": render_json_bytes(payload),
                "content_type": JSON_MIME,
                "filename": safe_download_filename(filename_base, "json"),
                "meta": meta,
            }

        artifact = get_or_build_cached_export(
            cache_key, _compute_pack_artifact, timeout=240, bypass=bypass
        )
        meta = artifact["meta"]
        record_audit_log(
            request=request,
            table_name="deped_reports",
            record_id=0,
            action=audit_action,
            new_data={
                "pack_type": meta["pack_type"],
                "scope": meta["scope"],
                "export_format": meta["export_format"],
                "summary": meta.get("summary", {}),
            },
        )

        if meta["export_format"] == "html":
            if wants_json_wrap:
                return Response(
                    {
                        "title": meta["title"],
                        "pack_type": meta["pack_type"],
                        "scope": meta["scope"],
                        "summary": meta.get("summary", {}),
                        "html": artifact["content"].decode("utf-8"),
                    }
                )
            resp = build_cached_export_response(
                request,
                artifact["content"],
                artifact["content_type"],
                artifact["filename"],
                cache_key=cache_key,
                allow_304=(request.method == "GET"),
                inline=True,
            )
            return apply_html_security_headers(resp)

        return build_cached_export_response(
            request,
            artifact["content"],
            artifact["content_type"],
            artifact["filename"],
            cache_key=cache_key,
            allow_304=(request.method == "GET"),
        )

    def get(self, request):
        return self._handle(request, request.query_params)

    def post(self, request):
        return self._handle(request, require_json_object(request.data))


class EdFiExportView(APIView):
    """Exports school, class, teacher, and attendance records in .pdf, .xls, .csv, .doc, or .json format."""

    permission_classes = [IsSchoolLeader]
    renderer_classes = [
        renderers.JSONRenderer,
        _PassthroughCsvRenderer,
        _BinaryPassthroughRenderer,
    ]
    use_deped_filename = False

    def get(self, request):
        days = _parse_int_param(
            request.query_params.get("days"),
            default=30,
            name="days",
            min_val=1,
            max_val=90,
        )
        anonymize = str(request.query_params.get("anonymize") or "").strip().lower() in (
            "1",
            "true",
            "yes",
        )
        export_fmt = _parse_canonical_download_format(
            request.query_params.get("export_format") or request.query_params.get("format"),
            default="json",
        )
        today = timezone.localdate()
        mode_tag = "masked" if anonymize else "standard"
        base_name = (
            f"attendsure_deped_division_export_{mode_tag}_{today}"
            if self.use_deped_filename
            else f"attendsure_division_export_{mode_tag}_{today}"
        )
        cache_key = build_export_cache_key(
            "edfi_division",
            export_fmt,
            "leader",
            {
                "days": days,
                "anonymize": anonymize,
                "deped_name": bool(self.use_deped_filename),
            },
            versions=("school", "attendance", "campus", "accounts"),
            include_today=True,
            host=cache_utils.request_cache_host(request),
        )
        bypass = should_bypass_export_cache(request)

        def _compute_edfi_artifact() -> dict:
            payload = build_edfi_v6_export(request=request, days=days, anonymize=anonymize)
            events_count = payload.get("recordCounts", {}).get(
                "studentSchoolAttendanceEvents", 0
            )
            meta = {"events": events_count}

            if export_fmt == "csv":
                buf = io.StringIO()
                writer = csv.writer(buf)
                writer.writerow(
                    [
                        "event_date",
                        "learner_id",
                        "section_identifier",
                        "attendance_status",
                        "reason",
                        "school_id",
                        "school_year",
                    ]
                )
                schools_list = payload.get("schools") or []
                school_id = (
                    schools_list[0].get("schoolId", "")
                    if schools_list
                    else payload.get("school", {}).get("schoolId", "")
                )
                school_year = (
                    payload.get("reportingWindow", {}).get("schoolYear")
                    or payload.get("school", {}).get("schoolYear", "")
                )

                for evt in payload.get("studentSchoolAttendanceEvents", []):
                    section_ident = evt.get("sectionIdentifier") or evt.get(
                        "sectionReference", {}
                    ).get("sectionIdentifier", "")
                    writer.writerow(
                        [
                            sanitize_csv_cell(evt.get("eventDate", "")),
                            sanitize_csv_cell(
                                evt.get("studentReference", {}).get("studentUniqueId", "")
                            ),
                            sanitize_csv_cell(section_ident),
                            sanitize_csv_cell(
                                evt.get("attendanceEventCategoryDescriptor", "")
                            ),
                            sanitize_csv_cell(evt.get("attendanceEventReason", "")),
                            sanitize_csv_cell(school_id),
                            sanitize_csv_cell(school_year),
                        ]
                    )
                filename = (
                    f"attendsure_deped_division_export_{today}.csv"
                    if self.use_deped_filename
                    else f"attendsure_division_export_{today}.csv"
                )
                return {
                    "content": ("\ufeff" + buf.getvalue()).encode("utf-8"),
                    "content_type": CSV_MIME,
                    "filename": filename,
                    "meta": meta,
                }

            if export_fmt in ("pdf", "xls", "doc"):
                school = get_school_metadata(request)
                bundle = build_division_export_bundle(payload, school)
                return _render_bundle_artifact(
                    export_fmt=export_fmt,
                    bundle=bundle,
                    raw_payload=payload,
                    base_name=base_name,
                    landscape_mode=True,
                    meta=meta,
                )

            filename = (
                f"attendsure_deped_division_export_{mode_tag}_{today}.json"
                if self.use_deped_filename
                else f"attendsure_edfi_v6_{mode_tag}_{today}.json"
            )
            return {
                "content": render_json_bytes(payload),
                "content_type": "application/json",
                "filename": filename,
                "meta": meta,
            }

        artifact = get_or_build_cached_export(
            cache_key, _compute_edfi_artifact, timeout=240, bypass=bypass
        )
        record_audit_log(
            request=request,
            table_name="edfi_export",
            record_id=0,
            action="EXPORT",
            new_data={
                "format": export_fmt,
                "anonymize": anonymize,
                "days": days,
                "events": artifact["meta"].get("events", 0),
            },
        )
        return build_cached_export_response(
            request,
            artifact["content"],
            artifact["content_type"],
            artifact["filename"],
            cache_key=cache_key,
            cache_control=(
                "no-store, private"
                if export_fmt == "json"
                else "private, max-age=30, must-revalidate"
            ),
        )


class StandardDataExportView(EdFiExportView):
    """DepEd Division Data Export (.PDF / .XLS / .CSV / .DOC / .JSON)."""

    use_deped_filename = True


class ReportAuditLogView(APIView):
    """Lists and saves audit log entries whenever SF1, SF2, SF4, or DTR forms are printed or exported."""

    permission_classes = [IsTeacherOrLeader]

    def get(self, request):
        from apps.accounts.models import AuditLog
        from apps.accounts.views import _format_audit_row

        qs = (
            AuditLog.objects.select_related("performed_by")
            .only(
                "id",
                "table_name",
                "record_id",
                "action",
                "client_ip",
                "changed_fields",
                "new_data",
                "created_at",
                "performed_by__id",
                "performed_by__username",
                "performed_by__first_name",
                "performed_by__last_name",
            )
            .filter(table_name__in=["deped_reports", "edfi_export"])
            .order_by("-created_at")
        )
        if not is_admin_or_principal(request.user):
            qs = qs.filter(performed_by_id=request.user.id)
        records = [_format_audit_row(row) for row in qs[:100]]
        return Response({"count": len(records), "records": records, "results": records})

    def post(self, request):
        body = require_json_object(request.data)
        raw_section = body.get("section_id")
        record_id = int(raw_section) if _is_pos_int(raw_section) else 0
        raw_action = strip_tags(str(body.get("action") or "EXPORT")).strip().upper()[:10]
        report_name = strip_tags(str(body.get("report_name") or "School Form")).strip()[:80]
        tracking_id = strip_tags(str(body.get("document_tracking_id") or "")).strip()[:80]
        explicit_format = strip_tags(str(body.get("export_format") or "")).strip().upper()[:16]

        new_data = {"report_name": report_name, "tracking_id": tracking_id}
        if raw_action in {"PDF", "EXCEL", "WORD", "CSV", "JSON"}:
            action_code = "EXPORT"
            new_data["export_format"] = raw_action
        elif raw_action in {"EXPORT", "PRINT", "VIEW"}:
            action_code = raw_action
            if explicit_format:
                new_data["export_format"] = explicit_format
        else:
            raise AppError(
                "INVALID_ACTION",
                "Report audit action must be EXPORT, PRINT, VIEW, PDF, EXCEL, WORD, CSV, or JSON.",
                400,
            )

        record_audit_log(
            request=request,
            table_name="deped_reports",
            record_id=record_id,
            action=action_code,
            new_data=new_data,
        )
        return Response({"ok": True, "logged": True}, status=status.HTTP_201_CREATED)


class _BinaryPdfRenderer(renderers.BaseRenderer):
    media_type = "application/pdf"
    format = "pdf"
    charset = None
    render_style = "binary"

    def render(self, data, accepted_media_type=None, renderer_context=None):
        if isinstance(data, (bytes, bytearray, memoryview)):
            return bytes(data)
        return _render_json_error_fallback(data, renderer_context)


_ISO_DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
_VALID_SARDO_RISK_LEVELS = {"ALL", "CRITICAL_SARDO", "EARLY_WARNING"}
_VALID_LOAFING_INCIDENT_TYPES = {
    "ALL",
    "TEACHER_OUTSIDE_GEOFENCE",
    "TEACHER_SIGNAL_LOST",
    "STUDENT_CUTTING_CLASS",
    "EXPIRED_EXIT_PASS",
}
_VALID_LOAFING_STATUSES = {"ALL", "OPEN", "RETURNED", "EXCUSED", "CONFIRMED_LOAFING"}


def _parse_optional_positive_id(raw, *, name: str) -> int | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s or s.upper() == "ALL":
        return None
    val = parse_positive_int(s)
    if val is None:
        raise AppError(
            f"INVALID_{name.upper()}",
            f"{name.replace('_', ' ').title()} must be a positive whole number.",
            400,
        )
    return val


def _parse_optional_iso_date(raw, *, name: str) -> date | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    if not _ISO_DATE_RE.match(s):
        raise AppError(
            f"INVALID_{name.upper()}",
            f"{name.replace('_', ' ').title()} must use YYYY-MM-DD format.",
            400,
        )
    try:
        parsed = parse_date(s)
    except (TypeError, ValueError):
        parsed = None
    if parsed is None:
        raise AppError(
            f"INVALID_{name.upper()}",
            f"{name.replace('_', ' ').title()} is not a valid calendar date.",
            400,
        )
    return parsed


def _parse_optional_choice(raw, *, name: str, allowed: set[str], default: str = "ALL") -> str:
    if raw is None:
        return default
    s = str(raw).strip().upper()
    if not s:
        return default
    if s not in allowed:
        raise AppError(
            f"INVALID_{name.upper()}",
            f"Invalid {name.replace('_', ' ')} filter value.",
            400,
        )
    return s


def _parse_optional_search(raw) -> str:
    if raw is None:
        return ""
    s = str(raw)
    if "\x00" in s:
        raise AppError("INVALID_SEARCH", "Search filter contains invalid characters.", 400)
    cleaned = s.strip()
    if len(cleaned) > 120:
        raise AppError("INVALID_SEARCH", "Search filter must be 120 characters or fewer.", 400)
    return cleaned[:80]


class DropoutRiskView(APIView):
    permission_classes = [IsTeacherOrLeader]

    def get(self, request):
        sec_id = _parse_optional_positive_id(
            request.query_params.get("section_id"), name="section_id"
        )
        return Response(
            get_dropout_risk_report(
                user=request.user,
                section_id=sec_id,
                request=request,
            )
        )


class SardoRiskPdfView(APIView):
    """GET /api/v1/reports/dropout-risk/pdf/ — Official 30-Day SARDO Risk List (.pdf, .xls, .csv, .doc, .json)."""

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = [renderers.JSONRenderer, _BinaryPdfRenderer, _BinaryPassthroughRenderer]

    def get(self, request):
        export_fmt = _parse_canonical_download_format(
            request.query_params.get("export_format") or request.query_params.get("format"),
            default="pdf",
        )
        section_id = _parse_optional_positive_id(
            request.query_params.get("section_id"), name="section_id"
        )
        grade_level_id = _parse_optional_positive_id(
            request.query_params.get("grade_level_id"), name="grade_level_id"
        )
        risk_level = _parse_optional_choice(
            request.query_params.get("risk_level"),
            name="risk_level",
            allowed=_VALID_SARDO_RISK_LEVELS,
        )
        search = _parse_optional_search(request.query_params.get("search"))

        # Always include user.id because SARDO report embeds signed-in user as 'Prepared by' signatory
        cache_key = build_export_cache_key(
            "sardo_risk",
            export_fmt,
            resolve_export_scope_key(request.user, include_user_signatory=True),
            {
                "section_id": section_id,
                "grade_level_id": grade_level_id,
                "risk_level": risk_level,
                "search": search.lower(),
            },
            versions=("school", "attendance", "campus", "accounts"),
            include_today=True,
            host=cache_utils.request_cache_host(request),
        )
        bypass = should_bypass_export_cache(request)

        def _compute_sardo_artifact() -> dict:
            payload = get_sardo_risk_pdf_payload(
                user=request.user,
                section_id=section_id,
                grade_level_id=grade_level_id,
                risk_level=risk_level,
                search=search,
                request=request,
            )
            today_str = timezone.localdate().strftime("%Y-%m-%d")
            base_name = f"AttendSure_30Day_SARDO_Risk_List_{today_str}"
            meta = {"flagged_count": payload["summary"]["total_flagged"]}
            if export_fmt == "pdf":
                return {
                    "content": build_sardo_risk_list_pdf(payload),
                    "content_type": PDF_MIME,
                    "filename": safe_download_filename(base_name, "pdf"),
                    "meta": meta,
                }
            return _render_bundle_artifact(
                export_fmt=export_fmt,
                bundle=build_sardo_export_bundle(payload),
                raw_payload=payload,
                base_name=base_name,
                landscape_mode=True,
                meta=meta,
            )

        artifact = get_or_build_cached_export(
            cache_key, _compute_sardo_artifact, timeout=240, bypass=bypass
        )
        record_audit_log(
            request=request,
            table_name="deped_reports",
            record_id=section_id or 0,
            action="EXPORT",
            new_data={
                "report": f"sardo_30day_risk_list_{export_fmt}",
                "export_format": export_fmt,
                "section_id": section_id,
                "grade_level_id": grade_level_id,
                "risk_level": risk_level,
                "flagged_count": artifact["meta"].get("flagged_count", 0),
            },
        )
        return build_cached_export_response(
            request,
            artifact["content"],
            artifact["content_type"],
            artifact["filename"],
            cache_key=cache_key,
        )


class LoafingIncidentReportPdfView(APIView):
    """GET /api/v1/reports/loafing-incidents/pdf/ — Official Loafing Incident Report (.pdf, .xls, .csv, .doc, .json)."""

    permission_classes = [IsTeacherOrLeader]
    renderer_classes = [renderers.JSONRenderer, _BinaryPdfRenderer, _BinaryPassthroughRenderer]

    def get(self, request):
        export_fmt = _parse_canonical_download_format(
            request.query_params.get("export_format") or request.query_params.get("format"),
            default="pdf",
        )
        date_from = _parse_optional_iso_date(
            request.query_params.get("date_from"), name="date_from"
        )
        date_to = _parse_optional_iso_date(
            request.query_params.get("date_to"), name="date_to"
        )
        single_date = _parse_optional_iso_date(
            request.query_params.get("date"), name="date"
        )
        if single_date is not None and date_from is None and date_to is None:
            date_from = single_date
            date_to = single_date

        if date_from is not None and date_to is not None and date_from > date_to:
            raise AppError(
                "INVALID_DATE_RANGE",
                "Start date must be on or before the end date.",
                400,
            )

        incident_type = _parse_optional_choice(
            request.query_params.get("incident_type"),
            name="incident_type",
            allowed=_VALID_LOAFING_INCIDENT_TYPES,
        )
        status_filter = _parse_optional_choice(
            request.query_params.get("status"),
            name="status",
            allowed=_VALID_LOAFING_STATUSES,
        )
        department_id = _parse_optional_positive_id(
            request.query_params.get("department_id"), name="department_id"
        )
        section_id = _parse_optional_positive_id(
            request.query_params.get("section_id"), name="section_id"
        )
        search = _parse_optional_search(request.query_params.get("search"))

        # Always include user.id because Loafing report embeds signed-in user as 'Prepared by' signatory
        cache_key = build_export_cache_key(
            "loafing_incidents",
            export_fmt,
            resolve_export_scope_key(request.user, include_user_signatory=True),
            {
                "date_from": str(date_from) if date_from else "",
                "date_to": str(date_to) if date_to else "",
                "incident_type": incident_type,
                "status": status_filter,
                "department_id": department_id,
                "section_id": section_id,
                "search": search.lower(),
            },
            versions=("school", "attendance", "campus", "accounts"),
            include_today=True,
            host=cache_utils.request_cache_host(request),
        )
        bypass = should_bypass_export_cache(request)

        def _compute_loafing_artifact() -> dict:
            payload = get_loafing_incident_pdf_payload(
                user=request.user,
                date_from=date_from,
                date_to=date_to,
                incident_type=incident_type,
                status_filter=status_filter,
                department_id=department_id,
                section_id=section_id,
                search=search,
                request=request,
            )
            today_str = timezone.localdate().strftime("%Y-%m-%d")
            base_name = f"AttendSure_Loafing_Incident_Report_{today_str}"
            meta = {"incident_count": payload["summary"]["total_incidents"]}
            if export_fmt == "pdf":
                return {
                    "content": build_loafing_incident_report_pdf(payload),
                    "content_type": PDF_MIME,
                    "filename": safe_download_filename(base_name, "pdf"),
                    "meta": meta,
                }
            return _render_bundle_artifact(
                export_fmt=export_fmt,
                bundle=build_loafing_export_bundle(payload),
                raw_payload=payload,
                base_name=base_name,
                landscape_mode=True,
                meta=meta,
            )

        artifact = get_or_build_cached_export(
            cache_key, _compute_loafing_artifact, timeout=240, bypass=bypass
        )
        record_audit_log(
            request=request,
            table_name="loafing_incidents",
            record_id=section_id or department_id or 0,
            action="EXPORT",
            new_data={
                "report": f"loafing_incident_report_{export_fmt}",
                "export_format": export_fmt,
                "date_from": str(date_from) if date_from else "",
                "date_to": str(date_to) if date_to else "",
                "incident_type": incident_type,
                "status": status_filter,
                "department_id": department_id,
                "section_id": section_id,
                "incident_count": artifact["meta"].get("incident_count", 0),
            },
        )
        return build_cached_export_response(
            request,
            artifact["content"],
            artifact["content_type"],
            artifact["filename"],
            cache_key=cache_key,
        )


class SdgImpactView(APIView):
    permission_classes = [IsSchoolLeader]

    def get(self, request):
        return Response(get_sdg_impact_summary())


class SystemStatusView(APIView):
    permission_classes = [IsSchoolLeader]

    def get(self, request):
        return Response(get_system_status())

    def post(self, request):
        if not is_school_leader(request.user):
            raise AppError("FORBIDDEN", "School leadership access is required.", 403)

        body = require_json_object(request.data)
        action_name = str(body.get("action") or "RUN_LOAFING_AUDIT").strip().upper()
        unlocked = 0
        audit_summary = None

        if action_name in ("UNLOCK_ACCOUNTS", "UNLOCK_TEACHERS"):
            if not (request.user.is_superuser or get_user_role(request.user) in ("ADMIN", "PRINCIPAL")):
                raise AppError(
                    "FORBIDDEN",
                    "Only the System Administrator or School Principal can unlock locked staff accounts.",
                    403,
                )
            unlocked = unlock_all_locked_accounts()
            record_audit_log(
                request=request,
                table_name="user_profiles",
                record_id=0,
                action="UNLOCK_ALL",
                new_data={"unlocked_count": unlocked},
            )
            message = f"Unlocked {unlocked} locked staff account(s)."
        else:
            from apps.campus.services import detect_silent_on_duty_teachers

            student_summary = detect_daily_student_loafing(user=request.user)
            signal_summary = detect_silent_on_duty_teachers()
            created_signal_lost = int(signal_summary.get("created_signal_lost_incidents", 0))
            audit_summary = {
                **student_summary,
                "checked_teachers": int(signal_summary.get("checked_teachers", 0)),
                "created_signal_lost_incidents": created_signal_lost,
                "total_created": int(student_summary.get("total_created", 0)) + created_signal_lost,
            }
            message = (
                f"Attendance & phone health check finished for {audit_summary['audit_date']}: "
                f"{audit_summary['created_cutting_incidents']} cutting-class alert(s), "
                f"{audit_summary['created_expired_pass_incidents']} expired exit-pass alert(s), "
                f"{created_signal_lost} teacher phone signal-lost alert(s)."
            )

        data = dict(get_system_status())
        data["ok"] = True
        data["unlocked_count"] = unlocked
        if audit_summary:
            data["audit_summary"] = audit_summary
        data["message"] = message
        return Response(data)
