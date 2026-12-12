# AttendSure Backend - Accounts URL Routes
# File: D:\AttendSure\backend\apps\accounts\urls.py

# D:\AttendSure\backend\apps\accounts\urls.py
from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .feedback_views import SystemFeedbackDetailView, SystemFeedbackListCreateView
from .views import (
    AttendSureTokenRefreshView,
    AuditLogListView,
    ChangePasswordView,
    CurrentProfileView,
    CurrentUserView,
    DemoLoginView,
    DemoStatusView,
    DepartmentViewSet,
    FieldAvailabilityView,
    LoginView,
    LogoutView,
    MarkNotificationsSeenView,
    OnboardingCompleteView,
    OnboardingResetView,
    ResetBoundDeviceView,
    TeacherDropdownView,
    TeacherProfileViewSet,
    UnlockAccountsView,
    UserAccountViewSet,
    UserNotificationsView,
)

router = DefaultRouter()
router.register(r"teachers", TeacherProfileViewSet, basename="teachers")
router.register(r"users", UserAccountViewSet, basename="users")
router.register(r"departments", DepartmentViewSet, basename="departments")

urlpatterns = [
    path("login/", LoginView.as_view(), name="auth-login"),
    path("logout/", LogoutView.as_view(), name="auth-logout"),
    path("token/", LoginView.as_view(), name="auth-token"),
    path("token/refresh/", AttendSureTokenRefreshView.as_view(), name="auth-token-refresh"),
    path("refresh/", AttendSureTokenRefreshView.as_view(), name="auth-refresh"),
    path("demo-status/", DemoStatusView.as_view(), name="auth-demo-status"),
    path("demo-login/", DemoLoginView.as_view(), name="auth-demo-login"),
    path("me/", CurrentUserView.as_view(), name="auth-me"),
    path("profile/", CurrentProfileView.as_view(), name="auth-profile"),
    path("change-password/", ChangePasswordView.as_view(), name="auth-change-password"),
    path("onboarding/complete/", OnboardingCompleteView.as_view(), name="auth-onboarding-complete"),
    path("onboarding/reset/", OnboardingResetView.as_view(), name="auth-onboarding-reset"),
    path("check-availability/", FieldAvailabilityView.as_view(), name="auth-check-availability"),
    path("validate-field/", FieldAvailabilityView.as_view(), name="auth-validate-field"),
    path("teachers/dropdown/", TeacherDropdownView.as_view(), name="teachers-dropdown"),
    path("teacher-dropdown/", TeacherDropdownView.as_view(), name="teacher-dropdown-alt"),
    path("reset-device/<int:pk>/", ResetBoundDeviceView.as_view(), name="auth-reset-device"),
    path("reset-device/", ResetBoundDeviceView.as_view(), name="auth-reset-device-body"),
    path("unlock-accounts/", UnlockAccountsView.as_view(), name="auth-unlock-accounts"),
    path("unlock-all/", UnlockAccountsView.as_view(), name="auth-unlock-all"),
    path("audit-logs/", AuditLogListView.as_view(), name="auth-audit-logs"),
    path("notifications/", UserNotificationsView.as_view(), name="auth-notifications"),
    path(
        "notifications/mark-seen/",
        MarkNotificationsSeenView.as_view(),
        name="auth-notifications-mark-seen",
    ),
    path("feedback/", SystemFeedbackListCreateView.as_view(), name="auth-feedback-list-create"),
    path("feedback/<int:pk>/", SystemFeedbackDetailView.as_view(), name="auth-feedback-detail"),
    path("", include(router.urls)),
]
