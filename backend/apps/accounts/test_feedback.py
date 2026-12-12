# AttendSure Backend - Automated Tests for Staff Feedback & Notifications
# File: D:\AttendSure\backend\apps\accounts\test_feedback.py

from django.contrib.auth import get_user_model
from django.test import TestCase
from rest_framework.test import APIClient

from apps.accounts.models import AuditLog, SystemFeedback, UserProfile

User = get_user_model()


class SystemFeedbackApiTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="fb_admin",
            password="Password123!",
            first_name="Alex",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin, role="ADMIN")

        self.principal = User.objects.create_user(
            username="fb_principal",
            password="Password123!",
            first_name="Elena",
            last_name="Principal",
        )
        UserProfile.objects.create(user=self.principal, role="PRINCIPAL")

        self.teacher_a = User.objects.create_user(
            username="fb_teacher_a",
            password="Password123!",
            first_name="Marco",
            last_name="Santos",
        )
        UserProfile.objects.create(user=self.teacher_a, role="TEACHER")

        self.teacher_b = User.objects.create_user(
            username="fb_teacher_b",
            password="Password123!",
            first_name="Clara",
            last_name="Reyes",
        )
        UserProfile.objects.create(user=self.teacher_b, role="TEACHER")

    def _client_for(self, user) -> APIClient:
        client = APIClient()
        client.force_authenticate(user=user)
        return client

    def test_unauthenticated_feedback_blocked(self):
        client = APIClient()
        res_get = client.get("/api/v1/accounts/feedback/")
        res_post = client.post("/api/v1/accounts/feedback/", {"subject": "Test", "message": "Hello world"}, format="json")
        self.assertEqual(res_get.status_code, 401)
        self.assertEqual(res_post.status_code, 401)

    def test_submit_validation_sanitization_and_audit_log(self):
        client = self._client_for(self.teacher_a)

        # Reject invalid fields
        bad_short = client.post(
            "/api/v1/accounts/feedback/",
            {"category": "BUG", "subject": "Hi", "message": "1234"},
            format="json",
        )
        self.assertEqual(bad_short.status_code, 400)

        bad_rating = client.post(
            "/api/v1/accounts/feedback/",
            {"category": "SUGGESTION", "subject": "Valid Subject", "message": "Valid feedback details", "rating": 9},
            format="json",
        )
        self.assertEqual(bad_rating.status_code, 400)

        bad_category = client.post(
            "/api/v1/accounts/feedback/",
            {"category": "UNKNOWN", "subject": "Valid Subject", "message": "Valid feedback details"},
            format="json",
        )
        self.assertEqual(bad_category.status_code, 400)

        # Accept valid submission and strip HTML tags
        ok = client.post(
            "/api/v1/accounts/feedback/",
            {
                "category": "SUGGESTION",
                "subject": "<b>QR Scanner</b> suggestion",
                "message": "<script>alert(1)</script>Please keep the scan chime crisp.",
                "rating": 5,
                "platform": "MOBILE_ANDROID",
                "app_version": "1.0.0",
                "screen_name": "QR Scanner",
            },
            format="json",
        )
        self.assertEqual(ok.status_code, 201)
        fb = ok.data["feedback"]
        self.assertEqual(fb["subject"], "QR Scanner suggestion")
        self.assertNotIn("<script>", fb["message"])
        self.assertEqual(fb["rating"], 5)
        self.assertEqual(fb["status"], "NEW")
        self.assertEqual(fb["app_version"], "1.0.0")
        self.assertTrue(
            AuditLog.objects.filter(
                table_name="system_feedback",
                record_id=fb["id"],
                action="CREATE",
                performed_by=self.teacher_a,
            ).exists()
        )

    def test_anti_idor_scoping_and_leader_review_notifications(self):
        client_a = self._client_for(self.teacher_a)
        client_b = self._client_for(self.teacher_b)
        client_principal = self._client_for(self.principal)
        client_admin = self._client_for(self.admin)

        created = client_a.post(
            "/api/v1/accounts/feedback/",
            {
                "category": "BUG",
                "subject": "SF2 print margin check",
                "message": "Bottom line on SF2 looks slightly close to the page border.",
                "rating": 4,
                "platform": "WEB",
                "app_version": "1.0.0",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201)
        fb_id = created.data["feedback"]["id"]

        # Teacher B cannot see Teacher A's feedback, review it, or delete it
        list_b = client_b.get("/api/v1/accounts/feedback/")
        self.assertEqual(list_b.status_code, 200)
        self.assertEqual(len(list_b.data["results"]), 0)
        self.assertFalse(list_b.data["can_review_all"])

        patch_b = client_b.patch(
            f"/api/v1/accounts/feedback/{fb_id}/",
            {"status": "RESOLVED", "admin_reply": "Unauthorized"},
            format="json",
        )
        self.assertEqual(patch_b.status_code, 403)

        del_b = client_b.delete(f"/api/v1/accounts/feedback/{fb_id}/")
        self.assertEqual(del_b.status_code, 403)

        # Principal sees new feedback in both inbox and Notifications Bell
        inbox_p = client_principal.get("/api/v1/accounts/feedback/")
        self.assertEqual(inbox_p.status_code, 200)
        self.assertTrue(inbox_p.data["can_review_all"])
        self.assertEqual(inbox_p.data["summary"]["new_count"], 1)

        notif_p = client_principal.get("/api/v1/accounts/notifications/?nocache=1")
        self.assertEqual(notif_p.status_code, 200)
        self.assertTrue(any(it["id"] == f"feedback-new-{fb_id}" for it in notif_p.data["items"]))

        # Principal reviews and replies
        reviewed = client_principal.patch(
            f"/api/v1/accounts/feedback/{fb_id}/",
            {"status": "RESOLVED", "admin_reply": "Thank you! Fixed in the latest update."},
            format="json",
        )
        self.assertEqual(reviewed.status_code, 200)
        self.assertEqual(reviewed.data["feedback"]["status"], "RESOLVED")
        self.assertEqual(reviewed.data["feedback"]["admin_reply"], "Thank you! Fixed in the latest update.")

        # Teacher A sees the reply notification and can no longer delete the reviewed item
        notif_a = client_a.get("/api/v1/accounts/notifications/?nocache=1")
        self.assertEqual(notif_a.status_code, 200)
        self.assertTrue(any(it["id"] == f"feedback-reply-{fb_id}" for it in notif_a.data["items"]))

        del_a_after_review = client_a.delete(f"/api/v1/accounts/feedback/{fb_id}/")
        self.assertEqual(del_a_after_review.status_code, 403)

        # Admin can still delete when cleaning up
        del_admin = client_admin.delete(f"/api/v1/accounts/feedback/{fb_id}/")
        self.assertEqual(del_admin.status_code, 204)
        self.assertFalse(SystemFeedback.objects.filter(pk=fb_id).exists())

    def test_owner_can_delete_own_pending_unreviewed_feedback(self):
        client_a = self._client_for(self.teacher_a)
        created = client_a.post(
            "/api/v1/accounts/feedback/",
            {
                "category": "OTHER",
                "subject": "Accidental duplicate note",
                "message": "Created by mistake and still unreviewed.",
                "platform": "DESKTOP",
                "app_version": "1.0.0",
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201)
        fb_id = created.data["feedback"]["id"]

        res_del = client_a.delete(f"/api/v1/accounts/feedback/{fb_id}/")
        self.assertEqual(res_del.status_code, 204)
        self.assertFalse(SystemFeedback.objects.filter(pk=fb_id).exists())
