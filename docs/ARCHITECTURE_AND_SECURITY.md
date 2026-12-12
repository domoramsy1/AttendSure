# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Architecture, 3NF Data Model & Security Guide

**Document Version:** 1.0.0  
**Last Updated:** December 12, 2026  
**Verified Stack:** Django 6.1.1 + DRF 3.18.1 · React 19.3 + Vite 8.3 + Electron 45.5 (Windows / macOS / Linux) · Expo SDK 58 + React Native 0.88.1 (Android / iOS / Mobile Web) · TypeScript 6.0 · PostgreSQL 16 · Redis 7 · Celery

This guide explains, in clear everyday English, how **AttendSure: Geofencing System for Attendance and Loafing Monitoring (v3)** is built under the hood: its pure-software 3-app architecture, clean database design (**29 custom tables in Third Normal Form / 3NF**), 5-role staff access model, fast cached report engine, anti-cheating defenses, dual-mode **Local School Wi-Fi + Remote Cloudflare Tunnel** access, unified brand design system, and Philippine Data Privacy Act (`RA 10173`) controls.

> **Plain-English Summary (In 30 Seconds):**  
> 1. **Three Apps, One Live Server:** Teachers and school leaders use the **Web Portal**, **Windows Desktop App**, or **Mobile App**, all talking to one central **Django + PostgreSQL** server through `/api/v1/`.  
> 2. **Works Locally & Remotely:** Inside school, devices connect directly over campus Wi-Fi (even without internet). Outside school, staff connect securely over `https://` through **Cloudflare Tunnel** without opening router ports.  
> 3. **Privacy & Honesty Built In:** Student QR cards carry signed school codes (no home addresses inside the QR), teacher Time In/Out uses the teacher's own phone lock + campus GPS (zero face photos saved on the server), and school leaders cannot self-approve their own DTRs, locator slips, or alerts.

> **Complete Documentation Suite (`docs/`):**  
> [System Diagrams for Manuscript](SYSTEM_DIAGRAMS_MANUSCRIPT.md) · [User Manual](USER_MANUAL.md) · [System Calculations & Formulas](SYSTEM_CALCULATIONS_AND_FORMULAS.md) · [Terms of Service](TERMS_OF_SERVICE.md) · [Privacy Policy](PRIVACY_POLICY.md) · [Acceptable Use Policy](ACCEPTABLE_USE_POLICY.md) · [Data Privacy & Compliance Guide](DATA_PRIVACY_AND_COMPLIANCE_GUIDE.md) · [School Rollout & Presentation Pack](COMPETITION_PITCH_PACK.md) · [Capstone Defense Guide](CAPSTONE_DEFENSE_GUIDE.md) · [Elite Defense Prep](ELITE_DEFENSE_PREP.md)

---

## 1. High-Level System Architecture (100% Native Non-Docker Hosting)

```mermaid
flowchart LR
    subgraph Clients["Pure-Software School Clients"]
        Web["React 19 + Vite 8 Web Portal & Electron Desktop App\n(Webcam QR Scanner, Class Lists, DepEd Forms, Manual Time Logs, SARDO & Roll-Call)"]
        Mobile["Expo (SDK 58) React Native App\n(Phone Camera QR, On-Device Lock + Ed25519 + Multi-Sample GPS, Auto Wi-Fi/Remote Failover)"]
    end

    subgraph Access["Dual-Mode Network Access"]
        CF["Cloudflare Tunnel (Native cloudflared)\nRemote HTTPS Without Router Port Forwarding"]
        LAN["School Wi-Fi / Local PC\n(Works Even Without Internet)"]
    end

    subgraph WebEdge["Native Web & Reverse Proxy Tier"]
        Proxy["Vite Proxy / Native Nginx (:80)\n(Serves Web Portal + Trusted Proxy Headers + /api/v1/ & /media/)"]
    end

    subgraph Core["Native Python venv Application Tier (No Docker)"]
        API["Django 6.1.1 + DRF 3.18.1 (:8000)\n(Uvicorn / Waitress / run_server.py)"]
        Tasks["Scheduled Audits (Celery Beat / Native Scheduler)\n(15-Min Cutting/Signal-Lost/Expired-Pass Audits + 2:30 AM Token Cleanup)"]
    end

    subgraph Data["Native Data & Cache Layer"]
        PG[("PostgreSQL 16 Native Service\n(29 Strict 3NF Models + AuditLog)")]
        Cache[("Local Cache / Optional Redis 7\n(Report Cache, Token Revocation & Rate Limits)")]
    end

    Web -->|Remote HTTPS| CF
    Mobile -->|Remote HTTPS| CF
    Web -->|Campus Wi-Fi| LAN
    Mobile -->|Campus Wi-Fi| LAN
    CF --> Proxy
    LAN --> Proxy
    Proxy --> API
    API --> PG
    API --> Cache
    Cache --> Tasks
    Tasks --> PG
```

### Backend Modular Layout (6 Apps + 18 Shared Helpers)

| Module | Path | Responsibility |
|---|---|---|
| **Accounts** | `backend/apps/accounts/` | Staff login/logout, JWT-only authentication (SimpleJWT short-lived access + rotating/blacklisted refresh tokens + immediate per-user access-token revocation), shared-Wi-Fi-safe `(IP, username)` login throttling + 5-strike account lockout, `Department`, `PositionTitle`, `TeacherProfile`, `UserProfile`, `AuditLog`, **Notifications Bell Inbox** (`UserNotificationReadState`, 7 role-scoped categories), and environment-gated demo preview login. |
| **School** | `backend/apps/school/` | `SchoolYear`, `AdministrativeDivision`, `SchoolSettings`, `SchoolHoliday`, `Building`, `Room`, `GradeLevel`, `Subject`, `Section`, `ClassPeriod`, shared weekday schedule helpers (`expand_schedule_days`, `period_runs_on_weekday`), room/section/teacher overlap conflict locking, and `seed_competition_demo`. |
| **Students** | `backend/apps/students/` | `AddressLocation`, `Student`, `Enrollment`, `StudentSubjectRecord`, student directory filtering, hardened CSV bulk import (up to 2,000 rows), and signed QR ID card generation. |
| **Attendance** | `backend/apps/attendance/` | Built-in camera QR scanning (`POST /api/v1/attendance/scan/`), fast batch offline queue sync (`POST /api/v1/attendance/offline-sync/`), manual class list edits, weekday-filtered adviser matrix, 15-minute grace cutting-class detector, and student/teacher exit passes with hardcopy proof attachments. |
| **Campus** | `backend/apps/campus/` | `CampusBoundary`, single-use challenge check-in (`GET /api/v1/campus/check-in/challenge/`, `POST /api/v1/campus/check-in/`), live 2.5-minute (150s) battery-saving GPS pings (`POST /api/v1/campus/ping/` and chronological offline batch `POST /api/v1/campus/pings/offline-sync/`), **GPS Jump Guard**, `TEACHER_SIGNAL_LOST` phone-health monitoring, versioned-cached **Location History** (`get_campus_audit_history`), `LoafingIncident` alerts & peer-reviewed resolution, `MonthlyTimeRecord` (DTR), `ManualTimeLogRequest` approval workflow, Celery Beat tasks (`run_scheduled_loafing_audit` & `flush_expired_jwt_tokens`), and 1-Click Emergency Roll-Call (`GET /api/v1/campus/roll-call/`). |
| **Reports** | `backend/apps/reports/` | Dashboard metrics, faithful statutory DepEd **SF1** (19 columns), **SF2** (daily grid + 10-row monthly summary), **SF4** (39 movement columns), pure **CSC Form 48 (DTR)** submission & approval, **Student Academic Records & Load Slips**, **Student & Personal Attendance Histories**, **30-Day SARDO Risk**, **Loafing Alerts**, **School Operations & Impact Summary**, and privacy-masked **DepEd Division Data Export** (30 / 60 / 90 days) — all standardized across **5 canonical download formats ONLY (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) plus Print** with consistent offline-safe DMOS 3-logo embedding on all non-CSC DepEd/school documents and high-speed versioned export caching (`backend/apps/reports/exports/cache_helper.py`, `pdf_base.py`, `office_exports.py`, `academic_pdfs.py`, `risk_and_incident_pdfs.py`, `tabular_exports.py`). |
| **Common** | `backend/common/` | **18 shared modules:** `audit.py`, `auth.py` (`RevocationAwareJWTAuthentication`, `TrustedAnonRateThrottle`), `cache_utils.py`, `device_crypto.py`, `exceptions.py`, `fields.py`, `gps.py`, `media.py`, `media_cleanup.py`, `pagination.py`, `permissions.py`, `phone.py`, `qr_signer.py`, `request_logger.py`, `security.py`, `sorting.py`, `time_utils.py`, and `validators.py`. |

---

## 2. Strict 3NF Database Design (29 Custom Models)

Every model avoids duplicate text columns and stale derived fields, verified automatically by `Strict3NFDatabaseIntegrityTests` in `backend/apps/accounts/tests.py`:

| Table / Model | 3NF Rule Enforced | Dynamic / Derived Values |
|---|---|---|
| `TeacherProfile` (`teacher_profiles`) | Stores only teacher-specific fields (`employee_id`, `middle_name`, `suffix`, `contact_number`, `can_handle_classes`, `bound_device_id`, `biometric_key_id`, `biometric_public_key`, `biometric_key_algorithm`) plus normalized FKs to `auth.User`, `Department`, and `PositionTitle`. Never duplicates `first_name`, `last_name`, `email`, or `is_active`, and stores zero private keys, raw face photos, or biometric templates. | `first_name`, `last_name`, `email`, `full_name`, `is_active`, `department_name`, `position_title` read from joined rows. |
| `UserProfile` (`user_profiles`) | Stores `role`, onboarding/tour completion flags (`is_profile_completed`, `has_seen_onboarding_tour`), `failed_login_attempts`, and `locked_until` linked 1-to-1 to `auth.User`. | `is_locked()`, profile completion gate. |
| `UserNotificationReadState` (`user_notification_read_states`) | Stores per-user, per-category/item seen timestamps (`last_seen_at`, `seen_item_keys`) for the cross-device Notifications Bell Inbox. | Unread badge counts computed dynamically from live open items vs. seen state. |
| `AddressLocation` (`address_locations`) | Normalized lookup table with `UniqueConstraint(barangay, municipality_city, province)` shared across students. | Referenced by `Student.location`. |
| `Student` (`students`) | Stores learner identity (`lrn`, name, `gender`, `birth_date`, `qr_token`), `AddressLocation` FK, and plain-text guardian details for DepEd SF1. Never stores `section` or `grade_level` directly. | `full_name`, `barangay`, `municipality_city`, `province`. |
| `Enrollment` (`enrollments`) | Links `Student` and `Section` with `UniqueConstraint(student, section)` plus `status` (`ENROLLED`, `TRANSFERRED_IN`, etc.) and `promotion_status`. Never duplicates `school_year` or `grade_level`. | `school_year` and `grade_level` derived from `section`. |
| `StudentSubjectRecord` (`student_subject_records`) | Links `Enrollment` and `Subject` (`term_semester`, academic grades/status) for official DepEd Class Load Slips & SF10 Academic Records. | Subject code, title, units, and school year joined from `Subject` & `Enrollment`. |
| `ClassPeriod` (`class_periods`) | Links `Section`, `Subject`, and `TeacherProfile` with atomic `day_of_week` (`ALL_WEEKDAYS`, `MWF`, `TTH`, `"1"`–`"7"`), `start_time`, `end_time`, and SHS `term_semester`. Never duplicates `school_year` or `grade_level`. | `expand_schedule_days()` and `period_runs_on_weekday()` compute active ISO weekdays (`1`–`7`). |
| `DailyAttendance` (`daily_attendance`) | Links `Enrollment` + `attendance_date` uniquely (`uq_daily_att_enrollment_date`). Zero redundant student, section, or school year columns. | Student, section, and school year resolved through `enrollment`. |
| `ClassAttendance` (`class_attendance`) | Links `Enrollment` + `ClassPeriod` + `attendance_date` uniquely (`uq_class_att_enrollment_period_date`), plus `synced_at` and unique `client_scan_uuid` to prevent duplicate offline sync entries. | Student, section, and subject resolved through `enrollment` and `class_period`. |
| `TeacherLocationPing` (`teacher_location_pings`) | Stores raw `latitude`, `longitude`, `accuracy_meters`, `speed_mps`, `zone_status`, `battery_percent`, `is_charging`, `is_low_power_mode`, `network_type`, `is_gps_enabled`, `app_state` (`ACTIVE`/`BACKGROUND`/`CLOSED`), `ping_source`, unique `client_ping_uuid`, and `recorded_at` linked to `TeacherProfile` and `CampusBoundary`. Never stores derived `distance_meters` or `is_inside` columns. | `distance_meters` and `is_inside` computed dynamically via Haversine distance against `boundary` (`MAX_INDOOR_DRIFT_BUFFER_METERS = 35 m`). |
| `ExitPass` (`exit_passes`) | Enforces database-level `CheckConstraint` (`ck_exitpass_xor_bearer`): every pass must link to **either** a `STUDENT` `enrollment` **or** a `TEACHER`, never both and never neither. Tracks `is_approved`, `approved_by`, `approved_at`, `is_cancelled`, `returned_at`, `valid_until`, and optional `attachment` (photo/PDF up to 2 MB). Never stores a stale time-dependent status column. | `pass_status` (`PENDING_APPROVAL`, `ACTIVE`, `RETURNED`, `OVERDUE`, `CANCELLED`) and `is_currently_valid` computed live against current server time. |
| `LoafingIncident` (`loafing_incidents`) | Links to `TeacherProfile`, `Enrollment`, `ClassPeriod`, `ExitPass`, and `TeacherLocationPing` across 4 types (`TEACHER_OUTSIDE_GEOFENCE`, `TEACHER_SIGNAL_LOST`, `STUDENT_CUTTING_CLASS`, `EXPIRED_EXIT_PASS`). Never stores copied names, codes, or distances. | `incident_date` and `distance_meters` computed from linked rows. |
| `MonthlyTimeRecord` (`monthly_time_records`) | Unique per `(teacher, month, year)` tracking CSC Form 48 teacher submission (`is_submitted`, `submitted_at`) and leader approval (`is_dept_head_approved`, `approved_by`, `dept_head_approved_at`). | Daily time logs joined dynamically from `TeacherDailyAttendance`. |
| `ManualTimeLogRequest` (`manual_time_log_requests`) | Stores teacher-submitted manual `attendance_date`, `time_in`, `time_out`, `reason`, `status` (`PENDING`/`APPROVED`/`REJECTED`), `submitted_by`, `reviewed_by`, `reviewed_at`, and `review_remarks`. | Applied atomically to `TeacherDailyAttendance` only upon leader approval (blocking self-approval and locked DTR months). |

---

## 3. Synchronized 5-Role Staff Access Model

Access rules are enforced on the server in `backend/common/permissions.py` and mirrored on both clients (`web/src/utils/permissions.ts` and `mobile/src/utils/permissions.ts`). Gate 3 of `scripts/audit_codebase.py` executes **184 automated checks** across all five profiles to guarantee they never drift out of sync.

| Capability | `ADMIN` | `PRINCIPAL` | `DEPT_HEAD` | Teaching `TEACHER` (`can_handle_classes=True`) | Non-Teaching `TEACHER` (`can_handle_classes=False`) |
|---|:---:|:---:|:---:|:---:|:---:|
| Dashboard, Own Campus GPS, My DTR, Manual Time Logs & My Attendance | Yes | Yes | Yes | Yes | Yes |
| Built-In Camera Student QR Scanner | Yes | Yes | Yes | Assigned Classes | No |
| Class Lists, Adviser Matrix, Academic Records, Student Attendance & SF1/SF2 | Yes | Yes | Yes | Assigned Classes | No |
| Add / Edit Students | All Sections | All Sections | Read-Only | Own Advised Section Only | No |
| Delete / Bulk CSV Import Students | Yes | Yes | No | No | No |
| Issue Student Exit Passes | Yes | Yes | Yes | Yes | No |
| Request Own Official Locator Slip | Yes | Yes | Yes | Yes | Yes |
| Approve / Cancel Teacher Locator Slips & DTR / Manual Time Logs *(peer-reviewed)* | Yes | Yes | Yes | No | No |
| Resolve Loafing / Cutting Alerts *(peer-reviewed)* | Yes | Yes | Yes | No | No |
| View Teacher Directory & DepEd SF4 | Yes | Yes | Yes | No | No |
| Edit Campus GPS Boundary, Reset Bound Phone, Clear DTR Loafing Flag & Unlock Accounts | Yes | Yes | No | No | No |
| View System Audit Logs | Yes | Yes | No | No | No |
| Academic Setup Tab | Add / Edit / Delete (Full) | View-Only | No | No | No |
| Manage Staff User Accounts, School Settings & Teacher Directory | Yes | No | No | No | No |

Only school staff accounts exist in AttendSure (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, `TEACHER`). Attempts to create disallowed external roles are rejected with `HTTP 400`.

---

## 4. Built-In Camera, On-Device Lock & Anti-Spoofing Controls

| Security Risk | Implemented Defense | Code Reference |
|---|---|---|
| **Forged or Unsigned Student QR IDs** | Student QR codes carry an HMAC-SHA256 signature tied to `SECRET_KEY` (`ATTENDSURE:<lrn>\|<qr_token>:<sig>`). Raw LRNs, unsigned tokens, and tampered strings are rejected on live and offline syncs. | `backend/common/qr_signer.py` |
| **Proxy Teacher Clock-In (Buddy Punching)** | Each teacher's phone generates a 1-to-1 device ID (`TeacherProfile.bound_device_id`) and an Ed25519 keypair whose private key stays strictly inside `expo-secure-store` (fail-closed, zero plaintext fallback). Only the teacher's asymmetric public key (`TeacherProfile.biometric_public_key`), algorithm (`biometric_key_algorithm`), and SHA-256 public-key fingerprint (`biometric_key_id`) are enrolled on the server. On every Time In / Time Out, the phone requests a short-lived single-use server challenge nonce (`GET /api/v1/campus/check-in/challenge/`), verifies the teacher via on-device screen lock, and signs `user_id:device_id:timestamp_ms:action:nonce` with Ed25519 (or canonical low-S ECDSA P-256); the server verifies the signature before consuming the single-use nonce, enforces a 2-minute freshness window and 300s replay guard, and **never** lets passive `/campus/ping/` bind an unbound account. Duplicate phone bindings return `HTTP 403`, and only `ADMIN` or `PRINCIPAL` can reset a bound phone. | `mobile/src/services/deviceService.ts`, `mobile/src/services/biometricService.ts`, `backend/common/device_crypto.py`, `backend/apps/campus/services.py` |
| **Biometric Privacy Exposure** | Teacher identity verification runs strictly on the phone via `expo-local-authentication` (Face Unlock, Fingerprint, or PIN/Pattern fallback). Zero private keys, raw face photos, fingerprints, or passcodes ever leave the phone or reach the server. | `mobile/src/services/biometricService.ts`, `backend/apps/accounts/models.py` |
| **Fake GPS, Teleportation & Weak Signals** | Mobile blocks `loc.mocked` and accuracy > 250 m before sending and runs `TeacherGpsJumpFilter` in foreground and background. Server independently rejects `is_mock_location=True`, non-finite or `(0, 0)` coordinates, accuracy > 250 m, implausible speed (> 55 m/s), and sudden teleport jumps (`>= 200 m` faster than `45 m/s` within 5 min until confirmed by a 2nd ping within 100 m & 3 min), using clamped Haversine math with a max 35 m indoor drift allowance. | `backend/common/gps.py`, `backend/apps/campus/gps_jump_guard.py`, `backend/apps/campus/services.py`, `mobile/src/services/gpsJumpFilter.ts` |
| **Leader Self-Approval & Self-Resolution** | Non-superuser school leaders (`PRINCIPAL`, `DEPT_HEAD`, non-superuser `ADMIN`) are strictly blocked (`HTTP 403`) from approving their own DTR, approving/rejecting their own Manual Time Log, approving/editing/cancelling/deleting their own approved Teacher Locator Slip, or resolving/excusing their own campus loafing alert. Teachers also cannot self-close their own `EXPIRED_EXIT_PASS` incidents via `mark-returned`. | `backend/apps/campus/services.py`, `backend/apps/attendance/services.py`, `backend/apps/attendance/views.py`, `backend/apps/reports/services.py` |
| **Viewing or Editing Another Section's Records (Unauthorized Cross-Section Access)** | Teachers can only scan, view, edit, or export SF1/SF2/Academic Records for assigned sections; Homeroom Advisers can only add/edit active students already inside their advised section (trying to enroll or alter a student from another section returns `HTTP 403`). | `backend/apps/accounts/selectors.py`, `backend/apps/students/views.py`, `backend/apps/attendance/views.py`, `backend/apps/reports/views.py` |
| **Stolen Sessions, Brute-Force & Proxy Spoofing** | Login enforces proxy-aware `10/minute` per `(client_ip, normalized_username)` throttling plus `120/minute` per IP (`TrustedAnonRateThrottle`; `CF-Connecting-IP` ignored unless `TRUST_CLOUDFLARE_HEADERS=True`) and a 5-strike 15-minute lockout (including on deactivated accounts). Mobile uses **30-day** rotating/blacklisted refresh tokens with `@react-native-community/netinfo` connectivity gating, serialized refresh mutex, and foreground renewal (never logging out on offline drops; normal mobile sign-in rotates only prior mobile refresh tokens without disrupting classroom laptop Web sessions). Teacher check-ins require a mandatory single-use server `biometric_nonce`, uploaded `exit_passes/` media enforce `Content-Security-Policy: default-src 'none'; sandbox`, and `RevocationAwareJWTAuthentication` (enforced across `/api/v1/` and `/media/`) immediately revokes the logging-out device's access token `jti` on explicit Logout and revokes all active access tokens via nanosecond-ordered cache timestamps on password change, Reset Phone Lock, deactivation, role change, or user deletion. | `backend/common/auth.py`, `backend/common/request_logger.py`, `backend/config/urls.py`, `backend/apps/accounts/services.py`, `backend/apps/accounts/views.py`, `backend/apps/campus/services.py` |
| **Exposed Public Config & Infrastructure Disclosure** | All public Server Connection / Cloudflare / LAN switchers are removed from Login and Settings UI across Web, Desktop, and Mobile; production apps strictly pin `https://attendsure.app/api/v1` via build-time configs (`.env.production` / `eas.json`) with `android:usesCleartextTraffic="false"`. Production Django sets `DEBUG=False`, disables DRF BrowsableAPIRenderer (`JSONRenderer` only), locks `/api/v1/reports/system-status/` strictly to `IsSchoolLeader`, enforces HSTS + CSP + `strict-origin-when-cross-origin` + `Cache-Control: no-store, private` on `/api/` and `/media/`, and disables DevTools in packaged Electron Desktop builds. | `web/src/components/auth/AuthPage.tsx`, `mobile/src/screens/LoginScreen.tsx`, `mobile/plugins/withLocalNetworkSecurity.js`, `web/electron/main.cjs`, `backend/config/settings.py`, `deploy/nginx.conf` |
| **Private Media & Malicious Uploads** | `/media/` is **never** exposed via a public Nginx `alias` or `root` block. Every `/media/` request proxies through Django, requiring a 12-hour HMAC signed link (`?sig=...`), authenticated JWT/session, or explicit `school_logos/` whitelist before Nginx streams the file via `internal; location /_protected_media/` (`X-Accel-Redirect`, with `private, no-store` on Exit Pass PDFs). `FlexibleImageField` verifies file type signatures, enforces an oversized-image safety cap (16 MP / 6,000 px), and enforces a 2 MB size limit; `SchoolLogoField` writes files only after all checks pass. | `backend/common/media.py`, `backend/config/urls.py`, `deploy/nginx.conf`, `backend/apps/school/serializers.py` |
| **XSS, Renderer & CSV Formula Injection** | HTML/PDF/CSV report renderers serialize any non-document error response strictly as `application/json` via `_render_json_error_fallback`, blocking Reflected XSS and corrupted binary error payloads. Dynamic strings are escaped via `escapeHtml`, Electron print windows lock `will-navigate` and strip `<script>`/`<meta refresh>`, and CSV exports/imports sanitize formula prefixes iteratively via `sanitize_csv_cell()` (`printables.py`) and `_clean_cell()` (`students/services.py`). | `backend/apps/reports/views.py`, `backend/apps/reports/history_views.py`, `backend/apps/reports/printables.py`, `backend/apps/students/services.py`, `web/electron/main.cjs` |
| **Production Preview Endpoint Lock** | `/api/v1/accounts/demo-login/` returns `HTTP 404` whenever `DEBUG=False` and `ENABLE_JUDGE_DEMO=False`. | `backend/apps/accounts/views.py`, `backend/config/settings.py` |

---

## 5. Philippine Privacy & DepEd Compliance

- **Republic Act 10173 (Philippine Data Privacy Act of 2012):**
  - Strict role-based isolation ensures internal school personnel only see records needed for their assigned duties; no external parent/consumer accounts exist.
  - Zero raw student or teacher biometric templates are collected on the server; students carry passive QR ID cards containing signed opaque tokens rather than exposed personal addresses or contact details.
  - Optional personal ID masking (`?anonymize=1`, enabled by default, with selectable **30 / 60 / 90-day** windows) is built into **DepEd Division Data Export** (`/api/v1/reports/division-export/`), replacing direct LRNs and staff identifiers with full-key **HMAC-SHA256** coded hashes (`backend/apps/reports/edfi.py`).
  - Every login, lockout, export, record edit, bound-device reset, manual time log review, DTR approval, and loafing resolution writes an accountability record to `AuditLog` with user ID, changed fields, and proxy-aware client IP.
  - Production deployments enforce strong non-default environment secrets (`backend/.env`), trusted proxy `X-Forwarded-Proto` and `CF-Connecting-IP` loopback mapping, strict HTTPS (`ENABLE_HTTPS_STRICT=True` when HTTPS-only), `Cache-Control: no-store, private` on auth/profile/export responses, `X-Frame-Options: DENY`, and `X-Content-Type-Options: nosniff` — running cleanly as native Windows/Linux services with zero Docker overhead.
- **DepEd Official School Forms & Civil Service Reporting:**
  - **SF1** (19-column School Register), **SF2** (Daily Attendance Report of Learners + 10-row summary), **SF4** (39-column Monthly Learner Movement & Attendance), **Academic Records & Class Load Slips**, and pure statutory **CSC Form 48 (DTR)** with strict no-total validation, `DRAFT` print/export lock, Manual Time Logs, and leader approval tracking — unified across `.pdf`, `.xls`, `.csv`, `.doc`, `.json`, and Print.

---

## 6. High-Speed Document Export Engine & Multi-Layer Caching

AttendSure optimizes document downloading and printing across Backend, Web, Desktop, and Mobile so even large school-wide packs (such as all 264 Student QR ID Cards or multi-month attendance logs) generate rapidly and repeat downloads finish in milliseconds without stale data or permission leaks:

- **Versioned Server Export Byte Cache (`backend/apps/reports/exports/cache_helper.py`):**
  - Caches rendered document bytes (`240s` TTL) under deterministic SHA-256 keys containing the report name, export format (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`, `.html`), **strict user/role scope** (`u:<user_id>` for teachers and every document with a `"Prepared by"` signatory; `"leader"` only for school-wide leader views without personal signatories), all filter parameters, live namespace version counters (`school`, `attendance`, `campus`, `dtr`), local Manila date, and request host.
  - Any create, edit, or delete anywhere in the database calls `bump_cache_version(...)` and invalidates affected report caches immediately; Administrators and Principals can also click **Clear System Cache** anytime.
  - **Guaranteed Audit Logging:** Every export and print writes an `AuditLog` entry **even on cache hits**. Supports `ETag` and `If-None-Match` (`304 Not Modified`) where safe, and supports explicit `?refresh=1` bypass.
- **Cached Report Selectors & Format-Agnostic Print Packs:**
  - Versioned selector caching covers `sf1.py`, `sf2.py`, `sf4.py`, `edfi.py`, `printables.py` (format-agnostic `print-pack` payload cache), `risk_and_incidents.py`, `academic_records.py`, `attendance_history.py`, and `campus/selectors.py` (`get_campus_audit_history`).
- **Fast PDF, Logo & QR Rendering (`backend/apps/reports/exports/pdf_base.py`, `printables.py`):**
  - Thread-safe in-memory LRU caches keyed by `(file_path, mtime_ns, file_size)` store downscaled DMOS logos (max `240 px`, preserving transparent PNGs) and ReportLab `ImageReader` bytes so large images are never re-opened or re-decoded from disk per page.
  - Module-level ReportLab `ParagraphStyle` templates, `LongTable` with `ROWBACKGROUNDS`, and column-width-aware plain-string cells (`_fast_pdf_cell`) avoid thousands of unnecessary rich-text wrappers on wide SF1/SF2/SF4/history tables.
  - Student QR codes use a bounded LRU cache (`maxsize=2048`) with ISO Mask-0 single-`<path>` SVGs for HTML/DOC/XLS and direct-canvas vector QR cards (`_QrCardPairRow`) plus cached `160 px` student photo thumbnails for PDFs.
- **Fast Web, Desktop & Mobile Clients + Nginx Compression:**
  - **Web (`web/src/utils/downloadExport.ts`, `web/src/components/ui/ExportFormatMenu.tsx`):** Bounded in-memory Blob cache (up to `25` files, `60s` TTL, automatically cleared on logout or any API edit), duplicate-click deduplication (`inflightExportMap`), hidden-iframe instant printing, paginated Web Print Pack preview routed straight to cached `POST /api/v1/reports/print-pack/`, and a **`document.body` portal-fixed Export menu** (`position: fixed; zIndex: 9999`, auto-clamped and upward-flipping) so no parent card or scroll table (such as Geofence Location History) can ever clip or hide export options.
  - **Mobile Direct-to-Downloads Engine (`mobile/modules/attendsure-downloads/`, `mobile/src/utils/mobileExport.ts`):** Uses a local autolinked Expo native module (`AttendSureDownloadsModule`) to save real binary exports (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`, `.png`/`.jpg`) directly into the phone's public **Downloads** folder via Android `MediaStore.Downloads` (API 29–35+, zero storage permission prompt, zero automatic Share Sheet popup) and iOS Files `Documents/Downloads/` (`UIFileSharingEnabled`), showing a confirmation dialog with optional Open File / explicit Share actions.
  - **Edge Compression & PWA Shell Caching (`deploy/nginx.conf`, `web/public/sw.js`):** Nginx enables Gzip across JS, CSS, HTML, JSON, CSV, Office docs, SVG, WOFF2, and manifests; serves immutable 1-year caching on hashed `/assets/`; strictly revalidates `index.html`, `sw.js`, and `manifest.webmanifest`; and enforces `no-store, private` on `/api/` and `/media/`. The PWA Service Worker caches static app-shell assets only and never caches authenticated `/api/` or `/media/` responses.
  - **Database Indexes & Query-Count Optimization:** 9 composite PostgreSQL indexes (`attendance.0006`, `campus.0006`, `school.0003`), database-level `TruncHour` dashboard hourly scan aggregation, memoized student active-enrollment resolution, versioned Adviser Matrix caching, Vite vendor chunk splitting (`vendor-maps`, `vendor-qr`, `vendor-react`, `vendor-icons`, `vendor-network`), and tuned Mobile `FlatList` virtualization keep Dashboard (`11 SQL` cold / `0 SQL` warm), Assigned Classes (`7 SQL` cold / `0 SQL` warm), Adviser Matrix (`9 SQL` cold / `0 SQL` warm), and Campus Overview (`7 SQL` cold / `0 SQL` warm) consistently sub-second.

---

## 7. Offline Sync, Scheduled Audits, Verification & Native Non-Docker Deployment

- **Web/Desktop Offline QR Queue (`web/src/utils/offlineSync.ts`):** Queues scanned QR payloads in user-scoped `localStorage` (`attendsure_offline_qr_queue_<user_scope>`) with a unique `client_event_id` / `client_scan_uuid` when offline, uploads batches (up to 500 scans) via `POST /api/v1/attendance/offline-sync/`, and only removes entries explicitly confirmed by per-item server results (never wiping queued scans on unconfirmed responses).
- **Mobile Offline Queues (`mobile/src/services/offlineQueue.ts`):** Stores offline student QR scans (`attendsure_offline_qr_scans`) and unified campus GPS pings (`attendsure_unified_gps_queue_v3`, migrating any legacy keys) in `AsyncStorage`. Flushes GPS pings chronologically from oldest to newest (max 8 per pass, keeping unconfirmed pings intact), prunes pings older than 24 hours against server-synced time, preserves unsynced QR scans across session expiry until re-login, and restricts automatic failover retries to safe read-only requests (`GET`/`HEAD`/`OPTIONS`).
- **Scheduled Background Tasks (`backend/config/celery.py`):**
  - `run_scheduled_loafing_audit` (every 15 minutes): Runs weekday-aware student cutting detection (`detect_daily_student_cutting`, enforcing the 15-minute arrival grace window and skipping holidays or `< 2` period days), `EXPIRED_EXIT_PASS` checks (pre-filtering already-incidented passes before slicing), and `TEACHER_SIGNAL_LOST` checks (during duty hours only, skipping holidays, approved Locator Slips, approved Manual Time Logs, and already-reviewed alerts).
  - `flush_expired_jwt_tokens` (daily at 2:30 AM Manila time): Purges expired SimpleJWT blacklist/outstanding token records to keep PostgreSQL compact.
- **Dual-Mode Remote (Cloudflare Tunnel) & Local School Network Access Across All OSes (`backend/config/settings.py`, `deploy/nginx.conf`, `scripts/start_cloudflare_tunnel.ps1`, `scripts/start_cloudflare_tunnel.sh`, `scripts/start_all.sh`, `start_demo.ps1`, `mobile/src/services/configService.ts`):**
  - **100% Native Non-Docker Deployment (Windows, macOS & Linux Hosts):** Runs directly on standard Windows 10/11, macOS, or Linux computers using native PostgreSQL 16, Python `backend/venv`, Vite/Node Web Portal (or native Nginx serving `web/dist/`), and native `cloudflared` — avoiding Docker Desktop licensing, WSL2/Hyper-V RAM overhead, and container complexity.
  - **Universal Client OS & Browser Compatibility (`v1.0.0`):**
    - **Web Portal & Responsive Mobile PWA (`https://attendsure.app/`):** Modern Chrome 105+, Edge 105+, Firefox 115+, and Safari 16.4+ on Windows, macOS, Linux, ChromeOS, Android, and iOS — preserving the full desktop sidebar layout (`>= 1024px`) while automatically switching to a mobile app-style bottom navigation bar + More drawer, stacked mobile cards, sticky attendance matrix columns, and "Add to Home Screen" standalone PWA mode on phones (`< 768px`). Web Roads maps support multi-provider HTTPS tile failover (`tile.openstreetmap.org` → Esri World Street Map → CARTO Voyager) aligned with strict CSP headers.
    - **Desktop App (`v1.0.0` Electron):** Windows 10/11 (`x64`/`arm64` NSIS Setup & Portable `.exe`), macOS 12+ (`arm64`/`x64` `.dmg`/`.zip`), and Linux (`x64`/`arm64` `.AppImage`/`.deb`) — hardened with `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and packaged DevTools disabled, connecting directly to build-time `https://attendsure.app`.
    - **Mobile App (`v1.0.0` Expo SDK 58):** Android 10–15+ (API 29–35+) and **iOS 16.4+** (matching `AttendSureDownloads.podspec`) — hardened with build-time `https://attendsure.app/api/v1`, `android:usesCleartextTraffic="false"` in production, direct-to-Downloads native saving (`MediaStore.Downloads` / iOS Files with main-queue-safe dispatch), always-on background location & native OS geofencing (`Location.startGeofencingAsync` + Foreground Service), durable WAL SQLite offline queue (`expo-sqlite`: up to 2,000 GPS pings + QR scans + actions with chronological `POST /api/v1/campus/pings/offline-sync/`), strict per-teacher/adviser/department-head offline cache isolation, and offline-safe **30-day** persistent login (dev builds keep local LAN discovery in `__DEV__`).
  - **Unified Production HTTPS Domain (`https://attendsure.app`) Without Router Port Forwarding:** Supports permanent **Cloudflare Named Tunnel** routing for `https://attendsure.app` and `https://www.attendsure.app` (`CLOUDFLARE_TUNNEL_TOKEN` / `deploy/cloudflared-config.example.yml`) pointing at one unified local origin (`http://127.0.0.1:80` via `deploy/nginx.conf`): `/` serves the static React/PWA build, `/api/v1/` proxies to Django, and `/media/` is gated strictly by Django signed URLs / `RevocationAwareJWTAuthentication` + Nginx `internal; location /_protected_media/` (`X-Accel-Redirect`). `USE_X_FORWARDED_HOST = True`, `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")`, and HSTS `.app` HTTPS enforcement guarantee signed `/media/` URLs and redirects strictly use `https://attendsure.app`.
  - **Proxy-Spoof Protection & Local LAN Coexistence:** `deploy/nginx.conf` forwards trusted `X-Real-IP` (`$http_cf_connecting_ip` with `$remote_addr` fallback), `CF-Connecting-IP`, `X-Forwarded-For`, and `X-Forwarded-Proto` strictly from trusted loopback proxies (`$trusted_proto_proxy`), keeping direct LAN clients (`192.168.x.x`) unable to spoof proxy headers while `ALLOW_LOCAL_LAN_ACCESS=True` keeps local dev (`localhost` / `127.0.0.1` / LAN IPs) working seamlessly without wildcard `ALLOWED_HOSTS`.
- **Automated Quality Gates:** Verified continuously by **239 passing Django automated tests** (`236` across `accounts`, `attendance`, `campus`, `school`, and `reports` + `3` in `students`, covering strict anti-IDOR subject-teacher/adviser/department-head boundaries, chronological offline geofence batch sync & deduplication, persistent 30-day sessions, single-device logout revocation, web-session preservation on mobile sign-in, mandatory `biometric_nonce`, `exit_passes/` CSP sandbox, `409` teacher history delete guard, `LoafingIncident.incident_type` DB `CheckConstraint`, Haversine + 35 m drift cap, CSC Form 48 blank-total rules, binary exports, and SQL query-count bounds), clean Web ESLint (`npm run lint -- --quiet`, `0` errors), clean TypeScript production builds on Web and Mobile, and **8 passing gates in `scripts/audit_codebase.py`** (`184` Web/Mobile RBAC assertions, `20` canonical `/api/v1/` routes, `0` pending migrations, zero stray hardcoded hex colors in UI components/screens, and `0` timetable conflicts).
- **Canonical `/api/v1/` Endpoints:** All live API routes are served exclusively under `/api/v1/` (legacy unversioned `/api/` paths are retired by default via `ENABLE_LEGACY_API_ROUTES=False`).

---

## 8. Cross-Platform Brand Identity & Statutory Document Separation

- **Unified Design Tokens (`web/src/theme/tokens.ts`, `mobile/src/theme/tokens.ts`):** Synchronized across `Light`, `Dark`, and `High-Contrast` / `Daylight` modes using Deep Navy (`#0B2D63`), Bright Azure (`#007BFF`), Cobalt Blue (`#0052B4`), Clean Surface (`#F4F7FB`), Pure White (`#FFFFFF`), and non-blocking `Plus Jakarta Sans` / `Inter` / `JetBrains Mono` typography with offline system fallbacks.
- **Shared `<AttendSureLogo />` Components (`web/src/components/common/AttendSureLogo.tsx`, `mobile/src/components/common/AttendSureLogo.tsx`):** Render the transparent PNG arched-"A" + GPS pin emblem directly on light surfaces and automatically wrap it in a light contrast-safe surface badge on dark surfaces, paired with two-tone `Attend` + `Sure` typography. Derived crisp assets power browser favicons (`favicon.ico`, `favicon.png`, `apple-touch-icon.png`), Electron Windows desktop icons (`web/build/icon.ico`, `web/build/icon.png`), and Expo mobile icons (`icon.png`, safe-zone `adaptive-icon.png`, `splash-icon.png`, and dark-safe `splash-icon-dark.png`).
- **Official 1080p+ PVC ID Card Studio (`web/src/utils/idCardExporter.ts`, `web/src/components/modals/BulkIdCardsModal.tsx`, `mobile/src/utils/mobileIdCardExporter.ts`):**
  - **DepEd Region X Student ID Card (`DepEdStudentIdCard`)** & **DepEd Order No. 31, s. 2019 Employee ID Pass (`DepEdTeacherIdCard` — Red / Blue / Yellow tiers):** Both render Front + Back with proportional unstretched portrait cropping, crisp signed QR verification codes, and zero `html2canvas` layout distortion.
  - **True 1080p+ Single & Bulk Image Export:** Guarantees at least `1200 × 1920 px` per PVC CR80 side (`2064 × 1644 px` Front + Back combined sheet) across **`.png`**, **`.jpeg`**, **`.jpg`**, **`.webp`**, and uncompressed 24-bit **300-DPI `.bmp`**, packaged cleanly into single downloads or zero-dependency PKZIP bulk archives (`.zip`), multi-page 1080p `.pdf`, and Front + Back / Separate PVC Duplex prints.
- **Strict Statutory Separation:** The AttendSure system logo is confined strictly to application chrome (splash, sign-in, sidebar anchor, desktop/mobile app icons). All official DepEd School Forms (`SF1`, `SF2`, `SF4`, Academic Records, Attendance Histories, Print Packs) exclusively display the school's uploaded **DepEd DMOS 3-logo seals** (`left_logo`, `right_logo`, `school_logo`), and **CSC Form No. 48 (DTR)** strictly preserves the unadulterated statutory Civil Service layout with zero added software branding.

> **Full Visual Diagrams for Manuscript:** See [`SYSTEM_DIAGRAMS_MANUSCRIPT.md`](SYSTEM_DIAGRAMS_MANUSCRIPT.md) (and standalone 300-DPI PNG/SVG figures in `docs/diagrams/`) for System Architecture, complete 3NF ERD, Use Case Diagram, DFD Levels 0 & 1, System Flowcharts, Dual-Mode Sequence Diagram, Cross-OS Network Topology, and the 1080p ID / Reporting Pipeline.
