# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Complete Step-by-Step User Manual

**Document Version:** 1.0.3  
**Effective Date:** December 12, 2026  
**Works On:** Web Browser (Windows, macOS, Linux, Android, iOS), Desktop App (Windows `.exe`, macOS `.dmg`, Linux `.AppImage`/`.deb`), and Mobile App (Android & iOS)  
**Clock Standard:** Philippine Standard Time (`Asia/Manila`, 12-hour AM/PM)

---

Welcome to **AttendSure: Geofencing System for Attendance and Loafing Monitoring**!

AttendSure is a **pure-software** attendance, campus boundary monitoring, and official DepEd reporting system made for Philippine public and private schools. It runs on devices your school already has—teacher laptops, desktop PC webcams, Windows computers, and teachers' personal smartphones—with **zero extra scanners, cards, or gate machines to buy**.

This manual is written in **simple, everyday English** with clear **Step 1, Step 2, Step 3** instructions for every school role. It matches the searchable **User Manual & Help** built right inside the AttendSure Web Portal, Windows Desktop App, and Mobile App—where you can also **print or download this manual and all legal policies** as `.pdf`, `.xls`, `.csv`, `.doc`, or `.json` files anytime.

> **Other Helpful Guides in `docs/`:**  
> [System Diagrams for Manuscript](SYSTEM_DIAGRAMS_MANUSCRIPT.md) · [System Calculations & Formulas](SYSTEM_CALCULATIONS_AND_FORMULAS.md) · [Terms of Service](TERMS_OF_SERVICE.md) · [Privacy Policy (RA 10173)](PRIVACY_POLICY.md) · [Acceptable Use Policy](ACCEPTABLE_USE_POLICY.md) · [Data Privacy & School Compliance Guide](DATA_PRIVACY_AND_COMPLIANCE_GUIDE.md) · [System Architecture & Security Guide](ARCHITECTURE_AND_SECURITY.md)

---

## Table of Contents

1. [What Devices You Need & Required Phone Permissions](#1-what-devices-you-need--required-phone-permissions)
2. [How to Connect: Local School Wi-Fi vs. Remote Access (Cloudflare Tunnel)](#2-how-to-connect-local-school-wi-fi-vs-remote-access-cloudflare-tunnel)
3. [The 5 School Staff Roles & Quick Daily Checklists](#3-the-5-school-staff-roles--quick-daily-checklists)
4. [Finding Your Way Around the Screen (Web, Desktop & Mobile)](#4-finding-your-way-around-the-screen-web-desktop--mobile)
5. [Step-by-Step: First-Time Sign-In, Personal Profile, Password & Phone Setup](#5-step-by-step-first-time-sign-in-personal-profile-password--phone-setup)
6. [Step-by-Step: Teacher Daily Time In & Time Out (Mobile App)](#6-step-by-step-teacher-daily-time-in--time-out-mobile-app)
7. [Step-by-Step: Taking Student Attendance (Camera QR Scanner, Offline Sync & Manual Class List)](#7-step-by-step-taking-student-attendance-camera-qr-scanner-offline-sync--manual-class-list)
8. [Step-by-Step: My Classes, Advisory Cutting Matrix & Managing Students](#8-step-by-step-my-classes-advisory-cutting-matrix--managing-students)
9. [Step-by-Step: Managing Teachers, User Accounts & Academic Setup (School Leaders)](#9-step-by-step-managing-teachers-user-accounts--academic-setup-school-leaders)
10. [Step-by-Step: Academic Records (SF10), Student Attendance & My Attendance](#10-step-by-step-academic-records-sf10-student-attendance--my-attendance)
11. [Step-by-Step: Student Exit Passes & Teacher Official Locator Slips](#11-step-by-step-student-exit-passes--teacher-official-locator-slips)
12. [Step-by-Step: Campus Map (Geofence), Phone Health, Alerts, Location History & Emergency Roll-Call](#12-step-by-step-campus-map-geofence-phone-health-alerts-location-history--emergency-roll-call)
13. [Step-by-Step: Official DepEd Forms (SF1, SF2, SF4), CSC Form No. 48 (DTR), SARDO & Print Packs](#13-step-by-step-official-deped-forms-sf1-sf2-sf4-csc-form-no-48-dtr-sardo--print-packs)
14. [Step-by-Step: Notifications Inbox, Schedule Alarms, Themes, School Settings & Audit Logs](#14-step-by-step-notifications-inbox-schedule-alarms-themes-school-settings--audit-logs)
15. [Quick Fixes (Troubleshooting) & Plain-English Glossary](#15-quick-fixes-troubleshooting--plain-english-glossary)

---

## 1. What Devices You Need & Required Phone Permissions

AttendSure works across three connected apps that share the same live school database:

| App & Platform | Supported Operating Systems | Best Everyday Use |
|---|---|---|
| **Web Portal & Mobile PWA (`https://attendsure.app/`)** | **Windows 10/11, macOS 12+, Linux, ChromeOS, Android 10+ & iOS 15.4+** in Chrome 105+, Edge 105+, Firefox 115+, or Safari 15.4+ (plus built-in or USB webcam / phone camera for QR scanning). | Adapts automatically from full Desktop layout (`>= 1024px`) to a native Mobile App-style bottom navigation bar, stacked cards, and **"Add to Home Screen"** PWA on phones (`< 768px`). Supports classroom camera QR scanning, Class Lists, bulk 1080p PVC ID cards, DepEd School Forms (`SF1`, `SF2`, `SF4`), `CSC Form 48` DTRs, Campus Map (Roads & Satellite), and School Settings. |
| **Desktop App (`v1.0.0` Electron)** | **Windows 10/11** (`AttendSure-Setup-v1.0.0.exe` / `AttendSure-Portable-v1.0.0-x64.exe`), **macOS 12+** (Apple Silicon & Intel `.dmg` / `.zip`), and **Linux** (`.AppImage` / `.deb`). | Dedicated school office or classroom computer with instant native printing, clean file saving directly to `Downloads`, automatic secure connection to `https://attendsure.app`, and full webcam access on every OS. |
| **Mobile App (`v1.0.0` Expo / React Native)** | **Android (Android 10–15+)** and **iPhone / iPad (iOS 16.4+)** with active **phone screen lock** (Face Unlock, Fingerprint, PIN, or Pattern), GPS Location (**"Allow all the time"**), and back camera. | **Required for Teacher Daily Time In & Time Out** (using your own bound phone + campus GPS), always-on background campus tracking (even minimized, closed, or offline with automatic SQLite sync when internet returns), mobile student QR scanning strictly scoped to your assigned classes, direct-to-phone-`Downloads` report/ID saving (zero Share Sheet popup), offline-safe 30-day persistent sign-in until you explicitly tap Sign Out, quick Exit Passes / Locator Slips, and fast leader approvals on the go. |

### Phone Permissions to Allow Once (Mobile App)
When you open AttendSure on your phone for the first time, allow these three permissions:
1. **Location Permission:** Choose **Allow while using the app** (and **Allow all the time** on Android when asked so on-duty campus checks stay active even if your screen turns off).
   - *Privacy Promise:* Location checks run **only** while you are clocked in during official school work hours and stop automatically the moment you tap **Time Out**, on weekends, and on school holidays.
2. **Camera Permission:** Needed by teachers, advisers, and school leaders to scan student QR IDs and take photos of written excuse/clearance letters, DepEd travel orders, or profile portraits.
3. **Phone Screen Lock:** Turn on **Fingerprint**, **Face Unlock**, **PIN**, or **Pattern** in your phone's Settings before your first Time In. AttendSure uses your phone's own lock check and **never** sends or saves your face photo or fingerprint on the school server.

---

## 2. How to Connect: Local School Wi-Fi vs. Remote Access (Cloudflare Tunnel)

AttendSure works both **inside the school (even without internet)** and **remotely from anywhere over secure HTTPS using Cloudflare Tunnel**.

### Option A: Opening AttendSure on a Laptop or Desktop Computer
| Where You Are | Address to Open in Your Browser | Notes |
|---|---|---|
| **On the School Server PC itself** | `http://localhost:5173/` or `http://localhost/` (or `http://macasandig.attendsure.com.ph/`) | Works offline with zero internet. Webcam works right away. |
| **On Another Laptop Connected to School Wi-Fi (Local Network)** | `http://<School-PC-IP>/` (for example, `http://192.168.100.9/`) | Fast local connection on campus Wi-Fi, even if internet drops. |
| **From Home, Mobile Data, or Anywhere Outside School (Remote)** | **`https://attendsure.app`** (or a live Cloudflare Quick Tunnel link such as `https://your-school.trycloudflare.com`) | Safe encrypted `https://` connection. Webcam QR scanning and GPS work cleanly from any location. |

> **Camera Reminder:** Web browsers only allow webcam/phone camera access on `https://` links (like `https://attendsure.app/`), `http://localhost`, or inside the AttendSure Desktop and Mobile apps.

**Using AttendSure on a Phone Browser ("Add to Home Screen" PWA):**
1. Open **`https://attendsure.app/`** in **Chrome (Android)** or **Safari (iPhone/iPad)**.
2. The screen automatically switches to a clean **Mobile App-style layout** with a bottom navigation bar, slide-over More menu, stacked cards, and sideways-scrollable attendance matrices.
3. To install it as a home-screen icon:
   - **Android Chrome:** Tap the **⋮** menu at the top right → **Add to Home screen** / **Install app**.
   - **iPhone / iPad Safari:** Tap the **Share** button → **Add to Home Screen**.
4. **Browser vs. Installed Mobile App:** Classroom **Student QR Scanning** works smoothly right inside your mobile browser over HTTPS. **Teacher Daily Time In / Time Out** (on-device face/fingerprint/PIN check + campus GPS boundary with 1-to-1 phone binding) requires the installed **AttendSure Mobile App** on your registered phone.

**Starting the School Host Server & Cloudflare Tunnel (Zero Docker — All Host OSes):**
- **Windows Host:** Run `.\start_demo.ps1 -Mode cloudflare -TunnelToken "<TOKEN>" -PublicUrl "https://attendsure.app"`.
- **macOS / Linux Host:** Run `./scripts/start_all.sh --cloudflare --token "<TOKEN>" --public-url "https://attendsure.app"`.

### Option B: Connecting, Staying Signed In Offline & Downloading Files on the Installed Mobile App (`v1.0.0`)
- **Zero Setup Required:** Production builds of the AttendSure Mobile App (`v1.0.0`) and Desktop App (`v1.0.0`) connect automatically over encrypted HTTPS to **`https://attendsure.app`** — no manual server addresses or technical settings are exposed on the Sign-In or Settings screens.
- **Stay Signed In Even When Offline (30-Day Session):** Turning off Wi-Fi or mobile data will **never** log you out. The app displays *"Offline Mode — Saving on this phone. Will sync automatically when internet returns"*, keeps your student QR scans and on-duty GPS records safely in local SQLite storage, and uploads them automatically in chronological order once internet returns (*"Online — All Synced"*). Signing in on your phone also keeps your classroom laptop Web Portal session signed in.
- **Always-On Background Campus Tracking (While on Duty):** On your first Time In, grant Location **"Allow all the time"** and set AttendSure Battery usage to **"Unrestricted"** in Android Settings so campus presence checks keep running reliably even when the app is minimized, screen-locked, closed, or temporarily offline (stops automatically when you tap **Time Out**).
- **Strict Class & Advisory Access:** Subject teachers see and scan **only** their own assigned classes; homeroom advisers see **only** their own advisory section in **Advisory**, **SF1/SF2**, and **SARDO**; Department Heads see only teachers and classes in their own department.
- **Stay Signed In Automatically:** Once you sign in on the Mobile App, you stay signed in across screen locks, app restarts, and temporary internet drops until you explicitly tap **Sign Out** (or a School Admin resets your account/password).
- **Automatic Direct-to-Downloads Saving:** Whenever you tap **Export / Download** (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`, Student QR IDs, DepEd SF1/SF2/SF4, or CSC Form 48 DTR), AttendSure saves the real file directly into your phone's **`Downloads`** folder (Android `Downloads` / iPhone **Files → On My iPhone → AttendSure → Downloads**) without forcing the Share Sheet popup. A confirmation dialog displays the exact saved filename with optional **Open File** and **Share** buttons.

---

## 3. The 5 School Staff Roles & Quick Daily Checklists

Only authorized school staff sign in to AttendSure. **There are no parent/guardian user accounts, no parent app, no parent push notifications, and no student logins.** Parent/guardian names and phone numbers are stored strictly as required **DepEd SF1 (School Register)** learner demographic and emergency contact data.

### Who Can Do What (5 Official School Staff Profiles)

| Feature / Tool | School System Admin (`ADMIN`) | School Principal (`PRINCIPAL`) | Department Head (`DEPT_HEAD`) | Classroom Teacher / Adviser (`TEACHER`, teaches) | Non-Teaching Staff (`TEACHER`, non-teaching) |
|---|:---:|:---:|:---:|:---:|:---:|
| **Dashboard**, **Own Time In/Out**, **My DTR**, **Manual Time Logs** & **My Attendance** | Full | Full | Full | Full | Full |
| **QR Scanner** (Camera Student Attendance) | All Classes | All Classes | All Classes | Assigned Classes | Hidden |
| **My Classes** & **Advisory Cutting Matrix** | All Classes | All Classes | All Classes | Assigned / Advised | Hidden |
| **Students Directory** | Add, Edit, Delete & CSV Import | Add, Edit, Delete & CSV Import | View Only | Add & Edit Own Advised Section Only | Hidden |
| **Academic Records (SF10)** *(Web)* & **Student Attendance History** | All Students | All Students | All Students | Assigned / Advised Students | Hidden |
| **Student Exit Passes** (Staff-Issued Clearance) | Issue & Manage | Issue & Manage | Issue & Manage | Issue for Assigned / Advised | Hidden |
| **Teacher Official Locator Slips** | Request & Approve Others | Request & Approve Others | Request & Approve Others | Request Own | Request Own |
| **Approve DTRs & Manual Time Logs** *(cannot approve own)* | Yes | Yes | Yes | No | No |
| **Resolve Campus & Cutting Alerts** *(cannot resolve own)* | Yes | Yes | Yes | No | No |
| **DepEd Reports: SF1 & SF2** | All Sections | All Sections | All Sections | Assigned / Advised Sections | Hidden |
| **DepEd Reports: SF4**, **Operations Summary** & **Division Export** | Full | Full | Full | Hidden *(SARDO own classes only)* | Hidden |
| **Teachers Directory** | Add, Edit, Delete & Reset Phone Lock | View Only & Reset Phone Lock | View Only | Hidden | Hidden |
| **Campus Map (Geofence)** — Edit Boundary & Clear DTR Violation Flag | Yes | Yes | View & Resolve Alerts Only | Own Status Only | Own Status Only |
| **Academic Setup** (School Years, Sections, Subjects, Rooms, Schedules, Holidays) | Add, Edit & Delete | View Only | Hidden | Hidden | Hidden |
| **User Accounts**, **School Settings**, **3 Letterhead Logos** & **Clear Cache** | Full | Unlock Locked Accounts Only | Hidden | Hidden | Hidden |
| **System Audit Logs** | View & Export | View & Export | Hidden | Hidden | Hidden |

> **Active Students Rule:** Across every screen, scanner, class list, exit pass, QR ID card, and DepEd form, AttendSure automatically counts **both `Enrolled` and `Transferred In`** students as active learners.

### Quick Checklists by Role

#### A. School System Admin — First-Day School Setup Checklist (Follow in Order!)
1. [ ] Open **System Settings** → fill in **School ID**, **School Name**, **Region / Division / District**, **Address**, **Contact**, and **Email** → upload all **3 Official School Letterhead Logos** (`Top-Left DepEd Seal`, `Top-Right Region/Division Logo`, `Bottom-Left School Emblem`).
2. [ ] Open **Academic Setup** → add the active **School Year** (for example, `2026-2027`) and mark it **Active**.
3. [ ] Add **Departments**, **Buildings & Rooms**, **Grade Levels** (Grades 7–12), and **Subjects**.
4. [ ] Open **User Accounts** (and **Teachers**) → create accounts for the Principal, Department Heads, Classroom Teachers, and Non-Teaching Staff → assign the **School Principal** inside **System Settings**.
5. [ ] Back in **Academic Setup** → create **Sections** (assign each section's **Homeroom Adviser**), add **Class Periods** (schedules), and enter **School Holidays**.
6. [ ] Open **Geofence & Loafing** → set the school's GPS center pin, campus radius (`20m`–`5,000m`), and official duty hours (default `7:30 AM – 5:00 PM`).
7. [ ] Open **Students** → add students manually or upload your **CSV Student List** → open **Print / Export Packs → Student QR ID Cards** to print student badges.

#### B. Classroom Teacher / Homeroom Adviser — Everyday & End-of-Month Checklist
- **Morning:** Arrive on campus → open Mobile App → tap **Time In** → unlock phone.
- **Each Class Period:** Open **QR Scanner** (laptop webcam or phone camera) → pick active period → scan student QR IDs → use **Manual Class List** for anyone who forgot their card → tap **Mark Unscanned Absent** once done.
- **When Issuing a Student Exit Pass:** Open **Exit & Travel Passes** → attach an optional photo/PDF of the written excuse or clinic clearance letter → click **Issue Pass** → click **Mark Returned** if the student returns.
- **End of Workday:** Open Mobile App inside campus → tap **Time Out** → unlock phone (GPS stops immediately).
- **End of Month:** Check **My DTR** → file a **Manual Time Log** for any missed punch → click **Certify & Submit** → open **DepEd Reports** → check and print **SF1** and **SF2**.

#### C. Non-Teaching School Staff — Everyday & End-of-Month Checklist
- **Morning:** Arrive on campus → open Mobile App → tap **Time In/Out** → tap **Time In** → unlock phone.
- **If Leaving for Official Business:** Open **Passes** → request an **Official Locator Slip** → wait for a leader to approve it → tap **Mark Returned** when back.
- **End of Workday:** Tap **Time Out** → unlock phone.
- **End of Month:** Open **My DTR** → file any needed **Manual Time Log** → click **Certify & Submit** → wait for leader approval → print or download your official **CSC Form No. 48**.

#### D. Department Head & School Principal — Everyday & End-of-Month Checklist
- **Morning & Midday:** Check the **Notifications Bell** (top bar) for pending **Official Locator Slips**, pending **Manual Time Logs**, **Outside Campus / Signal Lost** alerts, **Student Cutting** alerts, and **Overdue Exit Passes**.
- **Weekly:** Open **SARDO & Safety** to review students at risk of dropping out (`Critical SARDO` and `Early Warning`) and coordinate with advisers.
- **End of Month:** Approve peer **Manual Time Logs** and submitted **DTRs** (`CSC Form No. 48`), then open **DepEd Reports → SF4** and **SARDO & Safety → Division Data Export** to print or download official school summaries.

---

## 4. Finding Your Way Around the Screen (Web, Desktop & Mobile)

### On Web Portal & Windows Desktop App
- **Left Sidebar:** Shows the **AttendSure** brand mark and your school's official emblem at the top, followed by tabs allowed for your role (`Dashboard`, `QR Scanner`, `My Classes`, `Advisory`, `Students`, `Academic Records`, `Student Attendance`, `Exit & Travel Passes`, `Geofence & Loafing`, `DepEd Reports`, `My DTR`, `My Attendance`, `SARDO & Safety`, `Teachers`, `Academic Setup`, `User Accounts`, `System Settings`, and `User Manual`).
  - Small red/amber badges on tabs show live open alerts or pending approvals.
- **Top Header Bar:**
  - **Offline Sync Pill:** Shows if you are **Online** or how many offline QR scans are waiting to upload.
  - **My ID Pass:** Opens your **Digital Teacher ID Pass** (ready to view or print).
  - **Schedule Alarms:** Toggle class-start chime reminders on/off, test sounds, or snooze.
  - **Notifications Bell:** Opens your live 7-category inbox of pending approvals and alerts.
  - **Theme Button:** Switch between **Light**, **Dark**, and **High-Contrast** display modes.
  - **Help / User Manual:** Open this searchable guide, read Legal Policies, or replay the Guided Tour.
  - **My Profile (Top-Right Name):** Edit your personal info, change password, upload portrait photo, or **Sign Out**.

### On the Mobile App (5-Tab Bottom Bar)
1. **`Overview`:** Today's attendance summary, your live On-Campus / Off-Duty status, and quick shortcuts.
2. **`Scanner`** *(or **`Time In/Out`** for Non-Teaching Staff)*: Switch between **Teacher Time In/Out** (campus GPS + phone lock) and **Student QR Scanner** (back camera).
3. **`Geofence`:** Live campus GPS distance, phone health badges (battery, network, GPS), alerts, and **Location History** export.
4. **`Passes`:** **Student Exit Passes** (hidden for non-teaching staff) and **Teacher Official Locator Slips**.
5. **`Account`:** Opens your full tools menu (`My DTR`, `My Attendance`, `Class List & Matrix`, `Students`, `Student Attendance`, `DepEd Forms & Print Packs`, `SARDO & Safety`, `School Calendar`, `Teachers`, `Academic Setup & Schedules`, `User Accounts`, `Settings`, and `User Manual & Help`).

---

## 5. Step-by-Step: First-Time Sign-In, Personal Profile, Password & Phone Setup

### Step 1: Sign In to Your Account
1. Open the AttendSure Web Portal, Windows Desktop App, or Mobile App.
2. *(Optional on Web Welcome Page)* Switch language between **English (`EN`)** and **Filipino (`FIL`)**, change the color theme, or read the **Terms of Service** and **Privacy Policy** at the bottom.
3. Click **Sign In**.
4. Type your **Username** (or Employee ID) and **Password** given by your School System Admin.
5. Click **Sign In**.
   - *Safety Lock:* Entering the wrong password **5 times in a row** locks the account for **15 minutes**. Ask your **School System Admin** or **Principal** to unlock it immediately if needed.

### Step 2: Complete or Edit Your Personal Details & Password
1. On your very first login—or anytime later via **My Profile** (top-right on Web) or **Account → Settings → Profile & Alarms** (Mobile):
   - Check or update your **First Name**, **Middle Name**, **Last Name**, and **Suffix** (`Jr.`, `Sr.`, `II`–`V`).
   - Enter your active **Email Address** and **Mobile Number** (`09XXXXXXXXX` or `+63...`).
2. To change your password:
   - Enter your **Current Password** and a **New Password** (at least **8 characters** with letters and numbers; avoid simple numbers like `12345678`).
   - Tap the **Eye Icon** if you want to verify what you typed, confirm the new password, and click **Save**.
   - *Security Note:* Changing your password automatically signs out older sessions on any other device.
3. *(Need to switch users on first login?)* Click **Sign Out** cleanly right on the first-login profile window.

### Step 3: Upload, Change, or Remove Your Portrait Photo
- **On Web / Desktop:**
  1. Click your name at the top-right → **My Profile**.
  2. Click **Upload Photo**, choose a clear portrait image (JPG, PNG, or WebP, max **2 MB**), and click **Save**.
- **On Mobile:**
  1. Tap **Account → Settings → Profile & Alarms**.
  2. Tap **Take Photo** (camera), **Gallery** (square-cropped photo library), or **Remove Photo**.
  3. Tap **Save Profile Changes**.
- Your photo updates right away across **Account**, **Dashboard**, **Settings**, and your **Digital Teacher ID Pass**.
- *Privacy Note:* This is only your account avatar. AttendSure never uses it for face recognition.

### Step 4: Prepare Your Smartphone for 1-to-1 Pairing
1. Make sure your personal phone has a **screen lock** turned on (Fingerprint, Face Unlock, PIN, or Pattern).
2. The very first time you complete a verified **Time In** on the Mobile App, AttendSure links your account **1-to-1** to that phone and stores a private signing key securely inside your phone's built-in lock storage. Only the public verification key goes to the school server.

---

## 6. Step-by-Step: Teacher Daily Time In & Time Out (Mobile App)

Teacher attendance is recorded **only on your own bound smartphone** inside the AttendSure Mobile App so no one can punch in for someone else.

### How to Time In (Start of Duty)
1. Walk inside your school's campus grounds.
2. Open the AttendSure Mobile App and tap **Scanner** (or **Time In/Out** if non-teaching) on the bottom bar.
3. Make sure you are on the **Teacher Time In / Out** tab.
4. Wait a few seconds until the GPS indicator turns **green (`Inside Campus`)**.
   - *Indoor Tip:* If thick concrete roofs bounce your GPS signal, turn on **Wi-Fi** (you do not even need to connect) and **High Accuracy Location**, step near a window or open corridor for 10 seconds, and tap **Refresh GPS**.
5. Tap the green **Time In (Start Duty)** button.
6. Confirm with your phone's built-in **Face Unlock, Fingerprint, PIN, or Pattern**.
7. Wait for the confirmation banner showing your exact **Asia/Manila** Time In. Your arrival is stamped automatically onto your **CSC Form No. 48 (DTR)**.

### How to Time Out (End of Duty) & Automatic Off-Duty Privacy
1. At the end of your workday (while inside campus, or while covered by an approved **Official Locator Slip**), open **Scanner / Time In-Out**.
2. Tap **Time Out (End Duty)** and confirm with your phone lock.
3. **Automatic GPS Stop:** As soon as you Time Out, on-duty campus GPS checks stop completely. AttendSure never checks your location after work hours, on weekends, or on school holidays.

### What If Something Happens to Your Phone?
- **Dead battery or left phone at home:** Do not panic and never borrow a colleague's phone. Open **My DTR** (Web or Mobile), click **File Manual Time Log**, enter the date, arrival/departure time, and clear reason, and submit it for leader approval (see [Section 13](#13-step-by-step-official-deped-forms-sf1-sf2-sf4-csc-form-no-48-dtr-sardo--print-packs)).
- **Bought a new phone or factory-reset your old phone:** Ask your **School System Admin** or **Principal** to open **Teachers** (or **Geofence & Loafing**), find your name, and click **Reset Phone Lock**. Your old phone session is signed out right away, and your new phone will pair automatically on your next verified Time In.

---

## 7. Step-by-Step: Taking Student Attendance (Camera QR Scanner, Offline Sync & Manual Class List)

### A. Scanning Student QR IDs on Web / Desktop (Laptop or USB Webcam)
1. Click **QR Scanner** on the left sidebar.
2. Select your active **Class Period** from the dropdown (today's scheduled classes appear first; you can also choose another period for make-up classes).
3. If your computer has more than one camera (for example, built-in webcam + external USB webcam), pick the clearest one from the **Camera Switcher** dropdown.
4. Hold each student's official AttendSure QR ID card inside the scanning box:
   - AttendSure checks the tamper-proof school signature on the card (fake or plain LRN barcodes are blocked).
   - A confirmation card pops up showing the student's **name, 12-digit LRN, section, and portrait photo** alongside a clear chime—glance at the photo to make sure the student scanned their own card.
   - **Present vs. Late Rule:** Scanning within **15 minutes** after class start marks **Present**; scanning after 15 minutes marks **Late** (Philippine time).

### B. Scanning Student QR IDs on Mobile (Back Camera)
1. Tap **Scanner** on the bottom bar and switch to **Student QR**.
2. Select your active **Class Period**.
3. Point your phone's back camera at each student's QR ID card. Your phone vibrates and flashes the student's confirmation card and status (**Present** or **Late**).

### C. What If School Wi-Fi Drops While Scanning? (Automatic Offline Queue)
1. **Do not stop scanning.** Keep scanning student QR IDs normally.
2. AttendSure saves every scan safely on your laptop or phone with its exact timestamp and unique scan code.
3. Saved offline scans are **never deleted** until the school server confirms each scan was stored.
4. As soon as Wi-Fi or mobile data comes back, AttendSure uploads the waiting scans automatically—or you can click the **Offline Sync** pill in the top header to sync immediately.

### D. Student Forgot Their QR ID Card? (Manual Class List)
1. On **Web QR Scanner**, click the **Manual Class List** button right inside the scanner (or open **My Classes**).
2. On **Mobile**, open **Account → Class List & Matrix**.
3. Find the student's name and select **Present**, **Late**, **Absent**, or **Excused**.

### E. Marking Remaining Unscanned Students Absent
1. Once all present students in the room have scanned in, open **My Classes** (Web) or **Account → Class List & Matrix** (Mobile).
2. Pick the **Section**, choose **Today** or **Previous School Day** (Mobile), and choose the **Class Period**.
3. Click **Mark Unscanned Absent** and confirm.
   - *Smart Protection:* Any student who already has an active **Student Exit Pass** is automatically marked **Excused** instead of Absent.

---

## 8. Step-by-Step: My Classes, Advisory Cutting Matrix & Managing Students

### A. Reviewing My Classes & Advisory Cutting Matrix
1. Open **My Classes** (Web) to see every subject period you teach, live Present/Late/Absent/Excused progress bars, and quick manual edits. Click **Export** or **Print** to download a clean Class List in `.pdf`, `.xls`, `.csv`, `.doc`, or `.json`.
2. Open **Advisory** (Web) or **Account → Class List & Matrix** (Mobile) to see the **Period-by-Period Cutting Matrix** for your advised section:
   - Every class period scheduled for that weekday appears side-by-side.
   - If a student scanned **Present** in an earlier class and misses a later class (on days with 2 or more scheduled periods) without an active **Student Exit Pass**, AttendSure waits **15 minutes** after period start and then raises a **Student Class Cutting** alert automatically.
   - If the student arrives and scans in late, the cutting alert automatically updates to **Returned**.

### B. Adding or Editing a Student Step-by-Step
*(Who can do this: **Admin** and **Principal** for all sections; **Homeroom Advisers** strictly for their own advised section; **Department Heads** are View-Only.)*

1. Open **Students** (Web sidebar or Mobile **Account → Students**).
2. Click **Add Student** (or click the **Edit** icon beside an existing student).
3. Fill in the learner's official DepEd SF1 details across the tabs:
   - **Basic Tab:** 12-digit **LRN** (AttendSure checks live for duplicates), Last/First/Middle Name, Suffix, Sex, Birth Date, optional **Portrait Photo** (camera or gallery, max 2 MB), **Section**, and **Enrollment Status** (`Enrolled`, `Transferred In`, `Transferred Out`, or `Dropped Out`).
   - **Address Tab:** House/Street/Sitio, Barangay, Municipality/City, and Province.
   - **Guardian Tab:** Father's Name, Mother's Maiden Name, Guardian Name, Relationship, and Contact Number (valid Philippine mobile format).
   - **DepEd Tab (Web):** Mother Tongue, Ethnic Group (IP), Religion, 4Ps/CCT indicator, and SF1 Remarks.
4. Click **Save Student**. *(The Save button unlocks as soon as the live LRN duplicate check finishes.)*

### C. Importing Many Students at Once via CSV (`ADMIN` & `PRINCIPAL` Only)
1. Open **Students** on Web/Desktop and click **Import CSV**.
2. Download the **Sample CSV Template** if you need the exact column headings.
3. Fill in your student list (up to **2,000 rows** and **5 MB** per upload) using standard 12-digit LRNs and valid section names.
4. Select your CSV file and click **Upload & Import**. AttendSure checks each row, strips unsafe spreadsheet formulas automatically, and shows a clear summary of imported and skipped rows.

### D. Printing Student QR ID Cards (Single or Whole Class)
- **Single Student Card:** Open **Students**, click the **QR ID Pass** icon beside the student's name, preview the card (with school logos, student photo, LRN, and signed QR code), and click **Print** or **Download**.
- **Whole Section or All Accessible Students:** Click **Print / Export Packs → Student QR ID Cards** (on Web from Students/Schedules/My Classes, or on Mobile under **Account → DepEd Forms**), choose **All Accessible** or **Selected Only**, adjust margins if needed, and click **Print** or download as **`.pdf`**.

---

## 9. Step-by-Step: Managing Teachers, User Accounts & Academic Setup (School Leaders)

### A. Teachers Directory (`ADMIN` Full · `PRINCIPAL` View + Phone Reset · `DEPT_HEAD` View-Only)
1. Open **Teachers** (Web sidebar or Mobile **Account → Teachers**).
2. Search by name or Employee ID, or filter by **Department**, **Teaching / Non-Teaching**, and **Phone Binding Status**.
3. **Add or Edit a Teacher (`ADMIN`):** Click **Add Teacher** (or **Edit**), enter Employee ID, full name, email, mobile number, Department, Position Title, and choose whether they **Handle Classes** (`Teaching`) or not (`Non-Teaching`).
4. **Reset a Teacher's Bound Phone (`ADMIN` or `PRINCIPAL`):**
   - Find the teacher → click **Reset Phone Lock** → confirm.
   - Their old phone is immediately unbound and signed out so their new phone can pair on their next verified Time In.
5. **Download Directory or Teacher ID Pass:** Click **Export** for the filtered **Teachers Directory** (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`, or Print), or click any teacher's **ID Pass** icon to view/download their **Digital Teacher ID Pass**.

### B. Managing User Accounts (`ADMIN` Full · `PRINCIPAL` Unlock Locked Accounts)
1. Open **User Accounts** (Web sidebar or Mobile **Account → Users**).
2. Click **Add User**, select one of the **5 official staff roles** (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Teaching `TEACHER`, or Non-Teaching `TEACHER`), fill in username, email, and strong initial password (8+ characters with letters and numbers), and click **Save**.
3. **Deactivate a Staff Member Who Left the School:** Edit their account and toggle **Active** to **Off** (never hard-delete historical staff needed for old DTR/SF1/SF2 archives). All active sign-in sessions stop immediately.
4. **Unlock a Locked Account (5 Wrong Passwords):** Click **Unlock** beside the locked user—or click **Unlock All Locked Accounts** inside **System Settings** (`ADMIN` or `PRINCIPAL`).

### C. Academic Setup (`ADMIN` Add/Edit/Delete · `PRINCIPAL` View-Only)
1. Open **Academic Setup** (Web) or **Account → Academic Setup & Schedules** (Mobile).
2. Follow the setup tabs in order:
   - **School Years:** Add the active school year (start/end dates) and toggle **Active**.
   - **Departments**, **Buildings & Rooms**, **Grade Levels** (Junior High Grades 7–10 & Senior High Grades 11–12 with Track/Strand), and **Subjects**.
   - **Sections:** Link each section to its School Year, Grade Level, and **Homeroom Adviser**.
   - **Class Periods (Schedules):** Pick the Section, Subject, Teacher, Room, Days (`Mon–Fri`, `MWF`, `TTH`, or a single day), Start Time, and End Time.
     - *Overlap Guard:* AttendSure automatically warns you live before saving if the teacher, section, or room is already booked at that time!
   - **School Holidays:** Add official national, local, and DepEd suspension dates. Holidays are automatically skipped in **SF2** school-day totals, **DTR** workdays, and **automated loafing/cutting checks**.
3. **Download Schedules & Setup Lists:** Download Class Schedules or any Academic Setup list in `.pdf`, `.xls`, `.csv`, `.doc`, `.json`, or Print on both Web and Mobile.

---

## 10. Step-by-Step: Academic Records (SF10), Student Attendance & My Attendance

### A. Student Academic Records & Class Load Slips (`Academic Records` — Web & Desktop)
1. Click **Academic Records** on the Web/Desktop sidebar.
2. Filter by **School Year**, **Grade Level**, **Section**, **Enrollment Status**, or **Sort Mode** (`A–Z` or `DepEd Male/Female`).
3. Click any student's row to open:
   - **Current Enrollment & Class Load Slip:** Shows student details, adviser, track/strand (for SHS), and complete list of enrolled subjects, teachers, and rooms.
   - **Multi-Year Academic History (SF10-Aligned):** Shows every school year, grade level, semester, and final remarks in order.
4. Click **Export** or **Print** to download either the **Bulk Directory** or the student's **Full Record**, **Class Load Slip**, or **History Only** in `.pdf`, `.xls`, `.csv`, `.doc`, or `.json`.

### B. Student Attendance History (`Student Attendance` — Web & Mobile)
1. Open **Student Attendance** (Web sidebar or Mobile **Account → Student Attendance**).
2. Pick a date window: **All Time**, **Current School Year**, **This Month**, **Specific Month**, **DepEd Quarter (`Q1`–`Q4`)**, or **Custom Date Range**.
3. Switch between **Summary View** (total Present, Late, Absent, Excused, and Attendance Rate %) and **Daily Logs View** (every dated record and who recorded it).
4. Click any student to open their **Individual Attendance Timeline** grouped by School Year and Month, then click **Print** or **Export** (5 formats).

### C. My Attendance History (`My Attendance` — Available to ALL 5 Staff Roles)
1. Open **My Attendance** (Web sidebar or Mobile **Account → My Attendance**).
2. Filter by date window or status (`Present`, `Late`, `Early Out`, `On Leave`, `Absent`).
3. Review your complete personal Time In / Time Out history and verification method (`Phone Lock + Campus GPS`, `Official Locator Pass`, or `Approved Leave`), and print or export in any of the 5 formats.

---

## 11. Step-by-Step: Student Exit Passes & Teacher Official Locator Slips

### A. Issuing a Student Exit Pass (Staff-Issued Clearance & Excuse Proof)
1. Verify the student's **written excuse letter, clinic clearance, or official school release note** before releasing the student from class.
2. Open **Exit & Travel Passes** (Web) or **Passes** (Mobile), and click **New Pass → Student Exit Pass**.
3. Search and select the **Student** (available to their Homeroom Adviser, assigned teacher, or any school leader).
4. Enter the **Reason** (for example, medical/clinic clearance, early dismissal, or official school activity) and the **Valid Until** time.
5. *(Optional)* Under **Written Excuse / Clearance Proof (Photo or PDF)**, attach a clear **Camera Photo**, **Gallery Image**, or **PDF scan** of the supporting document (up to **2 MB**).
6. Click **Issue Pass**. The student's covered class periods automatically show **Excused**.
7. If the student returns to school later that day, open the pass and click **Mark Returned** so it does not trigger an overdue pass alert.

### B. Requesting a Teacher Official Locator Slip (Leaving Campus for Official Business)
1. Open **Exit & Travel Passes** (Web) or **Passes** (Mobile), and click **New Pass → Official Locator Slip**.
2. Enter your **Destination**, **Official Purpose**, and **Valid Until** return time.
3. *(Optional)* Attach a photo or PDF of your **DepEd Travel Order / Memorandum** (up to **2 MB**).
4. Click **Submit Request**.
   - **Important Rule:** Every teacher locator slip—and any school leader's own locator slip—starts as **`Pending Approval`**. It does **not** pause campus GPS checks until **another** school leader approves it. While pending, you can still edit or delete it.

### C. Approving a Teacher Locator Slip (Two-Person Peer Review — Leaders Only)
1. A peer **Department Head**, **Principal**, or **Admin** (never the person who filed the slip) opens **Exit & Travel Passes** / **Passes** and filters by **Pending Approval** (or clicks the item from the **Notifications Bell**).
2. Tap the slip to check the destination, time window, and attached travel memo photo/PDF.
3. Click **Approve** (or **Decline** with a reason).
4. Once approved, the slip turns **`Active (Authorized Outside)`**:
   - Outside-campus and signal-lost alerts are automatically paused during the approved window.
   - Covered official hours are automatically subtracted from DTR undertime.
   - The approved slip is locked so non-leaders cannot alter it.
5. When the teacher returns to campus, click **Mark Returned**.
6. Click **Export** or **Print** anytime (Web or Mobile) to download the filtered **Exit Passes Log** or an individual **Official Clearance Slip** in all 5 formats.

---

## 12. Step-by-Step: Campus Map (Geofence), Phone Health, Alerts, Location History & Emergency Roll-Call

### A. Setting or Editing the School Campus Boundary (`ADMIN` & `PRINCIPAL` Only)
1. Open **Geofence & Loafing** on Web/Desktop (or **Geofence** on Mobile).
2. Click **Edit Campus Boundary**.
3. Click the school's center point on the interactive map (switch between **Streets** and **Satellite** views for exact building placement) or enter Latitude and Longitude.
4. Set the **Radius** (`20` to `5,000` meters; default `150` meters), official **Duty Start / End Times** (default `7:30 AM – 5:00 PM`), and **Grace Minutes** (default `10` minutes).
5. Click **Save Boundary**.

### B. Reading Live Teacher Presence & Phone Health Badges
Each on-duty teacher card displays:
- **Campus Status:** `On Campus` (green), `Official Exit Pass` (blue), `Outside Campus / Loafing Alert` (red), `Signal Lost (On Duty)` (amber), or `Off Duty` (gray).
- **Phone Health Badges:** Battery %, Charging icon, Battery Saver warning, Internet type (`Wi-Fi`, `Mobile Data`, `No Signal`), and GPS On/Off state.
- **Built-In Anti-Fake-GPS Protection:** Mock-location apps, weak GPS readings (> 250 m), and sudden teleport jumps (`GPS Jump Guard`) are rejected automatically.

### C. Checking & Resolving Alerts (Loafing & Cutting Audits)
AttendSure runs an automatic check every **15 minutes** (and leaders can click **Run Campus Audit** / **Run Student Cutting Audit** anytime) for 4 alert types:
1. **Teacher Outside School Boundary** (outside for 10+ minutes without an approved Locator Slip; auto-resolves to `Returned` when they come back inside).
2. **Teacher Phone Signal Lost** (15+ minutes without a heartbeat while clocked in during duty hours; automatically skips holidays and approved Locator Slips / Manual Time Logs).
3. **Student Class Cutting** (missed a later scheduled class by 15+ minutes without an Exit Pass).
4. **Expired Exit Pass** (pass end time elapsed without being marked Returned).

**How a School Leader Resolves an Alert:**
1. Open **Geofence & Loafing → Alerts** (Web or Mobile) and filter by **Open**.
2. Review the alert details, distance, and phone health badges.
3. Type optional **Review Remarks** and click **Excuse** (legitimate reason, removes violation impact) or **Confirm**.
   - *Fairness Rule:* Leaders cannot resolve or excuse their own alerts—another leader must review them.

### D. Filtering & Exporting Location History
1. Inside **Geofence & Loafing** (Web) or **Geofence** (Mobile), open **Location History**.
2. Filter by **Search** (teacher name, Employee ID, or Device ID), **Teacher**, **Date Mode** (`All Logs` or `By Date`), and **Boundary Status** (`All`, `Inside Campus`, or `Outside Campus`), then click **Search Logs**.
3. Click **Print** or open **Export** to download the filtered log as **`.pdf`**, **`.xls`**, **`.csv`**, **`.doc`**, or **`.json`** complete with official 3-logo school branding.

### E. Running a 1-Click Emergency Roll-Call (Drills & Emergencies)
1. Open **SARDO & Safety** (Web or Mobile).
2. Click **Open Emergency Roll-Call**.
3. View the live list of every student and teacher verified on campus today, check off people as **SAFE** at your evacuation area, and print or export the roll-call list if needed. *(Always pair this digital headcount with your school's physical visual headcount and DRRM procedure.)*

---

## 13. Step-by-Step: Official DepEd Forms (SF1, SF2, SF4), CSC Form No. 48 (DTR), SARDO & Print Packs

### The 5 Standard Download Formats (+ Print)
Every report, directory, and record in AttendSure uses the exact same **5 clean formats plus Print**:
- **`.pdf`** — Official ready-to-print PDF file
- **`.xls`** — Microsoft Excel spreadsheet (protected against unsafe formulas)
- **`.csv`** — Clean spreadsheet data file
- **`.doc`** — Microsoft Word print-layout document
- **`.json`** — Complete structured data file
- **Print** — Opens your printer dialog immediately

> **Official 3-Logo Branding:** Every DepEd and school report automatically places your three official uploaded logos (`Top-Left DepEd Seal`, `Top-Right Region/Division Logo`, and `Bottom-Left School Emblem + School Contact Info`) cleanly on every page. Official **CSC Form No. 48 (DTR)** strictly preserves the statutory Civil Service layout with zero added software banners.

### A. Generating & Printing DepEd School Forms (`SF1`, `SF2`, `SF4`)
1. Open **DepEd Reports** (Web sidebar) or **Account → DepEd Forms** (Mobile).
2. Pick the form tab:
   - **SF1 (School Register):** Complete 19-column register sorted Male/Female with age computed as of the 1st Friday of June.
   - **SF2 (Daily Attendance Report of Learners):** Full monthly grid with DepEd attendance marks, daily totals, Average Daily Attendance (ADA), 10-row monthly summary, and 5-consecutive-absence flags.
   - **SF4 (Monthly Learner Movement & Attendance — Leaders Only):** Complete 39-column school-wide report grouped by Grade Level and Section.
3. Choose the **School Year**, **Section** (for SF1/SF2), and **Month / Year** (for SF2/SF4).
4. Click **Page Setup** if you want to adjust margins, then click **Print** or **Export** (`.pdf`, `.xls`, `.csv`, `.doc`, or `.json`).
   - *Official Completeness Guarantee:* Even if you type a student's name in the on-screen search box, **Print and all 5 downloads always export the complete, unfiltered official DepEd form** so official counts are never cut off.

### B. Completing, Approving & Printing Your Monthly DTR (Civil Service Form No. 48)
Follow these **4 simple steps** at the end of every month:

1. **Step 1 — Review Your Month & Fix Any Missing Punches (`Manual Time Log`):**
   - Open **My DTR** (Web sidebar) or **Account → Daily Time Record** (Mobile) and choose the **Month** and **Year**.
   - Check every workday row. Under official Form 48 rules, the monthly undertime **`TOTAL`** stays blank whenever any recorded workday is missing an Arrival or Departure punch.
   - If you missed a punch (dead battery, forgotten phone, or weak GPS), scroll below the Form 48 sheet to **Manual Time Logs**, click **File Manual Time Log**, enter the **Date**, **Time In / Time Out**, and **Reason**, and click **Submit**. *(Manual Time Logs stay below the sheet and never clutter the printed form.)*
2. **Step 2 — Peer Leader Approves Manual Time Logs:**
   - A Department Head, Principal, or Admin (never the same teacher) reviews the pending Manual Time Log and clicks **Approve**. Your DTR row updates immediately.
3. **Step 3 — Teacher Certifies & Submits the Monthly DTR:**
   - Once every day looks accurate, click **Certify & Submit**.
   - Until approved by a leader, the form shows a **`DRAFT — PENDING APPROVAL`** watermark and keeps official **Print** and **Export** locked.
4. **Step 4 — Peer Leader Approves the DTR (Unlocks Clean Official Printing!):**
   - Another leader (`DEPT_HEAD`, `PRINCIPAL`, or `ADMIN`) selects the teacher in **DTR**, checks for any red `(!)` campus loafing notices, and clicks **Approve DTR**.
   - The `DRAFT` watermark disappears right away and clean, statutory **CSC Form No. 48** printing and 5-format downloads unlock!

### C. Checking 30-Day SARDO Risk, Operations Summary & Privacy-Masked Division Export
1. Open **SARDO & Safety** (Web sidebar or Mobile **Account → SARDO & Safety**).
2. Review learners flagged as **Critical SARDO** (red) or **Early Warning** (amber) based on rolling 30-day absences, cutting incidents, and tardiness, and download the SARDO report in any of the 5 formats.
3. *(School Leaders Only)* Download the live **School Operations & Impact Summary** in all 5 formats.
4. *(School Leaders Only)* For **DepEd Division Data Export**, choose **Last 30 Days**, **Last 60 Days**, or **Last 90 Days**, leave **Mask Personal IDs** turned **On** (default, protecting learner LRNs and staff IDs under RA 10173), and click **Print** or **Export** (`.pdf`, `.xls`, `.csv`, `.doc`, or `.json`).

### D. Printing All 5 Official School Print Packs (Web, Desktop & Mobile)
- **Web / Desktop:** Click **Print / Export Packs** from Schedules, Students, Teachers, or My Classes.
- **Mobile:** Open **Account → DepEd Forms** and scroll to **Official Print Packs**.
- Pick any of the 5 packs: **Class Schedule**, **Section Class List**, **Student QR ID Cards**, **Teacher Directory** *(leaders only)*, or **Complete Teacher Packet**.
- Choose **All Accessible** or **Selected Only**, preview pages, and click **Print** or **Export** (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`).

### E. Downloading & Printing Official 1080p+ PVC ID Cards (Single & Bulk)
AttendSure includes built-in official **DepEd Region X Student ID Cards** (Front + Back with signed attendance QR, LRN, and Grade/Section) and **DepEd Order No. 31, s. 2019 Employee / Teacher ID Passes** (Front + Back with official Red, Blue, and Yellow position color tiers, vertical Position title, full Employee No., and Back verification QR).

1. **Single ID Card Download (1080p+ Image, PDF, or Print):**
   - Open any Student's **QR ID Pass** (from **Students** or **My Classes**), any Teacher's **ID Pass** (from **Teachers**), or your own **My ID Pass** (top header / Mobile **Account → Settings**).
   - Click **Download 1080p Image** (Web/Desktop) or tap a format chip under **Download 1080p+ ID Image** (Mobile).
   - Toggle **Front + Back Sheet** (`2064 × 1644 px` / `2520 × 1992 px`) or **Separate PVC Duplex** (`1200 × 1920 px` Front and Back files for direct double-sided PVC printers).
   - Pick your preferred print format: **`.PNG`** (lossless), **`.JPEG`** / **`.JPG`** (print-shop HD), **`.WEBP`**, **`.BMP`** (uncompressed 24-bit 300-DPI bitmap for thermal PVC card printers), or **`.PDF`** / **Print**.
2. **Bulk Download & Bulk Print All Student or Employee IDs:**
   - **Web / Desktop:** Click **Bulk Student IDs (1080p)** in **Students**, **Bulk Class IDs (1080p)** in **My Classes**, or **Bulk Employee IDs (1080p)** in **Teachers**.
   - **Mobile:** Tap **Bulk IDs** in the top bar of **Students** or **Teachers**.
   - **Step 1 — Choose Batch:** Pick **Selected Only**, **Current Filtered List**, or **All Active Students / Employees** (automatically includes both `Enrolled` and `Transferred In` learners).
   - **Step 2 — Choose Format & PVC Layout:** Pick `.PNG`, `.JPEG`, `.JPG`, `.WEBP`, `.BMP` (downloads every 1080p image cleanly inside one `.zip` archive) or **Multi-Page 1080p `.PDF`** (2 Front + Back cards per page), and select **Front + Back Sheet** or **Separate PVC Duplex**. For Employee IDs, leave **Auto by Position** on (or pick **Red**, **Blue**, or **Yellow**).
   - **Step 3 — Download or Print:** Click **Download Bulk 1080p IDs** (watch the live progress bar) or click **Print All IDs** for immediate Front + Back sheet printing.

---

## 14. Step-by-Step: Notifications Inbox, Schedule Alarms, Themes, School Settings & Audit Logs

### A. Notifications Bell Inbox
1. Click the **Bell Icon** in the top header (Web or Mobile).
2. View live items across **7 role-scoped categories**: Pending Locator Slips, Pending Manual Time Logs, Submitted DTRs Awaiting Approval, Open Campus/Cutting Alerts, Overdue Exit Passes, SARDO Early Warnings, and Locked Accounts.
3. Click any item to jump straight to that screen, or click **Mark All Seen** to clear unread badges.

### B. Schedule Alarms (Class-Start Reminders)
1. Click the **Alarm Bell / Speaker Icon** in the Web top header (or open **Account → Settings → Profile & Alarms** on Mobile).
2. Toggle **Schedule Alarms** **On**, pick your favorite chime tone, click **Test Chime**, and use **Snooze** whenever an alert rings before your next class.

### C. Color Themes, Language Switch & Guided Tour
- **Theme Modes:** Switch anytime between **Light** (bright office), **Dark** (dim rooms), and **High-Contrast / Daylight** (outdoor sun readability).
- **Replay Guided Tour:** Open **User Manual & Help** and click **Start Guided Tour** anytime for an interactive walkthrough of your role's buttons.
- **Download Manual & Legal Policies:** Inside **User Manual & Help** or **Legal Policies** (Web header/footer or Mobile **Account → User Manual & Help**), read and download the **User Manual**, **Terms of Service**, **Privacy Policy (RA 10173)**, and **Acceptable Use Policy** in `.pdf`, `.xls`, `.csv`, `.doc`, `.json`, or Print.

### D. System Settings, Campus GPS & Duty Rules, 3 Official Logos & Audit Logs (`ADMIN` Full · `PRINCIPAL` Selected Tools)
1. Open **System Settings** (Web) or **Account → Settings** (Mobile).
2. **System Health & Fixes Tab:** Inspect live native server health (database latency, active students & sections, teachers timed in, open alerts, active exit passes, and **locked staff account count**), switch display themes (**Light / Dark / High-Contrast**), and run 1-click actions (**Run Student Cutting Audit**, **Clean System Memory**, **Check Attendance Services**, **Unlock Locked Accounts**).
3. **School Profile & 3 Logos Tab (`ADMIN`):** Update School ID, School Name, Region, Division, District, Active School Year, SDS Name, Address, Contact Number, Email, and assigned **School Principal**, and upload/replace/remove all **3 Official Letterhead Logos** (`Main School Emblem`, `Top-Left DepEd Seal`, `Top-Right Division/School Seal`, up to 2 MB each).
4. **Campus GPS & Duty Rules Tab (`ADMIN`):** Set the Campus Boundary Name, Center Latitude & Longitude (or click **Use My Current Location**), Allowed Radius (`20–5,000 m` with quick presets `100m`, `150m`, `250m`, `500m`), Official **Duty Start & End Times** (`7:30 AM – 5:00 PM`), **Arrival & Outside-Campus Grace Time** (`0–180 min`), toggle **Require Campus Boundary on Check-In** and **Weekend Rest Day Mode**, and review the live rule preview and active GPS precision safeguards (`Haversine 0.1 m`, `<= 250 m` accuracy, `35 m` drift cushion, `GPS Jump Guard`).
5. **System Audit Logs Tab (`ADMIN` & `PRINCIPAL`):** Inspect the permanent record of every login, edit, approval, phone reset, and document export/print, and export filtered logs in all 5 formats.

---

## 15. Quick Fixes (Troubleshooting) & Plain-English Glossary

### Quick Everyday Fixes

| Problem or Question | Easy Step-by-Step Fix |
|---|---|
| **I cannot open AttendSure from outside school, or Mobile says "Could not reach school server."** | Check that the school server and **Cloudflare Tunnel** are running (`start_demo.ps1`). On Mobile, tap the **Server Address** icon, paste the live `https://...trycloudflare.com` (or permanent school `https://`) address, and tap **Save & Apply**—or tap **Reset Default** if both Wi-Fi and Remote addresses are configured. |
| **My laptop browser says camera permission denied when scanning QR codes.** | Make sure you opened AttendSure via `https://` (Cloudflare Tunnel), `http://localhost`, or the **Windows Desktop App** (browsers block webcams on plain `http://` LAN IPs). Click the lock/camera icon beside the browser address bar, choose **Allow Camera**, and reload. |
| **Do parents or guardians have accounts or receive alerts in AttendSure?** | **No.** AttendSure is strictly an internal 5-role school staff system—there are no parent/guardian user accounts, no parent app, and no parent push notifications. Parent/guardian names and phone numbers exist solely as required **DepEd SF1 (School Register)** demographic data on the student's record. Student Exit Passes and Excused statuses are issued directly by the student's Homeroom Adviser or a school leader in **Exit & Travel Passes**. |
| **My Teacher Official Locator Slip says "Pending Approval" instead of "Active."** | Every teacher locator slip—and any leader's own locator slip—must be approved by **another** Admin, Principal, or Department Head before pausing campus GPS checks. While pending, you can still edit or delete it. |
| **Why is the `TOTAL` row blank on my DTR, or why is Print locked with `DRAFT`?** | Two official Civil Service Form No. 48 rules apply: (1) monthly `TOTAL` stays blank until every recorded workday has both Arrival and Departure—submit a **Manual Time Log** below the sheet for leader approval; (2) official printing and downloads unlock right after another Department Head, Principal, or Admin clicks **Approve DTR**. |
| **GPS shows weak signal or slightly outside campus while I am inside a concrete classroom.** | Turn on **Wi-Fi** (even without connecting) and **High Accuracy Location** in phone settings, step near a window or open hallway for 10 seconds, then tap **Refresh GPS** before tapping **Time In**. |
| **The app says my phone has no screen lock set up.** | Open your phone's **Settings → Security / Lock Screen** and turn on Fingerprint, Face Unlock, PIN, or Pattern. Return to AttendSure and try again—zero face photos or fingerprints ever leave your phone. |
| **I bought a new phone or reset my old phone and Time In says my account is bound to another device.** | Ask your **School System Admin** or **Principal** to open **Teachers** (or **Geofence & Loafing**), find your name, and click **Reset Phone Lock**. Your next verified Time In will pair your new phone automatically. |
| **School Wi-Fi dropped while scanning student QR IDs. Are my scans lost?** | No! Offline scans and offline duty GPS checks stay safely saved on your device with exact timestamps until the server confirms each one. They upload automatically when signal returns. |
| **Why did a "Teacher Phone Signal Lost" alert appear for someone still on campus?** | Their phone stopped sending duty check-ins for 15+ minutes (often due to Battery Saver, GPS turned off, or force-closing the app). Open AttendSure once to send a fresh check-in and exempt AttendSure from strict battery saving. |
| **A newly transferred-in student is missing from my class list or SF2.** | Open **Students** and confirm the student's status is **`Enrolled`** or **`Transferred In`** and that they are placed in your active section. Both statuses are counted automatically everywhere. |
| **My account is locked after entering the wrong password.** | Wait **15 minutes** for automatic unlock, or ask your **School System Admin** or **Principal** to unlock your account in **User Accounts** or **System Settings**. |
| **A Save button is disabled while adding a student or user.** | AttendSure checks live for duplicate LRNs, usernames, Employee IDs, emails, and phone numbers. Wait 1 second for the green check, or fix any red duplicate message shown under the field. |
| **Print button didn't open the print preview.** | Allow print pop-ups/frames if your browser blocked them, wait 1–2 seconds for multi-page PDFs to finish, or click **Export → `.pdf`** to download and print directly. |
| **If I click Sign Out on the school PC, will it sign out my phone too?** | No. Regular **Sign Out** signs out only that single device. Only **Changing Password** or **Reset Phone Lock** signs out all devices for security. |

---

### Plain-English Glossary of Everyday Terms

- **Adviser (Homeroom Adviser):** The classroom teacher assigned to manage a specific section's class list, SF1/SF2 reports, cutting matrix, and student exit passes.
- **Audit Log:** A permanent, tamper-proof activity log showing who signed in, edited records, approved passes/DTRs, reset phone locks, or exported/printed reports, and when.
- **Class List:** The active list of enrolled (`Enrolled` + `Transferred In`) students in a section or scheduled class period.
- **Cloudflare Tunnel:** A secure encrypted internet bridge that lets school staff access AttendSure safely from outside campus over `https://` without opening risky ports on the school router.
- **CSC Form No. 48 (DTR):** The official Philippine Civil Service Commission **Daily Time Record** form showing a school employee's daily morning and afternoon arrivals, departures, and undertime.
- **Geofence (Campus Boundary):** A virtual GPS circle drawn around your school grounds on the map (`20m` to `5,000m`) used to confirm a teacher is physically on campus during work hours.
- **LRN (Learner Reference Number):** Each student's unique 12-digit Department of Education identification number.
- **Manual Time Log:** A teacher's off-sheet request to add a missed Arrival or Departure (for example, due to a dead phone battery) that requires peer leader approval before appearing on CSC Form No. 48.
- **Official Locator Slip:** A peer-approved travel pass letting a teacher or staff member leave campus during work hours for official school or DepEd business without triggering a loafing alert.
- **Offline Queue:** A temporary safe list stored on your laptop or phone whenever Wi-Fi disconnects, holding your QR scans or GPS check-ins until internet returns and the server confirms receipt.
- **1-to-1 Phone Binding:** A security lock linking one staff account to one personal smartphone so nobody else can punch in on your behalf.
- **SARDO:** *Students At Risk of Dropping Out* — a DepEd early-warning grouping highlighting learners with repeated absences, class cutting, or tardiness over the last 30 days so advisers can help early.
- **SF1 / SF2 / SF4 / SF10:** Official Department of Education School Forms — **SF1** (School Register), **SF2** (Daily Attendance Report of Learners), **SF4** (Monthly Learner Movement & Attendance), and **SF10** (Learner's Permanent Academic Record).
- **Two-Person Peer Review:** A fairness rule blocking leaders from approving their own DTRs, Manual Time Logs, or Locator Slips, or excusing their own campus alerts—another authorized leader must always review them.
