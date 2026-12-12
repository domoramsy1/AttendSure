# AttendSure Backend - Campus URL Routes
# File: D:\AttendSure\backend\apps\campus\urls.py

from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import (
    BoundaryAuditView,
    CampusAnomalyListView,
    CampusBoundaryView,
    CampusOverviewView,
    EmergencyRollCallView,
    LoafingIncidentViewSet,
    ManualTimeLogViewSet,
    OfflinePingSyncView,
    TeacherCheckInChallengeView,
    TeacherCheckInView,
    TeacherGpsPingView,
)

router = DefaultRouter()
router.register(r"loafing", LoafingIncidentViewSet, basename="loafing-incidents")
router.register(r"loafing-incidents", LoafingIncidentViewSet, basename="loafing-incidents-alias")
router.register(r"manual-time-logs", ManualTimeLogViewSet, basename="manual-time-logs")

urlpatterns = [
    path("overview/", CampusOverviewView.as_view(), name="campus-overview"),
    path("boundary/", CampusBoundaryView.as_view(), name="campus-boundary"),
    path("ping/", TeacherGpsPingView.as_view(), name="teacher-gps-ping"),
    path("pings/offline-sync/", OfflinePingSyncView.as_view(), name="teacher-gps-offline-sync"),
    path("check-in/challenge/", TeacherCheckInChallengeView.as_view(), name="teacher-check-in-challenge"),
    path("check-in/", TeacherCheckInView.as_view(), name="teacher-check-in"),
    path("audit/", BoundaryAuditView.as_view(), name="campus-audit"),
    path("anomalies/", CampusAnomalyListView.as_view(), name="campus-anomalies"),
    path("roll-call/", EmergencyRollCallView.as_view(), name="emergency-roll-call"),
    path("", include(router.urls)),
]
