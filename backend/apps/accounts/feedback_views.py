# AttendSure Backend - Staff Feedback & Issue Reporting Views
# File: D:\AttendSure\backend\apps\accounts\feedback_views.py

from __future__ import annotations

from django.db.models import Count, Q
from django.utils import timezone
from django.utils.html import strip_tags
from rest_framework import permissions, status
from rest_framework.response import Response
from rest_framework.throttling import UserRateThrottle
from rest_framework.views import APIView

from common.audit import record_audit_log
from common.cache_utils import bump_cache_version
from common.permissions import get_user_role, is_admin_or_principal, is_system_admin
from common.time_utils import format_datetime_12h
from common.validators import clean_text, require_json_object
from .models import SystemFeedback

VALID_CATEGORIES = {choice[0] for choice in SystemFeedback.CATEGORY_CHOICES}
VALID_PLATFORMS = {choice[0] for choice in SystemFeedback.PLATFORM_CHOICES}
VALID_STATUSES = {choice[0] for choice in SystemFeedback.STATUS_CHOICES}

CATEGORY_LABELS = dict(SystemFeedback.CATEGORY_CHOICES)
PLATFORM_LABELS = dict(SystemFeedback.PLATFORM_CHOICES)
STATUS_LABELS = dict(SystemFeedback.STATUS_CHOICES)


class FeedbackSubmitThrottle(UserRateThrottle):
    rate = "15/hour"


def _resolve_user_display_name(user) -> str:
    if not user:
        return ""
    full = f"{getattr(user, 'first_name', '')} {getattr(user, 'last_name', '')}".strip()
    return full or str(getattr(user, "username", "") or "")


def _serialize_feedback(item: SystemFeedback, *, viewer) -> dict:
    submitter = item.submitted_by
    reviewer = item.reviewed_by
    submitter_role = get_user_role(submitter) if submitter else "TEACHER"
    can_review = is_admin_or_principal(viewer)
    can_delete = is_system_admin(viewer) or (
        item.submitted_by_id == getattr(viewer, "id", None)
        and item.status == "NEW"
        and not item.admin_reply.strip()
    )

    return {
        "id": item.id,
        "category": item.category,
        "category_label": CATEGORY_LABELS.get(item.category, item.category),
        "subject": item.subject,
        "message": item.message,
        "rating": item.rating,
        "platform": item.platform,
        "platform_label": PLATFORM_LABELS.get(item.platform, item.platform),
        "app_version": item.app_version,
        "screen_name": item.screen_name,
        "status": item.status,
        "status_label": STATUS_LABELS.get(item.status, item.status),
        "admin_reply": item.admin_reply,
        "submitted_by_id": item.submitted_by_id,
        "submitted_by_name": _resolve_user_display_name(submitter),
        "submitted_by_role": submitter_role,
        "reviewed_by_name": _resolve_user_display_name(reviewer) if reviewer else "",
        "reviewed_at": timezone.localtime(item.reviewed_at).isoformat() if item.reviewed_at else None,
        "reviewed_at_display": format_datetime_12h(item.reviewed_at) if item.reviewed_at else "",
        "created_at": timezone.localtime(item.created_at).isoformat(),
        "created_at_display": format_datetime_12h(item.created_at),
        "updated_at": timezone.localtime(item.updated_at).isoformat(),
        "can_review": can_review,
        "can_delete": can_delete,
    }


def _sanitize_multiline(raw: object, max_length: int) -> str:
    text = strip_tags(str(raw or ""))
    lines = [
        "".join(ch for ch in line if ord(ch) >= 32 or ch == "\t").rstrip()
        for line in text.replace("\r\n", "\n").replace("\r", "\n").split("\n")
    ]
    cleaned = "\n".join(lines).strip()
    return cleaned[:max_length]


class SystemFeedbackListCreateView(APIView):
    """
    GET  /api/v1/accounts/feedback/ — List staff feedback (own entries for teachers/dept heads; all entries for Admin/Principal).
    POST /api/v1/accounts/feedback/ — Submit a bug report, feature suggestion, or general feedback.
    """

    permission_classes = [permissions.IsAuthenticated]

    def get_throttles(self):
        if self.request and self.request.method == "POST":
            return [FeedbackSubmitThrottle()]
        return []

    def get(self, request):
        user = request.user
        can_review_all = is_admin_or_principal(user)
        scope = str(request.query_params.get("scope") or "").strip().lower()
        status_filter = str(request.query_params.get("status") or "").strip().upper()
        category_filter = str(request.query_params.get("category") or "").strip().upper()
        search_q = clean_text(request.query_params.get("search") or "", max_len=100)

        base_qs = SystemFeedback.objects.select_related(
            "submitted_by",
            "submitted_by__profile",
            "reviewed_by",
            "reviewed_by__profile",
        )
        if not can_review_all or scope == "mine":
            base_qs = base_qs.filter(submitted_by=user)

        counts_raw = base_qs.values("status").annotate(total=Count("id"))
        status_counts = {row["status"]: int(row["total"]) for row in counts_raw}
        summary = {
            "total": sum(status_counts.values()),
            "new_count": status_counts.get("NEW", 0),
            "reviewing_count": status_counts.get("REVIEWING", 0),
            "resolved_count": status_counts.get("RESOLVED", 0),
            "closed_count": status_counts.get("CLOSED", 0),
        }

        filtered_qs = base_qs
        if status_filter in VALID_STATUSES:
            filtered_qs = filtered_qs.filter(status=status_filter)
        if category_filter in VALID_CATEGORIES:
            filtered_qs = filtered_qs.filter(category=category_filter)
        if search_q:
            filtered_qs = filtered_qs.filter(
                Q(subject__icontains=search_q)
                | Q(message__icontains=search_q)
                | Q(admin_reply__icontains=search_q)
                | Q(submitted_by__first_name__icontains=search_q)
                | Q(submitted_by__last_name__icontains=search_q)
                | Q(submitted_by__username__icontains=search_q)
            )

        items = [_serialize_feedback(entry, viewer=user) for entry in filtered_qs[:100]]
        return Response(
            {
                "can_review_all": can_review_all,
                "summary": summary,
                "results": items,
            }
        )

    def post(self, request):
        payload = require_json_object(request.data)

        category = str(payload.get("category") or "SUGGESTION").strip().upper()
        if category not in VALID_CATEGORIES:
            return Response(
                {"error": "Please select a valid feedback category."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        subject = clean_text(strip_tags(str(payload.get("subject") or "")), max_len=160)
        if len(subject) < 3:
            return Response(
                {"error": "Please enter a short subject (at least 3 characters)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        message = _sanitize_multiline(payload.get("message"), 2500)
        if len(message) < 5:
            return Response(
                {"error": "Please enter your feedback details (at least 5 characters)."},
                status=status.HTTP_400_BAD_REQUEST,
            )

        raw_rating = payload.get("rating")
        rating: int | None = None
        if raw_rating is not None and str(raw_rating).strip() != "":
            try:
                parsed_rating = int(raw_rating)
            except (TypeError, ValueError):
                return Response(
                    {"error": "Rating must be a number from 1 to 5."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if parsed_rating < 1 or parsed_rating > 5:
                return Response(
                    {"error": "Rating must be a number from 1 to 5."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            rating = parsed_rating

        platform = str(payload.get("platform") or "WEB").strip().upper()
        if platform not in VALID_PLATFORMS:
            platform = "OTHER"

        app_version = clean_text(strip_tags(str(payload.get("app_version") or "")), max_len=32)
        screen_name = clean_text(strip_tags(str(payload.get("screen_name") or "")), max_len=80)

        entry = SystemFeedback.objects.create(
            submitted_by=request.user,
            category=category,
            subject=subject,
            message=message,
            rating=rating,
            platform=platform,
            app_version=app_version,
            screen_name=screen_name,
            status="NEW",
        )

        record_audit_log(
            request=request,
            table_name=SystemFeedback._meta.db_table,
            record_id=entry.id,
            action="CREATE",
            changed_fields=["category", "subject", "platform", "app_version"],
            new_data={
                "category": category,
                "subject": subject[:80],
                "platform": platform,
                "app_version": app_version,
            },
        )
        bump_cache_version("accounts")

        return Response(
            {
                "message": "Thank you! Your feedback has been sent to the school administrators.",
                "feedback": _serialize_feedback(entry, viewer=request.user),
            },
            status=status.HTTP_201_CREATED,
        )


class SystemFeedbackDetailView(APIView):
    """
    PATCH  /api/v1/accounts/feedback/<pk>/ — Admin/Principal review: update status & reply.
    DELETE /api/v1/accounts/feedback/<pk>/ — Delete own unreviewed entry (or Admin cleanup).
    """

    permission_classes = [permissions.IsAuthenticated]

    def _get_entry(self, pk: int) -> SystemFeedback | None:
        return (
            SystemFeedback.objects.select_related(
                "submitted_by",
                "submitted_by__profile",
                "reviewed_by",
                "reviewed_by__profile",
            )
            .filter(pk=pk)
            .first()
        )

    def patch(self, request, pk: int):
        if not is_admin_or_principal(request.user):
            return Response(
                {"error": "Only the System Admin or Principal can review and reply to staff feedback."},
                status=status.HTTP_403_FORBIDDEN,
            )

        entry = self._get_entry(pk)
        if not entry:
            return Response({"error": "Feedback entry not found."}, status=status.HTTP_404_NOT_FOUND)

        payload = require_json_object(request.data)
        changed: list[str] = []

        if "status" in payload:
            next_status = str(payload.get("status") or "").strip().upper()
            if next_status not in VALID_STATUSES:
                return Response(
                    {"error": "Please select a valid feedback status (New, Reviewing, Resolved, or Closed)."},
                    status=status.HTTP_400_BAD_REQUEST,
                )
            if next_status != entry.status:
                entry.status = next_status
                changed.append("status")

        if "admin_reply" in payload:
            next_reply = _sanitize_multiline(payload.get("admin_reply"), 1500)
            if next_reply != entry.admin_reply:
                entry.admin_reply = next_reply
                changed.append("admin_reply")

        if not changed:
            return Response(
                {
                    "message": "No changes were needed.",
                    "feedback": _serialize_feedback(entry, viewer=request.user),
                }
            )

        entry.reviewed_by = request.user
        entry.reviewed_at = timezone.now()
        entry.save(update_fields=[*changed, "reviewed_by", "reviewed_at", "updated_at"])

        record_audit_log(
            request=request,
            table_name=SystemFeedback._meta.db_table,
            record_id=entry.id,
            action="UPDATE",
            changed_fields=changed,
            new_data={"status": entry.status, "has_reply": bool(entry.admin_reply)},
        )
        bump_cache_version("accounts", f"notif_u{entry.submitted_by_id}")

        return Response(
            {
                "message": "Feedback review saved.",
                "feedback": _serialize_feedback(entry, viewer=request.user),
            }
        )

    def delete(self, request, pk: int):
        entry = self._get_entry(pk)
        if not entry:
            return Response({"error": "Feedback entry not found."}, status=status.HTTP_404_NOT_FOUND)

        is_owner_pending = (
            entry.submitted_by_id == request.user.id
            and entry.status == "NEW"
            and not entry.admin_reply.strip()
        )
        if not (is_system_admin(request.user) or is_owner_pending):
            return Response(
                {"error": "You do not have permission to delete this feedback entry."},
                status=status.HTTP_403_FORBIDDEN,
            )

        entry_id = entry.id
        owner_id = entry.submitted_by_id
        entry.delete()

        record_audit_log(
            request=request,
            table_name=SystemFeedback._meta.db_table,
            record_id=entry_id,
            action="DELETE",
            changed_fields=["deleted"],
        )
        bump_cache_version("accounts", f"notif_u{owner_id}")
        return Response(status=status.HTTP_204_NO_CONTENT)
