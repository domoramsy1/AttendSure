# AttendSure Backend - Reports Read Queries (Barrel)
# File: D:\AttendSure\backend\apps\reports\selectors.py

"""
Re-export entry point for report read selectors.
Implementation is organized into focused modules under `apps/reports/query_selectors/`.
"""

from django.utils import timezone  # Preserved for test patching via apps.reports.selectors.timezone

from .query_selectors import (
    LOAFING_INCIDENT_TYPE_LABELS,
    SARDO_RISK_LABELS,
    _compute_dashboard_overview,
    _compute_monthly_dtr_data,
    _compute_sardo_risk_rows,
    _format_loafing_status_label,
    _require_report_download_scope,
    _resolve_prepared_by_signatory,
    get_dashboard_overview,
    get_dropout_risk_report,
    get_loafing_incident_pdf_payload,
    get_monthly_dtr_data,
    get_sardo_risk_pdf_payload,
    get_sdg_impact_summary,
    get_system_status,
)

__all__ = [
    "LOAFING_INCIDENT_TYPE_LABELS",
    "SARDO_RISK_LABELS",
    "get_dashboard_overview",
    "get_dropout_risk_report",
    "get_loafing_incident_pdf_payload",
    "get_monthly_dtr_data",
    "get_sardo_risk_pdf_payload",
    "get_sdg_impact_summary",
    "get_system_status",
    "timezone",
]
