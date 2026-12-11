# AttendSure Backend - Attendance URL Routes
# File: D:\AttendSure\backend\apps\attendance\urls.py

from django.urls import include, path
from rest_framework.routers import DefaultRouter
from .views import (
    AdviserMatrixView,
    AssignedClassListView,
    ClassAttendanceView,
    ExitPassViewSet,
    MarkUnscannedAbsentView,
    OfflineQrSyncView,
    ScanStudentQrView,
    SectionStudentListView,
    StudentLoafingAuditView,
)

router = DefaultRouter()
router.register(r"exit-passes", ExitPassViewSet, basename="exit-passes")

urlpatterns = [
    path("scan/", ScanStudentQrView.as_view(), name="scan-qr"),
    path("offline-sync/", OfflineQrSyncView.as_view(), name="offline-sync"),
    path("loafing-audit/", StudentLoafingAuditView.as_view(), name="student-loafing-audit"),
    path("records/", ClassAttendanceView.as_view(), name="attendance-records"),
    path("mark-unscanned-absent/", MarkUnscannedAbsentView.as_view(), name="mark-unscanned-absent"),
    path("classes/", AssignedClassListView.as_view(), name="assigned-classes"),
    path("class-list/", SectionStudentListView.as_view(), name="section-class-list"),
    path("adviser-matrix/", AdviserMatrixView.as_view(), name="adviser-matrix"),
    path("", include(router.urls)),
]
