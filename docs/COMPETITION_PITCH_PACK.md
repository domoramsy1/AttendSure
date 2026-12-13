# AttendSure: Geofencing System for Attendance and Loafing Monitoring — School Rollout & Presentation Pack

**Document Version:** 1.0.1  
**Last Updated:** December 11, 2026

A practical, plain-English presentation blueprint and live demonstration guide built around the real features running in `AttendSure`.

---

## 10-Slide Presentation Outline

### Slide 1 — Title & Promise
- **Official System Title:** **AttendSure: Geofencing System for Attendance and Loafing Monitoring** (v3)
- **Tagline:** Every Teacher On Duty. Every Student Accounted For. Pure Software — Zero Extra Devices Required.
- **Built & Working Today:** Full-stack Django 6.1.1 + React 19.3 Web Portal / Electron 45.5 Cross-OS Desktop App (Windows, macOS & Linux) + Expo SDK 58 / React Native 0.88.1 Mobile App (Android, iOS & Mobile Web) with dual **Local School LAN + Cloudflare Tunnel HTTPS** connectivity tailored for DepEd school operations.

### Slide 2 — The Real Everyday Problem in Schools
- **Paper Logbooks Hide Cutting Classes:** When attendance lives in separate paper notebooks, an adviser may not learn until days later that a student attended first period and skipped afternoon classes.
- **Late Support for At-Risk Students (SARDO):** Without live 30-day absence and cutting tracking, schools notice chronic absenteeism only when a learner is already close to dropping out.
- **Heavy Monthly Paperwork:** Teachers and advisers spend hours every month tallying DepEd **SF1**, **SF2**, **SF4**, and **CSC Form 48 (DTR)** sheets by hand.
- **Slow Emergency Headcounts:** During earthquakes, typhoons, or campus drills, searching through paper binders delays confirming who is safely accounted for.

### Slide 3 — The Pure-Software Solution
- **Built-In Camera Student QR Scanning:** Teachers scan cryptographically signed student QR ID cards using the built-in webcam on their laptop/PC (`jsqr`, multi-camera + 1-click Manual Class List fallback) or the back camera on their phone (`expo-camera`). Works offline with user-scoped local queue sync when Wi-Fi returns.
- **Phone Lock + Ed25519 + Campus GPS Teacher Check-In:** Teachers clock in and out inside the AttendSure mobile app using their phone's built-in face unlock, fingerprint, or PIN lock — paired with an **Ed25519** cryptographic challenge signature, 1-to-1 phone binding, GPS Jump Guard, and campus GPS boundary checks. Zero raw face photos are ever stored on the server.
- **Automated 15-Minute Monitoring & Notifications Inbox:** Flags students cutting class (after a 15-minute arrival grace), teachers outside campus (after a 10-minute grace), silent on-duty teacher phones (`TEACHER_SIGNAL_LOST` with battery and internet health status), and expired exit passes — surfaced in real time through the role-scoped **Notifications Bell Inbox** (7 categories, per-tab badges).
- **Official DepEd Reports, 1080p+ PVC ID Studio & Safety Tools:** Generates print-ready **SF1**, **SF2**, **SF4**, **Academic Records & Load Slips**, **Student & Personal Attendance Histories**, **CSC Form 48 (DTR)** with leader-approved **Manual Time Logs**, **Official DepEd Region X Student IDs & DepEd Order No. 31 Employee IDs** (single & bulk 1080p+ `.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp` ZIP packs, 1080p `.pdf`, Front+Back & Separate PVC Duplex Print), **All 5 Official Print Packs**, **30-Day SARDO Risk & Loafing Reports**, **School Operations & Impact Summary**, **30 / 60 / 90-Day Privacy-Masked Division Exports**, and **1-Click Emergency Roll-Call** across both Web and Mobile.

### Slide 4 — Why Schools Can Adopt It Immediately
- **Zero Extra Equipment Budget:** No special devices to buy, install, wire, or repair — schools use the laptops, webcams, Windows PCs (with our installable Electron Desktop App), and smartphones staff already carry every day.
- **Built for Campus Wi-Fi Gaps:** Both the Web/Desktop webcam scanner and the Mobile App store scans locally when offline and upload them cleanly with per-item server confirmation once reconnected.
- **Clear Roles for Every Staff Member:** Supports all 5 official internal school staff profiles — System Admin, School Principal, Department Head, Teaching Teacher / Adviser, and Non-Teaching Staff — with `Light / Dark / High-Contrast` (and Mobile `Daylight`) themes plus `EN` / `FIL` language switching on the pre-login welcome page.

### Slide 5 — Built-In Anti-Fraud & Privacy Engineering
- **Signed Student QR IDs:** Every student QR code is signed with HMAC-SHA256 (`ATTENDSURE:...`), so photocopied or guessed LRN strings cannot forge attendance, and the student's face photo pops up immediately for live teacher verification.
- **Anti-Proxy Teacher Verification:** 1-to-1 phone binding (`bound_device_id`), on-device **Ed25519** signing over single-use server challenge nonces (`GET /api/v1/campus/check-in/challenge/`), mock-GPS rejection, weak-signal (> 250 m) rejection, **GPS Jump Guard**, and travel-speed checks stop buddy punching and fake GPS apps.
- **Privacy by Design (RA 10173), Governance & Peer Review:** Zero raw face photos or biometric templates ever leave the teacher's phone. Private `/media/` files require 12-hour HMAC signed URLs or authenticated sessions, active access tokens revoke immediately on password change or Reset Phone Lock, non-superuser leaders cannot self-approve their own DTRs, Manual Time Logs, Locator Slips, or campus alerts, Division Data Exports default to full-key HMAC-SHA256 personal ID masking (30/60/90 days), and the complete **User Manual, Terms of Service, Privacy Policy, and Acceptable Use Policy** are readable and downloadable right inside both apps.

### Slide 6 — Measurable School Impact
Every number shown on the AttendSure dashboard and safety panel comes live from the school database:
- **Faster Early Intervention (30-Day SARDO Risk):** Automatically highlights `CRITICAL_SARDO` and `EARLY_WARNING` learners (plus downloadable SARDO PDFs) so advisers and guidance staff can reach out early.
- **Hours Saved Every Month:** Eliminates manual end-of-month counting for DepEd **SF1**, **SF2**, **SF4**, Academic Records, and **CSC Form 48 (DTR)** submission and approval.
- **Live Campus Safety:** **1-Click Emergency Roll-Call** displays every student and teacher verified on campus today with live assembly-point safety checkboxes.
- **Cleaner Paperless Workflows:** Cuts repetitive printed daily sheets while keeping official print-ready DepEd forms and hardcopy excuse-letter archiving (photo/PDF up to 2 MB on Student Exit Passes) one click away.

### Slide 7 — Clean, Maintainable Architecture
- **6 Focused Backend Apps & 29 Strict 3NF Models (`accounts`, `school`, `students`, `attendance`, `campus`, `reports`):** Strict 3NF database design with zero duplicated columns, XOR database constraints on exit passes, and automated weekday schedule conflict checks.
- **Consistent Web, Windows Desktop & Mobile Experience:** Synchronized 5-role permission checks across Django, React 19 / Electron, and React Native, backed by **184 automated permission checks**, unified 5-format exports + Print everywhere, and high-speed versioned document caching (with instant invalidation on any data edit and audit logging even on cache hits).
- **Lightweight Native Hosting Across All OSes (No Docker Required):** Runs directly on any Windows 10/11, macOS, or Linux office computer using native PostgreSQL 16, Python virtual environment, Vite/Nginx web server, and native Cloudflare Tunnel (`cloudflared`) — serving Windows, macOS, Linux, Android, and iOS clients simultaneously over both offline campus Wi-Fi and encrypted remote HTTPS without Docker overhead.

### Slide 8 — Sustainable Deployment Model
| Plan | Designed For | What Is Included |
|---|---|---|
| **School Pilot** | Single public high school or pilot campus | Full built-in camera QR attendance, teacher phone check-in & GPS boundary, Exit Passes (with hardcopy excuse proof), Manual Time Logs, Notifications Inbox, SF1/SF2/SF4, CSC Form 48 (DTR), Academic Records, SARDO Risk, and Emergency Roll-Call. |
| **Division Rollout** | City or provincial school divisions | Multi-campus hosting, privacy-masked 30/60/90-day Division Data Export (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`), central onboarding, and zero-downtime server maintenance. |
| **Private K–12 Subscription** | Private schools & academies | Managed cloud hosting, automated backups, staff training, and priority technical support. |

- **Low Operating Cost:** Because AttendSure is pure software with zero extra hardware supply chain, school budgets go straight into reliable cloud or on-campus hosting and staff support.

### Slide 9 — Planned Next Steps (Roadmap)
- **Phase 1 (Current Release — Live Today):** Complete 5-role staff Web Portal, Windows Desktop App (Electron), and Mobile App; signed camera QR scanning with offline sync; on-device phone lock + Ed25519 + campus GPS teacher check-in with GPS Jump Guard & `TEACHER_SIGNAL_LOST` monitoring; hardcopy excuse letter / memo photo & PDF attachments on Exit Passes; Manual Time Logs; real-time Notifications Bell Inbox; fast versioned-cached 5-format downloads (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print) across official DepEd SF1/SF2/SF4/DTR, All 5 Print Packs, Academic Records, Attendance Histories, 30-Day SARDO Risk & Loafing Reports, Location History, Operations Summary, 1-Click Emergency Roll-Call, and built-in downloadable User Manual & Legal Policies.
- **Phase 2 (Division Pilot & Scale):** Multi-school pilot across Region X public high schools, multi-campus division summary dashboards, and cross-school attendance benchmarking.
- **Phase 3 (Long-Term Reporting Enhancements):** Multi-year attendance trend forecasting and automated DepEd LIS/division data package integrations.

### Slide 10 — Summary & Call to Action
- **Proven Codebase:** Verified by **239 passing automated Django tests** (**236** across the 5 core verification apps + **3** in `students`, including strict subject-teacher/adviser/department-head anti-IDOR isolation, chronological offline geofence batch sync, Haversine GPS precision, unified Admin Settings, 5-format `.pdf`/`.xls`/`.csv`/`.doc`/`.json` export, official 3-logo DepEd header/footer, versioned cache invalidation, `https://attendsure.app` Cloudflare Tunnel & LAN access, and role-isolation checks), clean TypeScript & ESLint production builds on Web and Mobile, and an **8-gate repository audit** covering zero pending migrations, 20 canonical `/api/v1/` routes, 184 Web/Mobile permission assertions, UI token consistency, plain-English vocabulary standards, and zero schedule conflicts.
- **Ready for Campus Pilot (Local & Remote — Zero Docker):** Deployable natively on a school office PC in minutes—supporting simultaneous **local school Wi-Fi** (zero internet required) and **remote Cloudflare Tunnel HTTPS** using devices teachers already own.

---

## Timed 3-Minute Live Walkthrough Script

> **Before Starting:**  
> Run `python manage.py seed_competition_demo` inside `backend/`, then launch Local + Remote Cloudflare Tunnel with `.\start_demo.ps1` (or `.\start_demo.ps1 -Mode local` for offline local mode) and open `https://attendsure.app/`, `http://localhost:5173/`, or your live `https://*.trycloudflare.com` URL.

1. **[0:00 – 0:30] Landing Page & Accessibility**
   - Introduce AttendSure's core value: pure software running on existing teacher laptops, webcams, Windows PCs, and phones — zero extra equipment to buy.
   - Toggle the pre-login landing page language switch (`EN` / `FIL`) and theme mode (`Light` / `Dark` / `High-Contrast`) to show everyday accessibility for Philippine school staff.
2. **[0:30 – 1:10] Live Dashboard, Notifications Bell, 30-Day SARDO Risk & Emergency Roll-Call**
   - Sign in as `demo_admin` or `demo_principal` (password `AttendSure2026!`, or use the environment-gated preview button in local development).
   - Point out the live **Notifications Bell** in the top bar (role-scoped alerts and pending approvals across 7 categories).
   - Open **SARDO & Safety** to show students automatically grouped into `CRITICAL_SARDO` and `EARLY_WARNING` from real 30-day attendance patterns, show the **School Operations & Impact Summary** export, and show the privacy-masked **DepEd Division Data Export** (selectable **30 / 60 / 90 days**, all 5 formats + Print) right inside **SARDO & Safety**.
   - Click **Emergency Campus Roll-Call** to show the live headcount of every student and teacher verified on campus today, and mark students as **SAFE** at the assembly area in real time.
3. **[1:10 – 1:55] Classroom QR Scanner, Adviser Matrix & Weekday Schedule Filtering**
   - Open **QR Scanner** to show built-in laptop/PC webcam scanning (`jsqr`) with multi-camera switching, HMAC-signed student QR IDs, 1-click **Manual Class List** shortcut, and automatic offline local queue sync.
   - Open **Advisory** to show the daily subject monitoring matrix filtered to today's scheduled class periods (`ALL_WEEKDAYS`, `MWF`, `TTH`), spotting students present in Period 1 who missed a later scheduled period without an active Exit Pass.
4. **[1:55 – 2:30] Campus GPS Boundary, Teacher Check-In & Exit Passes**
   - Open **Geofence & Loafing** to show the campus GPS circle, live teacher check-in & battery/network health status, outside-campus / signal-lost alerts (auto-resolved when teachers return or excused when an approved **Official Locator Slip** is active), **Location History** filtered 5-format export (with portal-fixed menu), and Loafing Alerts export.
   - Emphasize privacy: teachers verify identity using their own phone's face/fingerprint/PIN lock signing an **Ed25519** challenge nonce with 1-to-1 phone binding and zero raw face photos sent to the server.
5. **[2:30 – 3:00] Official DepEd Forms & DTR (CSC Form 48)**
   - Open **DepEd Reports** to show print-ready **SF1**, **SF2**, and **SF4** with official DepEd seals and unfiltered exports.
   - Open **DTR** (dedicated sidebar tab) to show **Civil Service Form 48** auto-populated from verified mobile check-ins, the off-sheet **Manual Time Logs** review panel, and `DRAFT` watermark unlock upon Department Head / Principal approval.

---

## Common Reviewer Questions & Clear Answers

- **Q: What happens when campus internet goes down during morning attendance?**  
  *A:* Both the Web/Desktop webcam scanner (`localStorage`, user-scoped) and the Mobile phone camera scanner (`AsyncStorage`) store signed QR scans in a local offline queue with unique scan IDs (`client_scan_uuid`). Once internet reconnects, they sync cleanly to `/api/v1/attendance/offline-sync/` in constant bounded queries without creating duplicates — and never drop unconfirmed scans.
- **Q: Can someone copy a student's LRN or fake a teacher's location?**  
  *A:* Student QR cards are signed with HMAC-SHA256 (`common/qr_signer.py`), so plain LRNs or edited codes are rejected immediately, and the student's face photo pops up on screen for live visual verification. Teacher check-ins require their 1-to-1 bound phone (`bound_device_id`), on-device face/fingerprint/PIN confirmation signing a single-use server challenge nonce with **Ed25519**, real non-mocked GPS coordinates inside the campus boundary, accurate GPS readings (≤ 250 m), and passing our **GPS Jump Guard**.
- **Q: Do you store teacher face photos or fingerprints on the server?**  
  *A:* Never. Face unlock, fingerprint, and PIN checks stay entirely inside the phone's operating system via `expo-local-authentication` and `expo-secure-store`. The server only stores the teacher's public verification key (`biometric_public_key`) and SHA-256 key identifier (`biometric_key_id`) to confirm check-ins came from the teacher's bound phone.
- **Q: How does AttendSure handle non-teaching school staff?**  
  *A:* Non-teaching staff have `role="TEACHER"` with `can_handle_classes=False`. Both the Web/Desktop portal and Mobile app hide classroom QR scanning, student class lists, Academic Records, and SF1/SF2 for them, showing only their personal Dashboard, Mobile Time In/Out, Geofence, Official Locator Slips, CSC Form 48 DTR (with Manual Time Logs), `My Attendance`, Mobile School Calendar, and Notifications Bell.
- **Q: Are the preview login buttons safe for real production schools?**  
  *A:* Yes. `/api/v1/accounts/demo-login/` checks `DEBUG or ENABLE_JUDGE_DEMO` on the server and returns `HTTP 404` when disabled in production, verified by automated tests.
