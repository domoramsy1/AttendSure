# AttendSure Backend - Audit Regression Tests
# File: D:\AttendSure\backend\apps\accounts\test_audit_regressions.py

"""
AttendSure - Regression tests covering:
1. PUT /api/v1/school/settings/ and PUT /api/v1/campus/boundary/ CampusBoundary uniqueness safety
2. Strict 1-to-1 mobile phone binding at login, refresh token invalidation, and Reset Phone Lock
3. Cloudflare Tunnel & Local Network host/CORS/CSRF configuration (with zero Tailscale hosts)
4. PUT partial-field preservation, department filter, 409 delete guards, and date-range filters
"""

from datetime import date, time
from django.conf import settings
from django.contrib.auth import get_user_model
from django.core.cache import cache
from django.utils import timezone
from rest_framework.test import APITestCase

from apps.accounts.models import Department, PositionTitle, TeacherProfile, UserProfile
from apps.campus.models import CampusBoundary, LoafingIncident
from apps.school.models import ClassPeriod, GradeLevel, SchoolSettings, SchoolYear, Section, Subject
from apps.students.models import Student
from apps.students.services import sync_student_enrollment

User = get_user_model()


class AuditRegressionTests(APITestCase):
    def setUp(self):
        cache.clear()
        self.dept_math = Department.objects.create(code="MATH", name="Mathematics")
        self.dept_sci = Department.objects.create(code="SCI", name="Science")
        self.pos_teacher = PositionTitle.objects.create(title="Teacher I")
        self.pos_principal = PositionTitle.objects.create(title="School Principal")

        self.admin_user = User.objects.create_user(
            username="audit_admin",
            password="AuditPass2026!",
            first_name="System",
            last_name="Admin",
            email="audit.admin@school.edu.ph",
            is_staff=True,
            is_superuser=True,
        )
        UserProfile.objects.create(user=self.admin_user, role="ADMIN")
        self.admin_teacher = TeacherProfile.objects.create(
            user=self.admin_user,
            employee_id="EMP-AUD-001",
            department=self.dept_math,
            position=self.pos_teacher,
            contact_number="+639171110001",
            can_handle_classes=True,
        )

        self.principal_user = User.objects.create_user(
            username="audit_principal",
            password="AuditPass2026!",
            first_name="Elena",
            last_name="Principal",
            email="audit.principal@school.edu.ph",
        )
        UserProfile.objects.create(user=self.principal_user, role="PRINCIPAL")
        self.principal_teacher = TeacherProfile.objects.create(
            user=self.principal_user,
            employee_id="EMP-AUD-002",
            department=self.dept_sci,
            position=self.pos_principal,
            contact_number="+639171110002",
            can_handle_classes=False,
        )

        self.teacher_a_user = User.objects.create_user(
            username="audit_teacher_a",
            password="AuditPass2026!",
            first_name="Carlos",
            last_name="Diaz",
            email="carlos.diaz@school.edu.ph",
        )
        UserProfile.objects.create(user=self.teacher_a_user, role="TEACHER")
        self.teacher_a = TeacherProfile.objects.create(
            user=self.teacher_a_user,
            employee_id="EMP-AUD-003",
            department=self.dept_math,
            position=self.pos_teacher,
            contact_number="+639171110003",
            can_handle_classes=True,
        )

        self.teacher_b_user = User.objects.create_user(
            username="audit_teacher_b",
            password="AuditPass2026!",
            first_name="Grace",
            last_name="Reyes",
            email="grace.reyes@school.edu.ph",
        )
        UserProfile.objects.create(user=self.teacher_b_user, role="TEACHER")
        self.teacher_b = TeacherProfile.objects.create(
            user=self.teacher_b_user,
            employee_id="EMP-AUD-004",
            department=self.dept_sci,
            position=self.pos_teacher,
            contact_number="+639171110004",
            can_handle_classes=True,
        )

    def test_school_settings_put_handles_duplicate_campus_boundary_name(self):
        old_boundary = CampusBoundary.objects.create(
            campus_name="Old Campus",
            center_latitude=8.48,
            center_longitude=124.65,
            radius_meters=120,
            is_active=True,
        )
        existing_target_boundary = CampusBoundary.objects.create(
            campus_name="Cagayan National High School",
            center_latitude=8.49,
            center_longitude=124.66,
            radius_meters=200,
            is_active=False,
        )
        school = SchoolSettings.objects.create(
            school_id="304118",
            school_name="Old Campus",
            campus_boundary=old_boundary,
        )

        self.client.force_authenticate(user=self.admin_user)
        payload = {
            "school_id": "304118",
            "school_name": "Cagayan National High School",
            "latitude": 8.4858,
            "longitude": 124.6567,
            "geofence_radius_meters": 180,
        }
        res = self.client.put("/api/v1/school/settings/", payload, format="json")
        self.assertEqual(res.status_code, 200, res.data)
        school.refresh_from_db()
        self.assertEqual(school.campus_boundary_id, existing_target_boundary.id)
        existing_target_boundary.refresh_from_db()
        self.assertTrue(existing_target_boundary.is_active)
        self.assertEqual(existing_target_boundary.radius_meters, 180)
        old_boundary.refresh_from_db()
        self.assertFalse(old_boundary.is_active)

        # Repeating PUT with the same school_name must also return 200 cleanly
        res_again = self.client.put("/api/v1/school/settings/", payload, format="json")
        self.assertEqual(res_again.status_code, 200, res_again.data)

    def test_campus_boundary_put_reuses_name_and_preserves_omitted_fields(self):
        CampusBoundary.objects.create(
            campus_name="North Wing Campus",
            center_latitude=8.48,
            center_longitude=124.65,
            radius_meters=140,
            is_active=True,
        )
        CampusBoundary.objects.create(
            campus_name="South Wing Campus",
            center_latitude=8.47,
            center_longitude=124.64,
            radius_meters=160,
            is_active=False,
        )

        self.client.force_authenticate(user=self.admin_user)

        # Partial update without campus_name must keep the existing active campus name
        res_partial = self.client.put(
            "/api/v1/campus/boundary/",
            {"latitude": 8.485, "longitude": 124.655, "radius_meters": 220},
            format="json",
        )
        self.assertEqual(res_partial.status_code, 200, res_partial.data)
        self.assertEqual(res_partial.data["campus_name"], "North Wing Campus")
        self.assertEqual(res_partial.data["radius_meters"], 220)

        # Renaming to an existing inactive boundary name must reuse it safely (no 500 IntegrityError)
        res_rename = self.client.put(
            "/api/v1/campus/boundary/",
            {
                "campus_name": "South Wing Campus",
                "latitude": 8.471,
                "longitude": 124.641,
                "radius_meters": 250,
            },
            format="json",
        )
        self.assertEqual(res_rename.status_code, 200, res_rename.data)
        self.assertEqual(res_rename.data["campus_name"], "South Wing Campus")
        self.assertEqual(CampusBoundary.objects.filter(is_active=True).count(), 1)

    def test_strict_one_device_per_account_mobile_login_and_reset(self):
        login_url = "/api/v1/accounts/login/"
        refresh_url = "/api/v1/accounts/token/refresh/"

        # 1. Laptop web login (no device_id) works without binding a phone
        web_res = self.client.post(
            login_url,
            {"username": "audit_teacher_a", "password": "AuditPass2026!"},
            format="json",
        )
        self.assertEqual(web_res.status_code, 200, web_res.data)
        self.teacher_a.refresh_from_db()
        self.assertIsNone(self.teacher_a.bound_device_id)

        # 2. Mobile platform login without device_id is rejected
        missing_dev_res = self.client.post(
            login_url,
            {
                "username": "audit_teacher_a",
                "password": "AuditPass2026!",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(missing_dev_res.status_code, 400)
        self.assertEqual(missing_dev_res.data.get("error_code"), "DEVICE_ID_REQUIRED")

        # 3. First mobile login on Phone A binds Phone A to Teacher A
        phone_a_res_1 = self.client.post(
            login_url,
            {
                "username": "audit_teacher_a",
                "password": "AuditPass2026!",
                "device_id": "PHONE-A-UUID-001",
                "device_model": "Samsung Galaxy A54",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(phone_a_res_1.status_code, 200, phone_a_res_1.data)
        refresh_1 = phone_a_res_1.data["refresh"]
        self.teacher_a.refresh_from_db()
        self.assertEqual(self.teacher_a.bound_device_id, "PHONE-A-UUID-001")

        # 4. Second mobile login on the same Phone A succeeds and invalidates prior refresh token
        phone_a_res_2 = self.client.post(
            login_url,
            {
                "username": "audit_teacher_a",
                "password": "AuditPass2026!",
                "device_id": "PHONE-A-UUID-001",
                "device_model": "Samsung Galaxy A54",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(phone_a_res_2.status_code, 200, phone_a_res_2.data)
        refresh_2 = phone_a_res_2.data["refresh"]
        old_refresh_res = self.client.post(refresh_url, {"refresh": refresh_1}, format="json")
        self.assertEqual(old_refresh_res.status_code, 401)

        # 5. Teacher A trying to sign in on Phone B is blocked
        phone_b_res = self.client.post(
            login_url,
            {
                "username": "audit_teacher_a",
                "password": "AuditPass2026!",
                "device_id": "PHONE-B-UUID-002",
                "device_model": "Xiaomi Redmi Note",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(phone_b_res.status_code, 403)
        self.assertEqual(phone_b_res.data.get("error_code"), "DEVICE_MISMATCH")

        # 6. Teacher B trying to sign in on Phone A (already bound to Teacher A) is blocked
        shared_phone_res = self.client.post(
            login_url,
            {
                "username": "audit_teacher_b",
                "password": "AuditPass2026!",
                "device_id": "PHONE-A-UUID-001",
                "device_model": "Samsung Galaxy A54",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(shared_phone_res.status_code, 403)
        self.assertEqual(shared_phone_res.data.get("error_code"), "DEVICE_ALREADY_BOUND")

        # 7. Laptop web portal login still works while Phone A is bound
        web_again = self.client.post(
            login_url,
            {"username": "audit_teacher_a", "password": "AuditPass2026!"},
            format="json",
        )
        self.assertEqual(web_again.status_code, 200)

        # 8. Admin Reset Phone Lock clears binding and blacklists Phone A's active refresh token
        self.client.force_authenticate(user=self.admin_user)
        reset_res = self.client.post(f"/api/v1/accounts/teachers/{self.teacher_a.id}/reset-device/")
        self.assertEqual(reset_res.status_code, 200)
        self.teacher_a.refresh_from_db()
        self.assertIsNone(self.teacher_a.bound_device_id)

        self.client.force_authenticate(user=None)
        revoked_res = self.client.post(refresh_url, {"refresh": refresh_2}, format="json")
        self.assertEqual(revoked_res.status_code, 401)

        # 9. Teacher A can now sign in and bind Phone B
        rebind_res = self.client.post(
            login_url,
            {
                "username": "audit_teacher_a",
                "password": "AuditPass2026!",
                "device_id": "PHONE-B-UUID-002",
                "device_model": "Xiaomi Redmi Note",
                "client_platform": "android",
            },
            format="json",
        )
        self.assertEqual(rebind_res.status_code, 200, rebind_res.data)
        self.teacher_a.refresh_from_db()
        self.assertEqual(self.teacher_a.bound_device_id, "PHONE-B-UUID-002")

    def test_cloudflare_domain_and_localhost_settings_ready(self):
        self.assertIn("attendsure.app", settings.ALLOWED_HOSTS)
        self.assertIn("www.attendsure.app", settings.ALLOWED_HOSTS)
        self.assertIn("macasandig.attendsure.com.ph", settings.ALLOWED_HOSTS)
        self.assertIn("127.0.0.1", settings.ALLOWED_HOSTS)
        self.assertIn("localhost", settings.ALLOWED_HOSTS)
        self.assertIn(".local", settings.ALLOWED_HOSTS)
        self.assertIn("https://attendsure.app", settings.CORS_ALLOWED_ORIGINS)
        self.assertIn("https://www.attendsure.app", settings.CORS_ALLOWED_ORIGINS)
        self.assertIn("https://attendsure.app", settings.CSRF_TRUSTED_ORIGINS)
        self.assertIn("https://www.attendsure.app", settings.CSRF_TRUSTED_ORIGINS)
        self.assertIn("https://macasandig.attendsure.com.ph", settings.CORS_ALLOWED_ORIGINS)
        self.assertIn("https://macasandig.attendsure.com.ph", settings.CSRF_TRUSTED_ORIGINS)
        self.assertEqual(settings.SECURE_PROXY_SSL_HEADER, ("HTTP_X_FORWARDED_PROTO", "https"))
        self.assertTrue(settings.USE_X_FORWARDED_HOST)
        self.assertIn("app://attendsure", settings.CORS_ALLOWED_ORIGINS)
        self.assertIn("app://attendsure", settings.CSRF_TRUSTED_ORIGINS)
        self.assertIn("x-device-id", settings.CORS_ALLOW_HEADERS)
        self.assertIn("x-client-platform", settings.CORS_ALLOW_HEADERS)
        # Ensure legacy Tailscale hosts are completely removed
        for host in settings.ALLOWED_HOSTS:
            self.assertNotIn("ts.net", host.lower())
        for origin in settings.CORS_ALLOWED_ORIGINS:
            self.assertNotIn("ts.net", origin.lower())
        for origin in settings.CSRF_TRUSTED_ORIGINS:
            self.assertNotIn("ts.net", origin.lower())

    def test_attendsure_app_https_proxy_signed_media_urls(self):
        from django.test import RequestFactory
        from common.media import build_media_url

        rf = RequestFactory()
        proxied_req = rf.get(
            "/api/v1/students/",
            HTTP_HOST="attendsure.app",
            HTTP_X_FORWARDED_PROTO="https",
        )
        signed = build_media_url("/media/students/test_photo.jpg", request=proxied_req)
        self.assertIsNotNone(signed)
        self.assertTrue(signed.startswith("https://attendsure.app/media/students/test_photo.jpg?sig="))

        # Defense-in-depth for HSTS-preloaded .app domain even without forwarded proto header
        plain_req = rf.get("/api/v1/students/", HTTP_HOST="www.attendsure.app")
        upgraded = build_media_url("/media/students/test_photo.jpg", request=plain_req)
        self.assertIsNotNone(upgraded)
        self.assertTrue(upgraded.startswith("https://www.attendsure.app/media/students/test_photo.jpg?sig="))

    def test_cloudflare_tunnel_and_local_lan_settings_ready(self):
        import re

        self.assertIn(".trycloudflare.com", settings.ALLOWED_HOSTS)
        self.assertIn(".attendsure.app", settings.ALLOWED_HOSTS)
        self.assertIn(".attendsure.com.ph", settings.ALLOWED_HOSTS)
        self.assertNotIn("*", settings.ALLOWED_HOSTS)
        self.assertIn("https://*.trycloudflare.com", settings.CSRF_TRUSTED_ORIGINS)
        self.assertIn("https://*.attendsure.app", settings.CSRF_TRUSTED_ORIGINS)
        self.assertIn("https://*.attendsure.com.ph", settings.CSRF_TRUSTED_ORIGINS)
        self.assertTrue(getattr(settings, "ALLOW_LOCAL_LAN_ACCESS", False))
        self.assertFalse(getattr(settings, "TRUST_CLOUDFLARE_HEADERS", False))

        regexes = getattr(settings, "CORS_ALLOWED_ORIGIN_REGEXES", [])
        self.assertTrue(
            any(re.match(pattern, "https://attendsure.app") for pattern in regexes),
            f"Expected attendsure.app CORS regex match in {regexes}",
        )
        self.assertTrue(
            any(re.match(pattern, "https://www.attendsure.app") for pattern in regexes),
            f"Expected www.attendsure.app CORS regex match in {regexes}",
        )
        self.assertTrue(
            any(re.match(pattern, "https://macasandig-demo.trycloudflare.com") for pattern in regexes),
            f"Expected Cloudflare Quick Tunnel CORS regex match in {regexes}",
        )
        self.assertTrue(
            any(re.match(pattern, "https://macasandig.attendsure.com.ph") for pattern in regexes),
            f"Expected school HTTPS domain CORS regex match in {regexes}",
        )
        self.assertTrue(
            any(re.match(pattern, "http://192.168.100.9:5173") for pattern in regexes),
            f"Expected private LAN CORS regex match in {regexes}",
        )
        self.assertTrue(
            any(re.match(pattern, "http://school-server.local:5173") for pattern in regexes),
            f"Expected macOS/Linux mDNS .local CORS regex match in {regexes}",
        )

    def test_put_preserves_role_and_address_and_filters_and_delete_guards(self):
        self.client.force_authenticate(user=self.admin_user)

        # PUT teacher without role/department/position must NOT demote Principal or wipe fields
        put_teacher = self.client.put(
            f"/api/v1/accounts/teachers/{self.principal_teacher.id}/",
            {
                "employee_id": "EMP-AUD-002",
                "first_name": "Elena",
                "last_name": "Principal",
            },
            format="json",
        )
        self.assertEqual(put_teacher.status_code, 200, put_teacher.data)
        self.principal_user.profile.refresh_from_db()
        self.principal_teacher.refresh_from_db()
        self.assertEqual(self.principal_user.profile.role, "PRINCIPAL")
        self.assertEqual(self.principal_teacher.department_id, self.dept_sci.id)
        self.assertEqual(self.principal_teacher.position_id, self.pos_principal.id)

        # GET teachers with department filter works cleanly
        math_res = self.client.get("/api/v1/accounts/teachers/", {"department": "Mathematics"})
        self.assertEqual(math_res.status_code, 200)
        rows = math_res.data["results"] if isinstance(math_res.data, dict) else math_res.data
        self.assertTrue(all(r["department"] == "Mathematics" for r in rows))
        self.assertGreaterEqual(len(rows), 1)

        # Setup academic hierarchy + student to test PUT address preservation & 409 delete guards
        sy = SchoolYear.objects.create(
            name="2026-2027",
            start_date=date(2026, 6, 1),
            end_date=date(2027, 3, 31),
            is_active=True,
        )
        grade = GradeLevel.objects.create(level_number=7, code="G7", name="Grade 7")
        subject = Subject.objects.create(code="MATH7", title="Mathematics 7", grade_level=grade)
        section = Section.objects.create(
            school_year=sy,
            grade_level=grade,
            name="Rizal",
            adviser=self.teacher_a,
            room_name="Room 101",
            is_active=True,
        )
        ClassPeriod.objects.create(
            section=section,
            subject=subject,
            teacher=self.teacher_a,
            day_of_week="ALL_WEEKDAYS",
            start_time=time(8, 0),
            end_time=time(9, 0),
            is_active=True,
        )
        create_student = self.client.post(
            "/api/v1/students/",
            {
                "lrn": "128936111222",
                "first_name": "Juan",
                "last_name": "Dela Cruz",
                "gender": "Male",
                "birth_date": "2013-05-10",
                "barangay": "Carmen",
                "municipality_city": "Cagayan de Oro",
                "province": "Misamis Oriental",
                "guardian_contact": "09171234567",
                "section_id": section.id,
                "enrollment_status": "ENROLLED",
            },
            format="json",
        )
        self.assertEqual(create_student.status_code, 201, create_student.data)
        student = Student.objects.get(pk=create_student.data["id"])

        # PUT student without address fields must preserve barangay/city/province
        put_student = self.client.put(
            f"/api/v1/students/{student.id}/",
            {
                "lrn": "128936111222",
                "first_name": "Juan",
                "last_name": "Dela Cruz",
                "gender": "Male",
            },
            format="json",
        )
        self.assertEqual(put_student.status_code, 200, put_student.data)
        student.refresh_from_db()
        self.assertEqual(student.barangay, "Carmen")
        self.assertEqual(student.municipality_city, "Cagayan de Oro")
        self.assertEqual(student.province, "Misamis Oriental")

        # 409 delete guards on linked academic records
        self.assertEqual(self.client.delete(f"/api/v1/school/years/{sy.id}/").status_code, 409)
        self.assertEqual(self.client.delete(f"/api/v1/school/grade-levels/{grade.id}/").status_code, 409)
        self.assertEqual(self.client.delete(f"/api/v1/school/subjects/{subject.id}/").status_code, 409)
        self.assertEqual(self.client.delete(f"/api/v1/school/sections/{section.id}/").status_code, 409)

        # Date-range filtering on loafing incidents works cleanly
        today = timezone.localdate()
        LoafingIncident.objects.create(
            incident_type="TEACHER_OUTSIDE_GEOFENCE",
            teacher=self.teacher_a,
            status="OPEN",
            remarks="Outside campus test",
        )
        inc_res = self.client.get(
            "/api/v1/campus/loafing-incidents/",
            {"date_from": str(today), "date_to": str(today)},
        )
        self.assertEqual(inc_res.status_code, 200)
        self.assertGreaterEqual(inc_res.data["count"], 1)

    def test_mobile_login_select_for_update_avoids_outer_joins(self):
        """
        PostgreSQL raises FeatureNotSupported if SELECT ... FOR UPDATE runs on a
        query with LEFT OUTER JOIN (for example from select_related on nullable FKs).
        Verify mobile sign-in never combines select_for_update with an outer join.
        """
        from unittest.mock import patch
        from django.db.models.sql.compiler import SQLCompiler

        original_as_sql = SQLCompiler.as_sql
        locked_sql_statements: list[str] = []

        def tracking_as_sql(compiler, *args, **kwargs):
            sql, params = original_as_sql(compiler, *args, **kwargs)
            if getattr(compiler.query, "select_for_update", False):
                locked_sql_statements.append(sql)
            return sql, params

        with patch.object(SQLCompiler, "as_sql", tracking_as_sql):
            res = self.client.post(
                "/api/v1/accounts/login/",
                {
                    "username": "audit_teacher_a",
                    "password": "AuditPass2026!",
                    "device_id": "PHONE-PG-SAFE-001",
                    "device_model": "Pixel 8",
                    "client_platform": "android",
                },
                format="json",
            )

        self.assertEqual(res.status_code, 200, res.data)
        self.assertTrue(locked_sql_statements, "Expected row-locking queries during mobile login.")
        for sql in locked_sql_statements:
            self.assertNotIn(
                "LEFT OUTER JOIN",
                sql.upper(),
                f"select_for_update query contains LEFT OUTER JOIN (breaks PostgreSQL): {sql}",
            )

    def test_mobile_login_access_token_persists_full_ttl_and_revokes_immediately_on_reset(self):
        """
        Regression test for the 15-second mobile auto-logout bug:
        Mobile login revokes prior tokens and mints a fresh access token in the same second.
        The fresh JTI allowlist must use the full access-token revocation TTL (not 15s),
        while a later device reset must still revoke the active access token immediately.
        """
        from unittest.mock import patch
        from django.core.cache import cache
        from rest_framework_simplejwt.tokens import AccessToken
        from common.auth import (
            ALLOWED_FRESH_JTI_PREFIX,
            _access_token_revocation_ttl,
            revoke_user_access_tokens,
        )

        recorded_jti_timeouts: list[int] = []
        original_cache_set = cache.set

        def tracking_cache_set(key, value, timeout=None, *args, **kwargs):
            if isinstance(key, str) and key.startswith(ALLOWED_FRESH_JTI_PREFIX):
                recorded_jti_timeouts.append(int(timeout or 0))
            return original_cache_set(key, value, timeout=timeout, *args, **kwargs)

        with patch.object(cache, "set", side_effect=tracking_cache_set):
            login_res = self.client.post(
                "/api/v1/accounts/login/",
                {
                    "username": "audit_teacher_a",
                    "password": "AuditPass2026!",
                    "device_id": "PHONE-PERSIST-001",
                    "device_model": "Samsung SM-A035F",
                    "client_platform": "android",
                },
                format="json",
            )

        self.assertEqual(login_res.status_code, 200, login_res.data)
        access_token = login_res.data["access"]
        refresh_token = login_res.data["refresh"]
        self.assertTrue(access_token)
        self.assertTrue(refresh_token)

        min_expected_ttl = _access_token_revocation_ttl()
        self.assertTrue(recorded_jti_timeouts, "Expected fresh JTI allowlist entry on mobile login.")
        self.assertGreaterEqual(
            recorded_jti_timeouts[-1],
            min_expected_ttl,
            f"Fresh JTI allowlist TTL ({recorded_jti_timeouts[-1]}s) must cover full access token lifetime ({min_expected_ttl}s).",
        )

        # Fresh mobile access token works against authenticated endpoints
        me_res = self.client.get(
            "/api/v1/accounts/me/",
            HTTP_AUTHORIZATION=f"Bearer {access_token}",
        )
        self.assertEqual(me_res.status_code, 200, me_res.data)

        # Refresh token issued at mobile login exchanges cleanly for a new access token
        ref_res = self.client.post(
            "/api/v1/accounts/token/refresh/",
            {"refresh": refresh_token},
            format="json",
        )
        self.assertEqual(ref_res.status_code, 200, ref_res.data)
        refreshed_access = ref_res.data["access"]
        self.assertTrue(AccessToken(refreshed_access).get("jti"))

        # Subsequent revocation (e.g., Admin Reset Phone Lock) immediately rejects both tokens
        revoke_user_access_tokens(self.teacher_a.user_id)
        revoked_me = self.client.get(
            "/api/v1/accounts/me/",
            HTTP_AUTHORIZATION=f"Bearer {access_token}",
        )
        self.assertEqual(revoked_me.status_code, 401)
        revoked_refreshed_me = self.client.get(
            "/api/v1/accounts/me/",
            HTTP_AUTHORIZATION=f"Bearer {refreshed_access}",
        )
        self.assertEqual(revoked_refreshed_me.status_code, 401)
