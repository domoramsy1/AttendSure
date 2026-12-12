# AttendSure Backend - Campus Automated Tests
# File: D:\AttendSure\backend\apps\campus\tests.py

"""
AttendSure - Campus Security, Biometric Freshness/Replay, Device Binding,
Trusted Proxy IP, Allowed Hosts & Audit Log Filtering Tests
Run: python manage.py test apps.campus.tests --verbosity=2
"""

from datetime import date, datetime, time, timedelta, timezone as dt_timezone
from decimal import Decimal
import time as time_module
from unittest.mock import patch

from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.test import RequestFactory
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import AuditLog, TeacherProfile, UserProfile
from apps.accounts.serializers import AuditLogSerializer
from apps.attendance.models import ExitPass
from apps.campus.models import CampusBoundary, LoafingIncident, TeacherDailyAttendance, TeacherLocationPing
from apps.campus.selectors import (
    get_campus_boundary_overview,
    get_emergency_roll_call,
    get_loafing_incidents_queryset,
)
from apps.campus.services import record_teacher_gps_ping
from apps.reports.selectors import get_dashboard_overview, get_system_status
from apps.school.models import ClassPeriod, GradeLevel, SchoolSettings, SchoolYear, Section, Subject
from apps.school.services import check_class_period_conflicts
from common.audit import get_client_ip, record_audit_log
from common.device_crypto import generate_ed25519_keypair, sign_checkin_payload_ed25519
from common.time_utils import (
    format_datetime_12h,
    format_time_12h,
    format_time_range_12h,
    local_day_bounds,
    local_month_bounds,
)
from config.settings import _resolve_use_redis_cache

User = get_user_model()


class CampusSecurityHardeningTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.admin_user = User.objects.create_user(
            username="campus_sec_admin",
            password="AttendSure2026!",
            first_name="Clara",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user,
            employee_id="EMP-CSEC-ADM",
            can_handle_classes=False,
        )

        self.teacher_user = User.objects.create_user(
            username="campus_sec_teacher",
            password="AttendSure2026!",
            first_name="Marco",
            last_name="Reyes",
        )
        UserProfile.objects.create(user=self.teacher_user, role="TEACHER")
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user,
            employee_id="EMP-CSEC-T1",
            can_handle_classes=True,
            bound_device_id=None,
            biometric_key_id=None,
        )

        self.boundary = CampusBoundary.objects.create(
            campus_name="Main School Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=200,
            duty_start_time=time(0, 0),
            duty_end_time=time(23, 59),
            enforce_geofence_checkin=True,
            is_active=True,
        )
        self.priv_key, self.pub_key_hex, self.key_id = generate_ed25519_keypair()
        self._ts_offset = 0

    def _checkin_payload(self, **overrides) -> dict:
        from common.device_crypto import issue_checkin_challenge_nonce

        self._ts_offset += 1
        action = str(overrides.get("action", "TIME_IN")).upper()
        device_id = str(overrides.get("device_id", "PHONE-SEC-001"))
        ts_ms = overrides.get("biometric_timestamp_ms", int(time_module.time() * 1000) + self._ts_offset)
        nonce = (
            overrides["biometric_nonce"]
            if "biometric_nonce" in overrides
            else issue_checkin_challenge_nonce(self.teacher.id)
        )
        priv = overrides.pop("_private_key", self.priv_key)
        pub_hex = overrides.get("biometric_public_key", self.pub_key_hex)
        key_id = overrides.get("biometric_key_id", self.key_id)

        sig = overrides.get("biometric_signature")
        if sig is None and ts_ms is not None and not isinstance(ts_ms, bool):
            try:
                sig = sign_checkin_payload_ed25519(
                    private_key=priv,
                    user_id=self.teacher_user.id,
                    device_id=device_id,
                    timestamp_ms=int(ts_ms),
                    action=action,
                    nonce=nonce,
                )
            except (TypeError, ValueError):
                sig = "00" * 64

        payload = {
            "action": action,
            "latitude": 8.4858,
            "longitude": 124.6567,
            "accuracy_meters": 10,
            "device_id": device_id,
            "device_model": "Test Phone",
            "biometric_verified_on_device": True,
            "biometric_key_id": key_id,
            "biometric_public_key": pub_hex,
            "biometric_key_algorithm": "ED25519",
            "biometric_signature": sig,
            "biometric_nonce": nonce,
            "biometric_timestamp_ms": ts_ms,
        }
        payload.update(overrides)
        return payload

    def test_first_time_checkin_and_checkout_reject_empty_device_id(self):
        self.client.force_authenticate(user=self.teacher_user)

        for action_name in ("TIME_IN", "TIME_OUT"):
            res = self.client.post(
                "/api/v1/campus/check-in/",
                self._checkin_payload(action=action_name, device_id=""),
                format="json",
            )
            self.assertEqual(res.status_code, 400, f"{action_name} should reject empty device_id")
            self.assertEqual(res.data["error_code"], "DEVICE_ID_REQUIRED")
            self.teacher.refresh_from_db()
            self.assertIsNone(self.teacher.bound_device_id)

        # Supplying a real device_id succeeds and binds the phone 1-to-1
        ok_res = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(device_id="PHONE-FIRST-BIND"),
            format="json",
        )
        self.assertEqual(ok_res.status_code, 201, ok_res.data)
        self.teacher.refresh_from_db()
        self.assertEqual(self.teacher.bound_device_id, "PHONE-FIRST-BIND")

    def test_biometric_proof_format_freshness_and_replay_protection(self):
        self.client.force_authenticate(user=self.teacher_user)
        now_ms = int(time_module.time() * 1000)

        # 1. Legacy hex-only proof with no signature rejected with 400 INVALID_BIOMETRIC_PROOF
        bad_fmt = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(
                biometric_signature="",
                biometric_proof="ab" * 32,
                biometric_timestamp_ms=now_ms,
            ),
            format="json",
        )
        self.assertEqual(bad_fmt.status_code, 400)
        self.assertEqual(bad_fmt.data["error_code"], "INVALID_BIOMETRIC_PROOF")

        # 2. Tampered/forged cryptographic signature rejected with 403 BIOMETRIC_SIGNATURE_INVALID
        forged = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(
                biometric_signature="ff" * 64,
                biometric_timestamp_ms=now_ms,
            ),
            format="json",
        )
        self.assertEqual(forged.status_code, 403)
        self.assertEqual(forged.data["error_code"], "BIOMETRIC_SIGNATURE_INVALID")

        # 3. Missing biometric_timestamp_ms rejected with 400 BIOMETRIC_PROOF_EXPIRED
        missing_ts = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(biometric_signature="aa" * 64, biometric_timestamp_ms=None),
            format="json",
        )
        self.assertEqual(missing_ts.status_code, 400)
        self.assertEqual(missing_ts.data["error_code"], "BIOMETRIC_PROOF_EXPIRED")

        # 4. Stale timestamp (> 2 minutes old) rejected with 400 BIOMETRIC_PROOF_EXPIRED
        stale = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(biometric_timestamp_ms=now_ms - 180_000),
            format="json",
        )
        self.assertEqual(stale.status_code, 400)
        self.assertEqual(stale.data["error_code"], "BIOMETRIC_PROOF_EXPIRED")

        # 5. Future timestamp (> 2 minutes ahead) rejected with 400 BIOMETRIC_PROOF_EXPIRED
        future = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(biometric_timestamp_ms=now_ms + 180_000),
            format="json",
        )
        self.assertEqual(future.status_code, 400)
        self.assertEqual(future.data["error_code"], "BIOMETRIC_PROOF_EXPIRED")

        # 6. Fresh valid Ed25519 signature succeeds (with server challenge nonce!)
        chal_res = self.client.get("/api/v1/campus/check-in/challenge/")
        self.assertEqual(chal_res.status_code, 200)
        nonce = chal_res.data["nonce"]

        first_payload = self._checkin_payload(
            action="TIME_IN",
            biometric_timestamp_ms=now_ms,
            biometric_nonce=nonce,
        )
        first_ok = self.client.post(
            "/api/v1/campus/check-in/",
            first_payload,
            format="json",
        )
        self.assertEqual(first_ok.status_code, 201, first_ok.data)

        # 7. Replaying the exact same signed request / nonce is rejected with 400 BIOMETRIC_PROOF_REPLAYED
        replayed = self.client.post(
            "/api/v1/campus/check-in/",
            first_payload,
            format="json",
        )
        self.assertEqual(replayed.status_code, 400)
        self.assertEqual(replayed.data["error_code"], "BIOMETRIC_PROOF_REPLAYED")

        # 8. Fresh signed TIME_OUT succeeds and replaying that signature without nonce is also rejected
        second_payload = self._checkin_payload(
            action="TIME_OUT",
            biometric_timestamp_ms=int(time_module.time() * 1000) + 5,
        )
        second_ok = self.client.post(
            "/api/v1/campus/check-in/",
            second_payload,
            format="json",
        )
        self.assertEqual(second_ok.status_code, 201, second_ok.data)

        replayed_no_nonce = self.client.post(
            "/api/v1/campus/check-in/",
            second_payload,
            format="json",
        )
        self.assertEqual(replayed_no_nonce.status_code, 400)
        self.assertEqual(replayed_no_nonce.data["error_code"], "BIOMETRIC_PROOF_REPLAYED")

    def test_legacy_bound_teacher_smoothly_upgrades_to_asymmetric_key(self):
        # Simulate pre-upgrade teacher with bound_device_id + legacy key_id but empty public key
        self.teacher.bound_device_id = "LEGACY-PHONE-77"
        self.teacher.biometric_key_id = "9" * 64
        self.teacher.biometric_public_key = ""
        self.teacher.save()

        self.client.force_authenticate(user=self.teacher_user)

        # Wrong device still blocked with 403 DEVICE_MISMATCH
        wrong_dev = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(device_id="DIFFERENT-PHONE-88"),
            format="json",
        )
        self.assertEqual(wrong_dev.status_code, 403)
        self.assertEqual(wrong_dev.data["error_code"], "DEVICE_MISMATCH")

        # Same bound device upgrades cleanly to Ed25519 public key
        upgrade_res = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(device_id="LEGACY-PHONE-77"),
            format="json",
        )
        self.assertEqual(upgrade_res.status_code, 201, upgrade_res.data)
        self.teacher.refresh_from_db()
        self.assertEqual(self.teacher.biometric_public_key, self.pub_key_hex)
        self.assertEqual(self.teacher.biometric_key_id, self.key_id)
        self.assertEqual(self.teacher.biometric_key_algorithm, "ED25519")

    def test_checkin_requires_biometric_proof_even_before_enrollment(self):
        self.client.force_authenticate(user=self.teacher_user)
        missing_all = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_IN",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10,
                "device_id": "PHONE-NO-BIO-001",
            },
            format="json",
        )
        self.assertEqual(missing_all.status_code, 400)
        self.assertEqual(missing_all.data["error_code"], "INVALID_BIOMETRIC_PROOF")

    def test_timeout_am_repeat_time_in_preserves_on_time_and_timeout_without_time_in_rejected(self):
        self.boundary.duty_start_time = time(7, 30)
        self.boundary.duty_end_time = time(17, 0)
        self.boundary.loafing_grace_minutes = 10
        self.boundary.save()

        self.client.force_authenticate(user=self.teacher_user)
        tz = timezone.get_current_timezone()
        today = timezone.localdate()

        # 1. TIME_OUT without prior TIME_IN today is cleanly rejected with 400 NOT_CHECKED_IN
        no_in = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(action="TIME_OUT", biometric_proof="aa" * 32),
            format="json",
        )
        self.assertEqual(no_in.status_code, 400)
        self.assertEqual(no_in.data["error_code"], "NOT_CHECKED_IN")
        self.assertFalse(TeacherDailyAttendance.objects.filter(teacher=self.teacher, attendance_date=today).exists())

        # 2. Early morning TIME_IN records ON_TIME (clamped before now so step 4 checkout is always later)
        day_start_dt = timezone.make_aware(datetime.combine(today, time(0, 0)), tz)
        morning_dt = max(
            day_start_dt,
            min(
                timezone.make_aware(datetime.combine(today, time(7, 25)), tz),
                timezone.now() - timedelta(minutes=2),
            ),
        )
        res_in = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data=self._checkin_payload(
                action="TIME_IN",
                biometric_proof="bb" * 32,
                biometric_timestamp_ms=int(morning_dt.timestamp() * 1000),
            ),
            is_checkin=True,
            now_override=morning_dt,
        )
        self.assertTrue(res_in["ok"])
        att = TeacherDailyAttendance.objects.get(teacher=self.teacher, attendance_date=today)
        self.assertEqual(att.status, "ON_TIME")
        self.assertEqual(att.time_in, morning_dt)

        # 3. Repeat TIME_IN later in the afternoon keeps ON_TIME and original time_in
        afternoon_dt = timezone.make_aware(datetime.combine(today, time(13, 5)), tz)
        record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data=self._checkin_payload(
                action="TIME_IN",
                biometric_proof="cc" * 32,
                biometric_timestamp_ms=int(afternoon_dt.timestamp() * 1000),
            ),
            is_checkin=True,
            now_override=afternoon_dt,
        )
        att.refresh_from_db()
        self.assertEqual(att.status, "ON_TIME")
        self.assertEqual(att.time_in, morning_dt)

        # 4. TIME_OUT_AM via endpoint is handled as checkout and sets time_out
        res_out_am = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(action="TIME_OUT_AM", biometric_proof="dd" * 32),
            format="json",
        )
        self.assertEqual(res_out_am.status_code, 201, res_out_am.data)
        att.refresh_from_db()
        self.assertIsNotNone(att.time_out)

    def test_checkout_inside_campus_sets_off_duty_and_removes_teacher_from_live_counts(self):
        cache.clear()
        self.client.force_authenticate(user=self.teacher_user)

        # 1. Time In inside campus -> zone_status INSIDE and counted on campus / on duty
        res_in = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(action="TIME_IN", biometric_proof="e1" * 32),
            format="json",
        )
        self.assertEqual(res_in.status_code, 201, res_in.data)
        self.assertEqual(res_in.data["zone_status"], "INSIDE")
        self.assertTrue(res_in.data["is_inside"])

        overview_in = get_campus_boundary_overview(user=self.admin_user)
        self.assertEqual(overview_in["inside_count"], 1)
        row_in = next(r for r in overview_in["teacher_list"] if r["teacher_id"] == self.teacher.id)
        self.assertTrue(row_in["is_clocked_in"])
        self.assertFalse(row_in["has_timed_out"])
        self.assertTrue(row_in["is_inside"])

        roll_call_in = get_emergency_roll_call()
        self.assertEqual(roll_call_in["teachers_count"], 1)
        self.assertEqual([t["teacher_id"] for t in roll_call_in["teachers"]], [self.teacher.id])

        cache.clear()
        self.assertEqual(get_dashboard_overview(user=self.admin_user)["teachers_on_duty"], 1)
        self.assertEqual(get_dashboard_overview(user=self.teacher_user)["teachers_on_duty"], 1)
        self.assertEqual(get_system_status()["online_teachers_today"], 1)

        # 2. Time Out inside campus -> ping saved with zone_status OFF_DUTY and removed from live counts
        res_out = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(action="TIME_OUT", biometric_proof="e2" * 32),
            format="json",
        )
        self.assertEqual(res_out.status_code, 201, res_out.data)
        self.assertEqual(res_out.data["zone_status"], "OFF_DUTY")
        self.assertTrue(res_out.data["is_inside"])

        latest_ping = TeacherLocationPing.objects.filter(teacher=self.teacher).order_by("-recorded_at", "-id").first()
        self.assertIsNotNone(latest_ping)
        self.assertEqual(latest_ping.zone_status, "OFF_DUTY")

        overview_out = get_campus_boundary_overview(user=self.admin_user)
        self.assertEqual(overview_out["inside_count"], 0)
        row_out = next(r for r in overview_out["teacher_list"] if r["teacher_id"] == self.teacher.id)
        self.assertFalse(row_out["is_clocked_in"])
        self.assertTrue(row_out["has_timed_out"])
        self.assertFalse(row_out["is_inside"])
        self.assertEqual(row_out["zone_status"], "OFF_DUTY")

        roll_call_out = get_emergency_roll_call()
        self.assertEqual(roll_call_out["teachers_count"], 0)
        self.assertEqual(roll_call_out["teachers"], [])

        cache.clear()
        self.assertEqual(get_dashboard_overview(user=self.admin_user)["teachers_on_duty"], 0)
        self.assertEqual(get_dashboard_overview(user=self.teacher_user)["teachers_on_duty"], 0)
        self.assertEqual(get_system_status()["online_teachers_today"], 0)

    def test_outside_campus_respects_loafing_grace_minutes_and_overview_fields(self):
        self.boundary.loafing_grace_minutes = 10
        self.boundary.save()
        self.teacher.bound_device_id = "PHONE-GRACE-01"
        self.teacher.save(update_fields=["bound_device_id"])

        tz = timezone.get_current_timezone()
        today = timezone.localdate()
        t_in = timezone.make_aware(datetime.combine(today, time(8, 0)), tz)
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=t_in,
            status="ON_TIME",
            face_verified_on_device=True,
        )

        # First outside ping at 08:10 -> within 10-minute grace, no incident yet
        t_out1 = timezone.make_aware(datetime.combine(today, time(8, 10)), tz)
        p1 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4905,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-GRACE-01",
            },
            now_override=t_out1,
        )
        self.assertIsNone(p1["loafing_incident_id"])
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 0)

        # Second outside ping at 08:15 (5 min < 10 min) -> still within grace
        t_out2 = timezone.make_aware(datetime.combine(today, time(8, 15)), tz)
        p2 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4906,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-GRACE-01",
            },
            now_override=t_out2,
        )
        self.assertIsNone(p2["loafing_incident_id"])
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 0)

        # Third outside ping at 08:21 (11 min >= 10 min) -> grace exceeded, raises LOAFING_ALERT
        t_out3 = timezone.make_aware(datetime.combine(today, time(8, 21)), tz)
        p3 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4907,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-GRACE-01",
            },
            now_override=t_out3,
        )
        self.assertEqual(p3["zone_status"], "LOAFING_ALERT")
        self.assertIsNotNone(p3["loafing_incident_id"])
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 1)

        # Overview includes user_id and has_bound_device
        overview = get_campus_boundary_overview(user=self.admin_user)
        teacher_row = next(r for r in overview["teacher_list"] if r["teacher_id"] == self.teacher.id)
        self.assertEqual(teacher_row["user_id"], self.teacher_user.id)
        self.assertTrue(teacher_row["has_bound_device"])

    def test_change_password_blacklists_existing_jwt_tokens_and_issues_fresh_pair(self):
        # Sign in to obtain initial JWT refresh/access tokens
        login_res = self.client.post(
            "/api/v1/accounts/login/",
            {"username": self.teacher_user.username, "password": "AttendSure2026!"},
            format="json",
        )
        self.assertEqual(login_res.status_code, 200)
        old_refresh = login_res.data["refresh"]
        old_access = login_res.data["access"]

        # Change password using old access token
        self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {old_access}")
        change_res = self.client.post(
            "/api/v1/accounts/change-password/",
            {
                "current_password": "AttendSure2026!",
                "new_password": "NewStrongPassword2026!",
            },
            format="json",
        )
        self.assertEqual(change_res.status_code, 200, change_res.data)
        self.assertIn("access", change_res.data)
        self.assertIn("refresh", change_res.data)
        self.assertIn("token", change_res.data)
        self.assertNotEqual(change_res.data["refresh"], old_refresh)

        # Old refresh token must be blacklisted and rejected
        self.client.credentials()
        old_ref_res = self.client.post(
            "/api/v1/accounts/token/refresh/",
            {"refresh": old_refresh},
            format="json",
        )
        self.assertEqual(old_ref_res.status_code, 401)

        # New refresh token works cleanly
        new_ref_res = self.client.post(
            "/api/v1/accounts/token/refresh/",
            {"refresh": change_res.data["refresh"]},
            format="json",
        )
        self.assertEqual(new_ref_res.status_code, 200)
        self.assertIn("access", new_ref_res.data)

    def test_get_client_ip_ignores_untrusted_forwarded_headers_and_validates_format(self):
        rf = RequestFactory()

        # Untrusted direct caller trying to spoof X-Forwarded-For and CF-Connecting-IP
        spoofed_req = rf.get(
            "/api/v1/accounts/login/",
            REMOTE_ADDR="203.0.113.50",
            HTTP_X_FORWARDED_FOR="198.51.100.99",
            HTTP_CF_CONNECTING_IP="198.51.100.88",
        )
        self.assertEqual(get_client_ip(spoofed_req), "203.0.113.50")

        # By default (TRUST_CLOUDFLARE_HEADERS=False), CF-Connecting-IP from local proxy is NOT trusted
        # (prevents header spoofing when running purely on LAN); X-Forwarded-For is used instead.
        import os
        from unittest.mock import patch

        cf_req = rf.get(
            "/api/v1/accounts/login/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_CF_CONNECTING_IP="198.51.100.88",
            HTTP_X_FORWARDED_FOR="198.51.100.77",
        )
        with patch.dict(os.environ, {"TRUST_CLOUDFLARE_HEADERS": "False"}):
            self.assertEqual(get_client_ip(cf_req), "198.51.100.77")

        # When TRUST_CLOUDFLARE_HEADERS=True is explicitly opted in, valid CF-Connecting-IP is honored
        with patch.dict(os.environ, {"TRUST_CLOUDFLARE_HEADERS": "True"}):
            self.assertEqual(get_client_ip(cf_req), "198.51.100.88")

        # Spoofed leftmost X-Forwarded-For entry is ignored; rightmost untrusted hop wins
        xff_req = rf.get(
            "/api/v1/accounts/login/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_X_FORWARDED_FOR="203.0.113.9, 198.51.100.77",
        )
        self.assertEqual(get_client_ip(xff_req), "198.51.100.77")

        # X-Real-IP set by trusted edge reverse proxy takes precedence over spoofed XFF
        real_ip_req = rf.get(
            "/api/v1/accounts/login/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_X_REAL_IP="198.51.100.77",
            HTTP_X_FORWARDED_FOR="203.0.113.9, 198.51.100.77",
        )
        self.assertEqual(get_client_ip(real_ip_req), "198.51.100.77")

        # Malformed header never crashes GenericIPAddressField on AuditLog
        bad_req = rf.get(
            "/api/v1/accounts/login/",
            REMOTE_ADDR="127.0.0.1",
            HTTP_X_FORWARDED_FOR="invalid-ip-header; drop table",
        )
        bad_req.user = self.admin_user
        self.assertEqual(get_client_ip(bad_req), "127.0.0.1")
        record_audit_log(
            request=bad_req,
            table_name="auth_user",
            record_id=self.admin_user.id,
            action="LOGIN",
            new_data={"username": self.admin_user.username},
        )
        latest = AuditLog.objects.order_by("-id").first()
        self.assertIsNotNone(latest)
        self.assertEqual(latest.client_ip, "127.0.0.1")

        # Empty/None request defaults safely
        self.assertEqual(get_client_ip(None), "127.0.0.1")

    def test_trusted_proxy_ips_supports_cidr_ranges(self):
        import os
        from unittest.mock import patch

        rf = RequestFactory()
        with patch.dict(os.environ, {"TRUSTED_PROXY_IPS": "127.0.0.1,::1,172.16.0.0/12,fd00::/8"}):
            lan_proxy_req = rf.get(
                "/api/v1/accounts/login/",
                REMOTE_ADDR="172.18.0.5",
                HTTP_X_FORWARDED_FOR="198.51.100.42, 172.18.0.1",
            )
            self.assertEqual(get_client_ip(lan_proxy_req), "198.51.100.42")

            ipv6_proxy_req = rf.get(
                "/api/v1/accounts/login/",
                REMOTE_ADDR="fd00::1234",
                HTTP_CF_CONNECTING_IP="203.0.113.77",
            )
            with patch.dict(os.environ, {"TRUST_CLOUDFLARE_HEADERS": "True"}):
                self.assertEqual(get_client_ip(ipv6_proxy_req), "203.0.113.77")

            untrusted_req = rf.get(
                "/api/v1/accounts/login/",
                REMOTE_ADDR="192.0.2.55",
                HTTP_X_FORWARDED_FOR="198.51.100.42",
            )
            self.assertEqual(get_client_ip(untrusted_req), "192.0.2.55")

    def test_audit_log_preserves_16_char_action_changed_fields_and_monthly_dtr_label(self):
        rf = RequestFactory()
        req = rf.post("/api/v1/reports/dtr/", REMOTE_ADDR="127.0.0.1")
        req.user = self.admin_user

        record_audit_log(
            request=req,
            table_name="monthly_time_records",
            record_id=77,
            action="PASSWORD_ROTATED",
            changed_fields=["regular_hours", "is_submitted"],
            new_data={"month": 11, "year": 2026},
        )
        latest = AuditLog.objects.order_by("-id").first()
        self.assertIsNotNone(latest)
        self.assertEqual(latest.action, "PASSWORD_ROTATED")
        self.assertEqual(latest.changed_fields, ["regular_hours", "is_submitted"])
        serialized = AuditLogSerializer(latest).data
        self.assertEqual(serialized["module"], "Monthly DTR")
        self.assertEqual(serialized["changes"]["changed_fields"], ["regular_hours", "is_submitted"])

    def test_allowed_hosts_has_no_wildcard_and_keeps_safe_local_hosts(self):
        self.assertNotIn("*", settings.ALLOWED_HOSTS)
        for host in ("localhost", "127.0.0.1", "[::1]", "testserver", "10.0.2.2"):
            self.assertIn(host, settings.ALLOWED_HOSTS)

    def test_audit_log_serializer_and_list_filtering_by_action_date_and_search(self):
        tz = timezone.get_current_timezone()
        day_one = timezone.make_aware(datetime.combine(date(2026, 11, 20), time(9, 15)), tz)
        day_two = timezone.make_aware(datetime.combine(date(2026, 11, 25), time(14, 30)), tz)

        log_login = AuditLog.objects.create(
            table_name="",
            record_id=self.admin_user.id,
            action="LOGIN",
            new_data={"username": self.admin_user.username, "role": "ADMIN"},
            performed_by=self.admin_user,
            client_ip="198.51.100.10",
            user_agent="AttendSure-Web",
            created_at=day_one,
        )
        log_lockout = AuditLog.objects.create(
            table_name="user_profiles",
            record_id=self.teacher_user.id,
            action="LOCKOUT",
            new_data={"username": self.teacher_user.username, "failed_login_attempts": 5},
            performed_by=self.teacher_user,
            client_ip="203.0.113.44",
            user_agent="AttendSure-Mobile",
            created_at=day_two,
        )
        log_update = AuditLog.objects.create(
            table_name="campus_boundaries",
            record_id=self.boundary.id,
            action="UPDATE",
            new_data={"campus_name": "Main School Campus", "radius_meters": 200},
            performed_by=self.admin_user,
            client_ip="198.51.100.10",
            user_agent="AttendSure-Web",
            created_at=day_two,
        )

        # Direct serializer checks: readable module fallback, everyday details, computed status
        ser_login = AuditLogSerializer(log_login).data
        self.assertTrue(ser_login["created_at"])
        self.assertEqual(ser_login["module"], "Account")
        self.assertEqual(ser_login["actor_username"], self.admin_user.username)
        self.assertEqual(ser_login["actor_name"], "Clara Admin")
        self.assertEqual(ser_login["status"], "SUCCESS")
        self.assertIn("Signed in", ser_login["details"])
        self.assertNotIn("{", ser_login["details"])

        ser_lock = AuditLogSerializer(log_lockout).data
        self.assertEqual(ser_lock["status"], "FAILED")
        self.assertEqual(ser_lock["target_model"], "user_profiles")
        self.assertEqual(ser_lock["target_id"], self.teacher_user.id)
        self.assertEqual(ser_lock["module"], "Account Security")
        self.assertIn("locked", ser_lock["details"].lower())

        ser_upd = AuditLogSerializer(log_update).data
        self.assertEqual(ser_upd["module"], "Campus Boundary")
        self.assertIn("Main School Campus", ser_upd["details"])
        self.assertEqual(ser_upd["status"], "SUCCESS")

        # API filtering checks
        self.client.force_authenticate(user=self.admin_user)

        by_action = self.client.get("/api/v1/accounts/audit-logs/", {"action": "LOCKOUT"})
        self.assertEqual(by_action.status_code, 200)
        self.assertEqual(by_action.data["count"], 1)
        self.assertEqual(by_action.data["results"][0]["id"], log_lockout.id)
        self.assertEqual(by_action.data["results"][0]["status"], "FAILED")

        by_date = self.client.get("/api/v1/accounts/audit-logs/", {"date": "2026-11-20"})
        self.assertEqual(by_date.status_code, 200)
        self.assertEqual(by_date.data["count"], 1)
        self.assertEqual(by_date.data["results"][0]["id"], log_login.id)

        # Malformed date never raises 500
        bad_date = self.client.get("/api/v1/accounts/audit-logs/", {"date": "not-a-valid-date"})
        self.assertEqual(bad_date.status_code, 200)

        # Search by username / name / IP / module
        by_search_ip = self.client.get("/api/v1/accounts/audit-logs/", {"search": "203.0.113.44"})
        self.assertEqual(by_search_ip.status_code, 200)
        self.assertEqual(by_search_ip.data["count"], 1)
        self.assertEqual(by_search_ip.data["results"][0]["id"], log_lockout.id)

        by_search_name = self.client.get("/api/v1/accounts/audit-logs/", {"search": "Marco"})
        self.assertEqual(by_search_name.status_code, 200)
        self.assertEqual(by_search_name.data["count"], 1)
        self.assertEqual(by_search_name.data["results"][0]["id"], log_lockout.id)

        by_search_module = self.client.get("/api/v1/accounts/audit-logs/", {"search": "Campus Boundary"})
        self.assertEqual(by_search_module.status_code, 200)
        self.assertEqual(by_search_module.data["count"], 1)
        self.assertEqual(by_search_module.data["results"][0]["id"], log_update.id)

    def test_redis_cache_defaults_enabled_when_redis_url_is_configured(self):
        self.assertTrue(_resolve_use_redis_cache(None, "redis://redis:6379/0", is_testing=False))
        self.assertTrue(_resolve_use_redis_cache("", "redis://redis:6379/0", is_testing=False))
        self.assertTrue(_resolve_use_redis_cache("True", "", is_testing=False))
        self.assertFalse(_resolve_use_redis_cache("False", "redis://redis:6379/0", is_testing=False))
        self.assertFalse(_resolve_use_redis_cache("0", "redis://redis:6379/0", is_testing=False))
        self.assertFalse(_resolve_use_redis_cache(None, "", is_testing=False))
        self.assertFalse(_resolve_use_redis_cache("True", "redis://redis:6379/0", is_testing=True))

    def test_failed_biometric_or_outside_campus_checkin_does_not_bind_device(self):
        self.client.force_authenticate(user=self.teacher_user)
        self.assertIsNone(self.teacher.bound_device_id)

        # 1. Forged biometric signature must NOT bind the phone
        forged_res = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(
                device_id="UNBOUND-PHONE-BAD-SIG",
                biometric_signature="ff" * 64,
            ),
            format="json",
        )
        self.assertEqual(forged_res.status_code, 403, forged_res.data)
        self.assertEqual(forged_res.data["error_code"], "BIOMETRIC_SIGNATURE_INVALID")
        self.teacher.refresh_from_db()
        self.assertIsNone(self.teacher.bound_device_id)

        # 2. Outside-campus check-in must NOT bind the phone
        outside_res = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(
                device_id="UNBOUND-PHONE-OUTSIDE",
                latitude=8.4950,
                longitude=124.6567,
            ),
            format="json",
        )
        self.assertEqual(outside_res.status_code, 403, outside_res.data)
        self.assertEqual(outside_res.data["error_code"], "OUTSIDE_CAMPUS")
        self.teacher.refresh_from_db()
        self.assertIsNone(self.teacher.bound_device_id)

        # 3. Valid inside-campus check-in binds the phone cleanly
        valid_res = self.client.post(
            "/api/v1/campus/check-in/",
            self._checkin_payload(device_id="UNBOUND-PHONE-VALID"),
            format="json",
        )
        self.assertEqual(valid_res.status_code, 201, valid_res.data)
        self.teacher.refresh_from_db()
        self.assertEqual(self.teacher.bound_device_id, "UNBOUND-PHONE-VALID")

    def test_midday_timeout_am_and_timein_pm_keeps_teacher_on_duty_and_preserves_morning_time_in(self):
        cache.clear()
        self.boundary.duty_start_time = time(7, 30)
        self.boundary.duty_end_time = time(17, 0)
        self.boundary.loafing_grace_minutes = 10
        self.boundary.save()

        tz = timezone.get_current_timezone()
        today = timezone.localdate()
        morning_dt = timezone.make_aware(datetime.combine(today, time(7, 25)), tz)
        lunch_out_dt = timezone.make_aware(datetime.combine(today, time(12, 0)), tz)
        afternoon_in_dt = timezone.make_aware(datetime.combine(today, time(13, 5)), tz)
        afternoon_ping_dt = timezone.make_aware(datetime.combine(today, time(13, 20)), tz)

        # 1. Morning TIME_IN
        res_in = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data=self._checkin_payload(
                action="TIME_IN",
                device_id="PHONE-MIDDAY-01",
                biometric_timestamp_ms=int(morning_dt.timestamp() * 1000),
            ),
            is_checkin=True,
            now_override=morning_dt,
        )
        self.assertTrue(res_in["is_clocked_in"])
        self.assertEqual(res_in["zone_status"], "INSIDE")

        # 2. Lunch TIME_OUT_AM sets time_out and checkout coordinates
        res_out_am = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data=self._checkin_payload(
                action="TIME_OUT_AM",
                device_id="PHONE-MIDDAY-01",
                biometric_timestamp_ms=int(lunch_out_dt.timestamp() * 1000),
            ),
            is_checkout=True,
            now_override=lunch_out_dt,
        )
        self.assertFalse(res_out_am["is_clocked_in"])
        att = TeacherDailyAttendance.objects.get(teacher=self.teacher, attendance_date=today)
        self.assertEqual(att.time_out, lunch_out_dt)
        self.assertIsNotNone(att.checkout_latitude)
        self.assertIsNotNone(att.checkout_longitude)

        # 3. Afternoon TIME_IN_PM clears checkout fields and preserves original morning time_in & status
        res_in_pm = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data=self._checkin_payload(
                action="TIME_IN_PM",
                device_id="PHONE-MIDDAY-01",
                biometric_timestamp_ms=int(afternoon_in_dt.timestamp() * 1000),
            ),
            is_checkin=True,
            now_override=afternoon_in_dt,
        )
        self.assertTrue(res_in_pm["is_clocked_in"])
        self.assertEqual(res_in_pm["zone_status"], "INSIDE")

        att.refresh_from_db()
        self.assertEqual(att.time_in, morning_dt)
        self.assertEqual(att.status, "ON_TIME")
        self.assertIsNone(att.time_out)
        self.assertIsNone(att.checkout_latitude)
        self.assertIsNone(att.checkout_longitude)

        # 4. Subsequent campus GPS ping keeps teacher clocked in and INSIDE
        ping_res = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-MIDDAY-01",
            },
            now_override=afternoon_ping_dt,
        )
        self.assertTrue(ping_res["is_clocked_in"])
        self.assertEqual(ping_res["zone_status"], "INSIDE")

        overview = get_campus_boundary_overview(user=self.admin_user)
        teacher_row = next(r for r in overview["teacher_list"] if r["teacher_id"] == self.teacher.id)
        self.assertTrue(teacher_row["is_clocked_in"])
        self.assertFalse(teacher_row["has_timed_out"])
        self.assertEqual(teacher_row["zone_status"], "INSIDE")

    def test_campus_audit_history_filters_incidents_by_date_range_and_teacher(self):
        tz = timezone.get_current_timezone()
        other_user = User.objects.create_user(
            username="campus_audit_teacher_two",
            password="AttendSure2026!",
            first_name="Liza",
            last_name="Cruz",
        )
        UserProfile.objects.create(user=other_user, role="TEACHER")
        other_teacher = TeacherProfile.objects.create(
            user=other_user,
            employee_id="EMP-CSEC-T2",
            can_handle_classes=True,
        )

        inc_early = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher,
            detected_at=timezone.make_aware(datetime.combine(date(2026, 11, 10), time(10, 0)), tz),
            remarks="Outside campus on Nov 10",
        )
        inc_match = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher,
            detected_at=timezone.make_aware(datetime.combine(date(2026, 11, 20), time(10, 0)), tz),
            remarks="Outside campus on Nov 20",
        )
        inc_other_teacher = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=other_teacher,
            detected_at=timezone.make_aware(datetime.combine(date(2026, 11, 20), time(11, 0)), tz),
            remarks="Other teacher outside campus on Nov 20",
        )

        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get(
            "/api/v1/campus/audit/",
            {
                "date_from": "2026-11-15",
                "date_to": "2026-11-25",
                "teacher_id": self.teacher.id,
            },
        )
        self.assertEqual(res.status_code, 200, res.data)
        returned_ids = [item["id"] for item in res.data["loafing_incidents"]]
        self.assertEqual(returned_ids, [inc_match.id])
        self.assertNotIn(inc_early.id, returned_ids)
        self.assertNotIn(inc_other_teacher.id, returned_ids)

        bad_date_res = self.client.get("/api/v1/campus/audit/", {"date_from": "invalid-date"})
        self.assertEqual(bad_date_res.status_code, 200)
        self.assertEqual(bad_date_res.data["loafing_incidents"], [])


class ManilaTimezoneAuditAndTimeFormatTests(APITestCase):
    """Regression coverage for Manila local_day_bounds, single AuditLog writes, and 12-hour formatting."""

    def setUp(self):
        cache.clear()
        self.admin_user = User.objects.create_user(
            username="tz_audit_admin",
            password="AttendSure2026!",
            first_name="Elena",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user,
            employee_id="EMP-TZA-ADM",
            can_handle_classes=False,
        )

        self.teacher_user = User.objects.create_user(
            username="tz_audit_teacher",
            password="AttendSure2026!",
            first_name="Ramon",
            last_name="Santos",
        )
        UserProfile.objects.create(user=self.teacher_user, role="TEACHER")
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user,
            employee_id="EMP-TZA-TCH",
            can_handle_classes=True,
        )

        self.boundary = CampusBoundary.objects.create(
            campus_name="Macasandig Main Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=150,
            loafing_grace_minutes=0,
            duty_start_time=time(7, 30),
            duty_end_time=time(17, 0),
            is_active=True,
        )
        self.school = SchoolSettings.objects.create(
            school_id="304100",
            school_name="Macasandig National High School",
            campus_boundary=self.boundary,
        )

    def test_manila_early_morning_0715_matches_same_day_and_prevents_duplicate_open_loafing(self):
        """
        07:15 AM Asia/Manila is 23:15 UTC on the previous UTC day.
        local_day_bounds must match it as today's Manila record, deduplicate follow-up
        outside pings, and auto-resolve when the teacher returns inside campus.
        """
        manila_day = date(2026, 11, 25)
        start_dt, end_dt = local_day_bounds(manila_day)

        dt_0700_pht = datetime(2026, 11, 24, 23, 0, tzinfo=dt_timezone.utc)   # 2026-11-25 07:00 AM PHT
        dt_0715_pht = datetime(2026, 11, 24, 23, 15, tzinfo=dt_timezone.utc)  # 2026-11-25 07:15 AM PHT
        dt_0720_pht = datetime(2026, 11, 24, 23, 20, tzinfo=dt_timezone.utc)  # 2026-11-25 07:20 AM PHT
        dt_0725_pht = datetime(2026, 11, 24, 23, 25, tzinfo=dt_timezone.utc)  # 2026-11-25 07:25 AM PHT
        dt_prev_2359_pht = datetime(2026, 11, 24, 15, 59, 59, tzinfo=dt_timezone.utc)  # 2026-11-24 11:59:59 PM PHT

        self.assertLessEqual(start_dt, dt_0715_pht)
        self.assertLess(dt_0715_pht, end_dt)
        self.assertLess(dt_prev_2359_pht, start_dt)

        # Teacher timed in at 07:00 AM Manila time
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=manila_day,
            time_in=dt_0700_pht,
            status="ON_TIME",
            face_verified_on_device=True,
        )

        # First outside ping at 07:15 AM Manila (23:15 UTC previous day) -> creates 1 OPEN incident
        res1 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4895,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "TZ-PHONE-01",
            },
            now_override=dt_0715_pht,
        )
        self.assertEqual(res1["zone_status"], "LOAFING_ALERT")
        self.assertIsNotNone(res1["loafing_incident_id"])
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 1)

        # Querying by Manila calendar date "2026-11-25" finds the 07:15 AM PHT incident
        matched = list(
            get_loafing_incidents_queryset(user=self.admin_user, date_str="2026-11-25")
        )
        self.assertEqual(len(matched), 1)
        self.assertEqual(matched[0].id, res1["loafing_incident_id"])

        # Second outside ping at 07:20 AM Manila (23:20 UTC previous day) -> NO duplicate alert created
        res2 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4896,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "TZ-PHONE-01",
            },
            now_override=dt_0720_pht,
        )
        self.assertEqual(res2["zone_status"], "LOAFING_ALERT")
        self.assertEqual(res2["loafing_incident_id"], res1["loafing_incident_id"])
        self.assertEqual(LoafingIncident.objects.filter(teacher=self.teacher).count(), 1)

        # Inside campus ping at 07:25 AM Manila -> auto-resolves today's open alert to RETURNED
        res3 = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 8.0,
                "device_id": "TZ-PHONE-01",
            },
            now_override=dt_0725_pht,
        )
        self.assertEqual(res3["zone_status"], "INSIDE")
        inc = LoafingIncident.objects.get(id=res1["loafing_incident_id"])
        self.assertEqual(inc.status, "RETURNED")
        self.assertEqual(inc.resolved_at, dt_0725_pht)

        # Month bounds include 1st-of-month 00:30 AM Manila (16:30 UTC previous month)
        m_start, m_end = local_month_bounds(2026, 11)
        nov1_0030_pht = datetime(2026, 10, 31, 16, 30, tzinfo=dt_timezone.utc)
        self.assertLessEqual(m_start, nov1_0030_pht)
        self.assertLess(nov1_0030_pht, m_end)

    def test_school_settings_boundary_and_lifecycle_actions_write_exactly_one_audit_log(self):
        self.client.force_authenticate(user=self.admin_user)
        AuditLog.objects.all().delete()

        # 1. Saving SchoolSettings with campus boundary coordinates via PUT writes exactly 1 AuditLog
        put_res = self.client.put(
            "/api/v1/school/settings/",
            {
                "school_name": "Macasandig National High School",
                "school_id": "304100",
                "latitude": 8.4861,
                "longitude": 124.6571,
                "geofence_radius_meters": 180,
            },
            format="json",
        )
        self.assertEqual(put_res.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 1)
        first_log = AuditLog.objects.first()
        self.assertEqual(first_log.table_name, SchoolSettings._meta.db_table)
        self.assertEqual(first_log.action, "UPDATE")

        # 2. Saving SchoolSettings via PATCH writes exactly 1 additional AuditLog
        patch_res = self.client.patch(
            "/api/v1/school/settings/",
            {"geofence_radius_meters": 200},
            format="json",
        )
        self.assertEqual(patch_res.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 2)

        # 3. Updating campus boundary directly writes exactly 1 additional AuditLog
        b_res = self.client.put(
            "/api/v1/campus/boundary/",
            {
                "campus_name": "Macasandig Main Campus",
                "center_latitude": 8.4862,
                "center_longitude": 124.6572,
                "radius_meters": 175,
                "duty_start_time": "07:30",
                "duty_end_time": "17:00",
            },
            format="json",
        )
        self.assertEqual(b_res.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 3)

        # 4. Resolving a loafing incident writes exactly 1 additional AuditLog
        inc = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher,
            remarks="Outside boundary during duty.",
        )
        res_inc = self.client.post(
            f"/api/v1/campus/loafing-incidents/{inc.id}/resolve/",
            {"status": "EXCUSED", "remarks": "Approved Division meeting."},
            format="json",
        )
        self.assertEqual(res_inc.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 4)

        # 5. Exit pass mark-returned and cancel each write exactly 1 AuditLog
        pass_one = ExitPass.objects.create(
            pass_scope="TEACHER",
            teacher=self.teacher,
            issued_by=self.admin_user,
            pass_type="Official Business",
            destination="Division Office",
            reason="Submit monthly report",
            valid_until=timezone.now() + timedelta(hours=2),
        )
        ret_res = self.client.post(f"/api/v1/attendance/exit-passes/{pass_one.id}/mark-returned/")
        self.assertEqual(ret_res.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 5)
        self.assertEqual(AuditLog.objects.order_by("-id").first().action, "RETURN")

        pass_two = ExitPass.objects.create(
            pass_scope="TEACHER",
            teacher=self.teacher,
            issued_by=self.admin_user,
            pass_type="Official Business",
            destination="District Office",
            reason="Meeting postponed",
            valid_until=timezone.now() + timedelta(hours=2),
        )
        can_res = self.client.post(f"/api/v1/attendance/exit-passes/{pass_two.id}/cancel/")
        self.assertEqual(can_res.status_code, 200)
        self.assertEqual(AuditLog.objects.count(), 6)
        self.assertEqual(AuditLog.objects.order_by("-id").first().action, "CANCEL")

    def test_shared_12_hour_time_formatters_and_conflict_messages(self):
        self.assertEqual(format_time_12h(time(0, 0)), "12:00 AM")
        self.assertEqual(format_time_12h(time(7, 30)), "7:30 AM")
        self.assertEqual(format_time_12h(time(12, 0)), "12:00 PM")
        self.assertEqual(format_time_12h(time(16, 45, 9), include_seconds=True), "4:45:09 PM")
        self.assertEqual(format_time_12h("13:15"), "1:15 PM")
        self.assertEqual(format_time_12h(None), "—")
        self.assertEqual(format_time_range_12h(time(7, 30), time(17, 0)), "7:30 AM - 5:00 PM")

        utc_early_manila = datetime(2026, 11, 24, 23, 15, 5, tzinfo=dt_timezone.utc)
        self.assertEqual(format_time_12h(utc_early_manila), "7:15 AM")
        self.assertEqual(
            format_datetime_12h(utc_early_manila, include_seconds=True, date_format="%Y-%m-%d"),
            "2026-11-25 7:15:05 AM",
        )

        # Verify schedule conflict alerts emit 12-hour AM/PM windows (never 24-hour)
        sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        gl = GradeLevel.objects.create(level_number=8, code="G8", name="Grade 8", stage="JHS")
        sec = Section.objects.create(
            school_year=sy,
            grade_level=gl,
            name="Rizal",
            room_name="Room 201",
            adviser=self.teacher,
        )
        subj = Subject.objects.create(code="SCI-08", title="Science 8", grade_level=gl)
        ClassPeriod.objects.create(
            section=sec,
            subject=subj,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(13, 0),
            end_time=time(14, 0),
        )

        conflict = check_class_period_conflicts(
            section=sec,
            teacher=self.teacher,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(13, 30),
            end_time=time(14, 30),
        )
        self.assertTrue(conflict["has_conflict"])
        self.assertIn("1:00 PM - 2:00 PM", conflict["section_conflict"])
        self.assertNotIn("13:00", conflict["section_conflict"])
        self.assertIn("1:00 PM - 2:00 PM", conflict["teacher_conflict"])
        self.assertNotIn("13:00", conflict["teacher_conflict"])


class TelemetryAuditPushAndOnboardingTests(APITestCase):
    """Covers phone health overview, silent-teacher audit, JWT logout, BULK_ABSENT, locator slip approval, onboarding & legacy gate."""

    def setUp(self):
        cache.clear()
        self.admin_user = User.objects.create_user(
            username="phase1_admin",
            password="AttendSure2026!",
            first_name="Grace",
            last_name="Admin",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user, employee_id="EMP-P1-ADM", can_handle_classes=True
        )

        self.teacher_user = User.objects.create_user(
            username="phase1_teacher",
            password="AttendSure2026!",
            first_name="Noel",
            last_name="Diaz",
        )
        UserProfile.objects.create(user=self.teacher_user, role="TEACHER")
        self.teacher = TeacherProfile.objects.create(
            user=self.teacher_user, employee_id="EMP-P1-TCH", can_handle_classes=True
        )

        self.boundary = CampusBoundary.objects.create(
            campus_name="Phase 1 Campus",
            center_latitude=Decimal("8.485800"),
            center_longitude=Decimal("124.656700"),
            radius_meters=150,
            loafing_grace_minutes=10,
            duty_start_time=time(0, 0),
            duty_end_time=time(23, 59),
            is_active=True,
        )

    def test_campus_overview_includes_phone_health_fields_and_manual_audit_detects_signal_lost(self):
        local_tz = timezone.get_current_timezone()
        today = date(2026, 12, 10)
        now = timezone.make_aware(datetime.combine(today, time(10, 30)), local_tz)
        with patch("django.utils.timezone.now", return_value=now):
            TeacherDailyAttendance.objects.create(
                teacher=self.teacher,
                boundary=self.boundary,
                attendance_date=today,
                time_in=now - timedelta(minutes=45),
                status="ON_TIME",
                face_verified_on_device=True,
            )
            TeacherLocationPing.objects.create(
                teacher=self.teacher,
                boundary=self.boundary,
                latitude=Decimal("8.485800"),
                longitude=Decimal("124.656700"),
                accuracy_meters=9.0,
                zone_status="INSIDE",
                battery_percent=42,
                is_charging=True,
                is_low_power_mode=False,
                network_type="WIFI",
                is_gps_enabled=True,
                app_state="ACTIVE",
                ping_source="OFFLINE_QUEUE",
                recorded_at=now - timedelta(minutes=30),
            )

            overview = get_campus_boundary_overview(user=self.admin_user)
            row = next(r for r in overview["teacher_list"] if r["teacher_id"] == self.teacher.id)
            self.assertEqual(row["battery_percent"], 42)
            self.assertTrue(row["is_charging"])
            self.assertFalse(row["is_low_power_mode"])
            self.assertEqual(row["network_type"], "WIFI")
            self.assertTrue(row["is_gps_enabled"])
            self.assertEqual(row["app_state"], "ACTIVE")
            self.assertEqual(row["ping_source"], "OFFLINE_QUEUE")

            # Manual maintenance audit detects silent on-duty teacher & returns counts for both
            self.client.force_authenticate(user=self.admin_user)
            res = self.client.post("/api/v1/reports/system-status/", {"action": "RUN_LOAFING_AUDIT"}, format="json")
            self.assertEqual(res.status_code, 200, res.data)
            self.assertEqual(res.data["audit_summary"]["created_signal_lost_incidents"], 1)
            self.assertIn("signal-lost", res.data["message"].lower())
            self.assertTrue(
                LoafingIncident.objects.filter(
                    teacher=self.teacher, incident_type="TEACHER_SIGNAL_LOST", status="OPEN"
                ).exists()
            )

            # Live campus overview now marks this clocked-in offline teacher as SIGNAL_LOST and excludes from verified_inside
            overview_after = get_campus_boundary_overview(user=self.admin_user)
            row_after = next(r for r in overview_after["teacher_list"] if r["teacher_id"] == self.teacher.id)
            self.assertTrue(row_after["has_signal_lost"])
            self.assertEqual(row_after["status"], "SIGNAL_LOST")
            self.assertEqual(overview_after["verified_inside"], 0)

    def test_jwt_logout_revokes_only_current_device_even_with_expired_access_token(self):
        # Sign in on Device 1 and Device 2
        login1 = self.client.post(
            "/api/v1/accounts/login/",
            {"username": self.teacher_user.username, "password": "AttendSure2026!"},
            format="json",
        )
        login2 = self.client.post(
            "/api/v1/accounts/login/",
            {"username": self.teacher_user.username, "password": "AttendSure2026!"},
            format="json",
        )
        self.assertEqual(login1.status_code, 200)
        self.assertEqual(login2.status_code, 200)
        refresh1 = login1.data["refresh"]
        refresh2 = login2.data["refresh"]

        # Simulate expired/invalid Bearer access token on Device 1 logout
        self.client.credentials(HTTP_AUTHORIZATION="Bearer expired.invalid.jwt")
        logout_res = self.client.post(
            "/api/v1/accounts/logout/",
            {"refresh": refresh1},
            format="json",
        )
        self.assertEqual(logout_res.status_code, 200, logout_res.data)
        self.assertTrue(logout_res.data["revoked"])
        self.client.credentials()

        # Device 1 refresh token is blacklisted (401)
        ref1_res = self.client.post("/api/v1/accounts/token/refresh/", {"refresh": refresh1}, format="json")
        self.assertEqual(ref1_res.status_code, 401)

        # Device 2 refresh token remains valid (200)
        ref2_res = self.client.post("/api/v1/accounts/token/refresh/", {"refresh": refresh2}, format="json")
        self.assertEqual(ref2_res.status_code, 200)
        self.assertIn("access", ref2_res.data)

    def test_bulk_absent_audit_label_and_summary(self):
        log = AuditLog.objects.create(
            table_name="class_attendance",
            record_id=12,
            action="BULK_ABSENT",
            new_data={
                "period_id": 12,
                "attendance_date": "2026-11-25",
                "marked_absent_count": 4,
                "marked_excused_count": 1,
            },
            performed_by=self.teacher_user,
            client_ip="127.0.0.1",
        )
        ser = AuditLogSerializer(log).data
        self.assertEqual(ser["action_label"], "Marked Unscanned Students Absent")
        self.assertIn("Marked 4 unscanned student(s) absent", ser["details"])
        self.assertIn("1 excused", ser["details"])

    def test_onboarding_state_complete_and_reset_endpoints(self):
        self.client.force_authenticate(user=self.teacher_user)

        me1 = self.client.get("/api/v1/accounts/me/")
        self.assertEqual(me1.status_code, 200)
        self.assertFalse(me1.data["onboarding_completed"])
        self.assertIsNone(me1.data["onboarding_completed_at"])
        self.assertEqual(me1.data["onboarding_version"], 0)
        self.assertTrue(me1.data["needs_onboarding"])

        done = self.client.post("/api/v1/auth/onboarding/complete/", {}, format="json")
        self.assertEqual(done.status_code, 200)
        self.assertTrue(done.data["onboarding_completed"])
        self.assertIsNotNone(done.data["onboarding_completed_at"])
        self.assertGreaterEqual(done.data["onboarding_version"], 1)
        self.assertFalse(done.data["needs_onboarding"])

        reset = self.client.post("/api/v1/auth/onboarding/reset/", {}, format="json")
        self.assertEqual(reset.status_code, 200)
        self.assertFalse(reset.data["onboarding_completed"])
        self.assertTrue(reset.data["needs_onboarding"])

    def test_unapproved_teacher_locator_slip_does_not_bypass_geofence_or_loafing_until_approved(self):
        from apps.campus.services import detect_silent_on_duty_teachers
        from common.device_crypto import consume_checkin_challenge_nonce, issue_checkin_challenge_nonce

        # Verify atomic challenge nonce consumption prevents replay
        nonce = issue_checkin_challenge_nonce(self.teacher.id)
        self.assertTrue(consume_checkin_challenge_nonce(self.teacher.id, nonce))
        self.assertFalse(consume_checkin_challenge_nonce(self.teacher.id, nonce))

        local_tz = timezone.get_current_timezone()
        now = timezone.make_aware(datetime.combine(date(2026, 12, 10), time(10, 30)), local_tz)
        with patch("django.utils.timezone.now", return_value=now):
            priv_key, pub_hex, key_id = generate_ed25519_keypair()
            device_id = "DEV-LOCATOR-TEST-01"

            # 1. Teacher requests an Official Locator Slip -> starts as PENDING_APPROVAL (is_approved=False)
            self.client.force_authenticate(user=self.teacher_user)
            slip_res = self.client.post(
                "/api/v1/attendance/exit-passes/",
                {
                    "pass_scope": "TEACHER",
                    "pass_type": "Official Travel Order",
                    "destination": "DepEd Division Office",
                    "reason": "Submit monthly enrollment reports",
                    "valid_until": (now + timedelta(hours=3)).isoformat(),
                },
                format="json",
            )
            self.assertEqual(slip_res.status_code, 201, slip_res.data)
            self.assertFalse(slip_res.data["is_approved"])
            self.assertEqual(slip_res.data["pass_status"], "PENDING_APPROVAL")
            slip_id = slip_res.data["id"]

            # Teacher can still edit their own slip while pending approval
            edit_pending = self.client.patch(
                f"/api/v1/attendance/exit-passes/{slip_id}/",
                {"destination": "DepEd Division Records Office"},
                format="json",
            )
            self.assertEqual(edit_pending.status_code, 200, edit_pending.data)

            # 2. Unapproved locator slip does NOT allow outside-campus Time In (403 OUTSIDE_CAMPUS)
            ts_ms = int(time_module.time() * 1000)
            nonce_out = issue_checkin_challenge_nonce(self.teacher.id)
            sig_out = sign_checkin_payload_ed25519(
                private_key=priv_key,
                user_id=self.teacher_user.id,
                device_id=device_id,
                timestamp_ms=ts_ms,
                action="TIME_IN",
                nonce=nonce_out,
            )
            outside_checkin = self.client.post(
                "/api/v1/campus/check-in/",
                {
                    "action": "TIME_IN",
                    "latitude": 8.495000,
                    "longitude": 124.656700,
                    "accuracy_meters": 10.0,
                    "device_id": device_id,
                    "biometric_key_id": key_id,
                    "biometric_public_key": pub_hex,
                    "biometric_key_algorithm": "ED25519",
                    "biometric_signature": sig_out,
                    "biometric_nonce": nonce_out,
                    "biometric_timestamp_ms": ts_ms,
                },
                format="json",
            )
            self.assertEqual(outside_checkin.status_code, 403, outside_checkin.data)

            # 3. Teacher clocks in INSIDE campus, then pings outside campus beyond grace -> triggers LOAFING_ALERT
            checkin_time = now - timedelta(minutes=45)
            self.boundary.loafing_grace_minutes = 0
            self.boundary.save(update_fields=["loafing_grace_minutes"])
            cache.delete("campus:active_boundary")
            TeacherDailyAttendance.objects.create(
                teacher=self.teacher,
                boundary=self.boundary,
                attendance_date=timezone.localtime(now - timedelta(minutes=30)).date(),
                time_in=checkin_time,
                status="ON_TIME",
                face_verified_on_device=True,
            )
            ping_unapproved = record_teacher_gps_ping(
                user=self.teacher_user,
                validated_data={
                    "latitude": 8.495000,
                    "longitude": 124.656700,
                    "accuracy_meters": 10.0,
                    "device_id": device_id,
                },
                now_override=now - timedelta(minutes=30),
            )
            self.assertEqual(ping_unapproved["zone_status"], "LOAFING_ALERT")
            self.assertIsNotNone(ping_unapproved["loafing_incident_id"])

            # Silent-teacher audit STILL flags teacher when slip is unapproved
            silent_res = detect_silent_on_duty_teachers(now_override=now, silence_threshold_minutes=15)
            self.assertEqual(silent_res["created_signal_lost_incidents"], 1)

            # 4. School leader approves the locator slip -> is_approved=True, issued_by preserved, pass_status=ACTIVE
            self.client.force_authenticate(user=self.admin_user)
            approve_res = self.client.post(f"/api/v1/attendance/exit-passes/{slip_id}/approve/", {}, format="json")
            self.assertEqual(approve_res.status_code, 200, approve_res.data)
            self.assertTrue(approve_res.data["is_approved"])
            self.assertEqual(approve_res.data["pass_status"], "ACTIVE")

            slip_obj = ExitPass.objects.get(id=slip_id)
            self.assertTrue(slip_obj.is_approved)
            self.assertEqual(slip_obj.issued_by_id, self.teacher_user.id)
            self.assertEqual(slip_obj.approved_by_id, self.admin_user.id)
            self.assertIsNotNone(slip_obj.approved_at)

            # 5. Non-leader teacher can no longer edit or delete the approved slip (403)
            self.client.force_authenticate(user=self.teacher_user)
            self.assertEqual(
                self.client.patch(
                    f"/api/v1/attendance/exit-passes/{slip_id}/",
                    {"destination": "Tampered Destination"},
                    format="json",
                ).status_code,
                403,
            )
            self.assertEqual(self.client.delete(f"/api/v1/attendance/exit-passes/{slip_id}/").status_code, 403)

            # 6. Now outside-campus ping is recognized as AUTHORIZED_OUTSIDE and silent-teacher check skips them
            LoafingIncident.objects.filter(teacher=self.teacher).delete()
            after_approve = max(now, slip_obj.issued_at) + timedelta(seconds=5)
            ping_approved = record_teacher_gps_ping(
                user=self.teacher_user,
                validated_data={
                    "latitude": 8.495000,
                    "longitude": 124.656700,
                    "accuracy_meters": 10.0,
                    "device_id": device_id,
                },
                now_override=after_approve,
            )
            self.assertEqual(ping_approved["zone_status"], "AUTHORIZED_OUTSIDE")
            self.assertIsNone(ping_approved["loafing_incident_id"])

            silent_after = detect_silent_on_duty_teachers(
                now_override=after_approve + timedelta(minutes=30), silence_threshold_minutes=15
            )
            self.assertEqual(silent_after["created_signal_lost_incidents"], 0)

    def test_legacy_unversioned_routes_retired_by_default(self):
        self.client.force_authenticate(user=self.admin_user)
        res = self.client.get("/api/dashboard/overview/")
        self.assertEqual(res.status_code, 404)

    def test_emergency_roll_call_enforces_rbac_and_excludes_expired_unreturned_pass(self):
        from unittest.mock import patch
        from apps.attendance.models import DailyAttendance
        from apps.students.models import Enrollment, Student
        from common.time_utils import local_day_bounds

        today = timezone.localdate()
        day_start, _ = local_day_bounds(today)
        fixed_now = day_start + timedelta(hours=10)
        sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        grade = GradeLevel.objects.create(level_number=9, code="G9", name="Grade 9")

        other_teacher_user = User.objects.create_user(
            username="rc_other_teacher",
            password="AttendSure2026!",
            first_name="Rico",
            last_name="Lim",
        )
        UserProfile.objects.create(user=other_teacher_user, role="TEACHER")
        other_teacher = TeacherProfile.objects.create(
            user=other_teacher_user,
            employee_id="EMP-RC-OTH",
            can_handle_classes=True,
        )

        nonteaching_user = User.objects.create_user(
            username="rc_nonteaching",
            password="AttendSure2026!",
            first_name="Liza",
            last_name="Staff",
        )
        UserProfile.objects.create(user=nonteaching_user, role="TEACHER")
        TeacherProfile.objects.create(
            user=nonteaching_user,
            employee_id="EMP-RC-NT",
            can_handle_classes=False,
        )

        sec_mine = Section.objects.create(
            school_year=sy, grade_level=grade, name="Mabini", adviser=self.teacher
        )
        sec_other = Section.objects.create(
            school_year=sy, grade_level=grade, name="Luna", adviser=other_teacher
        )

        stu_inside = Student.objects.create(
            lrn="100000990001", first_name="Ana", last_name="Inside", gender="Female", birth_date=date(2011, 5, 1)
        )
        stu_expired_pass = Student.objects.create(
            lrn="100000990002", first_name="Ben", last_name="OutLate", gender="Male", birth_date=date(2011, 5, 2)
        )
        stu_other_sec = Student.objects.create(
            lrn="100000990003", first_name="Cara", last_name="OtherSec", gender="Female", birth_date=date(2011, 5, 3)
        )

        enr_inside = Enrollment.objects.create(student=stu_inside, section=sec_mine, status="ENROLLED")
        enr_expired = Enrollment.objects.create(student=stu_expired_pass, section=sec_mine, status="ENROLLED")
        enr_other = Enrollment.objects.create(student=stu_other_sec, section=sec_other, status="ENROLLED")

        for enr in (enr_inside, enr_expired, enr_other):
            DailyAttendance.objects.create(
                enrollment=enr,
                attendance_date=today,
                time_in=time(7, 45),
                status="PRESENT",
                recorded_by=self.teacher,
            )

        # Student left on an exit pass issued earlier today that already expired and has NOT returned
        ExitPass.objects.create(
            pass_number="EP-EXPIRED-RC",
            pass_scope="STUDENT",
            enrollment=enr_expired,
            reason="Medical checkup",
            issued_by=self.teacher_user,
            issued_at=fixed_now - timedelta(hours=2),
            valid_until=fixed_now - timedelta(hours=1),
            returned_at=None,
            is_cancelled=False,
        )

        with patch("apps.campus.selectors.timezone.now", return_value=fixed_now):
            # Non-teaching staff cannot view emergency roll-call (403)
            self.client.force_authenticate(user=nonteaching_user)
            nt_res = self.client.get("/api/v1/campus/roll-call/")
            self.assertEqual(nt_res.status_code, 403)

            # Teaching teacher sees only own section AND student with expired unreturned pass is excluded
            self.client.force_authenticate(user=self.teacher_user)
            t_res = self.client.get("/api/v1/campus/roll-call/")
            self.assertEqual(t_res.status_code, 200, t_res.data)
            returned_ids = {s["student_id"] for s in t_res.data["students"]}
            self.assertIn(stu_inside.id, returned_ids)
            self.assertNotIn(stu_expired_pass.id, returned_ids)
            self.assertNotIn(stu_other_sec.id, returned_ids)

            # Admin sees both sections' on-campus students, still excluding expired unreturned pass
            self.client.force_authenticate(user=self.admin_user)
            a_res = self.client.get("/api/v1/campus/roll-call/")
            self.assertEqual(a_res.status_code, 200, a_res.data)
            admin_ids = {s["student_id"] for s in a_res.data["students"]}
            self.assertEqual(admin_ids, {stu_inside.id, stu_other_sec.id})

    def test_login_throttle_isolates_distinct_non_phone_usernames(self):
        from types import SimpleNamespace
        from apps.accounts.services import is_phone_like_identifier
        from apps.accounts.views import _extract_normalized_login_identifier

        self.assertFalse(is_phone_like_identifier("admin1"))
        self.assertFalse(is_phone_like_identifier("teacher1"))
        self.assertTrue(is_phone_like_identifier("+63 917-123-4567"))

        self.assertNotEqual(
            _extract_normalized_login_identifier(SimpleNamespace(data={"username": "admin1"})),
            _extract_normalized_login_identifier(SimpleNamespace(data={"username": "teacher1"})),
        )
        self.assertEqual(
            _extract_normalized_login_identifier(SimpleNamespace(data={"username": "+63 917-123-4567"})),
            _extract_normalized_login_identifier(SimpleNamespace(data={"username": "09171234567"})),
        )

    def test_flush_expired_jwt_tokens_task_runs_and_is_scheduled_daily(self):
        from apps.campus.tasks import flush_expired_jwt_tokens
        from config.celery import app as celery_app

        self.assertIn("flush-expired-jwt-tokens-daily", celery_app.conf.beat_schedule)
        self.assertEqual(
            celery_app.conf.beat_schedule["flush-expired-jwt-tokens-daily"]["task"],
            "apps.campus.tasks.flush_expired_jwt_tokens",
        )
        result = flush_expired_jwt_tokens()
        self.assertTrue(result["ok"])
        self.assertEqual(result["command"], "flushexpiredtokens")

    def test_offline_gps_ping_ordering_preserves_newer_breach_and_closes_historical_breach_as_returned(self):
        cache.clear()
        self.boundary.loafing_grace_minutes = 0
        self.boundary.save(update_fields=["loafing_grace_minutes"])

        tz = timezone.get_current_timezone()
        today = timezone.localdate()
        dt_0730 = timezone.make_aware(datetime.combine(today, time(7, 30)), tz)
        dt_0900 = timezone.make_aware(datetime.combine(today, time(9, 0)), tz)
        dt_1000 = timezone.make_aware(datetime.combine(today, time(10, 0)), tz)
        dt_1005 = timezone.make_aware(datetime.combine(today, time(10, 5)), tz)
        dt_1015 = timezone.make_aware(datetime.combine(today, time(10, 15)), tz)
        dt_1040 = timezone.make_aware(datetime.combine(today, time(10, 40)), tz)
        dt_1100 = timezone.make_aware(datetime.combine(today, time(11, 0)), tz)
        dt_1110 = timezone.make_aware(datetime.combine(today, time(11, 10)), tz)

        self.teacher.bound_device_id = "PHONE-OFF-ORDER-1"
        self.teacher.save(update_fields=["bound_device_id"])
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=today,
            time_in=dt_0730,
            status="ON_TIME",
            device_id="PHONE-OFF-ORDER-1",
            face_verified_on_device=True,
        )

        # Case A: An earlier offline INSIDE ping (09:00) must NOT resolve a newer OPEN breach (10:00)
        newer_breach = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            status="OPEN",
            teacher=self.teacher,
            detected_at=dt_1000,
            remarks="Teacher stepped outside campus at 10:00 AM",
        )
        res_earlier_inside = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-OFF-ORDER-1",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": dt_0900,
            },
            now_override=dt_1015,
        )
        self.assertEqual(res_earlier_inside["zone_status"], "INSIDE")
        newer_breach.refresh_from_db()
        self.assertEqual(newer_breach.status, "OPEN")
        self.assertIsNone(newer_breach.resolved_at)

        # An offline INSIDE ping at 10:05 (>= 10:00) DOES resolve the 10:00 breach using ping_recorded_at
        res_after_inside = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-OFF-ORDER-1",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": dt_1005,
            },
            now_override=dt_1015,
        )
        self.assertEqual(res_after_inside["zone_status"], "INSIDE")
        newer_breach.refresh_from_db()
        self.assertEqual(newer_breach.status, "RETURNED")
        self.assertEqual(newer_breach.resolved_at, dt_1005)

        # Case B: A live INSIDE ping exists at 11:00, then an older offline OUTSIDE ping (10:40) arrives
        live_inside_res = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-OFF-ORDER-1",
                "ping_source": "FOREGROUND",
                "recorded_at": dt_1100,
            },
            now_override=dt_1100,
        )
        self.assertEqual(live_inside_res["zone_status"], "INSIDE")

        late_offline_outside_res = record_teacher_gps_ping(
            user=self.teacher_user,
            validated_data={
                "latitude": 8.4950,
                "longitude": 124.6567,
                "accuracy_meters": 10.0,
                "device_id": "PHONE-OFF-ORDER-1",
                "ping_source": "OFFLINE_QUEUE",
                "recorded_at": dt_1040,
            },
            now_override=dt_1110,
        )
        self.assertEqual(late_offline_outside_res["zone_status"], "LOAFING_ALERT")
        self.assertIsNotNone(late_offline_outside_res["loafing_incident_id"])
        historical_inc = LoafingIncident.objects.get(id=late_offline_outside_res["loafing_incident_id"])
        self.assertEqual(historical_inc.status, "RETURNED")
        self.assertEqual(historical_inc.resolved_at, dt_1100)

    def test_manual_time_log_requires_dept_head_approval_before_reflecting_in_dtr_and_history(self):
        from apps.campus.models import ManualTimeLogRequest, MonthlyTimeRecord

        cache.clear()
        self.boundary.duty_start_time = time(7, 30)
        self.boundary.duty_end_time = time(17, 0)
        self.boundary.loafing_grace_minutes = 10
        self.boundary.save(update_fields=["duty_start_time", "duty_end_time", "loafing_grace_minutes"])

        dept_head_user = User.objects.create_user(
            username="campus_manual_dh",
            password="AttendSure2026!",
            first_name="Elena",
            last_name="Head",
        )
        from apps.accounts.models import Department
        dept_math, _ = Department.objects.get_or_create(code="MATH", defaults={"name": "Mathematics"})
        self.teacher.department = dept_math
        self.teacher.save(update_fields=["department"])

        UserProfile.objects.create(user=dept_head_user, role="DEPT_HEAD")
        dept_head_profile = TeacherProfile.objects.create(
            user=dept_head_user,
            employee_id="EMP-MANUAL-DH",
            department=dept_math,
            can_handle_classes=False,
        )

        tz = timezone.get_current_timezone()
        # Use a guaranteed past weekday (Monday 10..17 days ago) so future-date guard never triggers
        today = timezone.localdate()
        target_day = today - timedelta(days=7)
        while target_day.weekday() >= 5:
            target_day -= timedelta(days=1)
        prev_day = target_day - timedelta(days=1)
        while prev_day.weekday() >= 5 or prev_day.month != target_day.month:
            prev_day = target_day + timedelta(days=1) if target_day.day <= 3 else prev_day - timedelta(days=1)
            if prev_day >= today:
                prev_day = target_day - timedelta(days=2)
                break

        # 1. Existing incomplete day: Arrival recorded at 08:30 (1h late), Departure missing -> DTR has no total
        TeacherDailyAttendance.objects.create(
            teacher=self.teacher,
            boundary=self.boundary,
            attendance_date=target_day,
            time_in=timezone.make_aware(datetime.combine(target_day, time(8, 30)), tz),
            time_out=None,
            status="LATE",
        )

        # Teacher submits Manual Time Log for missing Departure (17:00)
        self.client.force_authenticate(user=self.teacher_user)
        submit_res = self.client.post(
            "/api/v1/campus/manual-time-logs/",
            {
                "attendance_date": str(target_day),
                "time_out": "17:00",
                "reason": "Phone battery died before Time Out after class dismissal.",
            },
            format="json",
        )
        self.assertEqual(submit_res.status_code, 201, submit_res.data)
        self.assertEqual(submit_res.data["status"], "PENDING")
        req_id = submit_res.data["id"]

        # Duplicate PENDING request on same date is blocked
        dup_res = self.client.post(
            "/api/v1/campus/manual-time-logs/",
            {
                "attendance_date": str(target_day),
                "time_out": "17:00",
                "reason": "Duplicate submission test.",
            },
            format="json",
        )
        self.assertEqual(dup_res.status_code, 409)

        # While PENDING: TeacherDailyAttendance, DTR, and My Attendance History MUST NOT reflect time_out yet!
        att = TeacherDailyAttendance.objects.get(teacher=self.teacher, attendance_date=target_day)
        self.assertIsNone(att.time_out)

        dtr_before = self.client.get(
            "/api/v1/reports/dtr/",
            {"month": target_day.month, "year": target_day.year},
        )
        self.assertEqual(dtr_before.status_code, 200, dtr_before.data)
        self.assertFalse(dtr_before.data["has_complete_totals"])
        self.assertEqual(dtr_before.data["total_undertime_hours"], "")
        self.assertEqual(dtr_before.data["total_undertime_minutes"], "")
        self.assertEqual(dtr_before.data["pending_manual_logs_count"], 1)

        # Regular teacher cannot approve their own manual time log (403)
        teacher_approve = self.client.post(
            f"/api/v1/campus/manual-time-logs/{req_id}/approve/",
            {"remarks": "Self approve attempt"},
            format="json",
        )
        self.assertEqual(teacher_approve.status_code, 403)

        # 2. Non-superuser DEPT_HEAD cannot self-approve their own manual time log (403)
        self.client.force_authenticate(user=dept_head_user)
        dh_own = self.client.post(
            "/api/v1/campus/manual-time-logs/",
            {
                "attendance_date": str(target_day),
                "time_in": "07:30",
                "time_out": "17:00",
                "reason": "System did not record my check-in during Wi-Fi outage.",
            },
            format="json",
        )
        self.assertEqual(dh_own.status_code, 201, dh_own.data)
        dh_self_approve = self.client.post(
            f"/api/v1/campus/manual-time-logs/{dh_own.data['id']}/approve/",
            {"remarks": "Trying to self-approve"},
            format="json",
        )
        self.assertEqual(dh_self_approve.status_code, 403)
        self.assertEqual(dh_self_approve.data["error_code"], "SELF_APPROVAL_FORBIDDEN")

        # Cancel pending own request succeeds (200)
        dh_cancel = self.client.delete(f"/api/v1/campus/manual-time-logs/{dh_own.data['id']}/")
        self.assertEqual(dh_cancel.status_code, 200)
        self.assertFalse(ManualTimeLogRequest.objects.filter(id=dh_own.data["id"]).exists())

        # 3. DEPT_HEAD approves the teacher's Manual Time Log -> immediately writes TeacherDailyAttendance & unlocks DTR totals!
        approve_res = self.client.post(
            f"/api/v1/campus/manual-time-logs/{req_id}/approve/",
            {"remarks": "Verified with teacher sign-out logbook."},
            format="json",
        )
        self.assertEqual(approve_res.status_code, 200, approve_res.data)
        self.assertEqual(approve_res.data["status"], "APPROVED")

        att.refresh_from_db()
        self.assertIsNotNone(att.time_out)
        self.assertEqual(timezone.localtime(att.time_out).strftime("%H:%M"), "17:00")

        # Non-owner leader cannot DELETE another teacher's manual time log (403); must approve/reject
        leader_delete_blocked = self.client.delete(f"/api/v1/campus/manual-time-logs/{req_id}/")
        self.assertEqual(leader_delete_blocked.status_code, 403)

        # Owner also cannot cancel an already-approved request (409)
        self.client.force_authenticate(user=self.teacher_user)
        cancel_approved = self.client.delete(f"/api/v1/campus/manual-time-logs/{req_id}/")
        self.assertEqual(cancel_approved.status_code, 409)
        dtr_after = self.client.get(
            "/api/v1/reports/dtr/",
            {"month": target_day.month, "year": target_day.year},
        )
        self.assertEqual(dtr_after.status_code, 200, dtr_after.data)
        self.assertTrue(dtr_after.data["has_complete_totals"])
        self.assertEqual(dtr_after.data["total_undertime_hours"], 1)
        self.assertEqual(dtr_after.data["total_undertime_minutes"], 0)
        self.assertEqual(dtr_after.data["pending_manual_logs_count"], 0)

        # My Attendance History also reflects the approved departure
        hist_res = self.client.get(
            "/api/v1/reports/my-attendance-history/",
            {"date_from": str(target_day), "date_to": str(target_day)},
        )
        self.assertEqual(hist_res.status_code, 200, hist_res.data)
        rows = hist_res.data.get("results") or hist_res.data.get("records") or hist_res.data
        matched = [r for r in rows if str(r.get("attendance_date") or r.get("date")) == str(target_day)]
        self.assertTrue(matched, hist_res.data)
        self.assertTrue(matched[0].get("time_out"))

        # 4. Rejected manual time log NEVER writes to TeacherDailyAttendance
        reject_day = prev_day if prev_day != target_day else (target_day - timedelta(days=1))
        rej_submit = self.client.post(
            "/api/v1/campus/manual-time-logs/",
            {
                "attendance_date": str(reject_day),
                "time_in": "07:30",
                "time_out": "17:00",
                "reason": "Request to be rejected by Department Head.",
            },
            format="json",
        )
        self.assertEqual(rej_submit.status_code, 201, rej_submit.data)
        self.client.force_authenticate(user=dept_head_user)
        rej_res = self.client.post(
            f"/api/v1/campus/manual-time-logs/{rej_submit.data['id']}/reject/",
            {"remarks": "Teacher was on approved leave on this date."},
            format="json",
        )
        self.assertEqual(rej_res.status_code, 200, rej_res.data)
        self.assertEqual(rej_res.data["status"], "REJECTED")
        self.assertFalse(
            TeacherDailyAttendance.objects.filter(
                teacher=self.teacher, attendance_date=reject_day
            ).exists()
        )

        # 5. Locked/approved monthly DTR blocks new manual time logs for that month (409)
        MonthlyTimeRecord.objects.create(
            teacher=self.teacher,
            month=target_day.month,
            year=target_day.year,
            is_dept_head_approved=True,
            approved_by=dept_head_user,
        )
        self.client.force_authenticate(user=self.teacher_user)
        locked_res = self.client.post(
            "/api/v1/campus/manual-time-logs/",
            {
                "attendance_date": str(reject_day),
                "time_in": "07:30",
                "time_out": "17:00",
                "reason": "Should be blocked because month DTR is locked.",
            },
            format="json",
        )
        self.assertEqual(locked_res.status_code, 409)
        self.assertEqual(locked_res.data["error_code"], "DTR_LOCKED")
        self.assertTrue(dept_head_profile.id)

    def test_campus_security_year_bounds_self_resolve_block_pass_number_and_ecdsa_replay(self):
        from cryptography.hazmat.primitives import hashes, serialization
        from cryptography.hazmat.primitives.asymmetric import ec
        from cryptography.hazmat.primitives.asymmetric.utils import decode_dss_signature
        from apps.campus.selectors import format_loafing_incident
        from common.device_crypto import (
            build_checkin_signing_message,
            compute_public_key_id,
            issue_checkin_challenge_nonce,
        )

        # 1. Out-of-range ?year=10000 on ManualTimeLogViewSet returns HTTP 400 (never 500 ValueError)
        self.client.force_authenticate(user=self.teacher_user)
        bad_year = self.client.get("/api/v1/campus/manual-time-logs/?year=10000")
        self.assertEqual(bad_year.status_code, 400)

        # 2. Non-superuser DEPT_HEAD cannot self-resolve/self-excuse their OWN campus alert (403)
        dh_user = User.objects.create_user(username="campus_self_res_dh", password="AttendSure2026!")
        UserProfile.objects.create(user=dh_user, role="DEPT_HEAD")
        dh_profile = TeacherProfile.objects.create(
            user=dh_user, employee_id="EMP-SELFRES-DH", can_handle_classes=False
        )
        own_inc = LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            teacher=dh_profile,
            status="OPEN",
            remarks="Outside campus",
        )
        self.client.force_authenticate(user=dh_user)
        self_res = self.client.post(
            f"/api/v1/campus/loafing-incidents/{own_inc.id}/resolve/",
            {"status": "EXCUSED", "remarks": "Excusing myself"},
            format="json",
        )
        self.assertEqual(self_res.status_code, 403)
        self.assertEqual(self_res.data["error_code"], "SELF_RESOLUTION_FORBIDDEN")

        # 3. format_loafing_incident includes pass_number for EXPIRED_EXIT_PASS
        ep = ExitPass.objects.create(
            pass_number="LP-EXPIRED-77",
            pass_scope="TEACHER",
            teacher=self.teacher,
            reason="Division meeting",
            destination="DepEd Division",
            issued_by=self.teacher_user,
            is_approved=True,
            valid_until=timezone.now() - timedelta(minutes=10),
        )
        ep_inc = LoafingIncident.objects.create(
            incident_type="EXPIRED_EXIT_PASS",
            teacher=self.teacher,
            exit_pass=ep,
            status="OPEN",
        )
        formatted = format_loafing_incident(ep_inc)
        self.assertEqual(formatted["pass_number"], "LP-EXPIRED-77")

        # 4. ECDSA P-256 signature malleability (DER vs raw 64-byte) cannot replay a check-in proof,
        # and an invalid signature does NOT prematurely consume a valid challenge nonce.
        self.client.force_authenticate(user=self.teacher_user)
        ec_priv = ec.generate_private_key(ec.SECP256R1())
        pub_spki_b64 = __import__("base64").b64encode(
            ec_priv.public_key().public_bytes(
                encoding=serialization.Encoding.DER,
                format=serialization.PublicFormat.SubjectPublicKeyInfo,
            )
        ).decode("ascii")
        ec_key_id = compute_public_key_id(
            ec_priv.public_key().public_bytes(
                encoding=serialization.Encoding.X962,
                format=serialization.PublicFormat.UncompressedPoint,
            )
        )
        nonce = issue_checkin_challenge_nonce(self.teacher.id)
        ts_ms = int(time_module.time() * 1000)
        msg = build_checkin_signing_message(
            user_id=self.teacher_user.id,
            device_id="ECDSA-PHONE-1",
            timestamp_ms=ts_ms,
            action="TIME_IN",
            nonce=nonce,
        )
        der_sig = ec_priv.sign(msg, ec.ECDSA(hashes.SHA256()))
        r_int, s_int = decode_dss_signature(der_sig)
        raw_64_sig = r_int.to_bytes(32, "big") + s_int.to_bytes(32, "big")

        # First try with bad signature -> 403, must NOT burn the challenge nonce
        bad_sig_res = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_IN",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10,
                "device_id": "ECDSA-PHONE-1",
                "biometric_verified_on_device": True,
                "biometric_key_id": ec_key_id,
                "biometric_public_key": pub_spki_b64,
                "biometric_key_algorithm": "ECDSA_P256",
                "biometric_signature": ("11" * 32) + ("22" * 32),
                "biometric_nonce": nonce,
                "biometric_timestamp_ms": ts_ms,
            },
            format="json",
        )
        self.assertEqual(bad_sig_res.status_code, 403)

        # Valid DER signature with the SAME unburned nonce now succeeds (201)
        ok_res = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_IN",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10,
                "device_id": "ECDSA-PHONE-1",
                "biometric_verified_on_device": True,
                "biometric_key_id": ec_key_id,
                "biometric_public_key": pub_spki_b64,
                "biometric_key_algorithm": "ECDSA_P256",
                "biometric_signature": der_sig.hex(),
                "biometric_nonce": nonce,
                "biometric_timestamp_ms": ts_ms,
            },
            format="json",
        )
        self.assertEqual(ok_res.status_code, 201, ok_res.data)

        # Replay using raw 64-byte IEEE P1363 encoding of the SAME signature (without nonce) is blocked
        ts_ms_no_nonce = int(time_module.time() * 1000) + 10
        nonce_ec_2 = issue_checkin_challenge_nonce(self.teacher.id)
        msg2 = build_checkin_signing_message(
            user_id=self.teacher_user.id,
            device_id="ECDSA-PHONE-1",
            timestamp_ms=ts_ms_no_nonce,
            action="TIME_OUT",
            nonce=nonce_ec_2,
        )
        der_sig2 = ec_priv.sign(msg2, ec.ECDSA(hashes.SHA256()))
        r2, s2 = decode_dss_signature(der_sig2)
        raw_64_sig2 = r2.to_bytes(32, "big") + s2.to_bytes(32, "big")
        out_first = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_OUT",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10,
                "device_id": "ECDSA-PHONE-1",
                "biometric_verified_on_device": True,
                "biometric_key_id": ec_key_id,
                "biometric_public_key": pub_spki_b64,
                "biometric_key_algorithm": "ECDSA_P256",
                "biometric_signature": der_sig2.hex(),
                "biometric_nonce": nonce_ec_2,
                "biometric_timestamp_ms": ts_ms_no_nonce,
            },
            format="json",
        )
        self.assertEqual(out_first.status_code, 201, out_first.data)

        out_replay = self.client.post(
            "/api/v1/campus/check-in/",
            {
                "action": "TIME_OUT",
                "latitude": 8.4858,
                "longitude": 124.6567,
                "accuracy_meters": 10,
                "device_id": "ECDSA-PHONE-1",
                "biometric_verified_on_device": True,
                "biometric_key_id": ec_key_id,
                "biometric_public_key": pub_spki_b64,
                "biometric_key_algorithm": "ECDSA_P256",
                "biometric_signature": raw_64_sig2.hex(),
                "biometric_nonce": nonce_ec_2,
                "biometric_timestamp_ms": ts_ms_no_nonce,
            },
            format="json",
        )
        self.assertEqual(out_replay.status_code, 400)
        self.assertEqual(out_replay.data["error_code"], "BIOMETRIC_PROOF_REPLAYED")


class GpsPrecisionAndHaversineTests(APITestCase):
    """Verifies exact Haversine distance precision, capped drift buffer, and anti-spoofing guards."""

    def test_haversine_geodesic_precision_and_invalid_coordinate_guards(self):
        from common.gps import calculate_distance_meters, classify_gps_precision, verify_campus_gps

        # Identical coordinates -> exact 0.0 m
        self.assertEqual(calculate_distance_meters(8.4858, 124.6567, 8.4858, 124.6567), 0.0)

        # 0.001 deg latitude = pi/180 * 0.001 * 6,371,000 m ~= 111.2 m (exact to 0.1 m)
        north_dist = calculate_distance_meters(8.4868, 124.6567, 8.4858, 124.6567)
        self.assertAlmostEqual(north_dist, 111.2, delta=0.2)

        # 0.001 deg longitude at lat 8.4858 deg N ~= 111.195 * cos(8.4858 deg) ~= 110.0 m
        east_dist = calculate_distance_meters(8.4858, 124.6577, 8.4858, 124.6567)
        self.assertAlmostEqual(east_dist, 110.0, delta=0.2)

        # Out-of-range coordinates return infinity
        self.assertEqual(calculate_distance_meters(95.0, 124.6567, 8.4858, 124.6567), float("inf"))
        self.assertEqual(calculate_distance_meters(8.4858, 185.0, 8.4858, 124.6567), float("inf"))

        # Precision tier labels
        self.assertEqual(classify_gps_precision(8.5), "HIGH")
        self.assertEqual(classify_gps_precision(25.0), "GOOD")
        self.assertEqual(classify_gps_precision(75.0), "FAIR")
        self.assertEqual(classify_gps_precision(180.0), "WEAK")
        self.assertEqual(classify_gps_precision(260.0), "POOR")
        self.assertEqual(classify_gps_precision(None), "UNKNOWN")

        # Indoor drift buffer cap: accuracy 120m caps strictly at 35m (150 + 35 = 185m, NOT 270m)
        # 0.00175 deg north ~= 194.6 m -> outside 185 m even with 120 m accuracy
        capped = verify_campus_gps(
            latitude=8.4858 + 0.00175,
            longitude=124.6567,
            campus_lat=8.4858,
            campus_lon=124.6567,
            radius_meters=150,
            accuracy_meters=120.0,
        )
        self.assertTrue(capped["is_valid"])
        self.assertEqual(capped["drift_buffer_meters"], 35.0)
        self.assertEqual(capped["effective_radius_meters"], 185.0)
        self.assertFalse(capped["is_inside"])

        # Just inside capped drift buffer (0.0016 deg north ~= 177.9 m <= 185.0 m)
        inside_with_buffer = verify_campus_gps(
            latitude=8.4858 + 0.0016,
            longitude=124.6567,
            campus_lat=8.4858,
            campus_lon=124.6567,
            radius_meters=150,
            accuracy_meters=40.0,
        )
        self.assertTrue(inside_with_buffer["is_valid"])
        self.assertEqual(inside_with_buffer["drift_buffer_meters"], 35.0)
        self.assertTrue(inside_with_buffer["is_inside"])

        # Weak accuracy (> 250 m), mock GPS, and Null Island (0, 0) are rejected
        weak = verify_campus_gps(
            latitude=8.4858,
            longitude=124.6567,
            campus_lat=8.4858,
            campus_lon=124.6567,
            radius_meters=150,
            accuracy_meters=255.0,
        )
        self.assertFalse(weak["is_valid"])
        self.assertEqual(weak["precision_tier"], "POOR")

        mocked = verify_campus_gps(
            latitude=8.4858,
            longitude=124.6567,
            campus_lat=8.4858,
            campus_lon=124.6567,
            radius_meters=150,
            accuracy_meters=5.0,
            is_mock_location=True,
        )
        self.assertFalse(mocked["is_valid"])

        null_island = verify_campus_gps(
            latitude=0.0,
            longitude=0.0,
            campus_lat=8.4858,
            campus_lon=124.6567,
            radius_meters=150,
            accuracy_meters=10.0,
        )
        self.assertFalse(null_island["is_valid"])





