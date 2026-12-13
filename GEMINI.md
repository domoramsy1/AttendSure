# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Project Rules

**Official System Title:** `AttendSure: Geofencing System for Attendance and Loafing Monitoring` (short name: `AttendSure`; official subtitle: `Geofencing System for Attendance and Loafing Monitoring`). Always use this exact title and subtitle across branding, metadata, documentation, and UI headers.

## MANDATORY PRE-FLIGHT RULE (READ BEFORE GENERATING OR MODIFYING ANY CODE)
**Every AI assistant MUST read and verify compliance with ALL rules in this document before planning, generating, editing, refactoring, or updating any file in this repository.**
- Inspect the relevant existing files first before making changes.
- Verify that your planned changes do **not** re-introduce any removed or banned feature listed below.
- Verify that no internal configuration, server setting, secret, or language switcher is exposed.
- If a task conflicts with any Non-Negotiable Rule below, stop and flag the conflict instead of breaking the rule.

---

## System Architecture & Connected Accounts
AttendSure is a pure-software DepEd school attendance, campus GPS monitoring, and school reporting platform made of three apps:
- `backend/` — Django 6.1.1 + DRF + PostgreSQL 16 + Redis + Celery (apps: `accounts`, `school`, `students`, `attendance`, `campus`, `reports`; shared helpers in `common/`).
- `web/` — React 19 + Vite 8 + TypeScript + Desktop Electron packaging (`web/src/api/client.ts`, `web/src/theme/tokens.ts`, `web/src/utils/permissions.ts`).
- `mobile/` — Expo SDK 58 + React Native 0.88 + TypeScript + React Navigation (`AppNavigator.tsx`, `MainTabNavigator.tsx`; **not** Expo Router).
- `scripts/audit_codebase.py` — 8 automated project checks that must always pass.
- `scripts/push_and_sync.ps1` — 3-in-1 release automation (push, sync, and cross-OS desktop/mobile builds).
- **Connected GitHub Repo:** `https://github.com/domoramsy1/AttendSure`
- **Connected Expo Project:** `https://expo.dev/accounts/ramsy1002/projects/attendsure-mobile-app` (already linked to GitHub — do not create a new Expo project or break the existing link).

---

## Non-Negotiable Product & Language Rules

1. **Simple, Clear English Only — No Language Switcher:**
   - Use simple, everyday English words in all UI labels, buttons, alerts, notifications, comments, variable names, and explanations. Avoid confusing technical jargon.
   - Always use **teacher** (or **adviser** for homeroom class advisers) and **class list**. Never use banned old staff words or banned old list words anywhere in code, variable names, database columns, comments, UI text, or docs.
   - **Strictly English only:** Do **not** add any language switcher, language dropdown, translation picker, or multi-language toggle anywhere in Web, Desktop, Mobile, or Settings.

2. **Pure Software Only (Internal 5-Role School Staff Only):**
   - Record student attendance strictly using the built-in camera on a teacher's laptop, PC webcam, or mobile phone inside AttendSure (browser camera access on Web/Desktop or phone camera on Mobile), paired with signed student QR IDs and offline local queue sync.
   - Record teacher attendance strictly using on-device phone lock / face verification, 1-to-1 phone binding, and campus GPS boundary check-ins inside the AttendSure **Mobile App** on the teacher's own phone (never save raw face photos on the server).
   - Never collect teacher GPS check-ins through the Web/Desktop app; campus GPS tracking is strictly Mobile App only.
   - AttendSure is strictly an internal school staff platform with **no parent/guardian or student user accounts, no parent app, and no parent push notifications**—parent/guardian names and contact numbers exist solely as statutory **DepEd SF1 (School Register)** student demographic/contact data.
   - All live alerts (student cutting, teacher loafing, and pending approvals) go strictly to authorized school staff via the in-app **Notifications Bell Inbox**.

3. **Zero Configuration Exposure & Hardened Security:**
   - **Never expose system or server configurations** to users in any UI, settings screen, error page, API response, client bundle, or committed file. Do not show or allow editing of backend server URLs, API endpoints, database hosts, Redis/Celery settings, environment variables, debug flags, secret keys, signing secrets, Nginx configs, or internal network paths in the Web, Desktop, or Mobile apps.
   - Keep local development (`localhost` / `127.0.0.1`) and remote production (`https://attendsure.app`) working cleanly through build-time/server-side configuration only—never via user-facing config screens or exposed toggles.
   - Never commit live tokens, JWT blacklists, audit logs, real bound device IDs, real client IP addresses, `.env` secrets, or private keys into Git or fixture files (such as `backend/test_data.json`).
   - Always validate all inputs (`parse_positive_int`, `require_json_object`) and image/file URLs (`isSafeImageUrl` on Web, `isSafeUrl` on Mobile), escape HTML in print templates (`escapeHtml`), sanitize CSV cells (`sanitizeCsvCell`), and enforce `Content-Security-Policy: default-src 'none'; sandbox` on uploaded exit-pass proof files.

4. **Real Data Only:**
   - Never generate mock data, fake data, or placeholder names unless explicitly asked. Always query the live PostgreSQL database.

5. **Complete, Ready-to-Run Code Only:**
   - Always provide complete, clean, ready-to-run code without skipped placeholders, stubs, or `...` omissions.

6. **Centralized Styling, Dialogs & Shared Components:**
   - Reuse centralized theme tokens (colors, modal backdrops, font sizes, spacing) and shared components across Web and Mobile. Never hardcode stray hex colors in non-print Web components or Mobile screens, and never use native `window.alert`, `window.confirm`, or `window.prompt` in Web (always use the shared alert/confirm modal).

---

## Strictly Removed & Permanently Banned Features (NEVER Re-Add or Suggest)
During any update, refactor, or bug fix, **never** add, restore, or suggest any of the following removed items:
- **No Language Switcher:** No i18n pickers, translation toggles, or multi-language UI controls.
- **No Exposed Configurations:** No API/server URL switcher UI, no environment/config viewer in the app, no exposed `.env` / debug settings, and no raw server errors or stack traces shown to users.
- **No External Scanning Hardware:** No USB/Bluetooth QR scanners, barcode guns, or HID keyboard-wedge scanner modes.
- **No Gate or Card Hardware:** No gate kiosks, turnstiles, RFID cards, RFID UIDs, or external tap readers.
- **No SMS / Text Messaging:** No SMS modems, SMS gateways, SMS queues, or text-message alerts.
- **No Security Guard Role:** Only the 5 official school staff roles exist (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, teaching `TEACHER`, non-teaching `TEACHER`).
- **No Parent or Student Accounts / Apps / Push Alerts:** No parent login, no student login, no parent mobile app, no parent chat, and no parent push notifications.
- **No Foreign Acronym Jargon or Demo-Only UI Badges:** Never add foreign compliance acronyms, international development-goal badges, or judge/showcase demo labels into Web or Mobile UI text.
- **No Custom Browser Security Flags:** Never require custom Chrome/Edge command-line flags or browser hacks.
- **No Web/Desktop GPS Check-In:** Never add browser geolocation for teacher check-ins or loafing checks.
- **No Docker / Container Rewrite or Retired Tunnel Tools:** Keep the native deployment architecture; never introduce Docker, container configs, or retired private VPN tunnel hostnames/configs.
- **No Expo Router:** Keep React Navigation (`AppNavigator.tsx`, `MainTabNavigator.tsx`).
- **No Legacy API Additions:** Never add new routes to `legacy_urls.py`.
- **No Banned Old Vocabulary:** Never reintroduce banned old staff words or banned old list words anywhere in the codebase.
- **No Hard-Deleting Teachers With History:** Never silently cascade-delete teachers/users who have attendance, DTR, location, incident, or class records—return `409 Conflict` and instruct the admin to deactivate the account instead.
- **No Offline Auto-Logout:** Never clear auth tokens or kick the user back to Login due to missing Wi-Fi, no mobile data, timeouts, or temporary network errors.

---

## Core Technical, Access Control & Offline Rules

1. **Canonical API Routes:** Put all API endpoints strictly under `/api/v1/` (`backend/config/urls.py`).
2. **Strict 5-Role & Assignment-Scoped RBAC (Anti-IDOR):**
   - Keep `backend/common/permissions.py`, `web/src/utils/permissions.ts`, and `mobile/src/utils/permissions.ts` aligned for `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, teaching `TEACHER`, and non-teaching `TEACHER`.
   - Enforce object-level and queryset-level scoping on the backend API (and UI + offline caches):
     - Subject teachers can **only** view, scan, search, and export sections, class lists, and students in their own active assigned `class_periods`.
     - Homeroom advisers can **only** view and manage their own assigned advisory section(s) in the Advisory tab and advisory reports.
     - Department heads are strictly scoped to their own department.
     - Preserve two-person peer review: non-superuser leaders cannot approve/reject their own DTRs, manual time logs, locator slips, or resolve their own campus alerts, nor hard-delete their own declined locator slips.
3. **Active Students:** Treat both `"ENROLLED"` and `"TRANSFERRED_IN"` as active enrolled students across QR scanning, class lists, adviser views, exit passes, QR ID cards, and DepEd reports (SF1/SF2/SF4/SARDO).
4. **Manila Timezone Safety:** Never use `date.today()` or `field__date=...` on datetime fields. Always use `timezone.localdate()` and `common.time_utils.local_day_bounds()` / `local_month_bounds()`, and format displayed times in 12-hour AM/PM.
5. **Offline-First Sessions, Background Geofencing, Media Cache & Sound Feedback:**
   - **Zero-Drop Offline Session:** Keep users signed in while offline using cached profile data and a serialized JWT refresh mutex. Only log out on explicit user **Log Out** or a confirmed server HTTP `401` proving the refresh token is invalid/revoked. Mobile sign-in must not revoke an active classroom laptop Web session (reserve global revocation for password change, account deactivation, or phone-lock reset).
   - **Always-On Mobile Background Tracking:** While on duty, keep native background geofencing and offline GPS + device telemetry capture running (with Android foreground service) even when minimized, closed, or offline, syncing in chronological order via unique `client_ping_uuid` and `client_scan_uuid` deduplication.
   - **Offline Local Data & Media Cache:** Cache school logos, branding, user profile, assigned class lists, and assigned student photos locally on both Mobile and Web/Desktop while online so everything renders cleanly offline with zero broken images; wipe private cached student/teacher records and photos on explicit logout.
   - **Offline Sound & Haptic Feedback:** Keep bundled zero-lag sound effects (and mobile haptics) for QR scan success, duplicate scan, invalid/wrong-class scan, teacher Time-In/Time-Out, and sync alerts, with an easy Sound Effects toggle and quick mute button on the QR Scanner.
6. **Strict 3NF, Single-Source Logic & Deployment Hygiene:**
   - Keep database models strictly 3NF (no duplicated derived columns, single shared helpers for GPS drift constants and SARDO scoring, singleton `SchoolSettings`, and DB constraints on incident types).
   - Let Django control per-folder `Cache-Control` headers on `/media/` (do not override with blanket `no-store` in Nginx).
   - Keep native Android/iOS modules main-thread-safe (never call `DispatchQueue.main.sync` unsafely on iOS).
7. **Unified Versioning & Release Rules:**
   - Maintain one unified version across root `VERSION`, Mobile, Web/Desktop, Backend, workflows, and docs starting cleanly at **`1.0.0`**, auto-incrementing by **`+0.0.1`** per release (base-1000 rollover up to max **`999.999.999`**), while incrementing mobile native build numbers cleanly.

---

## Required Checks Before Finishing Any Edit
Run all of these commands and fix every failure before finishing:
1. `.\backend\venv\Scripts\python.exe backend\manage.py test apps.accounts apps.attendance apps.campus apps.school apps.reports apps.students`
2. `.\backend\venv\Scripts\python.exe backend\manage.py check --deploy`
3. `cd web && npx tsc --noEmit`
4. `cd mobile && npx tsc --noEmit`
5. `.\backend\venv\Scripts\python.exe scripts\audit_codebase.py`
