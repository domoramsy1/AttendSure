# AttendSure: Geofencing System for Attendance and Loafing Monitoring

> **Every Teacher On Duty. Every Student Accounted For. Pure Software — Zero Extra Devices Required.**  
> **AttendSure** is a pure-software DepEd school attendance, campus GPS geofencing, loafing monitoring, 1080p+ official PVC ID studio, and official school reporting platform built for Philippine public and private schools. It runs natively across **Windows, macOS, and Linux** (Web Browser, Electron Desktop App & Host Server) and **Android / iOS** (Mobile App & Mobile Browser) strictly over **Local School Network (LAN)** and **Cloudflare Tunnel (HTTPS)** — paired with official DepEd **SF1**, **SF2**, **SF4**, and **CSC Form 48 (DTR)** workflows.

---

## Why AttendSure Exists

Many schools still track student attendance and teacher time records using paper logbooks and manual spreadsheets. Paper records make it hard to spot students who arrive in the morning and skip later class periods, delay early support for students at risk of dropping out (**SARDO**), and take hours of manual encoding at the end of every month.

**AttendSure replaces paper logbooks with a pure-software school platform** that runs on devices teachers already own:

| Everyday School Need | Paper Logbooks & Manual Sheets | AttendSure |
|---|---|---|
| **Extra Equipment Cost** | High printing & manual clerical cost | **\$0 extra devices** (runs on existing teacher laptops, webcams, Windows PCs, and phones) |
| **Period-by-Period Student Check** | Hard to compare across subjects | **Built-in camera QR scanning** (`jsqr` webcam & `expo-camera` phone back camera) with signed student QR IDs |
| **Offline Reliability** | Lost or late sheets during outages | **User-scoped offline queues** on Web/Desktop and Mobile that sync automatically when internet returns |
| **Teacher Duty Verification** | Handwritten logbooks open to proxy entries | **On-device face/fingerprint/PIN check** + **Ed25519 challenge signing** + **1-to-1 phone binding** + **campus GPS boundary** |
| **Teacher Loafing, Signal Lost & Cutting Alerts** | Discovered days or weeks later | **Automatic 15-minute weekday-aware alerts** for teacher outside campus, silent teacher phones (`TEACHER_SIGNAL_LOST`), students cutting class, and expired exit passes |
| **Official DepEd Reports & DTR** | Hours of manual monthly counting | **Print-ready DepEd SF1, SF2, SF4, Academic Records, Attendance Histories & CSC Form 48 (DTR)** with Manual Time Logs and leader approval |
| **Emergency Evacuation Check** | Slow paper headcounts | **1-Click Emergency Roll-Call** of every student and teacher verified on campus today |

---

## Core Features Built Into the Repository

1. **Built-In Camera Student Attendance (`QR` + Manual Class List)**
   - Teachers scan HMAC-SHA256 signed student QR ID cards (`ATTENDSURE:...`) using their laptop/PC webcam (`jsqr` in the Web Portal / Electron Windows Desktop App, with multi-camera switching, inverted-QR decoding, and a 1-click **Manual Class List** shortcut) or phone back camera (`expo-camera` in the Mobile App).
   - Every scan verifies the teacher's assigned classes, blocks forged or unsigned QR badges, and saves to a local offline queue (`localStorage` scoped per user on Web, `AsyncStorage` on Mobile) whenever school Wi-Fi drops, syncing in fast single-pass batches via `POST /api/v1/attendance/offline-sync/` with per-item confirmation.
   - Homeroom advisers monitor period-by-period attendance in the **Adviser Matrix**, filtered strictly to class periods scheduled on that weekday (`ALL_WEEKDAYS`, `MWF`, `TTH`, or single days `1`–`7`).

2. **Teacher Campus GPS Check-In, Anti-Jump Guard & Duty Health Telemetry**
   - Inside the AttendSure Mobile App on their own bound smartphone, teachers confirm identity via their phone's built-in **face unlock, fingerprint sensor, or screen-lock PIN/pattern** (`expo-local-authentication` + `expo-secure-store`), signing a single-use server challenge nonce (`GET /api/v1/campus/check-in/challenge/`) with an **Ed25519** (or canonical low-S ECDSA P-256) keypair whose private key never leaves the phone.
   - **Zero raw face photos or biometric templates** are ever sent to or stored on the server — only the teacher's asymmetric public key (`biometric_public_key`, `biometric_key_algorithm`, `biometric_key_id`) and 1-to-1 phone ID (`bound_device_id`) are stored.
   - Server-side campus boundary distance checks reject mock GPS, impossible coordinates, weak GPS readings (> 250 m accuracy), and sudden indoor teleport jumps (**GPS Jump Guard**), while allowing a capped 35 m indoor accuracy drift buffer. While clocked in during duty hours, the app sends **45-second foreground** and **60-second Android Foreground Service (`distanceInterval: 0`)** heartbeats with battery, charging, internet, and GPS health status, raising `TEACHER_OUTSIDE_GEOFENCE` or `TEACHER_SIGNAL_LOST` alerts unless covered by an approved **Official Locator Slip** or **Manual Time Log**.

3. **5-Role Staff Access Control (Synchronized Across Backend, Web & Mobile)**
   - **`ADMIN`** (System Administrator): Full school setup, Academic Setup (Add/Edit/Delete), user account management, Teachers Directory (Add/Edit/Delete), device lock reset, campus boundary editing, maintenance tools, and audit logs.
   - **`PRINCIPAL`** (School Principal): Full school visibility, student management (add/edit/delete/CSV), campus boundary editing, device lock reset, loafing resolution, DTR & locator slip approval, SF4, and audit logs (view-only on Academic Setup and Teacher Directory).
   - **`DEPT_HEAD`** (Department Head): Department oversight, classroom QR scanning, DTR & manual time log approval, exit pass / locator slip approval, loafing resolution, SF4, and read-only Student & Teacher directories.
   - **Teaching `TEACHER` (`can_handle_classes=True`)**: Assigned classroom QR scanning, class lists, adviser matrix, student exit passes (with hardcopy excuse letter photo/PDF upload up to 2 MB), Academic Records, Student Attendance, SF1/SF2 for assigned classes, personal campus GPS check-in, personal DTR & Manual Time Logs, and `My Attendance`. Homeroom advisers can also add/edit students strictly in their own advised section.
   - **Non-Teaching `TEACHER` (`can_handle_classes=False`)**: Focused personal workspace (Dashboard, Mobile Time In/Out, Geofence, personal Official Locator Slips, personal DTR & Manual Time Logs, `My Attendance`, Mobile School Calendar, and Notifications Bell), with all student and classroom tools hidden and blocked on the server.

4. **Official DepEd Forms, Notifications Inbox, SARDO Early-Warning & Desktop App**
   - Print-ready **DepEd SF1** (19-column School Register), **SF2** (Daily Attendance Report of Learners with 10-row monthly summary), **SF4** (39-column Monthly Learner Movement and Attendance), **Academic Records & Class Load Slips**, **Student & Personal Attendance Histories**, and **pure statutory CSC Form 48 (Daily Time Record / DTR)** enforcing the strict no-total rule, `DRAFT` watermark print/download lock until leader approval, and off-sheet **Manual Time Logs**. All downloadable documents use the unified **5 canonical formats only (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) plus Print**, with consistent **DepEd DMOS 3-logo branding** (`left_logo` top-left, `right_logo` top-right, `school_logo` bottom-left) across all DepEd/school documents.
   - **Real-Time Notifications Bell Inbox** (`UserNotificationReadState`, 7 role-scoped categories, 45-second polling, per-tab unread badges across Web and Mobile).
   - **30-Day SARDO Risk Tracker**, **Loafing Alerts**, **School Operations & Impact Summary**, **1-Click Emergency Roll-Call** (`/api/v1/campus/roll-call/`), and privacy-masked **DepEd Division Data Export** (selectable **30 / 60 / 90 days**, full-key HMAC-SHA256 coded privacy hashes) — all supporting the unified 5 export formats (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) plus Print across both Web and Mobile, accelerated by versioned server caching (`240s`), vector PDF QR cards, and short `60s` client download caches.
   - **Cross-Platform Desktop App (Electron — Windows, macOS & Linux)** (`AttendSure-Setup.exe` / `.dmg` / `.AppImage` / `.deb`), **Web/Desktop Server Connection Switcher** for 1-click Cloudflare Tunnel HTTPS & Local LAN switching, **Official 1080p+ PVC ID Card Studio** (DepEd Region X Student IDs & DepEd Order No. 31 Red/Blue/Yellow Employee IDs with single & bulk `.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp` ZIP packs, 1080p `.pdf`, Front+Back & Separate PVC Duplex Print), unified **AttendSure Brand System** (Deep Navy `#0B2D63`, Bright Azure `#007BFF`, Cobalt Blue `#0052B4`, Clean Surface `#F4F7FB`; `Plus Jakarta Sans` / `Inter` / `JetBrains Mono`), **3 Color Modes** (`Light`, `Dark`, `High-Contrast` / Mobile `Daylight`), pre-login **English / Filipino (`EN` / `FIL`)** switcher, interactive **Onboarding Tour**, and downloadable in-app **User Manual & Legal Policies**.
   - **Hardened Security:** Immediate JWT access-token revocation on password change/device reset (`RevocationAwareJWTAuthentication`), private `/media/` 12-hour HMAC signed URLs, two-person peer-review blocks on leader self-approval/self-resolution, proxy-aware rate limiting, and strict JSON error fallbacks on HTML/PDF/CSV exporters.

---

## Strict 3NF Database Structure (29 Custom Models)

AttendSure stores school records across **6 focused Django apps** (**29 custom 3NF models**, 30 including Django's `auth.User`) with zero duplicated columns and database-level integrity constraints:

- **`accounts` (6 models):** `UserProfile` (role, onboarding completion & tour flags, 5-strike login lockout), `Department`, `PositionTitle`, `TeacherProfile` (name, email, and active flag stay strictly in `auth.User`; stores 1-to-1 `bound_device_id`, `biometric_key_id`, `biometric_public_key`, and `biometric_key_algorithm`), `AuditLog`, and `UserNotificationReadState`.
- **`school` (10 models):** `SchoolYear`, `AdministrativeDivision`, `SchoolSettings`, `SchoolHoliday`, `Building`, `Room`, `GradeLevel`, `Subject`, `Section`, and `ClassPeriod` (with shared weekday helpers `expand_schedule_days` and `period_runs_on_weekday`).
- **`students` (4 models):** `AddressLocation` (normalized `barangay`, `municipality_city`, `province`), `Student` (personal info + plain-text guardian details for SF1; never duplicates section or grade level), `Enrollment` (links `Student` + `Section`, deriving school year and grade level from `Section`), and `StudentSubjectRecord`.
- **`attendance` (3 models):** `DailyAttendance` (unique per `Enrollment` + `attendance_date`), `ClassAttendance` (unique per `Enrollment` + `ClassPeriod` + `attendance_date`, plus `client_scan_uuid` for duplicate-safe offline sync), and `ExitPass` (enforces `ck_exitpass_xor_bearer` XOR check constraint, `PENDING_APPROVAL` leader approval flow, hardcopy excuse/memo proof attachment up to 2 MB, and live computed `pass_status`).
- **`campus` (6 models):** `CampusBoundary`, `TeacherDailyAttendance`, `TeacherLocationPing` (stores raw GPS + battery/network/app-state telemetry and computes `distance_meters` and `is_inside` dynamically), `LoafingIncident` (covers `TEACHER_OUTSIDE_GEOFENCE`, `TEACHER_SIGNAL_LOST`, `STUDENT_CUTTING_CLASS`, and `EXPIRED_EXIT_PASS`), `MonthlyTimeRecord` (CSC Form 48 submission and approval workflow), and `ManualTimeLogRequest` (teacher-submitted manual Arrival/Departure requests pending leader approval).
- **`reports` (0 models):** Read-optimized selectors, PDF/Excel/CSV/HTML export engines, and analytics for Dashboard, SF1, SF2, SF4, DTR, Academic Records, Student/Personal Attendance Histories, 30-Day SARDO Risk, Loafing Alerts PDF, Campus Impact, and Division Data Export.
- **`common/` (18 shared modules):** `audit.py`, `auth.py` (`RevocationAwareJWTAuthentication`, `TrustedAnonRateThrottle`), `cache_utils.py`, `device_crypto.py`, `exceptions.py`, `fields.py`, `gps.py`, `media.py` (12h signed URLs + Pillow decompression-bomb guard), `media_cleanup.py`, `pagination.py`, `permissions.py`, `phone.py`, `qr_signer.py`, `request_logger.py`, `security.py`, `sorting.py`, `time_utils.py`, and `validators.py`.

---

## Repository Structure

```text
AttendSure/
├── backend/                     # Django 6.1.1 + DRF 3.18.1 + SimpleJWT + Celery + Redis + PostgreSQL 16
│   ├── apps/
│   │   ├── accounts/            # Staff roles, TeacherProfile, 5-strike lockout, Notifications Inbox, AuditLog, tests
│   │   ├── school/              # School settings, sections, schedules, weekday rules, demo seeder
│   │   ├── students/            # Student directory, AddressLocation, Enrollment, StudentSubjectRecord, CSV import
│   │   ├── attendance/          # Signed QR scan, offline sync, adviser matrix, cutting detector, exit passes
│   │   ├── campus/              # Campus boundary, Haversine GPS + Jump Guard, check-in, loafing, manual time logs, roll-call
│   │   └── reports/             # SF1, SF2, SF4, DTR, Academic Records, Histories, SARDO & Loafing PDFs, Division Export
│   ├── common/                  # 18 shared security, auth, crypto, GPS, media, RBAC, and Manila-time helpers
│   ├── config/                  # settings.py, urls.py, legacy_urls.py, wsgi.py, asgi.py, celery.py
│   ├── attendsure_full_data.json # Clean UTF-8 loadable database fixture (7,764 records across 28 models)
│   ├── run_server.py            # Cross-OS native ASGI server launcher (Windows, macOS & Linux)
│   └── be.bat                   # Windows native backend quick launcher
├── web/                         # React 19 + TypeScript + Vite 8 Web Portal & Cross-OS Electron Desktop App
│   ├── electron/                # Electron main process, sandboxed print pipeline, preload bridge, dev-runner
│   └── src/
│       ├── components/dashboard/# Live Dashboard + SARDO Risk & 1-Click Emergency Roll-Call panel
│       ├── components/layout/   # Sidebar (17 tabs), Header (Notifications Bell, Alarms, Sync, Manual, Tour)
│       ├── components/scanner/  # Multi-camera webcam QR scanner (jsqr) with user-scoped offline queue
│       ├── components/tabs/     # Students, Teachers, Schedules, Academic Records, Histories, Geofence, Passes, DTR + Manual Logs, SF1/SF2/SF4, Users, Settings
│       ├── components/showcase/ # Pre-login overview (EN/FIL) & dev-only role preview launcher
│       ├── context/             # ThemeContext, ComplianceContext, AlertContext, SchoolContext
│       └── utils/permissions.ts # 5-profile Web access control matrix
├── mobile/                      # Expo (SDK 58) + React Native 0.88 staff companion app
│   ├── AGENTS.md                # Mobile architecture, navigation, theme tokens, and security guide
│   └── src/
│       ├── navigation/          # AppNavigator (@react-navigation/native-stack) + 5-tab MainTabNavigator + Notifications Bell
│       ├── screens/             # Dashboard, Scanner/Check-In, Geofence, Passes, Account, Matrix, Students, Teachers, Schedules, Users, Reports, Calendar, SARDO, Histories, Settings, Manual
│       ├── services/            # biometricService (Ed25519), deviceService, telemetryService, backgroundLocation, gpsJumpFilter, offlineQueue
│       ├── theme/tokens.ts      # Centralized palette & font tokens (Light / Dark / Daylight)
│       └── utils/permissions.ts # 5-profile Mobile access control matrix
├── deploy/                      # Hardened native Nginx (attendsure.app + X-Accel-Redirect), Cloudflare Tunnel, systemd & launchd templates
├── docs/                        # Complete Markdown system docs, 300-DPI diagrams (docs/diagrams/), and PDFs (docs/pdf/)
├── docs_pdf/                    # Clean PDF-only download bundle of every latest system document (including README & Setup Guide)
├── scripts/
│   ├── audit_codebase.py        # 8-gate automated codebase, RBAC (184 assertions), UI token, vocabulary & schedule auditor
│   ├── download_all_files.bat   # Windows 1-click master downloader (all 5 formats + docs PDFs + 300-DPI diagrams)
│   ├── download_all_files.py    # Cross-OS master downloader with strict semantic version validation
│   ├── export_docs_pdf.py       # Branded Chrome-headless Markdown + KaTeX + Mermaid PDF exporter
│   ├── export_diagrams.py       # Standalone 300-DPI manuscript diagram PNG & SVG exporter (docs/diagrams/)
│   ├── push_and_sync.ps1        # GitHub sync, semantic tag auto-increment & local clean snapshot script
│   ├── start_cloudflare_tunnel.ps1 # Windows native Cloudflare Tunnel (Quick & Named) launcher
│   ├── start_cloudflare_tunnel.sh  # macOS & Linux native Cloudflare Tunnel (Quick & Named) launcher
│   ├── start_all.bat            # Windows native multi-service launcher (Backend + Web + optional Tunnel/Mobile)
│   ├── start_all.sh             # macOS & Linux native multi-service launcher (Backend + Web + optional Cloudflare Tunnel)
│   └── database/                # Database check, index optimization, and seeding utilities
├── TEAMMATE_SETUP_GUIDE.md      # Zero-to-running local replica & remote https://attendsure.app deployment guide
└── start_demo.ps1               # One-command Windows native launcher (Local School Wi-Fi + Cloudflare Tunnel)
```

---

## Quickstart (Local Development)

### 1. Backend Setup & Demo Data

```bash
cd backend
python -m venv venv

# Windows PowerShell:
.\venv\Scripts\Activate.ps1
# macOS / Linux:
# source venv/bin/activate

pip install -r requirements.txt
python manage.py migrate
python manage.py seed_competition_demo
python manage.py runserver 0.0.0.0:8000
```

> **Seeded Staff Preview Accounts** (password: `AttendSure2026!`):  
> `demo_admin` (System Administrator) · `demo_principal` (School Principal) · `demo_dept_head` (Department Head) · `demo_teacher` (Teacher / Class Adviser)  
> One-click role preview buttons on the landing page work only when `DEBUG=True` or `ENABLE_JUDGE_DEMO=True`, and return `HTTP 404` when disabled in production.

### 2. Web Portal & Cross-OS Desktop App (Windows, macOS & Linux)

```bash
cd web
npm install
npm run dev               # Web portal at http://macasandig.attendsure.com.ph/ or http://localhost:5173/
npm run desktop:dev       # Launches Vite + Electron Desktop app together (Windows, macOS, Linux)
npm run desktop:build:win   # Builds Windows NSIS installer + Portable .exe into web/release/
npm run desktop:build:mac   # Builds macOS Apple Silicon + Intel .dmg & .zip into web/release/
npm run desktop:build:linux # Builds Linux AppImage & .deb into web/release/
```

### 3. Mobile App (Expo)

```bash
cd mobile
npm install
npx expo start
```

### 4. Dual-Mode Access: Remote (Cloudflare Tunnel) + Local School Network

AttendSure works simultaneously on **local school networks (zero internet required)** and **remote HTTPS via Cloudflare Tunnel** (so teachers and leaders can access the Web Portal, webcam QR scanner, and Mobile App from anywhere without opening router ports):

```powershell
# Option A (Recommended): Local PC + School Wi-Fi (LAN) + Zero-Account Cloudflare Quick Tunnel
# Serves Web Portal, /api/v1/, and /media/ over one HTTPS URL (https://<name>.trycloudflare.com)
.\start_demo.ps1
# Add -SyncMobileEnv to also write the live Cloudflare URL + local LAN IP into mobile\.env:
.\start_demo.ps1 -SyncMobileEnv

# Option B: Permanent Production Domain via Cloudflare Named Tunnel (https://attendsure.app)
.\start_demo.ps1 -Mode cloudflare -TunnelToken "<YOUR_CLOUDFLARE_TUNNEL_TOKEN>" -PublicUrl "https://attendsure.app"

# Option C: Local-Only School Wi-Fi / LAN Mode (no internet or tunnel needed)
.\start_demo.ps1 -Mode local
```

- **Standalone Cloudflare Tunnel & Cross-OS Launchers (Windows, macOS & Linux):**
  - Windows: `.\start_demo.ps1` / `.\scripts\start_cloudflare_tunnel.ps1` (or `scripts\start_tunnel.bat`)
  - macOS / Linux: `./scripts/start_all.sh --cloudflare --sync-mobile-env` (or `./scripts/start_cloudflare_tunnel.sh --sync-mobile-env`)
  - Local-Only School Wi-Fi (zero internet needed): `.\start_demo.ps1 -Mode local` (Windows) or `./scripts/start_all.sh --local` (macOS / Linux)
  - All launchers auto-detect the running Web Portal (port `80` / `5173` / `4173`) to tunnel Web + API + Media over one HTTPS domain, sync `endpoints.json` and `mobile/.env`, or support `--api-only` / `-ApiOnly` for port `8000` only.
- **Cross-OS Server Switching (Web, Electron Desktop & Mobile):**
  - **Web & Desktop (Windows / macOS / Linux):** Click **Server Connection** on Sign-In (or **Switch Server** inside **Settings -> Maintenance**) to switch between any Cloudflare Tunnel HTTPS link (`https://...trycloudflare.com` or custom school domain) and Local School LAN (`http://192.168.x.x:8000` or `.local` hostname), test live latency, or reset to Auto.
  - **Mobile (Android, iOS & Mobile Web):** When both `EXPO_PUBLIC_API_BASE_URL` (Cloudflare HTTPS) and `EXPO_PUBLIC_LOCAL_API_URL` (`http://<LAN-IP>:8000`) are configured, AttendSure Mobile automatically races both on startup—using instant local Wi-Fi on campus and switching to Cloudflare HTTPS remotely. Android uses the local-network config plugin (`mobile/plugins/withLocalNetworkSecurity.js`) and iOS uses `NSAllowsLocalNetworking` for seamless campus LAN + remote HTTPS roaming across both mobile OSes.

### 5. Native School Server Production Deployment (`https://attendsure.app` via Nginx + Cloudflare Tunnel)

AttendSure runs natively on Windows 10/11 (and macOS/Linux) using local PostgreSQL 16, Python `backend/venv`, `backend/run_server.py`, Nginx (`deploy/nginx.conf`), and native `cloudflared` with unified single-domain HTTPS routing:
- `https://attendsure.app/` → React Web Portal (`web/dist/` static build)
- `https://attendsure.app/api/v1/` → Django REST API (used by Web, Electron Desktop, and Mobile apps)
- `https://attendsure.app/media/` → Strictly protected media authorized by Django signed URLs / JWT and streamed via Nginx `internal; location /_protected_media/` (`X-Accel-Redirect`, zero public `/media/` alias)

```powershell
# 1. Configure backend/.env (set strong SECRET_KEY, PostgreSQL DB_PASSWORD, DEBUG=False, TRUST_CLOUDFLARE_HEADERS=True)
Copy-Item backend\.env.example backend\.env

# 2. Prepare PostgreSQL database, load full dataset fixture (or migrate), and collect static files
.\backend\venv\Scripts\python.exe backend\manage.py migrate --noinput
.\backend\venv\Scripts\python.exe backend\manage.py loaddata attendsure_full_data.json
.\backend\venv\Scripts\python.exe backend\manage.py collectstatic --noinput

# 3. Build the Web Portal production bundle into web/dist/
Push-Location web; npm run build; Pop-Location

# 4. Run natively (Local School Wi-Fi + Cloudflare Named Tunnel on https://attendsure.app):
.\start_demo.ps1 -Mode cloudflare -TunnelToken "<YOUR_CLOUDFLARE_TUNNEL_TOKEN>" -PublicUrl "https://attendsure.app"

# Or run local-only on school Wi-Fi (zero internet needed):
.\start_demo.ps1 -Mode local
```

See **[TEAMMATE_SETUP_GUIDE.md](TEAMMATE_SETUP_GUIDE.md)** for complete step-by-step local replica instructions, Cloudflare Dashboard rules, mobile build commands, and verification checks.

Native background service templates for every server OS:
- **Windows:** `.\scripts\install_backend_autostart.ps1` & `.\scripts\manage_backend_service.ps1`
- **Linux (`systemd`):** [deploy/attendsure-backend.service.example](deploy/attendsure-backend.service.example)
- **macOS (`launchd`):** [deploy/com.attendsure.backend.plist.example](deploy/com.attendsure.backend.plist.example)
- **Hardened Reverse Proxy & Named Tunnel:** [deploy/nginx.conf](deploy/nginx.conf) and [deploy/cloudflared-config.example.yml](deploy/cloudflared-config.example.yml)

---

## Verification & Automated Audit

All **224 backend automated tests** (**221** across the 5 core verification apps + **3** in `students`), ESLint (`npm run lint -- --quiet`), TypeScript checks across Web and Mobile, production Vite build, and all **8 repository audit gates** pass cleanly:

```bash
# 1. Run all Django unit and integration tests (224 passing tests)
cd backend
python manage.py check
python manage.py test apps.accounts apps.attendance apps.campus apps.school apps.reports apps.students

# 2. Type-check, lint, and build Web & type-check Mobile
cd ../web && npx tsc --noEmit && npm run lint -- --quiet && npm run build
cd ../mobile && npx tsc --noEmit

# 3. Run the 8-gate master codebase auditor (migrations, 20 canonical routes, 184 RBAC checks, dialogs, colors, vocabulary, schedules)
cd ..
python scripts/audit_codebase.py
```

---

## Documentation & Governance Policies

- **[Teammate Setup & Remote Deployment Guide](TEAMMATE_SETUP_GUIDE.md)** — Zero-to-running local replica setup (PostgreSQL + `attendsure_full_data.json` + media assets + demo accounts) and live `https://attendsure.app` Cloudflare Tunnel + Nginx + Mobile build guide.
- **Download-Ready PDF Bundle (`docs_pdf/` & `docs/pdf/`):** Every system document below (plus `README.pdf` and `TEAMMATE_SETUP_GUIDE.pdf`) is exported in branded A4 PDF format inside `docs_pdf/`.

- **[System Diagrams for Capstone Manuscript](docs/SYSTEM_DIAGRAMS_MANUSCRIPT.md)** — 10 thesis-ready figures (System Architecture, 3NF ERD, Use Case Diagram, DFD Level 0 & Level 1, Student QR & Teacher GPS Flowcharts, Dual-Mode Sequence Diagram, Cross-OS Network Topology, and 1080p PVC ID / Reporting Pipeline) with standalone 300-DPI PNG/SVG images in `docs/diagrams/` and PDF editions in `docs/pdf/`.
- **[Complete Step-by-Step User Manual](docs/USER_MANUAL.md)** — Detailed plain-English step-by-step staff guide with role checklists, local Wi-Fi & Cloudflare Tunnel setup across all OSes, 1080p Bulk ID downloads, troubleshooting, and glossary (synced with in-app Help on Web, Desktop & Mobile).
- **[System Calculations & Formulas Guide](docs/SYSTEM_CALCULATIONS_AND_FORMULAS.md)** — Complete plain-English math guide with worked numerical examples and source code references for GPS Haversine distance, drift buffer, SF1/SF2/SF4, CSC Form 48 DTR, SARDO risk, cutting/loafing timers, and dashboard percentages.
- **[Terms of Service](docs/TERMS_OF_SERVICE.md)** — Institutional agreement for Philippine public and private schools (5-role access, 1-to-1 phone binding, DepEd/CSC form integrity, zero vendor lock-in).
- **[Privacy Policy (RA 10173)](docs/PRIVACY_POLICY.md)** — Full Philippine Data Privacy Act of 2012 disclosures (data inventory, zero raw server biometrics, zero off-duty GPS, retention schedule, data subject rights, 72h NPC breach notice).
- **[Acceptable Use Policy](docs/ACCEPTABLE_USE_POLICY.md)** — Practical everyday rules for staff accounts, built-in camera QR scanning, bound smartphones, peer review, and printed/exported records.
- **[Data Privacy & School Compliance Guide](docs/DATA_PRIVACY_AND_COMPLIANCE_GUIDE.md)** — Ready-to-use DPO governance pack with regulatory matrix, PIA summary, printable DepEd SF1 Enrollment & Staff privacy acknowledgment forms, 72-hour breach response runbook, and admin checklist.
- **[Architecture, 3NF Schema & Security Guide](docs/ARCHITECTURE_AND_SECURITY.md)** — System diagram, 29-model 3NF schema, 5-role access matrix, signed QR & Ed25519 check-in security, and RA 10173 privacy safeguards.
- **[School & Competition Presentation Pack](docs/COMPETITION_PITCH_PACK.md)** — 10-slide presentation outline, 3-minute live walkthrough script, sustainability model, and reviewer Q&A guide.
- **[Final Capstone Defense Guide](docs/CAPSTONE_DEFENSE_GUIDE.md)** — Complete defense walkthrough, verified formulas, live scripts, 30 tough Q&As, and 1-page cheat sheet.
- **[Elite Defense Prep Guide](docs/ELITE_DEFENSE_PREP.md)** — Socratic chains, first-principles challenges, stress traps, and 7 live ambush drills.
- **[Web Portal & Desktop README](web/README.md)** — Web & Electron setup, environment variables, and scripts.
- **[Mobile App Developer Guide](mobile/AGENTS.md)** — React Navigation stack and 5-tab layout, theme token rules, offline queue design, and mobile security checks.
