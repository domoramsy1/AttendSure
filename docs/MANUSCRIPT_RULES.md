Read `docs/MANUSCRIPT_RULES.md` (and the rules below), then audit the `[EXACT TAB NAME]` tab of our connected `Finals-AttendSure` Google Doc against our live AttendSure `v1.0.1` codebase in this workspace. Do NOT overwrite the Google Doc yet — first list every mismatch, violation, typo, or broken table with the exact current text and the corrected replacement.

Strict Manuscript Rules (Must Be Enforced):
1. Official Identity & Version:
   - Exact Title: "AttendSure: Geofencing System for Attendance and Loafing Monitoring" (short name: "AttendSure").
   - Adviser: "Dr. Jocelyn Garrido" or "Jocelyn Garrido, Ph.D." (never combine "Mrs." and "Ph.D.").
   - Team Names: Ramsy A. Domo, Divine Mercy G. Tapayan, Stephen Jhon C. Alamban, Jr., Benjamin S. Requinto, Harry T. Zarate.
   - Version & Tests: Consistently use Version 1.0.1 (`v1.0.1`) and verify the exact automated backend test count (`243` passing tests) and official Macasandig National High School DepEd School ID from our live codebase/settings so one single School ID appears everywhere.

2. Research Integrity & Client Status (Non-Negotiable):
   - Macasandig National High School (MNHS) is our requirements-gathering partner and target client (Principal roundtable + signed adviser request letter); on-site deployment and live MNHS testing remain pending formal school/DepEd approval.
   - Flag and remove any claim of "live campus tests at Macasandig NHS" or "30 Macasandig NHS staff testers."
   - Use "Controlled Environment Validation" (technical logs) and "Controlled Pilot Usability Evaluation" (usability testing). Never invent numbers, citations, or approvals — insert `[INSERT VERIFIED DATA]` if real test data is still pending.

3. Language & Product Scope (Version 1.0.1 — Pure Software, Internal 5-Role School Staff Only):
   - Simple, clear everyday English only. Always use "teacher" (or "adviser" for homeroom advisers) and "class list".
   - 5 roles only: `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, teaching `TEACHER`, non-teaching `TEACHER`.
   - Student attendance: built-in laptop/PC webcam or phone camera inside AttendSure scanning signed HMAC-SHA256 student QR IDs, with offline local queue sync (`client_scan_uuid`), scan sound feedback, cached logos/photos, and strict assigned class-list scoping.
   - Teacher attendance & campus geofencing: strictly Mobile App only on the teacher's bound phone (1-to-1 phone binding, on-device phone lock/face verification, zero raw face photos saved on the server, offline background GPS tracking via `client_ping_uuid`). Web/Desktop does NOT collect teacher GPS.
   - Alerts go strictly to authorized school staff via the in-app Notifications Bell Inbox. Parent/guardian details exist solely as statutory DepEd SF1 demographic/contact fields.
   - Never claim v1.0.1 includes: parent/student accounts, parent app, parent push alerts, SMS/text alerts, external QR/barcode scanners, gate kiosks, turnstiles, RFID cards, security guard roles, a language switcher, user-facing server/config screens, Web/Desktop GPS check-ins, or Docker. (Future ideas belong strictly in Chapter 5 Recommendations / Version 2.0 Roadmap.)

4. Code-to-Manuscript Verification (Verify Directly Against Live Files):
   - Cross-check the exact PostgreSQL table/model count across Abstract, Chapter 3, ERD, Chapter 4, and Summary so every section uses the exact same verified number.
   - Verify exact stack (Django 6.1.1, DRF `/api/v1/`, PostgreSQL 16, Redis, Celery; React 19, Vite 8, TypeScript, Electron; Expo SDK 58, React Native 0.88, React Navigation — not Expo Router), 5-layer HTTPS architecture, 30-day refresh token lifetime, <= 250 m max GPS accuracy, 35 m capped indoor drift buffer, `ENROLLED` + `TRANSFERRED_IN` active statuses, `Asia/Manila` 12-hour AM/PM times, and official form names (`DepEd SF1, SF2, and SF4` — never `SF1-4`, `SFI`, or `SF3`; `CSC Form No. 48`; `30-day SARDO`).
   - Flag any exposed secrets, tokens, private IPs, real device IDs, raw LaTeX (`$...$`, `\pm`, `\rightarrow`), uncropped dev screenshots (`localhost`, Expo Go), inconsistent TAM/SUS verbal ratings, or numbers not formatted to two decimal places.
