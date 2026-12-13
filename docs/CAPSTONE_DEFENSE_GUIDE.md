# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Final Capstone Defense Guide

> **Official System Title:** `AttendSure: Geofencing System for Attendance and Loafing Monitoring`  
> **Document Version:** 1.0.2  
> **Defense Date:** December 16, 2026  
> **Last Updated:** December 11, 2026  
> **Codebase Verified:** `D:\AttendSure` (`backend/`, `web/`, and `mobile/`)  
> **Core Rule:** Every role, screen, button, cutoff, timer, and formula in this guide was read straight from the real AttendSure code. Nothing is guessed or made up.

---

### Quick Plain-English Dictionary (Technical Words You May Need to Say)

Keep these one-sentence explanations ready in case a panelist asks *"What does that word mean?"*:

- **GPS (Global Positioning System):** The built-in location chip inside a smartphone that tells the app where the phone is on a map.
- **Geofence:** An invisible circle drawn on a map around the school grounds so the system knows when a teacher is inside or outside campus.
- **QR Signature (HMAC-SHA256):** A secret digital stamp added to each student's QR code by the school server so nobody can type a fake student number and pass it off as real.
- **Offline Queue:** A safe temporary waiting list saved inside the teacher's phone or browser when the school internet drops, which uploads automatically once signal returns.
- **1-to-1 Phone Binding:** Linking one teacher account to one personal smartphone ID so a co-teacher cannot log in on another phone to time in for them.
- **Digital Key (Ed25519):** A private math key locked inside the teacher's own phone that signs their Time In and Time Out after they unlock their phone, without ever sending a photo or fingerprint to the server.
- **SARDO (Student At Risk of Dropping Out):** The official DepEd term for a learner who has repeated absences, lates, or cutting classes and needs early adviser help.
- **JWT Login Token:** A short-lived digital pass given to the app after sign-in so the user stays logged in securely without sending their password on every click.
- **Rate Limit:** A safety speed limit on the server that blocks someone from flooding the system with thousands of fake requests per minute.
- **Cache (Fast Memory):** Temporary storage on the server (10–30 seconds for live dashboards and 4 minutes for rendered PDF/office reports, keyed by role and live database version counters) plus a 60-second client download cache so busy screens and repeated document downloads open almost instantly—clearing automatically the moment any record changes.

---

## SECTION 1: How AttendSure Works (The Big Picture in Plain English)

### 1.1 Who Uses AttendSure (Real Internal School Roles Only)

AttendSure is strictly an **internal school operations and DepEd reporting system**. Only official school personnel have accounts. There are **5 synchronized staff role profiles** enforced identically across the Backend Server (`backend/common/permissions.py`), Web/Desktop App (`web/src/utils/permissions.ts`), and Mobile App (`mobile/src/utils/permissions.ts`), plus the special **Homeroom Adviser** assignment when a teacher is assigned to advise a section (`Section.adviser`):

| Staff Role Profile | Who This Person Is in School | What They Can Do | What They Cannot Do |
|---|---|---|---|
| **1. System Administrator (`ADMIN`)** | School ICT Coordinator or System Admin | Everything: school setup, school years, grade levels, sections, rooms, subjects, class schedules, holidays, user accounts, teachers directory, student records & CSV import, QR scanning, exit passes & locator slips, campus boundary editing, resetting bound phones, unlocking accounts, audit logs, SARDO & safety, DTR approval, and DepEd SF1, SF2, and SF4. | Cannot deactivate, delete, or downgrade their own admin account. |
| **2. School Principal (`PRINCIPAL`)** | School Head / Principal | Full school-wide oversight: view Dashboard, SARDO & Safety, Emergency Roll-Call, Division Export; full student management (add, edit, delete, CSV import); edit campus boundary; resolve loafing/cutting alerts; reset a teacher's bound phone; unlock locked accounts; approve teacher DTRs; clear loafing flags on DTR; approve/cancel locator slips; view Audit Logs; generate SF1, SF2, and SF4. | Academic Setup (schedules/sections) and Teachers Directory are **view-only**; cannot create/edit/delete User Accounts or edit School Profile / Maintenance tools. |
| **3. Department Head (`DEPT_HEAD`)** | Subject Department Head / Head Teacher | School and department monitoring: Dashboard, SARDO & Safety, Division Export, QR scanning, My Classes (can view all school classes), Advisory matrix, Student Directory (**view-only**), Teachers Directory (**view-only**), issue student exit passes, approve/cancel teacher locator slips, resolve loafing/cutting alerts, approve teacher DTRs, and generate SF1, SF2, and SF4. | Cannot edit students, delete students, import student CSVs, edit the campus GPS circle, reset a teacher's bound phone, clear DTR loafing flags, view Audit Logs, or open Academic Setup, User Accounts, or System Settings. |
| **4. Teaching Teacher (`TEACHER`, `can_handle_classes = True`)** *(+ Homeroom Adviser)* | Regular Classroom Teacher & Homeroom Adviser | Phone Time In/Out with campus GPS, QR scanning for assigned classes (online or offline), My Classes (mark manual status or Mark Unscanned Absent on Web), Advisory cutting monitor, Student Directory (**Homeroom Advisers** can add/edit students strictly in their **own advised section** — no delete and no CSV import), Student Academic Records & Attendance History (assigned sections), issue student exit passes, request own Official Locator Slip (`Pending Approval`), view own geofence status, view/submit own DTR & Attendance History, and generate SF1 and SF2 for assigned classes. *(Note: SARDO & Safety is visible to teaching teachers on Mobile for their assigned classes, and reserved for school leaders on Web.)* | Cannot view SF4 (school-wide summary), cannot edit students outside their own advised section, cannot delete students, cannot approve locator slips or DTRs, cannot resolve campus loafing alerts, cannot edit campus boundary, and cannot access Teachers Directory, Academic Setup, User Accounts, or System Settings. |
| **5. Non-Teaching Teacher / Staff (`TEACHER`, `can_handle_classes = False`)** | Registrar Staff, Guidance Staff, Librarian, or Non-Teaching School Personnel | Focused personal workspace only: Dashboard (own summary), Mobile Time In/Out (locked strictly to teacher check-in), Geofence (own campus status), Exit & Travel Passes (request own Official Locator Slip only), My DTR (view, file Manual Time Logs, and certify/submit own monthly DTR), My Attendance, School Calendar (view on Mobile), Notifications Bell, Profile & Alarms, and User Manual. | All classroom, student, QR scanning, class list, student exit pass, SF1/SF2/SF4, SARDO, Academic Setup, Teachers, and User Management tools are completely hidden and blocked on the server. |

---

### 1.2 How the Mobile App, Web Portal / Desktop App, and Backend Server Work Together

AttendSure is a **100% pure-software platform** with three connected parts. Schools do **not** buy special scanning machines, gate hardware, or plastic swipe cards. Everything runs on phones and computers the school and teachers already own.

```text
[ TEACHER'S PERSONAL PHONE ]           [ OFFICE / CLASSROOM PC OR LAPTOP ]
   AttendSure Mobile App                  AttendSure Web Portal / Windows Desktop App
   (Expo / React Native)                  (React + Electron .exe + Built-in Webcam)
   - On-device Phone Lock + GPS           - Webcam Student QR Scanning + Offline Queue
   - Back-camera Student QR Scan          - Live Campus Map (Streets + Satellite)
   - Offline QR & GPS Queues              - Bulk Student CSV Import & Academic Setup
   - Background Duty Heartbeat            - Official Printable SF1, SF2, SF4 & CSC Form 48 DTR
              \                                      /
               \      Secure HTTPS + Login Token    /
                v                                  v
            +------------------------------------------+
            |        ATTENDSURE BACKEND SERVER         |
            |  Django + PostgreSQL + Redis + Celery    |
            |  - Verifies signed QR codes & phone keys |
            |  - Computes GPS distance & status rules  |
            |  - Runs 15-min cutting & signal audits   |
            |  - Builds SF1, SF2, SF4, DTR & SARDO     |
            +------------------------------------------+
```

1. **The Mobile App (`mobile/` — Android & iOS via Expo / React Native):**
   - Lives on the teacher's own personal smartphone.
   - This is the **only place** where teachers Time In and Time Out, because only a teacher's personal phone has their **1-to-1 bound device ID**, their **on-device phone lock** (face unlock, fingerprint, or PIN/pattern), and their **live GPS chip**.
   - Teachers also use the phone's back camera to scan student QR ID cards inside the classroom—even with **zero internet**—and submit Official Locator Slips or Student Exit Passes on the go.
2. **The Web Portal & Cross-OS Desktop App (`web/` — Windows, macOS & Linux Browser + Electron Desktop App):**
   - Runs in any modern browser (Chrome, Edge, Safari, Firefox on Windows, macOS, Linux, or ChromeOS) or as a native installed Desktop App (`AttendSure-Setup.exe` / Portable on Windows, `.dmg` / `.zip` on macOS Apple Silicon & Intel, `.AppImage` / `.deb` on Linux), complete with a Sign-In **Server Connection** switcher for 1-click Cloudflare Tunnel HTTPS & Local LAN switching.
   - Built for classroom laptop/PC webcam QR scanning and heavy office work: setting up school years and schedules, bulk-importing students from CSV files, viewing the live Leaflet satellite campus map, approving DTRs, printing official **DepEd SF1, SF2, SF4, CSC Form 48 DTR**, and bulk-exporting **1080p+ DepEd Region X Student IDs & DepEd Order No. 31 Employee IDs** (`.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp` ZIP packs, 1080p `.pdf`, Front + Back & Separate PVC Duplex prints).
   - *Manuscript Diagrams Reference:* See [`SYSTEM_DIAGRAMS_MANUSCRIPT.md`](SYSTEM_DIAGRAMS_MANUSCRIPT.md) (and standalone 300-DPI figures in `docs/diagrams/`) for all 10 architecture, 3NF ERD, Use Case, DFD, Flowchart, Sequence, Network Topology, and Reporting diagrams.
3. **The Backend Server (`backend/` — Django + PostgreSQL + Redis + Celery):**
   - Acts as the single "brain" and source of truth behind `/api/v1/`.
   - Verifies every student QR signature, checks every teacher's phone key and GPS coordinates, blocks duplicate or tampered check-ins, runs automatic background checks every **15 minutes** for cutting class and lost teacher phone signals, and calculates all official DepEd reports and SARDO risk scores using real Manila time (`Asia/Manila`, UTC+8).

---

### 1.3 A Simple "Day in the Life" Walkthrough (7:00 AM to 5:00 PM)

1. **7:15 AM — Teacher Arrives & Times In (Mobile App):**
   - Ms. Santos walks inside the school gate and opens AttendSure on her bound personal smartphone.
   - She taps **Time In (Start Duty)**. The app checks that her phone's GPS is inside the school boundary (default **150 m** circle plus up to **35 m** GPS drift buffer) and asks her to unlock with her phone's built-in face unlock, fingerprint, or PIN.
   - Her phone signs the check-in mathematically using her private key (zero face photo is ever taken or sent). The server records her **AM Arrival: 7:15 AM (On Time)** and starts a quiet, battery-saving background campus heartbeat every **2.5 minutes (150 seconds)**.
2. **7:30 AM — First Period Student QR Scanning (Online or Offline):**
   - In Grade 10 – Rizal, Ms. Santos opens **QR Scanner** on either her classroom laptop webcam or her phone.
   - Students flash their printed AttendSure QR ID card. Each card carries a **signed QR code** generated by the school server.
   - Within a fraction of a second, the student's photo and name appear on screen so Ms. Santos sees with her own eyes that the person holding the card is the real student.
   - **If school Wi-Fi drops:** The scan saves safely into the **Offline Queue** on her phone or laptop and uploads automatically every **12–15 seconds** (or right when Wi-Fi returns), keeping the exact original scan time.
   - Students scanning up to **7:45 AM** (within the **15-minute grace**) are marked **Present**; students scanning at **7:46 AM** or later are marked **Late**.
3. **8:00 AM – 3:00 PM — Live Campus Duty & Cutting-Class Monitoring (Automatic):**
   - While Ms. Santos teaches inside her classroom, her phone sends quiet battery-saving GPS updates every **2.5 minutes** even when she is standing still. On the Principal's Web **Live Boundary Map**, her pin stays green (**On Campus**).
   - Every **15 minutes**, the server automatically checks two things:
     - **Student Cutting Class:** Did any student scan Present in Period 1, then disappear in Period 2 or Period 3 without an approved Exit Pass? If yes, a cutting-class alert pops up for the adviser and school leaders. (If that student walks in late and scans their QR, the alert automatically clears to **Returned**.)
     - **Teacher Campus Duty:** Did any clocked-in teacher stay outside school grounds for **10 minutes** without a Locator Slip, or did their phone stop sending GPS pings for **15 minutes**? If yes, an alert appears on the Principal's screen showing the teacher's last battery level and network status.
4. **10:30 AM — Student Exit Pass & Teacher Official Locator Slip:**
   - A Grade 10 student feels sick and has a written excuse letter on file. The adviser opens **Exit & Travel Passes**, attaches a photo/PDF of the excuse letter (up to 2 MB), and issues a **Student Exit Pass** valid until 1:00 PM. Now the student will **not** be falsely marked as cutting class during Period 3 and Period 4.
   - At 1:30 PM, Mr. Cruz needs to submit documents to the DepEd Division Office. He submits a **Teacher Official Locator Slip** on his phone. The Principal taps **Approve**. Now the system knows Mr. Cruz is officially outside campus (**Authorized Outside**) and will **not** trigger a loafing alert while he is away.
5. **4:55 PM — End of Class & Unscanned Check:**
   - Before leaving class, teachers open **My Classes** (Web) or **Class List & Matrix** (Mobile) and tap **Mark Unscanned Absent**. Any student who never scanned is marked **Absent**—unless they have an active Exit Pass, in which case the system automatically marks them **Excused**.
6. **5:05 PM — Teacher Times Out (Mobile App):**
   - Ms. Santos taps **Time Out (End Duty)** on her phone, verifies with her phone lock inside campus, and her **PM Departure: 5:05 PM** is saved. Background GPS tracking stops right away so her personal location is **never** tracked after work hours.
7. **End of Month — Official DepEd Reports & Teacher DTR (Web / Desktop App):**
   - With a few clicks, advisers print ready-to-submit **SF1 (School Register)** and **SF2 (Daily Attendance Report of Learners)** with official DepEd diagonal/X/triangle marks and Average Daily Attendance math already done.
   - The Principal prints school-wide **SF4 (Monthly Learner's Movement and Attendance)**, reviews the 30-day **SARDO** early-warning list, and approves every teacher's **Civil Service Form No. 48 (DTR)** for printing or PDF export.

---

## SECTION 2: Every Tab and Screen Explained (Web + Mobile)

### 2.1 Web Portal & Windows Desktop App (`web/`)

#### A. Pre-Login Pages & Global Shell Tools (Always Available)

| Screen / Tool Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **Splash Screen** (`SplashScreen`) | Everyone opening Web/Desktop | Shows the animated AttendSure radar logo while the app loads saved settings and checks the server connection. | Automatic transition (no buttons). | "This launch screen loads the school's theme and checks the server before opening AttendSure." |
| **Landing / Overview Page** (`StartupShowcasePage`) | Visitors / Staff before sign-in | Introduces AttendSure before login and shows live system highlights. In local demo/testing mode only, it can also show quick role preview buttons (automatically turned off in production). | `Teacher Sign In`, Theme switcher (`Light` / `Dark` / `High-Contrast`), Language switch (`EN` / `FIL`), dev-only Demo Role Launcher. | "This welcome page introduces AttendSure and guides school staff straight into the secure sign-in screen." |
| **Staff Sign-In Page** (`AuthPage`) | All 5 Staff Roles | Lets verified school staff sign in with their username or Employee ID and password. Warns if Caps Lock is on, enforces a 5-strike lockout timer, and includes a **Server Connection** switcher for Cloudflare Tunnel HTTPS or Local School LAN across Windows, macOS, and Linux. | Username / Employee ID input, Password input + Show/Hide eye icon, `Sign In`, `Server Connection` modal (Cloudflare HTTPS / LAN + live ping test), Theme switcher. | "This login screen verifies official school staff accounts, blocks password guessing, and lets any Windows, macOS, or Linux device switch cleanly between Local School LAN and Cloudflare Tunnel HTTPS." |
| **Top Header & Global Modals** (`Header`, `NotificationsSheetModal`, `CompleteProfileModal`, `ProfileModal`, `ScheduleAlarmModal`, `UserManualModal`, `LegalPoliciesModal`, `OnboardingTour`) | All 5 Staff Roles | Sits at the top of every screen to show online/offline status, pending offline scans, live **Notifications Bell Inbox** (7 role-scoped categories with 45-second polling, per-tab sidebar badges, and persistent `UserNotificationReadState`), schedule alarms, color themes, personal Teacher ID QR pass, profile editing, searchable **User Manual** (downloadable in all 5 formats + Print), **Legal Policies** (Terms of Service, Privacy Policy, Acceptable Use Policy — downloadable in all 5 formats + Print), and an interactive guided tour. Forces first-time users with incomplete profiles to finish their details before proceeding. | `Notifications Bell` (`Mark All Seen`, jump straight to pending DTRs/passes/alerts), `SyncStatusBadge` (manual sync), `My ID Pass` (5-format Download / Print / Copy ID), `Help` (User Manual + Download/Print), `Legal Policies` (Terms / Privacy / AUP + Download/Print), `Alarms` dropdown (On/Off + 3 Test Alarm buttons + Snooze 5 min), Theme cycle (`Light` / `Dark` / `High-Contrast`), User Menu (`My Profile`, `User Manual & Help`, `Replay Animated Guide`, `System Settings`, `Sign Out`). | "The top bar keeps real-time role-scoped notifications, offline sync status, schedule alarms, color themes, personal profile tools, and downloadable user manual and privacy policies one click away on every page." |

---

#### B. All 17 Authenticated Main Sidebar Tabs (`web/src/components/layout/Sidebar.tsx`)

##### Group 1: OVERVIEW

| Screen / Tab Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **1. Dashboard** (`dashboard`) | All 5 Staff Roles *(scoped to own data for Teachers; personal-only for Non-Teaching)* | Gives a live snapshot of today's school attendance, teachers currently on duty, open cutting/loafing alerts, and active exit passes. Updates automatically every 20 seconds and includes an hourly scan chart, recent scans, and a month calendar. | `Refresh`, Quick Action shortcuts (filtered by role), clickable Calendar dates, links to Alerts and Passes. | "This dashboard gives school leaders and teachers a live, auto-refreshing overview of today's attendance, on-duty teachers, and active alerts." |
| **2. SARDO & Safety** (`impact`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD` | Shows 5 school impact summary cards, a downloadable **School Operations & Impact Summary**, a 30-day **SARDO** dropout early-warning table, an **Emergency Evacuation Campus Roll-Call** checklist, and a privacy-masked **DepEd Division Data Export** tool (selectable **30 / 60 / 90 days**). | `Refresh`, `Export Impact Summary` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print), `Open Emergency Roll-Call` (search + Safe checkboxes + 5-format Export/Print), `Mask Personal IDs (RA 10173)` switch, **Last 30 / 60 / 90 Days** selector, `Export Division Data` (all 5 formats + Print), Grade / Section / Risk Level (`Critical SARDO`, `Early Warning`) / Search filters, `Show Top 12 / Show All`, `Export SARDO Risk` (all 5 formats + Print). | "This screen flags students at risk of dropping out over the last 30 days, provides a live emergency evacuation headcount, and exports operations summaries and division-ready data with optional privacy masking." |

##### Group 2: CLASSROOM

| Screen / Tab Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **3. QR Scanner** (`classroom-scanner`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Turns any laptop or PC webcam into a fast classroom QR scanner (about 15 frames per second) with multi-camera switching, inverted/dark QR decoding, distinct audio chimes, and a 3-second duplicate cooldown. Shows the student's face photo right away to stop card sharing and automatically saves scans into the user-scoped offline queue if Wi-Fi drops. | Class Period selector (`Scheduled Today` vs `Other Days`), Camera switcher, Sound/Mute toggle, `Retry Camera`, 1-click `Manual Class List` shortcut, Manual QR payload box + `Verify`, `Sync Offline` button, live Session Scans feed. | "This screen lets the teacher scan signed student QR IDs using any laptop or USB webcam, with photo verification, a 1-click manual fallback, and automatic offline queue saving." |
| **4. My Classes** (`my-classes`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD` *(can toggle `All School Classes`)*; Teaching `TEACHER` *(own classes only)* | Shows the full class list for each period and lets teachers check who is Present, Late, Absent, or Not Scanned yet. Teachers can also manually fix a student's status (if a card was forgotten), mark all unscanned students absent in one click, or print/download class lists and QR ID cards. | `My Classes / All School Classes` toggle (leaders), Class Period picker, Status filter pills (`All`, `Present`, `Late`, `Absent / Cutting`, `Not Scanned`), Search, Manual Status dropdown (`Present`/`Late`/`Absent`/`Excused`) & Clear button, `Mark Unscanned Absent`, Row checkboxes, `View QR ID Pass` (5-format Download + Print), `Export` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print), `Print Pack` (`Complete Teacher Packet`, `Class Schedule`, `Class List`, `Student QR ID Cards`). | "This screen lets the teacher manage their live class list, manually record attendance when needed, mark unscanned students absent in one click, and print or download official student QR IDs." |
| **5. Advisory** (`advisory-monitor`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Displays a side-by-side grid of every student in a section across every class period of the day. Makes it immediately obvious if a student attended Period 1 but skipped Period 2 or Period 3. | Section selector, Filter pills (`All Students`, `Cutting Class`, `Not Seen Today`), Search box, `Export` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print; auto-refreshes every 20 seconds). | "This screen gives homeroom advisers a period-by-period grid of their section so they can spot class cutting across subjects right away." |
| **6. Students** (`students`) | `ADMIN` & `PRINCIPAL` *(full add/edit/delete/CSV)*; `DEPT_HEAD` *(view-only)*; Homeroom Adviser `TEACHER` *(add/edit own advised section only)* | Central directory of all enrolled and transferred-in learners with their complete DepEd SF1 details (12-digit LRN, address, guardian contact, 4Ps, IP, LWD, Balik-Aral). Supports single-student entry, bulk CSV import up to 2,000 rows, multi-page directory exports, and single or **Bulk 1080p+ DepEd Region X Student ID** downloads (`.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp` ZIP, `.pdf`) & PVC duplex prints. | Grade-grouped Section filter, Search, Page size selector, `Add Student` (4-tab SF1 modal), `Import CSV`, `Bulk Student IDs (1080p)`, `Export`, `Print Pack`, row buttons (`Academic Record`, `Attendance History`, `QR Pass` with 1080p Image Menu, `Edit`, `Delete`). | "This screen manages the official DepEd learner directory, supports bulk enrollment imports, and bulk-exports 1080p+ DepEd Region X Student IDs in PNG, JPEG, JPG, WEBP, BMP, and PDF formats." |
| **7. Academic Records** (`academic-records`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Lets teachers and school heads look up any student's enrollment load slip and multi-year academic history (aligned with DepEd SF10) across school years. | School Year / Grade / Section / Status / Sort (`A–Z` vs `DepEd Male–Female`) / Search filters, bulk `Print` / `.pdf` / `.xls` / `.csv` / `.doc` / `.json` export; inside student view: `Enrollment & Class Load Slip` tab, `Multi-Year Academic History` tab, Senior High semester filter, `Print` / `.pdf` / `.xls` / `.csv` / `.doc` / `.json`. | "This screen lets staff review and export each student's class load slip and multi-year enrollment history." |
| **8. Student Attendance** (`student-attendance-history`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Shows long-term student attendance totals and daily logs across any date range (all time, school year, quarter, month, or custom dates). Clicking any student opens their month-by-month attendance timeline. | Academic filter bar + Date presets (`All Time`, `School Year`, `Quarter`, `Month`, `Custom Range`), `Per-Student Totals` vs `Daily Attendance Logs` toggle, Pagination, `Print` / `.pdf` / `.xls` / `.csv` / `.doc` / `.json`; inside student timeline: School Year & Status filters + unified 5-format exports. | "This screen tracks every student's attendance history across quarters and school years, with unified PDF, Excel, CSV, Word, and JSON exports." |
| **9. Teachers** (`teachers`) | `ADMIN` *(full add/edit/delete + Reset Phone)*; `PRINCIPAL` *(view-only + Reset Phone)*; `DEPT_HEAD` *(view-only)* | Lists all teaching and non-teaching staff with their department, Employee ID, active status, and 1-to-1 smartphone link. Supports single and **Bulk 1080p+ DepEd Order No. 31 Employee IDs** (Red / Blue / Yellow tiers, Front + Back, Back Verification QR) across `.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp` ZIP, `.pdf`, and Print, plus resetting bound phones. | Department filter, Status pills, Search, Pagination, `Add Teacher`, `Edit`, `View ID Pass` (1080p Image Menu + PDF/Print), `Bulk Employee IDs (1080p)`, `Reset Phone Lock`, `Print Pack`, `Export`. | "This screen manages the school's teacher directory, unlinks replacement phones safely, and bulk-exports official 1080p+ DepEd Order No. 31 Employee ID cards." |
| **10. Academic Setup** (`schedules`) | `ADMIN` *(full CRUD)*; `PRINCIPAL` *(view-only)* | Configures the school's entire timetable structure across 7 setup tabs: Sections & Advisers, Schedules & Subject Teachers, Subjects, Classrooms, Grade Levels, School Years, and Holidays/Suspensions. Checks live for double-booked teachers, sections, or rooms before saving. | Section filter, Homeroom Adviser banner (`Change Adviser`), Search, `Print Pack`, and 7-tab `Academic Setup` modal (`Sections & Advisers`, `Schedules & Subject Teachers`, `Subjects`, `Classrooms`, `Grade Levels`, `School Years`, `Holidays`) with live conflict checks. | "This screen lets the Administrator set up school years, sections, advisers, class schedules, and holidays while automatically blocking schedule conflicts." |

##### Group 3: GEOFENCING & PASSES

| Screen / Tab Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **11. Geofence & Loafing** (`geofence`) | All 5 Staff Roles *(Edit Boundary & Reset Phone: `ADMIN`/`PRINCIPAL`; Resolve Alerts & Cutting Audit: `ADMIN`/`PRINCIPAL`/`DEPT_HEAD`; Read-only: `TEACHER`)* | Monitors teacher campus presence across 3 sub-views: **Live Boundary Map** (interactive Leaflet street/satellite map with color-coded teacher pins, phone battery/GPS health, and draggable campus center pin), **Campus Alerts** (outside-campus, signal-lost, cutting-class, and expired-pass alerts), and **Location History** (searchable, cached GPS audit log with a floating portal-fixed Export menu that never gets clipped). Auto-refreshes every 10 seconds. | Sub-tabs (`Live Boundary Map`, `Campus Alerts`, `Location History`); Map controls (`Show All`, `Streets/Satellite`, `Use My GPS`, drag center pin, Radius slider `20–5000m`, `Save Boundary`); Teacher table (`Reset Phone Lock`); Alerts (`Run Student Cutting Audit`, `Export Alerts` in all 5 formats + Print, Remarks input, `Confirm`, `Returned`, `Excuse`); History (`Export` in `.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print with DepEd DMOS 3 logos). | "This screen shows teachers live on a campus map, lets the principal adjust the school boundary, manages campus alerts, and exports filtered Location History in all 5 formats." |
| **12. Exit & Travel Passes** (`gate-passes`) | All 5 Staff Roles *(Student Exit Passes: Leaders & Teaching `TEACHER`; Official Locator Slips: All 5; Approve/Cancel: Leaders)* | Manages two official passes: **Student Exit Passes** (issued by teachers/advisers with an optional written excuse letter upload up to 2 MB) and **Teacher Official Locator Slips** (for off-campus DepEd errands so teachers aren't flagged outside campus). Generates a printable QR clearance slip for each pass and enforces two-person peer review on leader slips. | Status pills (`All`, `Pending Approval`, `Active`, `Returned`, `Overdue`, `Cancelled`), Search, `Issue Student Exit Pass`, `Request Locator Slip`, Proof photo/PDF attachment (up to 2 MB), `Approve`, `Mark Returned`, `Edit`, `Cancel`, `Delete`, `View/Print QR Exit Slip`. | "This screen issues trackable student exit passes and approved teacher locator slips with attached proof documents so legitimate departures are properly excused." |
| **13. DTR / My DTR** (`dtr`) | All 5 Staff Roles *(Leaders can switch across all teachers & approve; `TEACHER` sees own DTR only)* | Automatically fills out the official dual-copy **Civil Service Form No. 48 (Daily Time Record)** in strict statutory CSC layout (no extra non-CSC banners or altered columns) from verified phone Time In/Out logs and afternoon GPS pings, calculating monthly days present and undertime. Includes the off-sheet **Manual Time Logs (`ManualTimeLogPanel`)** workflow for pending Department Head approval, enforces the strict no-total rule on incomplete days, and locks printing/downloads behind a `DRAFT` watermark until a school leader approves it. | Teacher switcher (leaders), Month & Year selectors, `Front & Back` / `Front Only` / `Instructions` view toggle, Official Working Hours fields, `Manual Time Logs` (`File Manual Time Log`, `Approve`, `Reject`, `Cancel`), clickable red `(!)` loafing review modal (Admin/Principal), `Certify & Submit` (teacher), `Approve DTR` (leader), `Page Setup`, `Print`, Export (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`). | "This screen automatically builds each teacher's official Civil Service Form 48 DTR in exact statutory CSC format from verified check-ins, manages leader-approved manual time logs, and locks final printing and downloads until leadership approves it." |
| **14. My Attendance** (`my-attendance-history`) | All 5 Staff Roles | Gives every teacher and staff member a personal lifetime log of their own Time In, Time Out, late arrivals, early outs, and official passes, with summary counters and printable exports. | Date range presets (`All Time`, `Current SY`, `This Month`, `Custom`), Status filter, Pagination, `Print`, `.pdf`, `.xls`, `.csv`, `.doc`, `.json`. | "This screen lets any teacher review and export their own complete attendance history from day one." |

##### Group 4: ADMINISTRATION

| Screen / Tab Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **15. DepEd Reports** (`reports` — `SF1`, `SF2`, `SF4`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD` (`SF1`, `SF2`, `SF4`); Teaching `TEACHER` (`SF1`, `SF2` only) | Generates print-ready official DepEd school forms with the 3 official letterhead logos, audit tracking ID stamp, zoom/page controls, and real-time calculations: **SF1** (School Register), **SF2** (Daily Attendance with official diagonal/X/triangle marks & ADA), and **SF4** (School-Wide Monthly Movement & Attendance). Print, PDF, Excel, Word, and CSV always export the complete, unfiltered official form even when on-screen search is active. | Form tabs (`Form 1`, `Form 2`, `Form 4`), Section / School Year / Month / Year / Search controls, SF1 `One List` vs `By Sex` toggle, Zoom (`Fit Screen`, `35%–140%`), `Page Setup`, `Print`, Export (`PDF`, `Excel`, `CSV`, `Word`, `JSON` — Download or `Save As`). | "This screen turns daily QR scans automatically into official, print-ready DepEd SF1, SF2, and SF4 reports with zero manual tallying." |
| **16. User Accounts** (`users`) | `ADMIN` only | Creates and manages login accounts, assigns one of the 5 role profiles, controls teaching vs. non-teaching access, checks for duplicate usernames/emails/phone numbers in real time, and lets the Admin deactivate or unlock staff accounts. | Role filter, Teaching Status filter, Search, Pagination, `Add User`, `Edit`, `Delete` (blocks self-delete and self-demotion; immediately revokes active tokens), password strength validation (8+ characters with letters and numbers). | "This screen lets the System Administrator manage staff login accounts and enforce strict role-based permissions across the school." |
| **17. System Settings** (`settings`) | `ADMIN` *(all 4 sub-tabs)*; `PRINCIPAL` *(School Profile read-only + Audit Logs)* | Central control panel containing **One-Click System Fixes** (live DB health, run cutting audit, clear cache, unlock locked accounts), **School Profile & Settings** (school metadata, Principal assignment, campus coordinates, and 3 official transparent PNG letterhead logos), and **System Audit Logs** (tamper-evident history of logins, edits, exports, and approvals). | Sub-tabs (`One-Click System Fixes`, `School Profile & Settings`, `System Audit Logs`, `Show All`); Maintenance (`Run Student Cutting Audit`, `Clean System Memory`, `Check Camera QR & Campus GPS`, `Unlock Teacher Accounts`); School Profile (`Save`, upload/remove 3 logos); Audit Logs (25 action filters, date filter, search, `Export` in `.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print). | "This screen lets the Administrator maintain school branding and system health, while giving both the Admin and Principal full visibility into every logged action in the Audit Trail." |

---

### 2.2 Mobile App (`mobile/` — Android & iOS)

#### A. Pre-Login Screen

| Screen Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **Login Screen** (`LoginScreen`) | All 5 Staff Roles (before sign-in) | Displays the school's logo and name, lets staff sign in with their username/Employee ID and password, and enforces a 30-second cooldown after 5 wrong attempts. Also supports offline startup if the teacher is already logged in. | Username input, Password input + eye toggle, `Sign In`. *(Hidden admin shortcut: tapping the school logo **7 times within 3 seconds** opens `ServerConfigModal` to change server URL during setup.)* | "This screen securely signs teachers into their bound personal smartphone and remembers their session even if they open the app without internet." |

---

#### B. All 5 Bottom Floating Pill Dock Tabs (`mobile/src/navigation/MainTabNavigator.tsx`)

| Bottom Tab / Screen Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **1. Overview** (`DashboardScreen`) | All 5 Staff Roles *(student cards hidden for Non-Teaching)* | The teacher's daily home screen showing live duty status (On Campus / Outside / Off Duty), a one-tap main action button, today's AM/PM DTR times, today's class attendance counts, offline queue status, and quick shortcuts. Auto-refreshes every 30 seconds and pops up a vibrating Campus Alert modal if a clocked-in teacher walks outside campus. | Primary CTA (`Time In on Campus` / `Scan Student QR` / `View My Daily Time Record`), `Refresh`, `SyncStatusBadge`, Today's Class Summary card, Quick Actions grid, `More School Tools`. | "This home screen tells the teacher right away if they are timed in inside campus, shows today's class summary, and gives one-tap access to scanning and DTR." |
| **2. Scanner / Time In/Out** (`ScannerScreen` — `StudentQrScannerMode` & `TeacherCheckInMode`) | All 5 Staff Roles *(Non-Teaching locked to `Time In/Out` only)* | Combines two modes in one fast tab: **Student QR** (uses the phone's back camera to scan student QR IDs with a 3-second cooldown and automatic offline queue fallback) and **Teacher Time In / Out** (checks bound phone, on-device phone lock, signed Ed25519 key, and live GPS inside campus). | Mode toggle (`Student QR` \| `Teacher Time In / Out`); in QR mode: Class Period pills, `Sync Offline` bar, camera viewfinder, live photo/status result card; in Teacher mode: `Time In (Start Duty)` / `Time Out (End Duty)` chips, `Verify & Time In/Out`, `Cancel Verification`. | "This screen lets teachers both clock in with their phone lock and campus GPS, and scan student QR IDs with their back camera even without internet." |
| **3. Geofence** (`GeofenceStatusScreen`) | All 5 Staff Roles *(Edit Boundary & Reset Phone: `ADMIN`/`PRINCIPAL`; Resolve Alerts & Run Audit: Leaders)* | Displays a live **Campus Radar** showing the teacher's exact distance in meters from the school center, GPS accuracy, and background heartbeat status. School leaders also see Campus Alerts, a live directory of teachers with battery/network/GPS status, and the last 20 location checks. | `Check My Campus Location`, quick links (`Scanner`, `Passes`), `Edit Campus Circle & Center` (Admin/Principal: lat/lng/radius + `Use My Current GPS`), Alerts (`Run Campus Audit`, `Excuse`, `Confirm`), Live Teachers (`Reset Phone` for Admin/Principal), expandable Recent Location Checks. | "This screen shows a live radar of the teacher's exact distance from campus and lets school leaders monitor campus alerts and teacher phone health." |
| **4. Passes** (`GatePassScreen`) | All 5 Staff Roles *(Student Exit Passes: Teaching & Leaders; Official Locator Slips: All 5; Approve/Cancel: Leaders)* | Lets teachers issue Student Exit Passes or request Official Locator Slips right from their phone, including snapping a camera photo or attaching a PDF proof file (up to 2 MB), and lets staff download or print the filtered Exit & Travel Passes Log. Tapping any pass opens its digital QR clearance slip (also downloadable in all 5 formats + Print) and return/approval controls. | Status chips (`Pending Approval`, `Active`, `Overdue`, `Returned`, `Cancelled`, `All`), Search, `New Pass / Locator Slip` (Camera / Gallery / PDF up to 2 MB), `Download Exit Passes Log` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print), Pass Detail modal (`Approve Official Locator Slip`, `Mark Returned to Campus`, `Edit`, `Cancel Pass`, `Delete`, `Download Exit Slip` + Print). | "This screen lets teachers file student exit passes or official locator slips on their phone, approve them in seconds, and download either the full log or individual QR clearance slips." |
| **5. Account** (`MenuScreen`) | All 5 Staff Roles | Acts as the teacher's profile hub and navigation drawer with 3 sub-tabs (**INFO**, **TOOLS**, **ACCOUNT**) plus an instant 3-mode color switcher (`Light`, `Dark`, and bright outdoor `Daylight` high-contrast mode). | Top-right Settings gear, `Light / Dark / Daylight` switcher, `INFO` / `TOOLS` / `ACCOUNT` tabs, role-filtered tool shortcuts, `User Manual & Quick Fixes`, `Replay Animated Guide`, `Edit Profile & Password`, `Sign Out` (warns if unsynced offline QR scans exist). | "This account hub gives teachers quick access to all role-allowed school tools, outdoor Daylight mode, and their personal profile settings." |

---

#### C. All 13 Mobile Account Sub-Screens (Opened from `Account -> Tools` or Dashboard Quick Actions)

| Sub-Screen Name | Who Uses It | What It Does (Plain English) | Key Actions / Buttons | One-Sentence Explanation to Say to the Panel |
|---|---|---|---|---|
| **1. Class List & Matrix** (`AdvisoryMatrixScreen`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Shows each section's class list and period-by-period cutting matrix for today or the previous school day. Lets teachers mark all unscanned students absent in one tap. | Section switcher, `Today / Prev School Day`, Period chips, `Mark Unscanned Absent`, `All / Cutting Class` filter, Search, checkboxes, `Schedule`, `Print / Share`. | "This mobile screen shows the live class list and lets teachers mark unscanned students absent right from their phone." |
| **2. Students Directory** (`StudentsScreen`) | View: Leaders + Teaching `TEACHER`; Add/Edit: `ADMIN`, `PRINCIPAL`, Homeroom Adviser (own section); Delete: `ADMIN`, `PRINCIPAL` | Searchable list of students with Male/Female/Section counters and instant access to every learner's signed QR ID code on screen. Authorized staff can add or edit learner records using a 3-tab DepEd SF1 form. | Search, Section & Status chips, `Add` (3-tab form: Basic Info with photo & live 12-digit LRN check, Address & Family, DepEd SF1), tap student -> Detail & QR ID Pass modal, `Edit`, `Delete`. | "This screen lets advisers look up students, display a student's official QR pass on screen, and update SF1 details for their own section." |
| **3. Teachers** (`TeachersScreen`) | `ADMIN` *(full CRUD + Unlink Phone)*; `PRINCIPAL` *(view + Unlink Phone)*; `DEPT_HEAD` *(view-only)* | Mobile directory of school personnel with filters for Teaching, Non-Teaching, Active, and Bound Phone status, plus 5-format downloads for both the full filtered directory and each teacher's Digital Teacher ID Pass. Lets Admin or Principal unlink a teacher's bound smartphone remotely. | Search, Filter chips (`All`, `Active`, `Teaching`, `Non-Teaching`, `Bound Phone`), `Add Teacher` (Admin), `Download Directory` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print), Detail modal (`Unlink Phone`, `Edit Profile`, `Download ID Pass` + Print). | "This screen lets school leaders check which teachers have linked phones, download the directory or any Teacher ID Pass, and reset a phone lock if a teacher changes devices." |
| **4. Academic Setup & Schedules** (`SchedulesScreen`) | `ADMIN` *(full CRUD)*; `PRINCIPAL` *(view-only)* | Lets the Administrator view, manage, and export all 8 academic building blocks from mobile (`Periods`, `Sections`, `Subjects`, `Rooms`, `Grades`, `School Years`, `Departments`, `Holidays`) with live schedule conflict checks. | 8 horizontal sub-tabs, Search, `Add`, `Edit`, `Delete` (Admin only), `Download Class Schedules` / `Download <Tab>` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print), live conflict check banner. | "This screen lets the Administrator manage and export sections, subjects, rooms, and class periods with live conflict prevention on mobile." |
| **5. User Accounts & Roles** (`UsersScreen`) | `ADMIN` only | Lets the System Administrator create, edit, or deactivate staff login accounts, inspect locked accounts, and set role or teaching permissions from a phone. | Search, Role chips (`ALL`, `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, `TEACHER`), `Add User`, `Edit`, `Delete`, active & teaching toggles. | "This screen gives the System Administrator mobile control over staff user accounts and role assignments." |
| **6. DepEd School Forms & Print Packs** (`ReportsScreen` embedded) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD` *(all tabs incl. `SF4` & `Teacher Directory`)*; Teaching `TEACHER` *(all except `SF4` & `Teacher Directory`)* | Displays mobile previews and 5-format downloads + Print for **all 5 official Print Packs** (`Class Schedule`, `Class List`, `QR ID Cards`, `Teacher Directory`, `Complete Teacher Packet` with **All Accessible / Selected Only** scope filtering), plus `DTR`, `SF1`, `SF2`, and `SF4`. | Report tabs (`Schedules`, `Class Lists`, `QR ID Cards`, `Teacher Directory`, `Complete Packet`, `DTR`, `SF1`, `SF2`, `SF4`), **All Accessible / Selected Only** scope filter, Section / Month / Year pickers, Search, `Page Setup`, `Export` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) & `Print`. | "This screen lets teachers and principals preview and download SF1, SF2, SF4, DTR, and all 5 official school print packs right from their mobile phone." |
| **7. Daily Time Record** *(Inline `DTRReportView` + `ManualTimeLogModal` inside `MainTabNavigator.tsx`)* | All 5 Staff Roles *(Leaders get teacher switcher & `Approve DTR`)* | Dedicated quick view of the monthly Civil Service Form 48 DTR for both teaching and non-teaching staff, plus the **Manual Time Logs** modal (`ManualTimeLogModal`) for requesting/approving missing Arrival/Departure logs. Teachers certify and submit their DTR, while leaders review loafing flags and approve DTRs. | Horizontal Teacher switcher (leaders), Month/Year selector, `Front / Back / Both`, `Manual Time Logs` (`File Request`, `Approve`, `Reject`, `Cancel`), `Excuse & Clear` loafing alert (Admin/Principal), `Submit DTR` (teacher), `Approve DTR` (leader). | "This screen lets every teacher check, file manual time logs for, and submit their monthly DTR, and lets school heads approve it directly from mobile." |
| **8. School Calendar** (`CalendarScreen`) | All 5 Staff Roles *(view)*; `ADMIN` *(edit)* | Shows upcoming school holidays, weather/typhoon suspensions, school events, and the **Weekend Rest Mode** switch so the system automatically skips cutting and signal alerts on non-school days. | `Weekend Rest Mode` toggle (Admin), `Add Override` (`SUSPENSION` / `HOLIDAY` / `EVENT`), `Edit`, `Delete`. | "This screen manages holidays, class suspensions, and weekend rest days so AttendSure never triggers false alarms when there is no class." |
| **9. Settings & School Setup** (`SettingsScreen`) | All 5 Staff Roles *(internal sub-tabs filtered by role)* | Houses up to 4 internal sections: **Profile & Alarms** (all staff: photo, themes, alarms + 3 test buttons, Digital Teacher ID QR, password change), **School & 3 Logos** (Admin), **Maintenance** (Admin: health cards, cutting audit, clear cache, unlock accounts, server address), and **Audit Logs** (Admin & Principal). | Sub-tabs (`Profile & Alarms`, `School & 3 Logos`, `Maintenance`, `Audit Logs`), `Test Time In / Time Out / Class`, `Change Password`, `Save Profile`, `Unlock Locked Accounts`, `Configure Server Address`, `Sign Out`. | "This screen puts personal profile settings, schedule alarms, school branding, maintenance fixes, and audit logs in one role-protected place." |
| **10. SARDO & Campus Safety** (`SardoSafetyScreen`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` *(Division Export & Operations Summary restricted to Leaders)* | Mobile version of the **Emergency Evacuation Campus Roll-Call**, 30-day SARDO at-risk student list, 5 impact cards, downloadable **School Operations & Impact Summary**, and privacy-masked **DepEd Division Data Export** (**30 / 60 / 90 days**). | `Open Emergency Campus Roll-Call` (search + Safe check-off + 5-format Export/Print), `Download Operations Summary` (all 5 formats + Print), `Mask personal IDs` switch, **30 / 60 / 90 Days** pills, `Export Division Data` (all 5 formats + Print, leaders), SARDO student cards + 5-format Export. | "This screen gives teachers and principals instant mobile access to emergency evacuation headcounts, operations summaries, and students flagged at risk of dropping out." |
| **11. User Manual & Legal Policies** (`UserManualScreen`) | All 5 Staff Roles | Built-in searchable plain-English help center with 4 top tabs (**User Manual**, **Terms**, **Privacy (RA 10173)**, **Acceptable Use**), role filter pills, interactive walkthrough replay, and 5-format **Download / Print** buttons for both the User Guide and every legal policy. | `Start Animated Walkthrough`, 4 tabs (`User Manual`, `Terms`, `Privacy`, `Acceptable Use`), Keyword search, 6 Role filter chips, `Download User Guide` / `Download Policy` (`.pdf`, `.xls`, `.csv`, `.doc`, `.json` + Print). | "This built-in help and governance center lets any teacher search the manual, read or download our Terms and Privacy Policy, or replay the guided tour without needing IT support." |
| **12. My Attendance History** (`MyAttendanceHistoryScreen`) | All 5 Staff Roles | Paginated personal history (25 records per page) showing all past teacher check-ins, check-outs, and summary counters. | Presets (`All Time`, `Current SY`, `This Month`), Status filters (`All`, `Present`, `Late`, `Absent`, `On Leave`, `Early Out`), `Load More`. | "This screen lets every teacher check their own full attendance log on their phone anytime." |
| **13. Student Attendance History** (`StudentAttendanceHistoryScreen`) | `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` | Two-level lookup: first a searchable class-list summary filtered by School Year, Grade 7–12, and Section, then tapping any student opens their individual timeline. | Debounced Search, School Year / Grade / Section chips, tap student -> Individual Student Timeline, `Load More`. | "This screen lets teachers look up any student's past attendance record across school years directly from mobile." |

> **Mobile Header Notifications Bell & Per-Tab Badges:** Across all 5 bottom dock tabs, the Mobile header includes the **Notifications Bell** (polling `/api/v1/accounts/notifications/` every 45 seconds, strictly filtered to tabs the signed-in role can access) with persistent seen state (`UserNotificationReadState`) and live unread counts on tabs like Passes, Geofence, and Account.

---

## SECTION 3: Every Formula & Calculation (Verified from Backend Code)

Every number and rule below comes straight from `backend/apps/attendance/`, `backend/apps/campus/`, `backend/apps/reports/`, and `backend/common/`.

---

### 3.1 Student Attendance Status (`Present`, `Late`, `Absent`, `Excused` + Daily Rollup)

**Verified Code:** `backend/apps/attendance/services.py` (`determine_arrival_status`, `record_student_qr_scan`, `mark_unscanned_students_absent`, `_compute_daily_attendance_values`).

#### Exact Rules in Plain English
1. **Grace Period per Class Period = 15 minutes** (fixed in code: `grace_minutes = 15`).
   - `Grace Cutoff = Class Period Start Time + 15 minutes`
   - If the student scans **on or before** the Grace Cutoff → **PRESENT**.
   - If the student scans **after** the Grace Cutoff → **LATE** (there is no upper late cutoff; even scanning 35 minutes after class starts still counts as `LATE`).
   - If the teacher already clicked **Mark Unscanned Absent** and the student arrives late and scans their QR card, the system **automatically upgrades** their `ABSENT` record to `PRESENT` or `LATE`.
2. **Bulk "Mark Unscanned Absent" Button:**
   - Skips school holidays and days when that class period does not meet.
   - For every active student (`ENROLLED` or `TRANSFERRED_IN`) in the section who has **no scan yet** for that period:
     - If they have an active, non-cancelled **Student Exit Pass** whose time window overlaps that class period → marked **EXCUSED**.
     - Otherwise → marked **ABSENT**.
3. **Daily Attendance Status Rollup (combining multiple class periods into 1 daily status):**
   - Look at all of the student's class-period records for that day:
     - **Rule A:** If the student is `PRESENT` or `LATE` in **at least one** class period that day, pick the **earliest scan of the day** (ordered by scan time, then period start time). Whatever status that earliest scan had (`PRESENT` or `LATE`) becomes the student's **Daily Status**, and its timestamp becomes their daily `time_in`.
     - **Rule B:** Else, if the student has at least one `EXCUSED` period (and zero `PRESENT`/`LATE`) → Daily Status = **EXCUSED**.
     - **Rule C:** Otherwise → Daily Status = **ABSENT**.

#### Easy Real-Number Example
- Suppose **Period 1 (Math)** starts at **7:30 AM** and **Period 2 (English)** starts at **8:30 AM**.
- Grace cutoff for Period 1 = `7:30 AM + 15 minutes = 7:45 AM`.
- **Juan** scans into Period 1 at **7:42 AM** → `7:42 AM <= 7:45 AM` → Period 1 = **PRESENT**.
- Later, Juan scans into Period 2 at **8:50 AM** → `8:50 AM > 8:45 AM` → Period 2 = **LATE**.
- **Juan's Daily Status:** Because his earliest scan of the day was **7:42 AM (PRESENT)**, his Daily Status for the day is **PRESENT** (`time_in = 7:42 AM`).
- Meanwhile, **Maria** never scanned in Period 1, and her teacher clicks **Mark Unscanned Absent**. Maria has an approved Exit Pass from 7:00 AM to 10:00 AM, so the system marks her **EXCUSED** (not Absent).

---

### 3.2 Student Cutting Class Detection & Late-Scan Auto-Resolve

**Verified Code:** `backend/apps/attendance/loafing_detector.py` (`detect_daily_student_cutting`), `backend/config/celery.py`, `backend/apps/attendance/services.py` (`_resolve_open_cutting_incidents`).

#### Exact Rules in Plain English
1. **When It Runs:** Runs automatically every **15 minutes** (900 seconds) via the background scheduler (Celery Beat task `run_scheduled_loafing_audit`), and can also be run manually anytime via **"Run Student Cutting Audit"**. It automatically skips school holidays.
2. **All 6 Conditions Needed to Raise a `STUDENT_CUTTING_CLASS` Alert:**
   - The student is currently active (`ENROLLED` or `TRANSFERRED_IN`).
   - Their section has **at least 2 class periods** scheduled on that weekday.
   - The student was already seen **PRESENT** or **LATE** in an earlier period today (meaning they really came to school today).
   - A **later class period** (`period.start_time > earliest_present_period.start_time`) has passed its **15-minute student arrival grace window** (`current time >= period.start_time + 15 minutes`, capped at `period.end_time`), OR the student was explicitly marked `ABSENT`, OR it is a past date. *(Students still walking in during the 15-minute grace window are NOT falsely flagged even if a classmate already scanned.)*
   - The student is **NOT** marked `PRESENT`, `LATE`, or `EXCUSED` in that later period.
   - The student is **NOT** covered by an active, non-cancelled **Student Exit Pass** overlapping that period.
3. **What Happens If the Student Scans In Right After (Auto-Resolve):**
   - The moment that student scans their QR code (live or synced from offline queue) or is manually updated to `PRESENT` or `LATE`, the system immediately updates their `OPEN` cutting alert to **`RETURNED`**.
   - If the teacher marks them `EXCUSED`, the alert immediately updates to **`EXCUSED`**.
   - Both **`RETURNED`** and **`EXCUSED`** alerts are **automatically excluded** from SARDO risk points and SF2 cutting markers—so no student is unfairly punished for walking in a few minutes late.
4. **Bonus Check (Overdue Exit Pass):** The same 15-minute job also flags any approved, unreturned Exit Pass whose `valid_until` time has passed as **`EXPIRED_EXIT_PASS`** (up to 200 passes per run).

#### Easy Real-Number Example
- **Pedro** is in Grade 9 – Mabini (4 periods today: 7:30 AM, 8:30 AM, 9:30 AM, 10:30 AM).
- Pedro scans **PRESENT** in Period 1 (7:30 AM Math).
- At **8:45 AM**, the 15-minute automatic check runs. Period 2 (8:30 AM English) has already started, Pedro has no scan in Period 2, and he has no Exit Pass → AttendSure creates an `OPEN` **`STUDENT_CUTTING_CLASS`** alert for Pedro.
- Two minutes later at **8:47 AM**, Pedro enters the room (he just came from the clinic) and scans his QR ID. AttendSure marks Period 2 **LATE** (`8:47 > 8:45`) and **instantly flips his cutting alert from `OPEN` to `RETURNED`**, removing all cutting penalties.

---

### 3.3 Teacher Time In, Time Out & Monthly DTR (CSC Form 48)

**Verified Code:** `backend/apps/campus/services.py`, `backend/apps/reports/query_selectors/dtr.py`.

#### Exact Rules in Plain English
1. **Default Official Shift (editable on `CampusBoundary`):**
   - **Duty Start:** `7:30 AM` | **Duty End:** `5:00 PM` | **Arrival Grace:** `loafing_grace_minutes = 10 minutes` (editable 0–180 min).
   - **Fixed Lunch Break Deducted:** `12:00 PM – 1:00 PM` (**60 minutes**).
   - **Maximum Regular Working Minutes per Day:** From 7:30 AM to 5:00 PM is 9 hours 30 minutes (`570 min`), minus 60 min lunch = **510 minutes (8 hours 30 minutes)**.
2. **Morning Time-In Status:**
   - Outside campus with an approved Teacher Locator Slip → **`ON_OFFICIAL_PASS`** (zero undertime charged).
   - Time In **on or before** `7:30 AM + 10 min grace = 7:40 AM` → **`ON_TIME`**.
   - Time In **after `7:40 AM`** → **`LATE`**.
3. **How the 4 DTR Time Columns Fill In:**
   - **AM Arrival:** Verified `time_in` if before 12:00 PM.
   - **AM Departure:** Verified `time_out` if before 12:00 PM.
   - **PM Arrival:** Verified `time_in` if at/after 12:00 PM; otherwise the **earliest `INSIDE` campus GPS ping at or after 1:00 PM** (at least 60 seconds away from `time_in`/`time_out`, ignoring 12:00–12:59 PM lunch pings).
   - **PM Departure:** Verified `time_out` if at/after 12:00 PM.
4. **How Late Minutes & Undertime Are Calculated (Regular Workdays Only — skips weekends, holidays, and `ON_OFFICIAL_PASS`):**
   - **Working Minutes Between Two Times:** Subtract any overlap with the 12:00 PM – 1:00 PM lunch hour, then drop leftover seconds (`floor(seconds / 60)`).
   - **Late Minutes:**
     - If status is `ON_TIME` and `time_in <= 7:40 AM` → **0 late minutes**.
     - If past the grace cutoff (`> 7:40 AM`) → working minutes counted **from `7:30 AM` (official start, NOT 7:40 AM)** up to `time_in` (minus any lunch overlap and minus any overlapping **approved Teacher Official Locator Slip** window).
   - **Early Out Minutes:**
     - If `time_out < 5:00 PM` → working minutes from `time_out` to `5:00 PM` (minus any lunch overlap and minus any overlapping **approved Teacher Official Locator Slip** window).
   - **Strict Arrival & Departure No-Total Rule:**
     - Per day: Undertime is calculated **only** when **both** Arrival (`time_in`) and Departure (`time_out`) are recorded. Any day missing either Arrival or Departure leaves its undertime cells blank.
     - Monthly `TOTAL` row: The DTR `TOTAL` row displays **no total (blank)** whenever a month has zero complete days OR **any** recorded day is missing Arrival or Departure (`has_complete_totals = False`). Once every recorded day has both Arrival and Departure, `has_complete_totals` becomes `True` and the monthly undertime totals appear automatically.
   - **Manual Time Logs (Pending Department Head Approval):**
     - If the system could not record a teacher's Arrival or Departure (for example, dead phone battery or GPS dropout), the teacher can submit a **Manual Time Log** (Date, Arrival and/or Departure, and Reason) from the Web or Mobile DTR view (`POST /api/v1/campus/manual-time-logs/`).
     - Every manual time log stays **`PENDING`** and does **not** appear on the teacher's DTR, Attendance History, or Dashboard until a **Department Head**, **Principal**, or **Admin** clicks **Approve** (non-superuser leaders cannot self-approve their own log; locked/approved DTR months cannot be edited). Once approved, it updates `TeacherDailyAttendance` and immediately unlocks the DTR row and monthly totals.
   - **Daily Undertime:** `min(510, Late Minutes + Early Out Minutes)`, then split into **Hours** and **Minutes** (`divmod(minutes, 60)`).
   - **Monthly Summary:** Sums all daily undertime minutes across the month into **Total Undertime Hours & Minutes** (only when `has_complete_totals` is true), and counts **Days Present** (every day with a verified `time_in` or `time_out`).
   - *(Important transparent detail for panelists: Following official CSC Form 48 layout, the printed DTR sheet stays identical to the official DepEd DTR—showing red `(!)` violation marks only for unexcused loafing—and keeps all Manual Time Log panels and notices strictly outside the printed sheet.)*

#### Easy Real-Number Example
- Default shift: **7:30 AM – 5:00 PM**, **10-minute grace** (cutoff 7:40 AM), lunch **12:00 PM – 1:00 PM**.
- **Teacher A** times in at **7:38 AM** and times out at **5:02 PM**:
  - `7:38 AM <= 7:40 AM` → `ON_TIME` → Late = **0 min**.
  - `5:02 PM >= 5:00 PM` → Early Out = **0 min**.
  - Daily Undertime = **0 hrs, 0 mins** (full **8 hrs 30 mins** duty completed).
- **Teacher B** times in at **7:55 AM** and times out early at **4:15 PM**:
  - `7:55 AM > 7:40 AM` → `LATE`. Late minutes counted from `7:30 AM` to `7:55 AM` = **25 min**.
  - `4:15 PM < 5:00 PM` → Early Out from `4:15 PM` to `5:00 PM` = **45 min**.
  - Daily Undertime = `25 + 45 = 70 minutes` → **`1 hour, 10 minutes`** on CSC Form 48 (net worked = `510 - 70 = 440 min` = 7 hrs 20 mins).

---

### 3.4 Campus GPS Boundary Check (Distance, Radius, Accuracy Buffer & Anti-Jump Guard)

**Verified Code:** `backend/common/gps.py`, `backend/apps/campus/gps_jump_guard.py`, `backend/apps/campus/services.py`, `mobile/src/services/gpsJumpFilter.ts`.

#### Exact Rules in Plain English
1. **Distance Formula (Haversine Formula):**
   - Uses the standard Earth-curve distance formula (`Earth radius = 6,371,000 meters`) between the school's saved center pin `(center_lat, center_lng)` and the teacher's phone GPS `(teacher_lat, teacher_lng)`, rounded to `0.1 meters`.
2. **Campus Radius:**
   - Default = **150 meters** (Admin/Principal can set any circle from **20 meters to 5,000 meters**).
3. **Reject Bad or Fake GPS First:**
   - Rejects **mock/fake GPS** flags (`is_mocked = True`), `(0, 0)` coordinates, invalid numbers, or poor GPS accuracy worse than **250 meters** (`MAX_ALLOWED_GPS_ACCURACY_METERS = 250 m`).
   - Rejects impossible GPS reading ages: older than **120 seconds (2 min)** for live Time In/Out or foreground pings (mobile check-in requires `<= 90s`), older than **600 seconds (10 min)** for background pings, or older than **24 hours** for offline queued pings; also blocks timestamps more than **120 seconds** in the future.
   - Rejects impossible travel speeds: reported speed `> 55 m/s` (**198 km/h**).
   - **GPS Jump Guard (stops indoor GPS teleport glitches & instant GPS spoofing):** If a phone suddenly jumps **>= 200 meters** (150 m on mobile foreground filter) faster than **45 m/s (162 km/h)** within **5 minutes (300 s)**, the system ignores the single jump and waits for a **2nd confirming GPS reading** within **100 meters** and **2 minutes (120 s)** before believing it.
4. **GPS Accuracy Drift Buffer (fairness for indoor classrooms):**
   - Because concrete classroom roofs make phone GPS wiggle slightly, the system adds a safety cushion equal to the phone's GPS accuracy, **capped at 35 meters**:
   - `Drift Buffer = min(max(GPS accuracy, 0), 35 meters)`
   - **Inside Campus Rule:** `Distance from Center <= Campus Radius + Drift Buffer`

#### Easy Real-Number Example
- School center radius = **150 meters**.
- **Case 1 (Inside Building Near Fence):** Teacher is standing in a classroom **165 meters** from the center pin, and her phone's indoor GPS accuracy is **25 meters**.
  - Drift Buffer = `min(25, 35) = 25 meters`.
  - Allowed Inside Limit = `150 + 25 = 175 meters`.
  - Since `165 m <= 175 m` → marked **INSIDE CAMPUS** (no false alarm!).
- **Case 2 (Walked Down the Street):** Teacher walks to a café **230 meters** away, with GPS accuracy **50 meters**.
  - Drift Buffer = `min(50, 35) = 35 meters` (capped at 35 m so bad accuracy can't stretch the campus forever).
  - Allowed Inside Limit = `150 + 35 = 185 meters`.
  - Since `230 m > 185 m` → marked **OUTSIDE CAMPUS** (starts the 10-minute grace timer).

---

### 3.5 Teacher Loafing / Outside Campus & Signal Lost (Including Stationary Classroom Teachers)

**Verified Code:** `backend/apps/campus/services.py` (`record_teacher_gps_ping`, `detect_silent_on_duty_teachers`), `mobile/src/context/TeacherDutyLocationContext.tsx`, `mobile/src/services/backgroundLocation.ts`.

#### Exact Rules in Plain English
1. **Teacher Outside Campus Alert (`TEACHER_OUTSIDE_GEOFENCE`):**
   - Applies only when a teacher is **timed in on duty** (has `time_in`, no `time_out`) and has **no approved active Teacher Locator Slip**.
   - First `OUTSIDE` GPS ping starts a countdown streak.
   - **Grace Period = `loafing_grace_minutes` (default 10 minutes)**.
   - Once the teacher stays continuously outside for **>= 10 minutes** (`600 seconds`), AttendSure creates an `OPEN` **`TEACHER_OUTSIDE_GEOFENCE`** alert.
   - **Auto-Resolve:** As soon as the teacher walks back inside and sends a valid `INSIDE` ping (or completes an inside `TIME_OUT`), the system **automatically closes** the alert as **`RETURNED`**.
2. **Teacher Phone Signal Lost Alert (`TEACHER_SIGNAL_LOST`):**
   - Checked automatically every **15 minutes** (Celery Beat) strictly **during official duty hours** (default **7:30 AM – 5:00 PM**), and **skipped** on school holidays, when the teacher has an approved Locator Slip, when the teacher has an approved **Manual Time Log** for today, or after a leader has already reviewed/excused today's Signal-Lost alert.
   - **Silence Threshold Formula:** `max(15, loafing_grace_minutes + 5)` → with the default 10-minute grace, `max(15, 10 + 5) =` **15 minutes** with zero GPS pings received.
   - When triggered, the alert automatically attaches the phone's **last known health report** (battery %, charging state, Low Power mode, Wi-Fi/Cellular/None, GPS on/off, app active/background) so the Principal can tell the difference between a dead battery and someone turning off GPS on purpose.
   - **Auto-Resolve:** As soon as **any** valid ping arrives from that phone again, the `TEACHER_SIGNAL_LOST` alert automatically resolves to **`RETURNED`**.
3. **How Stationary Classroom Teachers Avoid False "Signal Lost" Alerts:**
   - While the app is open, AttendSure sends a battery-safe location heartbeat every **2.5 minutes** (`ADAPTIVE_PING_INTERVAL_MS = 150,000 ms`) using `Balanced` accuracy (reserving `BestForNavigation`/`High` GPS only for Time In/Out or manual checks) and anchors jitter under **6 meters**.
   - When the teacher locks their phone and puts it in their pocket, Android's persistent **"AttendSure"** Foreground Service runs with `timeInterval: 150 seconds` (**2.5 minutes**) and **`distanceInterval: 0 meters`** (`pausesUpdatesAutomatically: false`), paired with low-power native OS boundary geofencing. Setting distance to `0` keeps sending a battery-friendly heartbeat every **2.5 minutes even if the teacher sits completely still at their desk for 3 hours**—preserving phone battery all day while staying well inside the **6-minute** online window and **15-minute** Signal-Lost threshold.

#### Easy Real-Number Example
- Default grace = **10 minutes**; Signal-Lost cutoff = `max(15, 10 + 5) =` **15 minutes**.
- **Scenario A (Outside Campus):** Mr. Reyes clocks in at 7:25 AM, then leaves school grounds without a Locator Slip at **10:00 AM**. At **10:05 AM** (5 min outside), no alert yet—still within the 10-minute grace. At **10:11 AM** (11 min outside >= 10 min), AttendSure raises **`TEACHER_OUTSIDE_GEOFENCE`**. At **10:20 AM**, he walks back inside; his next 2.5-minute ping (or immediate native geofence re-entry ping) arrives `INSIDE`, and the alert auto-resolves to **`RETURNED`**.
- **Scenario B (Signal Lost):** At **1:00 PM**, Ms. Lim's phone battery hits 2% and shuts off. At **1:15 PM** (`15 min >= 15 min` silence), the scheduler raises **`TEACHER_SIGNAL_LOST`** with the note *"Last phone status: Battery 2%, Network: WIFI"*. At **1:25 PM**, she plugs in a power bank and turns her phone on; the first ping arrives and auto-resolves the alert to **`RETURNED`**.

---

### 3.6 Student Risk / SARDO Score (Dropout Early-Warning Formula)

**Verified Code:** `backend/apps/reports/query_selectors/risk_and_incidents.py` (`_compute_sardo_risk_rows`).

#### Exact Rules in Plain English
1. **Lookback Window:** Last **30 days** (`today - 30 days` up to today, inclusive).
2. **Exact Point Formula (capped at 100 points):**
   $$\text{SARDO Score} = \min\big(100,\; (\text{Absences} \times 15) + (\text{Cutting Class} \times 20) + (\text{Daily Lates} \times 5) + (\text{Morning Lates} \times 3)\big)$$
   - **Full-Day Absence** (`DailyAttendance = ABSENT`): **+15 points** each
   - **Cutting Class** (`LoafingIncident = STUDENT_CUTTING_CLASS`, excluding `RETURNED` and `EXCUSED`): **+20 points** each
   - **Daily Late** (`DailyAttendance = LATE`): **+5 points** each
   - **Early-Morning Class Late** (`ClassAttendance = LATE` on any period starting **<= 8:30 AM**): **+3 extra bonus points** each
   - **Excused Absence or Resolved/Returned Cutting:** **0 points**
3. **Risk Tier Thresholds:**
   - **Score `< 20`:** Healthy attendance (not flagged on SARDO list).
   - **`EARLY_WARNING` (Early Warning):** Score **20 to 59** (and does not meet any Critical rule below).
   - **`CRITICAL_SARDO` (Critical SARDO):** Triggered if **ANY** of these 3 conditions is true:
     1. **Score `>= 60`**, **OR**
     2. **Absences `>= 5`** in the last 30 days, **OR**
     3. **Cutting Class `>= 3`** in the last 30 days.
   - *(Note: The live screen shows up to the top 100 highest-risk students; the downloadable SARDO PDF includes all flagged students.)*

#### Easy Real-Number Example
- Over the last 30 days, **Carlo** has:
  - **2 full-day absences** → `2 × 15 = 30 pts`
  - **1 unexcused cutting-class incident** → `1 × 20 = 20 pts`
  - **2 daily lates** → `2 × 5 = 10 pts`
  - **1 of those lates was in his 7:30 AM first period (`<= 8:30 AM`)** → `1 × 3 = 3 pts`
- **Total Score:** `30 + 20 + 10 + 3 = 63` (`min(100, 63) = 63`).
- **Risk Tier:** Since `63 >= 60`, Carlo is flagged as **`CRITICAL_SARDO`** (`63%`) so his adviser can start early intervention right away.
- *(By contrast, if Ana only had 1 absence [15 pts] and 1 daily late [5 pts], her score is `20`, placing her in **`EARLY_WARNING`**.)*

---

### 3.7 DepEd Forms (SF1, SF2, SF4) & Dashboard Summary Cards

**Verified Code:** `backend/apps/reports/sf1.py`, `backend/apps/reports/sf2.py`, `backend/apps/reports/sf4.py`, `backend/apps/reports/query_selectors/dashboard.py`.

#### Exact Rules in Plain English
1. **DepEd SF1 (School Register):**
   - Lists all active learners in the section (`status` in `ENROLLED` or `TRANSFERRED_IN`), sorted A–Z by Last Name / First Name and split by Male and Female.
   - Computes each learner's official age as of the School Year's **baseline cutoff date** (defaults to the **First Friday of June** per DepEd rules).
2. **DepEd SF2 (Daily Attendance Report of Learners):**
   - **School Days in Month:** All Monday–Friday dates in the month **minus** official `SchoolHoliday` / suspension dates.
   - **Elapsed School Days (`n_days`):** School days in the month up to today (minimum `1` so division never breaks).
   - **Who Counts as "Present" for ADA:** `Present`, `Late`, `Tardy`, `Excused`, and `Cutting` (student physically arrived in school that day). Only `Absent` does not add to present learner-days.
   - **Average Daily Attendance (ADA):**
     $$\text{ADA}_{\text{Male}} = \text{round}\!\left(\frac{\text{Total Male Present Learner-Days}}{n_{\text{days}}},\; 1\right), \quad \text{ADA}_{\text{Female}} = \text{round}\!\left(\frac{\text{Total Female Present Learner-Days}}{n_{\text{days}}},\; 1\right)$$
     $$\text{ADA}_{\text{Total}} = \text{round}(\text{ADA}_{\text{Male}} + \text{ADA}_{\text{Female}},\; 1)$$
   - **Percentage of Attendance for the Month:** `round((ADA / Registered Learners at End of Month) × 100, 1)`
   - **Percentage of Enrolment:** `round((Registered Learners at End of Month / Enrolment as of 1st Friday of June) × 100, 1)`
   - **5 Consecutive Absences Counter:** Counts students with **5 or more straight `ABSENT` marks** on elapsed school days in the month.
3. **DepEd SF4 (Monthly Learner's Movement and Attendance):**
   - Runs the exact same SF2 math across **every active section** in the active school year, groups rows by Grade Level (Grade 7–12) with Male/Female/Total subtotals and a School Grand Total, and splits **Dropped Out**, **Transferred Out**, and **Transferred In** into **Previous Month**, **For the Month**, and **Cumulative** columns.
4. **Dashboard Summary Cards (cached for 15 seconds for speed):**
   - **Teachers on Duty:** `(Teachers who Timed In today  ∪  Teachers whose latest GPS ping today is INSIDE)  MINUS  (Teachers who already Timed Out today  ∪  Teachers with an OPEN Signal-Lost alert today)`.
   - **Students Present Today:** Number of unique active students with `DailyAttendance` = `PRESENT` or `LATE` today.
   - **Students Absent / Not Yet Scanned:** `max(0, Total Active Students - Students Present Today)`.
   - **Attendance Rate (%):** `round((Students Present Today / Total Active Students) × 100, 1)` *(displayed as a clean whole percent on the Web Dashboard card)*.

#### Easy Real-Number Example (SF2 + Dashboard)
- **SF2 Example:** Section Grade 10 – Rizal has **40 registered learners** (20 Male, 20 Female) and **10 elapsed school days** so far this month.
  - Males logged **190 present learner-days** → `ADA_Male = 190 / 10 = 19.0`.
  - Females logged **195 present learner-days** → `ADA_Female = 195 / 10 = 19.5`.
  - `ADA_Total = 19.0 + 19.5 = 38.5`.
  - `% Attendance = round((38.5 / 40) × 100, 1) = 96.3%`.
- **Dashboard Example:** Today, **45 teachers** timed in on campus; **3** already timed out early on approved passes, and **1** currently has an open Signal-Lost alert.
  - `Teachers on Duty = 45 - 3 - 1 = 41 teachers`.
  - Out of **500 active students**, **475** have scanned `PRESENT` or `LATE` → `Attendance Rate = (475 / 500) × 100 = 95.0%`.

---

## SECTION 4: Ready-to-Speak Defense Scripts (For December 16, 2026)

Speak slowly, smile, and look at the panelists—not the projector screen. Pause for one breath between paragraphs.

---

### 4.1 2-Minute Opening Pitch (~280 words — ~1 min 55 sec at calm speaking pace)

> "Good morning/afternoon, respected members of the panel. Today we present **AttendSure: Geofencing System for Attendance and Loafing Monitoring**, a pure-software attendance, campus duty monitoring, and DepEd school reporting platform built for Philippine public schools.
>
> Right now, public schools face three everyday problems. First, teachers still check student attendance on paper every period and spend hours at the end of every month manually tallying **DepEd SF1, SF2, and SF4** forms. Second, schools have no fast, accurate way to catch students who attend first period and cut class in the afternoon. Third, traditional attendance machines and gate hardware cost hundreds of thousands of pesos, break down easily, and cannot tell if a teacher is still on campus after timing in.
>
> **AttendSure solves all three problems using zero extra hardware.** Everything runs on the smartphones and computers the school already owns.
>
> For **student attendance**, teachers simply use the built-in camera on their laptop, desktop webcam, or phone to scan each student's server-signed QR ID card. If the school internet drops, the app saves scans safely in an offline queue and uploads them automatically once signal returns. Every 15 minutes, the system checks for students cutting class and flags learners at risk of dropping out—our **SARDO** early-warning monitor.
>
> For **teacher attendance**, teachers time in on their own personal smartphone using their phone's built-in lock—face unlock, fingerprint, or PIN—paired with 1-to-1 phone binding and campus GPS. For strict Data Privacy Act protection, **zero face photos are ever saved on our server**.
>
> Finally, every verified scan and check-in automatically builds official **DepEd SF1, SF2, SF4**, and **Civil Service Form 48 DTR** reports, ready for review and printing. Let us now show you how AttendSure works live."

---

### 4.2 Step-by-Step Live System Demo Script (Safe, Smooth Order)

#### 2-Minute Pre-Demo Setup Checklist (Do This Before Calling the Panel)
1. **Open the Web Portal / Desktop App beforehand** and sign in as **Principal** or **Admin** so the brief 900 ms splash screen is already finished before your turn starts.
2. **Prepare the Mobile App** on a real bound Android phone signed in as a **Teaching Teacher / Adviser** (with screen lock enabled and GPS turned on), plus **2–3 printed signed Student QR ID cards** from a class that has at least 2 periods scheduled today.
3. **Smooth Live Demo Tips:**
   - Always print/export official landscape **SF1, SF2, SF4, and DTR** on the **Web/Desktop App** (native mobile Print/Export shares a compact summary).
   - Every downloadable and printable document across Web, Desktop, Mobile, and Backend uses the exact **5 canonical export formats only (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) plus Print**, with consistent DepEd DMOS 3-logo branding (`left_logo` top-left, `right_logo` top-right, `school_logo` bottom-left) on all DepEd/school documents and pure statutory **Civil Service Form No. 48** layout on DTRs.
   - Keep the phone screen awake during live demo and show **Geofence**, **Notifications Bell**, and **Scanner** live.

---

#### Demo Step 1 — Mobile App: Teacher Time In with Phone Lock & Campus GPS (~1 min)
- **What to click (Mobile — Teacher account):**
  1. Open **Overview** (`DashboardScreen`) → show the teacher's current status.
  2. Tap **Scanner** bottom tab → tap **Teacher Time In / Out** → choose **Time In (Start Duty)** → tap **Verify & Time In**.
  3. Unlock using the phone's built-in fingerprint, face unlock, or PIN.
  4. Tap the **Geofence** bottom tab to show the **Campus Radar** with live meters from campus center and GPS accuracy.
- **What to say:**
  > "First, let's start a teacher's morning on the AttendSure mobile app. Notice there is no special punch machine. The teacher taps **Time In**, confirms their identity using their own phone lock, and our app checks that their GPS is inside the school's campus circle. No face photo is captured or uploaded—the phone simply signs the check-in with its locked digital key. Here on the **Geofence** radar, you can see the teacher's live distance from campus and green On-Campus status."

#### Demo Step 2 — Mobile App: Student QR Scanning (Online + Offline Queue Proof) (~1.5 min)
- **What to click (Mobile — Teacher account):**
  1. Tap **Scanner** → switch to **Student QR** → select today's active class period.
  2. Scan **Student #1's printed QR ID card** while online → show the student's real face photo, name, and green **Present / Late** badge.
  3. **Turn ON Airplane Mode** on the phone → show the Offline banner.
  4. Scan **Student #2's printed QR ID card** while completely offline → show **"Saved Offline"** and the yellow pending queue badge (`1 pending`).
  5. **Turn OFF Airplane Mode** → wait a few seconds (or tap the yellow Sync bar) → show the scan automatically uploading to the server.
- **What to say:**
  > "Next, the teacher walks into class and scans student QR IDs using the phone's regular camera. Look—when I scan Student 1, their official photo pops up immediately so the teacher can verify visually that nobody is borrowing a classmate's card. Now, what if the school internet goes down? I'll turn on **Airplane Mode** and scan Student 2. AttendSure saves the scan safely into the phone's offline queue with the exact time it happened. As soon as I turn internet back on, the offline queue syncs automatically to the server with zero lost attendance."

#### Demo Step 3 — Mobile App: Official Passes (~45 sec)
- **What to click (Mobile — Teacher account):**
  1. Tap **Passes** bottom tab → tap **New Pass / Locator Slip**.
  2. Create a **Teacher Official Locator Slip** (destination: *DepEd Division Office*, reason: *Submit Monthly Reports*) → submit as **Pending Approval**.
- **What to say:**
  > "If a teacher needs to leave campus for an official DepEd errand, they file a **Locator Slip** right on their phone. Until a school leader approves it, it stays **Pending Approval**. Once approved, our geofence knows the teacher is officially out on business so it will not raise a false loafing alert."

#### Demo Step 4 — Web / Desktop App: Live Dashboard, Campus Map & Alert Approval (~1.5 min)
- **What to click (Web / Desktop — Principal or Admin account):**
  1. Show **Dashboard** → point to live KPI cards (`Teachers on Duty`, `Students Present`, `Open Alerts`, `Active Passes`).
  2. Click **Exit & Travel Passes** → click **Approve** on the teacher's Locator Slip → show the QR clearance slip.
  3. Click **Geofence & Loafing** → show the **Live Boundary Map** (toggle Streets / Satellite, hover over the teacher's pin to show live distance, battery %, network, and bound device) → switch to **Campus Alerts** → click **Run Student Cutting Audit**.
- **What to say:**
  > "Now let's switch to the Principal's Web and Windows Desktop portal. Right on the **Dashboard**, the Principal sees live school-wide totals. Under **Exit & Travel Passes**, the Principal approves the teacher's Locator Slip in one click. Over on **Geofence & Loafing**, you can see every active teacher on the live campus map along with their phone battery and GPS health. We also have **Campus Alerts**, where the system automatically checks every 15 minutes for students cutting class or teachers who stayed outside campus past the 10-minute grace period."

#### Demo Step 5 — Web / Desktop App: My Classes, Advisory Matrix & SARDO Safety (~1.5 min)
- **What to click (Web / Desktop):**
  1. Open **My Classes** → show the two students just scanned from the phone already appearing live! Show the manual status override dropdown (for a student who forgot their card) and point to **Mark Unscanned Absent**.
  2. Open **Advisory** → show the period-by-period cutting matrix across subjects.
  3. Open **SARDO & Safety** → show the 30-day **SARDO** early-warning table (`Critical SARDO` / `Early Warning` scores) → click **Open Emergency Roll-Call** to show live headcount on campus → point to the **Mask Personal IDs (RA 10173)** toggle on Division Export.
- **What to say:**
  > "Look at **My Classes**—both the online scan and the offline-synced scan from the phone are already recorded here. If a student forgets their QR card, the teacher can update them right here, or mark unscanned learners absent in one click while automatically excusing anyone with an active Exit Pass. On **Advisory**, homeroom advisers spot cutting across periods at a glance. And under **SARDO & Safety**, the system automatically scores 30-day absences, lates, and cutting so advisers can help at-risk learners early—plus a live **Emergency Roll-Call** headcount in case of an earthquake or fire drill."

#### Demo Step 6 — Web / Desktop App: Official DepEd SF1, SF2, SF4 & CSC Form 48 DTR (~1.5 min)
- **What to click (Web / Desktop):**
  1. Open **DepEd Reports** → quickly preview **Form 1 (SF1)**, **Form 2 (SF2)** (point out the official diagonal/X/triangle marks, ADA, and % Attendance), and **Form 4 (SF4)** (grade-level school summary) → open **Page Setup** or **Print / Save PDF**.
  2. Open **DTR** → pick the teacher who timed in during Step 1 → show today's verified AM Arrival automatically filled in → point to the red `DRAFT` watermark, then click **Approve DTR** to unlock official printing/PDF export.
  3. Briefly open **System Settings -> System Audit Logs** to show every login, approval, and report export logged with Manila timestamps.
- **What to say:**
  > "Finally, here is what saves teachers hours every single month. Under **DepEd Reports**, AttendSure turns daily QR scans straight into print-ready **SF1, SF2, and SF4** forms with the official DepEd seals and Average Daily Attendance already calculated. Under **DTR**, every teacher's **Civil Service Form 48** fills itself from verified phone check-ins and locks final printing behind a `DRAFT` watermark until the Principal or Department Head clicks **Approve DTR**. And every single action we just performed is recorded in our **System Audit Logs** for full accountability."

---

### 4.3 1-Minute Closing Summary (~150 words — ~55 seconds)

> "To summarize, **AttendSure: Geofencing System for Attendance and Loafing Monitoring** brings real, practical digital transformation to Philippine public schools without asking them to buy expensive hardware.
>
> - **For Accuracy:** Every student scan uses server-signed QR codes, every teacher check-in uses campus GPS with a 35-meter drift buffer and anti-jump protection, and every SF1, SF2, SF4, and DTR figure follows DepEd and Civil Service rules automatically.
> - **For Privacy and Accountability:** We enforce 5 strict internal staff roles, 1-to-1 phone binding, zero server-stored face photos, zero after-hours GPS tracking, and a complete audit log.
> - **For Real School Conditions:** Offline queues keep classrooms running even without Wi-Fi, while automatic cutting-class and 30-day SARDO alerts help teachers intervene before a student drops out.
>
> AttendSure is tested, verified, and ready for real DepEd schools. Thank you, and we are now ready for your questions."

---

## SECTION 5: Panelist "Trap" Audit & Strong Defense Answers

### 5.1 Codebase Reality Check (Fix Before December 16, 2026)

We inspected the actual code across `backend/`, `web/`, and `mobile/` and ran all automated checks (`audit_codebase.py` passed all 8 gates, Web production build `npm run build` passes cleanly, and all backend regression tests pass).

#### Recently Fixed & Verified (Ready for December 16)
- **FIXED — Production Web Build (`npm run build`) & Dropdown Bug (`SY [object Object]`):** Fixed `StudentAttendanceHistoryPage.tsx:486` to render `sy.label || formatSchoolYearLabel(sy.name)` and fixed `web/src/api/client.ts:534` so `tsc -b && vite build` succeeds cleanly.
- **FIXED — Backend Password Validators (`backend/config/settings.py`, `accounts/serializers.py`):** Configured Django's `AUTH_PASSWORD_VALIDATORS` (min 8 chars, similarity, common-password, and numeric checks) so weak passwords like `"1"` or `"12345678"` are rejected with HTTP 400 across user creation and password changes.
- **FIXED — Private `/media/` Protection & Unified `https://attendsure.app` Hardening (`common/media.py`, `config/urls.py`, `deploy/nginx.conf`):** Removed insecure legacy `deploy/nginx/default.conf` and direct `/media/` aliases so **all** `/media/` traffic routes strictly through Django (12-hour HMAC signed URL `?sig=...`, JWT/session auth, or explicit `school_logos/` whitelist) and streams privately via Nginx `internal; location /_protected_media/` (`X-Accel-Redirect`), with HSTS-safe `https://attendsure.app` URL signing and clean `npm run lint -- --quiet` (`0` errors).
- **FIXED — `DEPT_HEAD` Account-Unlock Leak (`apps/reports/views.py`):** `UNLOCK_ACCOUNTS` on `/api/v1/reports/system-status/` is now strictly restricted to `ADMIN` and `PRINCIPAL` (returns `403` for `DEPT_HEAD`), while `RUN_LOAFING_AUDIT` stays open to all leaders.
- **FIXED — Cutting-Class 15-Minute Arrival Grace (`apps/attendance/loafing_detector.py`):** Live cutting detection now waits until `period.start_time + 15 minutes` (matching student arrival grace) instead of firing at 0 minutes or on the first classmate's scan.
- **FIXED — DTR Approved Locator Slip Undertime & Official Hours Header (`apps/reports/query_selectors/dtr.py`):** Approved Teacher Official Locator Slips now cleanly subtract their covered time window from morning late and afternoon early-out undertime, and the default DTR Official Hours header dynamically matches the active `CampusBoundary` shift (`7:30 AM - 12:00 PM / 1:00 PM - 5:00 PM`).
- **FIXED — Official DepEd Form Fidelity, Strict DTR No-Total Rule & Manual Time Logs (`backend/`, `web/`, `mobile/`):** Kept official DepEd SF1, SF2, and SF4 forms strictly untouched; aligned Civil Service Form No. 48 (DTR) on Web, Mobile, and HTML export identically to the official DepEd DTR layout (pure white/black official grid showing red `(!)` violation marks **only** when an unexcused loafing violation exists); enforced the strict **no-total DTR rule** (DTR `TOTAL` stays blank whenever Arrival or Departure is missing for any recorded day); and added **Manual Time Logs** (`/api/v1/campus/manual-time-logs/`) where teacher-submitted manual Arrival/Departure entries wait in `PENDING` status until approved by a Department Head / Principal / Admin before reflecting on the DTR, Attendance History, and Dashboard (with non-superuser self-approval blocked and all UI strictly outside the printed sheet). Also reduced Web splash wait to 900 ms; wired persistent **"Set as default"** page setup on Print Pack and ID Passes; added a multi-camera switcher, inverted-QR decoding, distinct audio chimes, and a 1-click **"Manual Class List"** shortcut to Web QR Scanner; wired live open-alert & active-pass badges into the Sidebar; fixed Electron Desktop printing & media URLs; added Show/Hide password eye icons in Profile; locked approved DTR inputs; added client-side Guardian mobile validation; and aligned the `DEPT_HEAD` onboarding tour and User Manual with the real UI.
- **FIXED — Mobile App User-Friendliness Upgrades (`mobile/`):** Suppressed false vibrating "Outside Campus" popups during approved Official Locator Slips (`AUTHORIZED_OUTSIDE`); preserved unsynced offline QR scans when a session expires automatically (clearing only if a different account logs in); stopped Dashboard from wiping homeroom adviser offline class lists; added `TeacherGpsJumpFilter` to background tracking and aligned `X-Device-ID` headers; eliminated leader DTR double-fetch flicker; switched Gate Pass expiry math to server-synced clock; and aligned Settings alarm copy and Mobile User Manual dock names.

- **FIXED — Full Backend, Web & Mobile Deep Bug Sweep + Final Pre-Defense Security Hardening Pass (130+ Confirmed Bugs & Security Issues Resolved):**
  - **Backend Core, Auth & Deploy:** Replaced raw QR token text in `QR_ID_CARDS` printable HTML with crisp inline SVG QR codes (`printables.py`); added immediate per-user access-token revocation via `RevocationAwareJWTAuthentication` (`backend/common/auth.py`) with nanosecond ordering so `reset-device`, `change-password`, role changes, and account deactivation revoke old access tokens instantly while allowing fresh sign-ins in the same second; handled deleted-user token refresh cleanly as HTTP 401 instead of 500; added proxy-aware `TrustedAnonRateThrottle` and gated `CF-Connecting-IP` behind `TRUST_CLOUDFLARE_HEADERS`; enforced non-default environment secrets and hardened Nginx `X-Forwarded-Proto` via trusted loopback proxy CIDRs; added oversized-image safety caps (16 MP / 6000 px) and deferred school-logo file persistence so rejected uploads leave zero orphaned files; blocked Homeroom Advisers from enrolling or editing students belonging to outside sections and blocked enrolling inactive students/sections; hardened CSV import formula neutralization (iterative stripping while preserving `+63` phone numbers) and rejected non-numeric grade levels; blocked `Subject` deletion when `StudentSubjectRecord` rows exist (`409`); and enforced `SUFFIX_CHOICES` on User and Teacher serializers.
  - **Backend Attendance, Campus & Reports:** Fixed PostgreSQL `select_for_update(of=("self",))` outer-join locks on `ExitPass` and `ManualTimeLogRequest`; locked `TeacherProfile` before `TeacherDailyAttendance` to eliminate database lock collisions; stopped passive `/campus/ping/` from binding unbound devices (`should_bind_device` strictly gated to authenticated `TIME_IN`/`TIME_OUT`); evaluated offline GPS ping duty windows at `ping_recorded_at` and prevented `TEACHER_SIGNAL_LOST` re-spam after leader excuse/confirm; blocked non-superuser leaders from editing/cancelling/deleting their own approved `TEACHER` locator slips, non-leaders from deleting leader-declined locator slips, and teachers from self-closing their own `EXPIRED_EXIT_PASS` incidents; eliminated Reflected XSS in `_PassthroughHtmlRenderer` and corrupted binary error payloads in PDF/CSV renderers via `_render_json_error_fallback`; upgraded Division Export privacy masking to full-key HMAC-SHA256 coded hashes; fixed SF2 `late_enrolment` month-scoping & `TRANSFERRED_IN` double-count, `EXCUSE_LOAFING` invalid calendar date handling (`400`), post-midnight overtime `EARLY_OUT` false positives, `ReportAuditLogView` action allowlisting, and ReportLab `splitInRow=1` long-remark PDF crashes; and preserved constant bounded queries (`<= 12` SQL queries) on batch offline QR sync with full concurrency reconciliation.
  - **Web & Electron:** Fixed SWR `forceNetwork` (`nocache: 1`) bypassing `inflightGetMap` dedup; removed dangerous offline queue wipe fallback when server omits per-item `results` and prevented cross-account sync pause leaks; fixed SF1 Print/PDF/CSV to always export the complete unfiltered learner register; added multi-page pagination and full multi-page 5-format exports on `StudentsTab` and `TeachersTab`; fixed `GatePassesTab` last-item page deletion (`404` prevention), `MyAssignedClassesTab` `'ADV'` subject period ID handling, `SchoolContext` empty-string logo fallback, loading-spinner abort races across tabs, and `SettingsTab` non-admin diagnostic/log guards; and hardened Electron printing (`will-navigate` lock, `<script>`/`<meta refresh>` stripping, `app://` `<base href>` media resolution, and synchronous Windows `taskkill` cleanup).
  - **Mobile:** Restricted automatic network failover retries to safe read-only requests (`GET`/`HEAD`/`OPTIONS`); removed dangerous offline QR wipe fallback; fixed offline GPS flush to upload chronologically from the front without silently dropping older queued pings and to cleanly handle server-rejected refresh tokens; stopped fabricating `15m` GPS accuracy when accuracy is null; unified drifted-clock GNSS timestamp handling across `toServerSyncedTimestampMs`, `gpsJumpFilter`, `TeacherDutyLocationContext`, `backgroundLocation`, and `ScannerScreen`; attached live GPS coordinates to online QR scans; reset background/telemetry/queue in-memory states on logout and account switch; filtered Notifications bell items & unread counts strictly through `canViewTab`; added year switcher (`< YYYY >`) for Mobile DTR/SF2/SF4, `Load More` student pagination, strict suffix chips in `UsersScreen`, real calendar date validation & unmount guards in `ManualTimeLogModal`, explicit size-limit protection on Mobile Division Export Share (preventing silent JSON corruption), and SHA-256 algorithm validation in `expoCryptoShim.js`.
- **FIXED — High-Speed Versioned Export Caching, Portal-Fixed Location History Dropdown, Complete UI Download Parity & Governance Suite (`backend/`, `web/`, `mobile/`, `docs/`):**
  - **Server Export Cache & Fast PDF/QR Rendering:** Added `backend/apps/reports/exports/cache_helper.py` (`240s` versioned export byte cache keyed by SHA-256 of report + format + strict RBAC/signatory scope + filters + live `school`/`attendance`/`campus`/`dtr` version counters + local date + host; `ETag`/`304` support; guaranteed `AuditLog` writes even on cache hits). Added versioned selector caching across SF1, SF2, SF4, Division Export, Print Packs (format-agnostic payload cache), SARDO/Loafing, Academic Records, Attendance Histories, and Geofence Location History. Added thread-safe LRU logo downscaling (`<= 240 px`) and ReportLab `ImageReader` caching in `pdf_base.py`, `LongTable`/`ROWBACKGROUNDS` + fast plain-string cells, cached ISO Mask-0 single-`<path>` QR SVGs and direct-canvas `_QrCardPairRow` PDF rendering + `160 px` cached student photo thumbnails in `printables.py`, plus Nginx gzip compression for `.csv`, `.xls`, and `.doc`. Verified all **112 downloadable PDF combinations** across the entire system with **0 failures** (264-card "All Accessible" QR PDF builds in ~2s cold and milliseconds on cache hit).
  - **Clipped Location History Export Menu Fixed Globally:** Rebuilt `web/src/components/ui/ExportFormatMenu.tsx` using `ReactDOM.createPortal` into `document.body` (`position: fixed; zIndex: 9999`, viewport-clamped, auto-flipping upward) so Location History and every other toolbar export menu can never be clipped or hidden by parent containers. Added bounded 60-second client export caching + click deduplication on both Web (`downloadExport.ts`) and Mobile (`mobileExport.ts`) and hidden-iframe instant printing.
  - **100% Web & Mobile UI Download Parity + Complete Legal/Manual Suite:** Added 5-format + Print download buttons wherever missing — Web **Operations & Impact Summary** + **30 / 60 / 90-day** Division Export window (`EnterpriseSDGWidget.tsx`), Web & Mobile downloadable **User Manual** and **Legal Policies** (`UserManualModal.tsx`, `LegalPoliciesModal.tsx`, `UserManualScreen.tsx`), and Mobile **all 5 Print Packs** (`ReportsScreen.tsx`), **Exit Passes Log** (`GatePassScreen.tsx`), **Teachers Directory & ID Pass** (`TeachersScreen.tsx`), **Class Schedules & 8 Academic Setup Directories** (`SchedulesScreen.tsx`), and **Operations Summary + 30/60/90-day Division Export** (`SardoSafetyScreen.tsx`). Published full documentation under `docs/` (`USER_MANUAL.md`, `TERMS_OF_SERVICE.md`, `PRIVACY_POLICY.md`, `ACCEPTABLE_USE_POLICY.md`, `DATA_PRIVACY_AND_COMPLIANCE_GUIDE.md`).
- **FIXED — Unified AttendSure Brand Identity, Logo Overhaul & 24/7 Deterministic Test Hardening (`web/`, `mobile/`, `backend/`):**
  - Replaced all legacy logo assets across Web, Electron Windows Desktop (`web/build/icon.ico`, `web/build/icon.png`), browser/PWA favicons (`favicon.ico`, `favicon.png`, `apple-touch-icon.png`, `icon-192.png`, `icon-512.png`), and Mobile/Expo (`icon.png`, safe-zone `adaptive-icon.png`, `splash-icon.png`, and dark-safe `splash-icon-dark.png`) with derived assets from the enhanced transparent PNG arched-"A" + GPS pin emblem, centralized into shared `<AttendSureLogo />` components (`web/src/components/common/AttendSureLogo.tsx`, `mobile/src/components/common/AttendSureLogo.tsx`) with automatic dark-surface contrast protection.
  - Aligned centralized Web and Mobile design tokens to the official AttendSure Brand Identity (Deep Navy `#0B2D63`, Bright Azure `#007BFF`, Cobalt Blue `#0052B4`, Clean Surface `#F4F7FB`, Pure White `#FFFFFF`; `Plus Jakarta Sans` / `Inter` / `JetBrains Mono`), unified the Sidebar brand + active school workspace card (eliminating stacked header clutter while preserving the school's DMOS seal), removed duplicate logos on Login/Footer screens, and kept DepEd DMOS 3-logo report headers and statutory CSC Form No. 48 strictly untouched.
  - Hardened 3 wall-clock-sensitive backend regression tests (`apps.accounts.test_system_bugfixes` and `apps.campus.tests`) with deterministic weekday midday timestamps (`Thu 10:30 AM Asia/Manila`) plus `https://attendsure.app` proxy/media, strict anti-IDOR, and chronological offline sync tests so all **239/239** backend automated tests pass reliably 24/7 — including past midnight and on weekends.
- **FIXED — Dual-Mode Cross-OS Native Hosting (Local School Network + Cloudflare Tunnel), Multi-Sample GPS Precision & Complete Admin Settings UI (`backend/`, `web/`, `mobile/`, `deploy/`, `scripts/`, `docs/`):**
  - Enabled seamless simultaneous **remote HTTPS access via native Cloudflare Tunnel** (zero-account Quick Tunnel `https://*.trycloudflare.com` and permanent Named Tunnel custom domains via `scripts/start_cloudflare_tunnel.ps1`, `scripts/start_cloudflare_tunnel.sh`, `start_demo.ps1`, and `scripts/start_all.sh`) and **local campus Wi-Fi / LAN access** (`ALLOW_LOCAL_LAN_ACCESS=True`, RFC-1918 LAN IPs, `.local`/`.lan` mDNS hosts, without wildcard `ALLOWED_HOSTS`), running 100% natively on Windows, macOS, and Linux.
  - Standardized Web, Electron Desktop (Windows, macOS, Linux), and Mobile (Android, iOS, Mobile Web) strictly on **Local Network (LAN) + Cloudflare Tunnel (HTTPS)** — using same-origin HTTPS proxy routing (`web/.env.production`), forwarded-proto/Cloudflare header propagation in Vite (`dev` and `preview`), loopback `CF-Connecting-IP` mapping in `deploy/nginx.conf`, automatic `http://` -> `https://` media upgrades on HTTPS origins, Android local-network cleartext + iOS `NSAllowsLocalNetworking` LAN support, and automatic dual-mode racing (`EXPO_PUBLIC_LOCAL_API_URL` + `EXPO_PUBLIC_API_BASE_URL`) in Mobile `configService.ts` + `ServerConfigModal.tsx` while strictly rejecting plaintext HTTP to public internet hosts.
  - Upgraded GPS precision (`backend/common/gps.py`, `mobile/src/services/gpsPrecision.ts`, `TeacherDutyLocationContext.tsx`, `ScannerScreen.tsx`, `helpers.ts`): added 3-sample inverse-variance weighted `BestForNavigation` GNSS stabilization on Time In/Out, sharper stationary anchor upgrading, 0.1m Haversine parity across backend and mobile, and dedicated geodesic unit tests.
  - Upgraded Web & Mobile Admin System Settings (`SettingsTab.tsx`, `CampusRulesPanel.tsx`, `MaintenancePanel.tsx`, `SettingsScreen.tsx`, `SchoolSetupSection.tsx`) to provide complete unified configuration for School Profile, 3 Official Logos, Campus GPS coordinates/radius presets/"Use Current GPS", Official Duty Hours, Arrival/Outside Grace with live calculated rule preview, Boundary Enforcement & Weekend Rest toggles, Active GPS Safeguards, Locked Accounts counter, Quick Theme switcher, and System Audit Logs — backed by `docs/SYSTEM_CALCULATIONS_AND_FORMULAS.md`.

#### Honest Architecture Notes to Remember for Defense
1. **Mobile Native Sound & Background Alarms:** `mobile/src/services/soundService.ts` vibrates on Android/iOS (Web Audio tones run on web), and mobile schedule alarms fire while the app is open in the foreground.
2. **Emergency Roll-Call "Safe" Checkboxes Are Local Session Checklists (`EnterpriseSDGWidget.tsx`, `SardoSafetyScreen.tsx`):** Roll-Call fetches live on-campus headcount from the server while check-offs act as an active session checklist for the person holding the screen.
3. **Section Room Assignment:** On the backend, rooms are assigned per `Section` (`SectionAdviserForm.tsx`) and shown as read-only `Section Room` inside `SchedulePeriodForm.tsx`, where room-overlap conflict checks run automatically.

---

### 5.2 Top 30 Tough Panelist Questions & Winning Answers

#### Group A: Cheating & Security

##### Q1. "What if a student takes a screenshot or photocopies a friend's QR code to mark them Present?"
- **What They Are Really Testing:** Whether QR scanning can prevent proxy attendance ("palit-ID" cheating).
- **Exact Defense Answer to Say Out Loud:**
  > "AttendSure stops QR sharing in two layers. First, every QR code carries a server-signed **HMAC-SHA256** stamp, so nobody can edit or forge an LRN. Second, because scanning happens live inside the classroom in front of the teacher, the moment the camera reads the QR code, the student's **official face photo and full name** pop up right on the teacher's screen. The teacher sees immediately if the person standing there does not match the photo on screen—just like checking a real ID, except in under a second."

##### Q2. "What if a teacher installs a fake GPS app to pretend they are inside school?"
- **What They Are Really Testing:** Whether your campus geofence can actually resist GPS spoofing.
- **Exact Defense Answer to Say Out Loud:**
  > "We built three layers of fake-GPS defense in both the mobile app and the backend server. First, the app reads the phone's `mocked` GPS flag and immediately rejects any fake-location reading before it even leaves the phone—and the server rejects `is_mocked=true` again as a double check. Second, the server blocks impossible travel speeds above **55 meters per second (198 km/h)** and bad accuracy above **250 meters**. Third, our **GPS Jump Guard** catches sudden teleport jumps of **200 meters or more** faster than **45 m/s (162 km/h)** and requires a second matching reading within 100 meters and 2 minutes before accepting it."

##### Q3. "What if a teacher asks a co-teacher to log in and Time In for them (buddy punching)?"
- **What They Are Really Testing:** Whether one teacher can clock in for another teacher using shared passwords.
- **Exact Defense Answer to Say Out Loud:**
  > "AttendSure blocks buddy punching with **two hardware locks**. First, we enforce **1-to-1 phone binding**: each teacher account is locked to one unique smartphone ID in our database, so logging in on a co-teacher's phone is rejected unless an Admin or Principal manually unlinks the old device. Second, every Time In and Time Out requires unlocking the teacher's own **on-device phone lock**—their fingerprint, face unlock, or private PIN—which unlocks a unique **Ed25519 digital key** stored only inside their phone's secure storage."

##### Q4. "What if a tech-savvy user tries to edit offline saved scans on their phone or browser before syncing?"
- **What They Are Really Testing:** Whether offline mode creates a security backdoor.
- **Exact Defense Answer to Say Out Loud:**
  > "Offline mode never trusts the phone or browser blindly. When the offline queue uploads to `POST /api/v1/attendance/offline-sync/`, our server re-verifies every single scan from scratch: it checks the teacher's login token and class ownership, verifies every student QR's cryptographic **HMAC-SHA256** signature, checks that the student is actually enrolled in that section, rejects future timestamps beyond 30 minutes or invalid dates, and deduplicates repeat events using a unique scan ID. Any tampered or forged QR payload is rejected by the server and logged."

##### Q5. "What if someone tries to guess a Principal's or Admin's password repeatedly?"
- **What They Are Really Testing:** Brute-force login protection.
- **Exact Defense Answer to Say Out Loud:**
  > "We enforce both server lockout and rate limits. After **5 wrong password tries**, the account automatically locks for **15 minutes** on the server—and the mobile login screen also applies a 30-second client cooldown. On top of that, our login route limits each account to **10 login attempts per minute**, and every failed login and unlock action is recorded in the **System Audit Logs**."

##### Q6. "What if a teacher changes the clock on their smartphone to an earlier time so they won't be marked Late?"
- **What They Are Really Testing:** Client clock-tampering attacks.
- **Exact Defense Answer to Say Out Loud:**
  > "Changing the phone's clock does not work. For live Teacher Time In and Time Out, the server always uses **server Manila time (`Asia/Manila`)**—never the phone's clock—and rejects any check-in timestamp that differs from server time by more than **2 minutes (120 seconds)** or any GPS fix older than **90–120 seconds**. Both our Web and Mobile apps also sync their display clock from the server's `X-Server-Time-Ms` header on every response."

---

#### Group B: Data Privacy & Legal Compliance

##### Q7. "Where do you store teacher face photos? Isn't storing biometrics a Data Privacy Act (RA 10173) risk?"
- **What They Are Really Testing:** Whether you understand biometric privacy risks under the Philippine Data Privacy Act of 2012.
- **Exact Defense Answer to Say Out Loud:**
  > "We **never** take, send, or store teacher face photos or raw biometric data on our server—zero bytes. Teacher verification runs **100% inside the phone's own operating system** using Android and iOS local authentication. When the teacher unlocks with their face, fingerprint, or PIN, the phone simply unlocks a mathematical **Ed25519 digital key** inside secure storage and sends a signed proof to our server. Our server only stores the teacher's public verification key and device ID, which fully follows data minimization under **RA 10173**."

##### Q8. "Isn't GPS tracking an invasion of privacy? Does AttendSure track teachers when they go home at night or on weekends?"
- **What They Are Really Testing:** Employee privacy and ethical system design.
- **Exact Defense Answer to Say Out Loud:**
  > "No—AttendSure **only** tracks campus presence while a teacher is actively clocked in on duty during official school hours. The moment a teacher taps **Time Out**, background GPS tracking automatically shuts off. Even if a teacher forgets to time out, the server's Signal-Lost check stops outside official duty hours (default **7:30 AM to 5:00 PM**), and our **School Calendar** pauses monitoring on weekends and holidays."

##### Q9. "How do you protect student identities when exporting attendance reports to the DepEd Division Office?"
- **What They Are Really Testing:** Practical RA 10173 data protection in reporting.
- **Exact Defense Answer to Say Out Loud:**
  > "Inside **SARDO & Campus Safety**, our **DepEd Division Data Export** lets school leaders choose a **30, 60, or 90-day** window and includes a built-in **Privacy Mask (RA 10173)** toggle that is turned **ON by default**. When turned on, student names and 12-digit LRNs are replaced with coded HMAC-SHA256 hashes before exporting in `.pdf`, `.xls`, `.csv`, `.doc`, or `.json` so division analysts get accurate attendance and dropout trends without exposing personal student identities. In addition, only school leaders (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`) can run Division Exports."

##### Q10. "What prevents someone from secretly changing an attendance record or printing unofficial reports?"
- **What They Are Really Testing:** Tamper-proof accountability and official audit trails.
- **Exact Defense Answer to Say Out Loud:**
  > "Every important action—logins, manual attendance edits, student record changes, geofence changes, phone resets, loafing resolutions, DTR approvals, and every exported or printed DepEd report (even fast cached downloads)—writes an entry to our **System Audit Logs** with the user's name, role, exact Manila timestamp, and IP address. On top of that, every printed SF1, SF2, and SF4 form stamps an **Audit Tracking ID**, and teacher DTRs carry a red **`DRAFT`** watermark and lock printing and downloading until a school leader officially approves them."

---

#### Group C: Real Philippine Public School Conditions

##### Q11. "What if the school has weak Wi-Fi or loses internet completely in the middle of morning classes?"
- **What They Are Really Testing:** Whether AttendSure survives real Philippine public school connectivity.
- **Exact Defense Answer to Say Out Loud:**
  > "Both our Mobile App and Web/Desktop App are built **offline-first** for classroom scanning. Teachers can already open the mobile app in Airplane Mode because their session and class lists are cached locally. Every QR scan saves immediately into the local **Offline Queue** with its exact original timestamp. As soon as internet returns, Mobile auto-syncs every **12 seconds** and Web auto-syncs every **15 seconds**, uploading up to **500 scans per batch** without losing a single student."

##### Q12. "What if 60+ teachers all open the app and sign in on the same school Wi-Fi at 7:30 AM?"
- **What They Are Really Testing:** Whether your rate limits or server will accidentally block an entire school behind one shared public IP address.
- **Exact Defense Answer to Say Out Loud:**
  > "We specifically engineered AttendSure for shared school Wi-Fi. Instead of blocking everyone on one IP after 5 or 10 logins, our login rate limiter separates per-account protection (**10 tries/min per IP + username**) from shared-IP capacity (**120 logins/min per IP**), plus **300 token refreshes/min** and **600 requests/min per logged-in user**. On top of that, our Dashboard, Campus Overview, and DTR endpoints use Redis caching (**10–15 seconds**), so 60 teachers refreshing at 7:30 AM hit fast memory instead of overloading PostgreSQL."

##### Q13. "What if a teacher's phone battery dies during class, or their phone breaks and they buy a new one?"
- **What They Are Really Testing:** Real-world recovery workflows without breaking security.
- **Exact Defense Answer to Say Out Loud:**
  > "We handle both situations cleanly. First, if a teacher's battery dies, after **15 minutes** of silence the system raises a **Signal Lost** alert that explicitly shows their **last battery percentage and charging status**—so the Principal immediately sees it was a 2% dead battery, not skipping work. Once the teacher plugs in and turns the phone on, the first ping auto-resolves the alert to **Returned**. Second, if a teacher buys a new phone, an **Admin or Principal** simply clicks **Reset Phone Lock** in the Teachers directory or Geofence screen, which logs the reset in the Audit Trail and lets the teacher safely bind their new phone on their next sign-in."

##### Q14. "What if a teacher sits still teaching in one classroom for 2 hours—won't the phone stop sending GPS and flag them as Signal Lost?"
- **What They Are Really Testing:** Whether you understand mobile OS background location behavior for stationary users.
- **Exact Defense Answer to Say Out Loud:**
  > "We solved that exact problem in the mobile app while also protecting the teacher's battery. While the app is open or locked in their pocket, AttendSure sends a balanced, battery-saving campus heartbeat every **2.5 minutes (150 seconds)** (`distanceInterval: 0`, `timeInterval: 150,000 ms`) paired with ultra-low-power native OS boundary geofencing, and smooths out indoor GPS wobble under **6 meters**. Setting the distance filter to zero keeps sending a quiet check every 2.5 minutes even if the teacher sits still for hours—saving battery all school day while staying well inside our **6-minute** online window and **15-minute** Signal-Lost threshold."

##### Q15. "What if a student is just walking back from the clinic and scans 3 minutes late—after a cutting-class alert already fired?"
- **What They Are Really Testing:** Fairness and false-positive recovery in cutting-class alerts.
- **Exact Defense Answer to Say Out Loud:**
  > "The moment that student scans their QR code—even from an offline queue later—AttendSure **automatically flips** their `OPEN` cutting-class alert to **`RETURNED`**, and if an adviser marks them `EXCUSED`, it flips to **`EXCUSED`**. Both `RETURNED` and `EXCUSED` incidents are **automatically excluded** from the student's 30-day **SARDO** score and from **SF2** cutting markers, so no student is unfairly penalized."

##### Q16. "What if a teacher has an older budget smartphone with no fingerprint scanner or face unlock?"
- **What They Are Really Testing:** Hardware inclusivity for public school teachers.
- **Exact Defense Answer to Say Out Loud:**
  > "They can still use AttendSure with zero problem. Our authentication code checks the phone's enrolled security level and accepts **any standard OS screen lock**—including a regular **PIN, Pattern, or Password** (`SECRET` security level), not just face or fingerprint sensors. Only a completely unlocked phone (`NONE`) is blocked, and the app guides the teacher straight to set up a basic PIN."

##### Q17. "What if a student forgets or loses their printed QR ID card at home?"
- **What They Are Really Testing:** Practical classroom fallback so attendance doesn't stop.
- **Exact Defense Answer to Say Out Loud:**
  > "Class never stops because of a forgotten card. First, the teacher can open **My Classes** on the Web or Desktop app and manually set that student to **Present, Late, Absent, or Excused** in one click—fully recorded in the Audit Log. Second, if a card is lost, the adviser or Admin can reprint the student's official signed **QR ID Pass** straight from **Students** or **My Classes** in seconds, with zero external printing service needed."

---

#### Group D: Scope, Hardware & Architecture

##### Q18. "Why aren't parents included as users in the system?"
- **What They Are Really Testing:** Whether your project scope is intentional, secure, and realistic—not an accidental omission.
- **Exact Defense Answer to Say Out Loud:**
  > "AttendSure is intentionally scoped as a **strictly internal school operations and DepEd reporting platform** for official school personnel only—there are **no parent/guardian user accounts, no parent app, and no parent push notifications**. Parent/guardian names and contact numbers exist solely as required **DepEd SF1 (School Register)** student demographic metadata. Keeping accounts strictly internal to our 5 verified staff roles gives public schools three major advantages: first, stronger **Data Privacy Act (RA 10173)** protection because student attendance records are never exposed to external consumer accounts; second, zero IT burden of managing and resetting thousands of external user passwords every school year; and third, it matches real DepEd workflow, where the **Homeroom Adviser** uses the SF1 guardian contact details already stored on the learner's record when offline follow-up is needed."

##### Q19. "Why didn't you use external hardware like gate machines, tap cards, or handheld barcode scanners?"
- **What They Are Really Testing:** Justification of your pure-software architecture.
- **Exact Defense Answer to Say Out Loud:**
  > "Three reasons: **cost, maintenance, and real classroom accuracy**. External gate machines and card terminals cost tens to hundreds of thousands of pesos per school, break down, and only measure who passed the front gate—they cannot detect a student who enters the gate at 7:15 AM and cuts Period 3 behind the gym, nor a teacher who leaves campus at 10:00 AM. By using built-in laptop webcams, teachers' own phones, signed paper QR IDs, and campus GPS, AttendSure cuts hardware cost to **zero** while monitoring **every single class period and full-day teacher duty**."

##### Q20. "Why build both a Mobile App and a Web / Windows Desktop App instead of just one?"
- **What They Are Really Testing:** System design rationale.
- **Exact Defense Answer to Say Out Loud:**
  > "Each platform solves a different part of school work. The **Mobile App** is essential for teacher Time In/Out because only a personal smartphone has 1-to-1 device binding, OS phone lock, and background campus GPS—plus it lets teachers scan QRs anywhere on campus. Meanwhile, the **Web Portal and Windows Desktop App** handle heavy office tasks that are painful on a tiny phone screen: bulk importing 2,000 students from CSV, watching the full satellite campus map, and printing landscape legal-size **DepEd SF1, SF2, SF4**, and **CSC Form 48 DTR** documents."

##### Q21. "What happens during national holidays, typhoon class suspensions, or when a teacher attends an official off-campus DepEd seminar?"
- **What They Are Really Testing:** Handling real school calendar exceptions without flooding the system with false alerts.
- **Exact Defense Answer to Say Out Loud:**
  > "We built two exception controls for that. First, the Admin logs holidays, typhoon suspensions, or weekend rest days in **School Calendar / Academic Setup**. On any recorded holiday, the backend automatically skips student cutting-class checks, teacher Signal-Lost checks, SF2 school-day counts, and DTR undertime. Second, for official off-campus seminars or errands, teachers submit an **Official Locator Slip** with optional PDF/photo proof; once a school leader clicks **Approve**, the geofence marks them **Authorized Outside** and suppresses outside-campus and signal-lost alerts."

---

#### Group E: Accuracy, Scale & Sustainability

##### Q22. "How do you prove your GPS calculations and DepEd SF2/SF4 numbers are actually accurate?"
- **What They Are Really Testing:** Verification, testing rigor, and mathematical correctness.
- **Exact Defense Answer to Say Out Loud:**
  > "We don't just eyeball the numbers—we verify them automatically. First, our GPS check uses the standard **Haversine** Earth-curve distance formula (`R = 6,371,000 m`, 0.1 m precision) with multi-sample inverse-variance mobile GNSS smoothing, a **35-meter capped accuracy drift buffer**, and a jump guard. Second, our SF1, SF2, SF4, and DTR formulas follow official DepEd and Civil Service definitions—preserving exact statutory layouts (all 19 SF1 columns, SF2 daily & 10-row monthly summary totals, all 39 SF4 movement columns, and pure CSC Form No. 48 DTR front/back), using active `ENROLLED` and `TRANSFERRED_IN` learners, excluding holidays from elapsed school days, and computing Male, Female, and Total Average Daily Attendance to one decimal place (all documented with worked numerical examples in `docs/SYSTEM_CALCULATIONS_AND_FORMULAS.md`). Third, our backend runs **239 automated unit and integration tests** (**236** across our 5 core verification apps plus **3** in `students`) covering strict subject-teacher/adviser/department-head anti-IDOR isolation, chronological offline geofence batch sync (`client_ping_uuid`), attendance math, cutting detection, Haversine GPS precision and drift edge cases, DTR undertime, unified Admin Settings, 5-format exports & 3-logo integrity, versioned export cache isolation and invalidation, `https://attendsure.app` Cloudflare Tunnel & local LAN settings, security hardening, and DepEd reports—all passing with zero failures."

##### Q23. "Can AttendSure handle a large Philippine public high school with 1,000 to 3,000 students?"
- **What They Are Really Testing:** Scalability and database engineering.
- **Exact Defense Answer to Say Out Loud:**
  > "Yes. Our backend runs natively (no Docker virtualization overhead needed!) on **PostgreSQL 16** with a clean **3rd Normal Form (3NF)** database design, versioned server caching, and background workers so heavy 15-minute cutting and signal-lost audits never slow down teachers scanning in class. Our cutting detector uses bulk, zero-N+1 queries; our offline sync accepts up to **500 scans per request**; our CSV student importer handles up to **2,000 rows per file**; and native Windows/Linux hosting with Cloudflare Tunnel + local school Wi-Fi runs smoothly even on a standard 8 GB school office PC."

##### Q24. "How do you stop an Administrator from accidentally double-booking a teacher or a section into two classes at the same time?"
- **What They Are Really Testing:** Data integrity in academic scheduling.
- **Exact Defense Answer to Say Out Loud:**
  > "We check schedule conflicts **both live in the form and strictly on the server**. As soon as an Admin picks a teacher, section, weekday, and time slot in **Academic Setup**, the app calls `/api/v1/school/check-conflict/` to warn of any overlap before they even click Save—and our automated project auditor (`audit_codebase.py`) also scans every active class period in the database to guarantee **zero timetable double-booking conflicts**."

##### Q25. "How do you make sure permissions and rules stay identical across the Backend, Web App, and Mobile App?"
- **What They Are Really Testing:** Software engineering discipline across a 3-app system.
- **Exact Defense Answer to Say Out Loud:**
  > "We built an automated quality-gate script (`scripts/audit_codebase.py`) that we run before every release. It runs **8 strict checks**, including executing both the Web and Mobile `permissions.ts` modules side by side across **184 automated role-permission assertions** for all 5 staff profiles, verifying all 20 canonical `/api/v1/` routes, checking zero pending database migrations, and confirming zero schedule conflicts—backed by **239 passing backend tests**."

---

#### Group F: Research Methodology, Title Defense, Limitations & Live Proof

##### Q26. "What software development methodology did you follow, and how did you validate system reliability?"
- **What They Are Really Testing:** Academic software engineering rigor (not ad-hoc coding).
- **Exact Defense Answer to Say Out Loud:**
  > "We followed an **Iterative Agile development methodology** structured around real DepEd school workflows—building and verifying each module in vertical slices across our Django backend, React/Electron web portal, and Expo React Native mobile app. Every iteration was gated by automated regression verification: **239 Django unit and integration tests**, **184 cross-platform RBAC assertions**, **112 verified PDF export combinations**, strict TypeScript compilation & ESLint on Web and Mobile, and our **8-gate automated codebase auditor (`scripts/audit_codebase.py`)**."

##### Q27. "Your title says 'Loafing Monitoring'—how do you define loafing fairly so teachers are never falsely accused?"
- **What They Are Really Testing:** Whether the core term in your title is technically sound, objective, and fair to real employees.
- **Exact Defense Answer to Say Out Loud:**
  > "We never accuse a teacher from a single stray GPS glitch. In **AttendSure: Geofencing System for Attendance and Loafing Monitoring**, loafing monitoring uses objective, multi-layer evidence: first, our Haversine campus check adds up to a **35-meter indoor drift buffer** and runs a **GPS Jump Guard** to reject sudden signal jumps. Second, a teacher must remain continuously outside the school boundary for at least **10 minutes** (or silent for **15 minutes** during duty hours) without an approved **Official Locator Slip** or **Manual Time Log**. Third, every alert shows the teacher's battery level and network health and goes to the Principal or Department Head for human review—where it can be marked **Confirmed**, **Returned**, or **Excused** with remarks recorded in the Audit Log."

##### Q28. "What are the known limitations of your system, and what do you recommend for future researchers?"
- **What They Are Really Testing:** Academic honesty and clear scope control.
- **Exact Defense Answer to Say Out Loud:**
  > "We are transparent about four practical boundaries. First, thick concrete classrooms can reduce smartphone GPS precision—we mitigate this with our 35-meter drift buffer, GPS Jump Guard, and leader-approved Manual Time Logs. Second, mobile schedule alarm sounds run while the app is open in the foreground, while Web/Desktop supports full browser alerts. Third, the Emergency Roll-Call 'Safe' checkboxes act as a live local assembly-point checklist fed by real server headcounts. Fourth, the current release is tuned for single-campus deployments with privacy-masked Division Exports; for future work, we recommend multi-campus division federation dashboards and direct DepEd LIS API integration once official government APIs become available."

##### Q29. "How did you design the user interface so non-technical public school teachers can use it comfortably?"
- **What They Are Really Testing:** Human-computer interaction (HCI), accessibility, and real-world adoption.
- **Exact Defense Answer to Say Out Loud:**
  > "We designed AttendSure around clean, high-contrast visual hierarchy and everyday English—never technical jargon. We built a unified brand palette (Deep Navy `#0B2D63`, Bright Azure `#007BFF`, Cobalt Blue `#0052B4`, and Clean Surface `#F4F7FB`) with crisp typography (`Plus Jakarta Sans`, `Inter`, and `JetBrains Mono`), three accessibility color themes (**Light**, **Dark**, and outdoor **High-Contrast / Daylight**), an English/Filipino landing switch, a clean unified sidebar pairing the AttendSure mark with the school's official seal, an interactive **Onboarding Tour**, and a searchable in-app **User Manual**."

##### Q30. "Can you prove right now in the terminal that your codebase really has zero failing tests and zero permission mismatches?"
- **What They Are Really Testing:** Whether your claims are backed by live, reproducible engineering proof.
- **Exact Defense Answer to Say Out Loud (and Live Commands to Run):**
  > "Yes, Sir/Ma'am—we can run our entire automated verification suite live right now in under a minute:"
  > - `.\backend\venv\Scripts\python.exe backend\manage.py test apps.accounts apps.attendance apps.campus apps.school apps.reports apps.students` → **239/239 tests OK** (deterministic 24/7).
  > - `cd web && npx tsc --noEmit && npm run lint -- --quiet && npm run build` → **0 TypeScript / ESLint errors**, clean Vite production bundle.
  > - `cd mobile && npx tsc --noEmit` → **0 TypeScript errors**.
  > - `.\backend\venv\Scripts\python.exe scripts\audit_codebase.py` → **ALL 8 AUDIT GATES PASSED (EXIT 0)** (migrations, 20 canonical routes, 184 RBAC assertions, zero native dialogs, zero stray hex colors, zero banned terms, zero timetable conflicts).

---

## SECTION 6: 1-Page Defense Cheat Sheet (Numbers to Memorize)

Review this single page in 2 minutes right before walking into the defense room. Every number below is 100% verified from the AttendSure codebase.

| Category | Rule / Setting | Exact Verified Value in Code |
|---|---|---|
| **Official Title** | Full System Title & Visual Identity | **`AttendSure: Geofencing System for Attendance and Loafing Monitoring`** (`#0B2D63` Deep Navy, `#007BFF` Bright Azure, `#0052B4` Cobalt Blue, `#F4F7FB` Clean Surface; `Plus Jakarta Sans` / `Inter` / `JetBrains Mono`) |
| **Roles & Scope** | Synchronized Internal Staff Profiles | **5 profiles:** `ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER` (+ Homeroom Adviser), Non-Teaching `TEACHER` |
| **Roles & Scope** | Active Enrolled Student Statuses | **`ENROLLED`** and **`TRANSFERRED_IN`** (both included everywhere) |
| **Roles & Scope** | Timezone & Clock Format | **`Asia/Manila` (UTC+8)**, **12-hour AM/PM** |
| **Student Attendance** | Class Arrival Grace Period | **15 minutes** (`<= start + 15 min` = Present; `> start + 15 min` = Late) |
| **Student Attendance** | Daily Attendance Rollup Rule | Earliest `PRESENT`/`LATE` scan of the day sets daily status; else `EXCUSED`; else `ABSENT` |
| **Cutting Class** | Automatic Background Audit Interval | Every **15 minutes (900 seconds)** via Celery Beat; waits **15 minutes** after period start (skips holidays) |
| **Cutting Class** | Minimum Periods Required | Section must have **`>= 2` periods** scheduled on that weekday |
| **Cutting Class** | Late Scan Auto-Resolve | Live/offline scan (`PRESENT`/`LATE`) → **`RETURNED`**; `EXCUSED` → **`EXCUSED`** (0 SARDO pts) |
| **Teacher DTR** | Default Official Duty Shift | **7:30 AM – 5:00 PM** (Lunch deducted: **12:00 PM – 1:00 PM**, 60 min; max **510 min = 8h 30m**) |
| **Teacher DTR** | Default Arrival & Outside Grace | **10 minutes** (editable **0 – 180 min**; late cutoff = **7:40 AM**) |
| **Teacher DTR** | PM Arrival Auto-Fill Rule | Earliest `INSIDE` GPS ping **>= 1:00 PM** (at least 60s from Time In/Out; ignores 12:00–12:59 PM) |
| **Campus GPS** | Distance Formula & Default Radius | **Haversine** (`R = 6,371,000 m`); Default **150 m** (editable **20 m – 5,000 m**) |
| **Campus GPS** | Max Allowed GPS Accuracy | **250 meters** (worse accuracy or `is_mocked = True` is rejected) |
| **Campus GPS** | Indoor Accuracy Drift Buffer | `min(accuracy, 35 m)` — capped at **35 meters** (`Inside` if `distance <= radius + buffer`) |
| **Campus GPS** | GPS Reading Freshness Limits | **90s** mobile check-in / **120s (2 min)** foreground & server / **600s (10 min)** background / **24h** offline queue |
| **Campus GPS** | Anti-Spoof Speed & Jump Guard | Max speed **55 m/s (198 km/h)**; Jump Guard flags **`>= 200 m`** (150 m mobile) at **`> 45 m/s (162 km/h)`** within **5 min** → needs 2nd ping within **100 m & 3 min** |
| **Loafing & Signal** | Outside Campus Alert Trigger | Continuously outside **`>= 10 minutes`** (default grace) while on duty without Locator Slip → auto-resolves to **`RETURNED`** |
| **Loafing & Signal** | Signal-Lost Alert Trigger | **`max(15, grace + 5)` = 15 minutes** silent during duty hours (default 7:30 AM–5:00 PM) → auto-resolves on next ping |
| **Loafing & Signal** | Stationary Classroom Heartbeat | Foreground: **45s** timer (`8s / 5m` watcher, `< 6m` jitter anchor); Background: **60s**, **`distanceInterval: 0`**, Android Foreground Service |
| **SARDO Risk** | Lookback Window & Point Formula | **30-day window**; `min(100, Absences×15 + Cutting×20 + DailyLates×5 + MorningLates[<=8:30AM]×3)` |
| **SARDO Risk** | Risk Tier Thresholds | `< 20` Healthy; **`20–59`** `Early Warning`; **`Score >= 60` OR `Absences >= 5` OR `Cutting >= 3`** = `Critical SARDO` |
| **DepEd Forms** | SF1 / SF2 / SF4 Highlights | SF1 age as of **1st Friday of June**; SF2 ADA = `Present-days / Elapsed school days` (1 decimal); 5 consecutive absences flagged |
| **Auth & Crypto** | Student QR & Teacher Check-In | Student QR: **HMAC-SHA256** signed; Teacher Check-In: on-device Phone Lock + **Ed25519** key in SecureStore (0 face photos); Nonce **120s**, Drift **±120s**, Replay cache **300s** |
| **Auth & Security** | JWT, Revocation, Password Policy & Private Media | Access **30 min** (immediately revoked via `RevocationAwareJWTAuthentication` on password change, phone reset, deactivation, or role change), Refresh **30 days** (rotated + blacklisted; offline-safe mobile retention; normal mobile sign-in preserves classroom laptop Web sessions); mandatory single-use `biometric_nonce` on check-in; **5 tries → 15 min lockout**; Django password validators (**8+ chars**, non-numeric, non-common); private `/media/` requires **12h HMAC signed URL** or JWT/session (`exit_passes/` adds `Content-Security-Policy: default-src 'none'; sandbox`) |
| **Rate Limits** | Shared School Wi-Fi Safe Limits | Login: **10/min per (IP+user)** & **120/min per IP** (proxy-aware); Refresh: **300/min**; User: **600/min**; QR Scan: **240/min**; Offline Sync & GPS Ping: **120/min** |
| **Offline Queues** | Web & Mobile Sync & Batch Caps | QR Sync batch: **500 scans/request** (per-item confirmation required — never wipes unconfirmed scans); Cooldown: **3s/QR**; Auto-sync: **12s (Mobile)** / **15s (Web)**; Mobile GPS Queue: **max 24 pings** (**8/flush** chronologically from oldest, 24h max age) |
| **Upload Limits** | File & CSV Caps | Exit Pass proof (PDF/Image): **2 MB**; Image safety cap: **16 MP / 6,000 px**; Student CSV Import: **5 MB / 2,000 rows**; Nginx max body: **15 MB** |
| **Speed & Polling** | Live Refresh & Cache TTLs | Dashboard/Live Cache: **10–30s**; Versioned Server Export Cache: **240s** (role/signatory isolated, instant invalidation on data change, `AuditLog` still recorded on cache hits); Web SWR Cache: **25s**; Client Export Blob Cache: **60s** (Web max 25 / Mobile max 20 + duplicate-click protection); Live Polls: **10s** Geofence / **15s** Classes / **20s** Dashboard & Advisory (Web) / **30s** Overview (Mobile) / **45s** Notifications Bell (Web & Mobile) |
| **Exports & Branding** | Unified Formats & Statutory Fidelity | **5 canonical download formats ONLY (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) + Print** across Web & Mobile (verified across **112 PDF export combinations**, 0 failures); consistent **DepEd DMOS 3-logo placement** (`left_logo`, `right_logo`, `school_logo`) on all DepEd/school reports; strict **pure CSC Form No. 48** layout on DTR; portal-fixed Export dropdowns (never clipped) |
| **Quality Gates** | Automated Verification Proof | **239 passing Django tests** (**236** core 5-app suite + **3** student tests) + **29 custom 3NF models** + **0 Web ESLint errors** + **8 passing `audit_codebase.py` gates** (**184 Web+Mobile RBAC assertions**, **20 canonical v1 routes**, **0 schedule conflicts**) |

---

*Good luck on December 16, 2026! You built a real, well-tested system—speak plainly, trust the numbers in this guide, and stay calm under every question.*
