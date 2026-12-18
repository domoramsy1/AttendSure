# AttendSure: Geofencing System for Attendance and Loafing Monitoring — System Diagrams for Capstone Manuscript

**Official System Title:** `AttendSure: Geofencing System for Attendance and Loafing Monitoring`
**Document Version:** 1.0.3  |  **Last Updated:** December 12, 2026
**Purpose:** Publication-ready technical diagrams (System Architecture, 3NF ERD, Use Case Diagram, Context & Level-1 DFDs, Core System Flowcharts, Sequence Diagram, Cross-OS Network Deployment, and 1080p PVC ID / DepEd Reporting Pipeline) ready for direct insertion into the Capstone Manuscript and Defense Slide Deck.

> **Manuscript Usage Tip:** Every diagram below is provided in two ready-to-use formats:
> 1. **Embedded vector SVG** inside [`docs/pdf/SYSTEM_DIAGRAMS_MANUSCRIPT.pdf`](pdf/SYSTEM_DIAGRAMS_MANUSCRIPT.pdf).
> 2. **Standalone high-resolution 1080p+ / 300-DPI PNG and SVG image files** inside [`docs/diagrams/`](diagrams/) (`fig01_system_architecture.png` through `fig10_id_and_reporting_pipeline.png`) for direct drag-and-drop into Microsoft Word, Google Docs, or LaTeX.

---

## Index of Manuscript Figures

| Figure | Diagram Title | Recommended Manuscript Section | Standalone Image |
| :---: | :--- | :--- | :--- |
| **Figure 1** | Overall Cross-Platform System Architecture | Chapter 3 — System Architecture | `fig01_system_architecture.png` |
| **Figure 2** | Normalized 3NF Entity-Relationship Diagram (ERD) | Chapter 3 — Database Design | `fig02_entity_relationship_erd.png` |
| **Figure 3** | Role-Based Use Case Diagram (5 Authorized Staff Roles) | Chapter 3 — Functional Requirements | `fig03_use_case_diagram.png` |
| **Figure 4** | Context Data Flow Diagram (DFD Level 0) | Chapter 3 — Data Flow Modeling | `fig04_dfd_level0_context.png` |
| **Figure 5** | Detailed Data Flow Diagram (DFD Level 1) | Chapter 3 — Process Decomposition | `fig05_dfd_level1_detailed.png` |
| **Figure 6** | System Flowchart: Student Classroom QR Attendance & Offline Sync | Chapter 3 — Student Attendance Logic | `fig06_flowchart_student_qr.png` |
| **Figure 7** | System Flowchart: Teacher Phone Lock, 1-to-1 Binding & GPS Loafing Detection | Chapter 3 — Teacher Geofencing Logic | `fig07_flowchart_teacher_geofence.png` |
| **Figure 8** | Sequence Diagram: Dual-Mode Local LAN & Cloudflare Tunnel Request Flow | Chapter 3 — Network & Remote Access | `fig08_sequence_dual_access.png` |
| **Figure 9** | Cross-OS Deployment & Network Topology (Zero Docker) | Chapter 3 — Deployment Architecture | `fig09_deployment_topology.png` |
| **Figure 10** | 1080p+ PVC ID Studio & DepEd / CSC Reporting Pipeline | Chapter 3 & 4 — Reporting & Outputs | `fig10_id_and_reporting_pipeline.png` |

---

## Figure 1 — Overall Cross-Platform System Architecture

**Description for Manuscript:** AttendSure follows a pure-software, zero-Docker, four-tier client-server architecture built strictly for internal school personnel (zero parent/guardian or student user accounts). Teachers, advisers, department heads, principals, and administrators access the system across **Windows, macOS, Linux** (Web Browser or Electron Desktop App) and **Android / iOS** (Expo React Native Mobile App or Mobile Browser). Both **Local School Wi-Fi (LAN)** and **Remote Cloudflare Zero-Trust Tunnel (HTTPS)** connect into one unified **Django 6.1 + DRF `/api/v1/`** backend backed by **PostgreSQL 16**, **Redis**, and **Celery** background workers.

```mermaid
flowchart TB
    subgraph CLIENTS["Tier 1 — Cross-Platform Client Layer (All OSes)"]
        direction LR
        WWEB["Web Portal\nReact 19 + Vite 8\nWindows · macOS · Linux\nChrome, Edge, Safari, Firefox"]
        ELEC["Desktop App\nElectron 45 (app-scheme)\nWindows (.exe) · macOS (.dmg)\nLinux (.AppImage / .deb)"]
        MOB["Mobile App & Mobile Web\nExpo SDK 58 + React Native 0.88\nAndroid & iOS Phones / Tablets\nPhone Lock + Campus GPS + Inbox"]
    end

    subgraph NET["Tier 2 — Dual-Mode Network Access (Zero Docker)"]
        direction LR
        LAN["Local School Wi-Fi (LAN)\nCampus LAN Port 8000 / 5173\nDirect Low-Latency Access"]
        CF["Cloudflare Zero-Trust Tunnel\nHTTPS Custom Domain / Quick Tunnel\nTLS 1.3 · No Port Forwarding · cloudflared"]
    end

    subgraph APP["Tier 3 — Application Tier: Django 6.1 + DRF (/api/v1/)"]
        direction TB
        SEC["Revocation-Aware JWT + 5-Role RBAC Guard\nADMIN · PRINCIPAL · DEPT_HEAD · Teaching · Non-Teaching"]
        MOD1["Classroom QR Engine\nHMAC-SHA256 Signed QR\nOffline Queue Idempotency"]
        MOD2["Campus Geofence & Loafing\nHaversine + Accuracy Filter\n1-to-1 Bound Phone + Grace"]
        MOD3["Exit & Locator Passes\nStudent Exit / Teacher Locator\nStaff Notifications Bell Inbox"]
        MOD4["DepEd Reports & 1080p IDs\nSF1 · SF2 · SF4 (3-Logo DMOS)\nCSC Form 48 · 1080p PVC IDs"]
        SEC --> MOD1
        SEC --> MOD2
        SEC --> MOD3
        SEC --> MOD4
    end

    subgraph DATA["Tier 4 — Data, Cache & Background Workers"]
        direction LR
        PG[("PostgreSQL 16\n30 Normalized 3NF Tables\nManila Timezone Safe")]
        RD[("Redis Server\nAPI Cache + Rate Limits\nCelery Message Broker")]
        CEL["Celery Workers & Beat\nCutting & Loafing Sweeps\nDaily JWT Cleanup (2:30 AM)"]
        MED[("Local Signed Media\nStudent & Teacher Portraits\n3 DepEd / School Seals")]
    end

    WWEB --> LAN
    WWEB --> CF
    ELEC --> LAN
    ELEC --> CF
    MOB --> LAN
    MOB --> CF

    LAN --> SEC
    CF --> SEC

    MOD1 --> PG
    MOD2 --> PG
    MOD3 --> PG
    MOD4 --> PG
    APP --> RD
    RD --> CEL
    CEL --> PG
    MOD4 --> MED
```

---

## Figure 2 — Normalized 3NF Entity-Relationship Diagram (ERD)

**Description for Manuscript:** The database schema in PostgreSQL 16 is normalized to Third Normal Form (3NF) across six modular Django applications (`accounts`, `school`, `students`, `attendance`, `campus`, and `reports`). Key lookup tables (`departments`, `position_titles`, `school_years`, `grade_levels`, `subjects`, `address_locations`) eliminate redundancy, while `enrollments` tracks historical school-year movements (`ENROLLED`, `TRANSFERRED_IN`, `TRANSFERRED_OUT`, `DROPPED`, `COMPLETED`) and `class_attendance.client_scan_uuid` guarantees duplicate-free offline sync. Parent/guardian names and contact numbers (`guardian_name`, `guardian_contact`) live strictly as plain-text **DepEd SF1 (School Register)** demographic fields on `students`—there are no parent or guardian user tables or login accounts anywhere in the schema.

```mermaid
erDiagram
    AUTH_USER ||--|| USER_PROFILES : "has role & lockout"
    AUTH_USER ||--o| TEACHER_PROFILES : "has staff profile"
    DEPARTMENTS ||--o{ TEACHER_PROFILES : "assigns"
    POSITION_TITLES ||--o{ TEACHER_PROFILES : "classifies"

    SCHOOL_YEARS ||--o{ SECTIONS : "organizes"
    SCHOOL_YEARS ||--o{ SCHOOL_SETTINGS : "active year"
    SCHOOL_DIVISIONS ||--o{ SCHOOL_SETTINGS : "governs"
    CAMPUS_BOUNDARIES ||--o| SCHOOL_SETTINGS : "defines geofence"
    TEACHER_PROFILES ||--o{ SCHOOL_SETTINGS : "principal_teacher"

    GRADE_LEVELS ||--o{ SECTIONS : "groups"
    GRADE_LEVELS ||--o{ SUBJECTS : "curriculum"
    TEACHER_PROFILES ||--o{ SECTIONS : "homeroom adviser"
    SECTIONS ||--o{ CLASS_PERIODS : "schedules"
    SUBJECTS ||--o{ CLASS_PERIODS : "taught in"
    TEACHER_PROFILES ||--o{ CLASS_PERIODS : "assigned teacher"

    ADDRESS_LOCATIONS ||--o{ STUDENTS : "home address"
    STUDENTS ||--o{ ENROLLMENTS : "enrolled via"
    SECTIONS ||--o{ ENROLLMENTS : "contains"

    ENROLLMENTS ||--o{ DAILY_ATTENDANCE : "daily SF2 log"
    ENROLLMENTS ||--o{ CLASS_ATTENDANCE : "period QR scan"
    CLASS_PERIODS ||--o{ CLASS_ATTENDANCE : "scanned during"
    TEACHER_PROFILES ||--o{ CLASS_ATTENDANCE : "recorded_by"

    ENROLLMENTS ||--o{ EXIT_PASSES : "student exit pass"
    TEACHER_PROFILES ||--o{ EXIT_PASSES : "teacher locator"

    TEACHER_PROFILES ||--o{ TEACHER_DAILY_ATTENDANCE : "DTR check-in/out"
    CAMPUS_BOUNDARIES ||--o{ TEACHER_DAILY_ATTENDANCE : "verified inside"
    TEACHER_PROFILES ||--o{ TEACHER_LOCATION_PINGS : "GPS telemetry"
    CAMPUS_BOUNDARIES ||--o{ TEACHER_LOCATION_PINGS : "evaluated against"
    TEACHER_PROFILES ||--o{ LOAFING_INCIDENTS : "flagged for"
    ENROLLMENTS ||--o{ LOAFING_INCIDENTS : "cutting incident"
    EXIT_PASSES ||--o{ LOAFING_INCIDENTS : "excused check"
    TEACHER_LOCATION_PINGS ||--o{ LOAFING_INCIDENTS : "trigger_ping"

    TEACHER_PROFILES ||--o{ MONTHLY_TIME_RECORDS : "CSC Form 48"
    TEACHER_PROFILES ||--o{ MANUAL_TIME_LOG_REQUESTS : "fallback DTR"
    AUTH_USER ||--o{ AUDIT_LOGS : "performed_by"

    AUTH_USER {
        bigint id PK
        varchar username UK
        varchar first_name
        varchar last_name
        varchar email
        boolean is_active
    }
    USER_PROFILES {
        bigint id PK
        bigint user_id FK
        varchar role
        int failed_login_attempts
        datetime locked_until
    }
    TEACHER_PROFILES {
        bigint id PK
        bigint user_id FK
        varchar employee_id UK
        bigint department_id FK
        bigint position_id FK
        boolean can_handle_classes
        varchar qr_token UK
        varchar bound_device_id UK
        varchar device_model
    }
    SCHOOL_SETTINGS {
        bigint id PK
        varchar school_id UK
        varchar school_name
        bigint active_school_year_id FK
        bigint campus_boundary_id FK
        bigint principal_teacher_id FK
        varchar school_logo
        varchar left_logo
        varchar right_logo
    }
    SECTIONS {
        bigint id PK
        varchar name
        bigint school_year_id FK
        bigint grade_level_id FK
        bigint adviser_id FK
        varchar curriculum_type
    }
    CLASS_PERIODS {
        bigint id PK
        varchar schedule_code
        bigint section_id FK
        bigint subject_id FK
        bigint teacher_id FK
        varchar day_of_week
        time start_time
        time end_time
    }
    STUDENTS {
        bigint id PK
        varchar lrn UK
        varchar first_name
        varchar last_name
        varchar gender
        varchar guardian_name
        varchar guardian_contact
        varchar qr_token UK
        boolean is_active
    }
    ENROLLMENTS {
        bigint id PK
        bigint student_id FK
        bigint section_id FK
        varchar status
        date enrolled_date
        varchar promotion_status
    }
    CLASS_ATTENDANCE {
        bigint id PK
        bigint enrollment_id FK
        bigint class_period_id FK
        date attendance_date
        datetime scanned_at
        varchar status
        varchar scan_method
        uuid client_scan_uuid UK
    }
    EXIT_PASSES {
        bigint id PK
        varchar pass_number UK
        varchar pass_scope
        bigint enrollment_id FK
        bigint teacher_id FK
        varchar pass_type
        datetime valid_until
        boolean is_approved
    }
    CAMPUS_BOUNDARIES {
        bigint id PK
        varchar campus_name UK
        decimal center_latitude
        decimal center_longitude
        int radius_meters
        smallint loafing_grace_minutes
        time duty_start_time
        time duty_end_time
    }
    TEACHER_DAILY_ATTENDANCE {
        bigint id PK
        bigint teacher_id FK
        bigint boundary_id FK
        date attendance_date
        datetime time_in
        datetime time_out
        varchar device_id
        boolean face_verified_on_device
        varchar status
    }
    TEACHER_LOCATION_PINGS {
        bigint id PK
        bigint teacher_id FK
        decimal latitude
        decimal longitude
        float accuracy_meters
        varchar zone_status
        smallint battery_percent
        datetime recorded_at
    }
    LOAFING_INCIDENTS {
        bigint id PK
        varchar incident_type
        varchar status
        bigint teacher_id FK
        bigint enrollment_id FK
        bigint trigger_ping_id FK
        datetime detected_at
        datetime resolved_at
    }
    MONTHLY_TIME_RECORDS {
        bigint id PK
        bigint teacher_id FK
        smallint month
        smallint year
        boolean is_submitted
        boolean is_dept_head_approved
    }
```

---

## Figure 3 — Role-Based Use Case Diagram

**Description for Manuscript:** AttendSure enforces a synchronized 5-profile Role-Based Access Control (RBAC) matrix across Backend, Web, and Mobile exclusively for authorized school personnel. There are **no parent/guardian user accounts and no student login accounts**—parent/guardian details exist strictly as student demographic data in DepEd SF1. Non-teaching staff are cleanly separated from classroom QR scanning and SF1/SF2/SF4 class reports while still participating in campus GPS Time In / Time Out, Locator Passes, Personal Employee ID Passes, CSC Form 48 DTR workflows, and role-scoped Notifications Bell alerts.

```mermaid
flowchart LR
    ADMIN(["System Admin"])
    PRIN(["School Principal"])
    DHEAD(["Department Head"])
    TEACH(["Teaching Teacher / Adviser"])
    NONTEACH(["Non-Teaching Teacher"])

    subgraph SYS["AttendSure System Boundary"]
        UC1(("Manage Users, Roles,\nSchool Setup & 3 Logos"))
        UC2(("Configure Campus GPS\nGeofence & Grace Timer"))
        UC3(("Manage Students, CSV\nClass Lists & Schedules"))
        UC4(("Scan Signed Student QR\nIDs & Sync Offline Queue"))
        UC5(("Phone Lock + 1-to-1 Bound\nPhone GPS Time In / Out"))
        UC6(("Monitor Live Campus Map,\nCutting & Loafing Alerts"))
        UC7(("Issue & Approve Student\nExit & Teacher Locator Passes"))
        UC8(("Generate DepEd SF1, SF2,\nSF4 & CSC Form 48 DTR"))
        UC9(("Bulk Download 1080p PVC\nIDs (.png/.jpg/.bmp/.pdf)"))
        UC10(("Review Role-Scoped Staff\nAlerts & Notifications Inbox"))
        UC11(("Inspect Audit Logs &\nReset 1-to-1 Phone Binding"))
    end

    ADMIN --> UC1
    ADMIN --> UC2
    ADMIN --> UC3
    ADMIN --> UC6
    ADMIN --> UC7
    ADMIN --> UC8
    ADMIN --> UC9
    ADMIN --> UC10
    ADMIN --> UC11

    PRIN --> UC1
    PRIN --> UC2
    PRIN --> UC3
    PRIN --> UC6
    PRIN --> UC7
    PRIN --> UC8
    PRIN --> UC9
    PRIN --> UC10
    PRIN --> UC11

    DHEAD --> UC3
    DHEAD --> UC4
    DHEAD --> UC5
    DHEAD --> UC6
    DHEAD --> UC7
    DHEAD --> UC8
    DHEAD --> UC9
    DHEAD --> UC10

    TEACH --> UC4
    TEACH --> UC5
    TEACH --> UC7
    TEACH --> UC8
    TEACH --> UC9
    TEACH --> UC10

    NONTEACH --> UC5
    NONTEACH --> UC7
    NONTEACH --> UC8
    NONTEACH --> UC10
```

---

## Figure 4 — Data Flow Diagram (DFD Level 0 — Context Diagram)

**Description for Manuscript:** The Context Diagram defines the outer boundary of AttendSure as a single internal school system process (`0.0`) accessed exclusively by the five authorized school staff roles over Local LAN or Cloudflare Tunnel HTTPS. Enrolled students have no system login and only present their physical signed QR ID card to a teacher's built-in camera; no external parent/guardian accounts or parent devices connect to the system.

```mermaid
flowchart LR
    E1["System Admin &\nSchool Principal"]
    E2["Department Head"]
    E3["Teaching & Non-Teaching\nTeachers"]
    E4["Enrolled Student\n(Physical QR ID Card Only)"]

    P0(("0.0\nAttendSure\nAttendance &\nGeofencing\nSystem"))

    E1 -->|"School Profile, 3 Logos,\nGeofence Coords, Users, Approvals"| P0
    P0 -->|"Live Campus Map, Staff Alerts,\nSF1/SF2/SF4, DTR, Audit Logs, 1080p IDs"| E1

    E2 -->|"Class Schedules, Exit/DTR Approvals,\nGPS Time In/Out"| P0
    P0 -->|"Department Summary, Cutting/Loafing\nAlerts, Approved CSC Form 48"| E2

    E3 -->|"Classroom QR Scans, Offline Queue,\nPhone-Locked GPS Pings, Exit Passes"| P0
    P0 -->|"Class Lists, Personal DTR, Employee\nDO 31 ID Pass, Section SF2, Staff Alerts"| E3

    E4 -->|"Signed Student QR Payload\n(Camera Scan Only — No Login)"| P0
    P0 -->|"DepEd Region X Student ID Card\n(1080p PVC Print / Digital)"| E4
```

---

## Figure 5 — Data Flow Diagram (DFD Level 1 — System Process Decomposition)

**Description for Manuscript:** Level 1 decomposes Process `0.0` into six core internal school subsystems connected to six logical PostgreSQL/Media data stores (`D1`–`D6`), showing how staff authentication, SF1 enrollment, classroom QR scanning, GPS geofencing, staff-managed exit/locator passes, Notifications Bell alerts, and official DepEd/CSC reporting interoperate cleanly without any external parent user surface.

```mermaid
flowchart TB
    ADMIN["Admin / Principal / Dept Head"]
    TEACH["Teacher / Adviser / Staff"]

    P1(("1.0\nAuth, RBAC &\n1-to-1 Phone\nBinding"))
    P2(("2.0\nSchool Setup,\nSchedules &\nSF1 Enrollment"))
    P3(("3.0\nClassroom QR\nScanning &\nOffline Sync"))
    P4(("4.0\nCampus GPS\nGeofencing &\nLoafing Engine"))
    P5(("5.0\nExit / Locator\nPasses & Staff\nNotifications Inbox"))
    P6(("6.0\nDepEd Reports,\nCSC Form 48 &\n1080p ID Studio"))

    D1[("D1: Users, Roles &\nTeacher Profiles")]
    D2[("D2: School Settings,\nSections & Periods")]
    D3[("D3: Students (SF1) &\nEnrollments")]
    D4[("D4: Daily & Class\nAttendance + Passes")]
    D5[("D5: GPS Pings &\nLoafing Incidents")]
    D6[("D6: Monthly DTR &\nAudit Logs")]

    ADMIN -->|"Credentials / User Mgmt"| P1
    TEACH -->|"Login + Bound Device ID"| P1
    P1 <--> D1
    P1 -->|"Security Events"| D6

    ADMIN -->|"School Info, Logos, SF1 CSV List"| P2
    P2 <--> D2
    P2 <--> D3

    TEACH -->|"Webcam/Phone QR Scan + Offline Batch"| P3
    D3 -->|"Active ENROLLED/TRANSFERRED_IN"| P3
    D2 -->|"Period Time Windows"| P3
    P3 -->|"Idempotent Attendance Logs"| D4
    P3 -->|"Cutting Alert Triggers"| P5

    TEACH -->|"Phone-Locked GPS Coordinates"| P4
    D1 -->|"Verified Bound Device"| P4
    D2 -->|"Campus Boundary & Grace Mins"| P4
    D4 -->|"Active Approved Locator Pass"| P4
    P4 -->|"Check-In/Out & Pings"| D5
    P4 -->|"Loafing Alerts"| P5
    P4 -->|"Daily Time In/Out"| D6

    TEACH -->|"Student Exit / Teacher Locator"| P5
    ADMIN -->|"Pass Approval & Review"| P5
    P5 <--> D4
    P5 -->|"Staff Alerts & Pending Approvals"| ADMIN
    P5 -->|"Section Cutting & Pass Updates"| TEACH

    ADMIN -->|"Report / Bulk 1080p ID Request"| P6
    TEACH -->|"Section SF2 / Personal DTR / ID"| P6
    D1 --> P6
    D2 --> P6
    D3 --> P6
    D4 --> P6
    D5 --> P6
    D6 --> P6
    P6 -->|"SF1/SF2/SF4, CSC Form 48, 1080p ZIP/PDF"| ADMIN
    P6 -->|"Class List, DTR & ID Cards"| TEACH
```

---

## Figure 6 — System Flowchart: Student Classroom QR Attendance & Offline Queue Sync

**Description for Manuscript:** Every student attendance scan uses only the built-in camera on the teacher's laptop, PC webcam, or smartphone — never external scanners or gate hardware. Cryptographic HMAC-SHA256 verification prevents forged QR codes, active enrollment validation honors both `ENROLLED` and `TRANSFERRED_IN` learners, and UUID-keyed offline queues ensure zero lost records during campus internet outages.

```mermaid
flowchart TD
    START(["Start Classroom Attendance"])
    SEL["Teacher Selects Assigned Class Period\n(Web Webcam or Mobile Camera)"]
    SCAN["Scan Student Signed QR ID Card"]
    VERIFY{"Valid HMAC-SHA256\nQR Signature?"}
    REJ_SIG["Reject Scan & Audible Warning:\nInvalid or Forged QR Code"]
    ACTIVE{"Student Status is\nENROLLED or TRANSFERRED_IN\nin This Section?"}
    REJ_ACT["Show Warning:\nNot Active in Selected Class List"]
    NET{"School Server\nReachable\n(LAN or Cloudflare)?"}
    QUEUE["Save Scan Locally with\nclient_scan_uuid + Manila Timestamp\n(Offline IndexedDB / AsyncStorage)"]
    RETRY["Background Sync Worker\nDetects Reconnection & Posts Batch"]
    POST["POST /api/v1/attendance/scan/\n(or /offline-sync/)"]
    DEDUP{"client_scan_uuid or\nPeriod Record Exists?"}
    IDEM["Return Existing Record\n(Zero Duplicate Entries)"]
    CLASSIFY{"Scan Time vs\nPeriod Start + Grace?"}
    PRES["Save ClassAttendance: PRESENT\n& Update DailyAttendance"]
    LATE["Save ClassAttendance: LATE\n& Update DailyAttendance"]
    UPDATE["Refresh Live Section Dashboard,\nSF2 Grid & Cutting Monitor"]
    DONE(["Show Green Confirmation Toast\n& Ready for Next Student"])

    START --> SEL --> SCAN --> VERIFY
    VERIFY -->|"No"| REJ_SIG --> SCAN
    VERIFY -->|"Yes"| ACTIVE
    ACTIVE -->|"No"| REJ_ACT --> SCAN
    ACTIVE -->|"Yes"| NET
    NET -->|"Offline"| QUEUE --> RETRY --> POST
    NET -->|"Online"| POST
    POST --> DEDUP
    DEDUP -->|"Yes"| IDEM --> DONE
    DEDUP -->|"No"| CLASSIFY
    CLASSIFY -->|"On Time"| PRES --> UPDATE --> DONE
    CLASSIFY -->|"After Grace"| LATE --> UPDATE --> DONE
```

---

## Figure 7 — System Flowchart: Teacher Phone Lock, 1-to-1 Phone Binding & Campus GPS Loafing Detection

**Description for Manuscript:** Teacher Time In / Time Out and anti-loafing monitoring are 100% pure-software and privacy-first: on-device fingerprint, Face ID, or PIN verification runs strictly inside the phone's OS secure enclave (zero raw face photos are ever transmitted or saved on the server), paired with 1-to-1 device binding and accuracy-filtered Haversine geofencing.

```mermaid
flowchart TD
    TSTART(["Teacher Opens AttendSure Mobile"])
    LOCK["Run On-Device Phone Lock / Biometric Check\n(OS Secure Enclave — Zero Face Photos Saved)"]
    LOCK_OK{"Phone Lock\nVerified?"}
    LOCK_FAIL["Block Check-In:\nAuthentication Required"]
    DEV{"Phone device_id Matches\n1-to-1 Bound Device?"}
    DEV_FIRST{"First-Time\nDevice Binding?"}
    BIND["Bind device_id + Model to\nTeacherProfile (Logged in AuditLog)"]
    DEV_BLOCK["Block Proxy Check-In:\nContact Admin/Principal to Reset Phone"]
    GPS["Acquire Multi-Sample GPS Fix\n(Check Mock GPS + Accuracy <= 250 m)"]
    ACC_OK{"GPS Accuracy\nAcceptable?"}
    GPS_WAIT["Prompt Teacher to Move Near\nOpen Sky & Re-Sample GPS"]
    DIST["Calculate Haversine Distance (d)\nvs CampusBoundary.radius_meters"]
    INSIDE{"Inside Campus\nBoundary\n(d <= Radius)?"}
    CHECKIN["Record TeacherDailyAttendance\n(Manila Time) & Feed CSC Form 48 DTR"]
    LOCATOR{"Has Active Approved\nTeacher Locator /\nOfficial Business Pass?"}
    EXCUSED["Mark Zone Status: OFFICIAL_TRAVEL\n(No Loafing Penalty)"]
    GRACE{"Outside Duration >\nloafing_grace_minutes\nDuring Duty Hours?"}
    WARN["Zone Status: OUTSIDE_GRACE\nContinue Background GPS Ping"]
    FLAG["Create LoafingIncident (OPEN)\n& Alert Principal / Dept Head"]
    TEND(["Update Live Campus Geofence Map"])

    TSTART --> LOCK --> LOCK_OK
    LOCK_OK -->|"No"| LOCK_FAIL
    LOCK_OK -->|"Yes"| DEV
    DEV -->|"No"| DEV_FIRST
    DEV_FIRST -->|"Yes (Unbound)"| BIND --> GPS
    DEV_FIRST -->|"No (Different Phone)"| DEV_BLOCK
    DEV -->|"Yes"| GPS
    GPS --> ACC_OK
    ACC_OK -->|"No (> 50m / Mock)"| GPS_WAIT --> GPS
    ACC_OK -->|"Yes"| DIST --> INSIDE
    INSIDE -->|"Yes"| CHECKIN --> TEND
    INSIDE -->|"No"| LOCATOR
    LOCATOR -->|"Yes"| EXCUSED --> TEND
    LOCATOR -->|"No"| GRACE
    GRACE -->|"No"| WARN --> TEND
    GRACE -->|"Yes"| FLAG --> TEND
```

---

## Figure 8 — Sequence Diagram: Dual-Mode Local LAN & Cloudflare Tunnel Request Flow

**Description for Manuscript:** This sequence illustrates how any Web Browser, Electron Desktop App (Windows, macOS, Linux), or Mobile App (Android, iOS) seamlessly reaches the school's on-premise Django server either directly over Campus Wi-Fi or remotely over Cloudflare Zero-Trust Tunnel HTTPS with automatic media URL rewriting (`USE_X_FORWARDED_HOST = True`).

```mermaid
sequenceDiagram
    autonumber
    actor User as Staff User (Win / macOS / Linux / Android / iOS)
    participant Client as AttendSure Client (Web / Electron / Mobile)
    participant CFEdge as Cloudflare Edge (TLS 1.3 HTTPS)
    participant CFD as Native cloudflared Daemon (School Server)
    participant Proxy as Local Web Proxy (Vite / Nginx :80 / :5173)
    participant Django as Django 6.1 DRF API (:8000)
    participant DB as PostgreSQL 16 + Media

    User->>Client: Open App or Switch Server Connection
    alt On Campus Wi-Fi (Local LAN Mode)
        Client->>Django: GET http://192.168.x.x:8000/api/v1/health/db/
        Django->>DB: Verify Connection & Manila Server Clock
        DB-->>Django: OK + Server Timestamp
        Django-->>Client: 200 OK (Low-Latency LAN Active)
    else Remote / Mobile Data (Cloudflare Tunnel HTTPS Mode)
        Client->>CFEdge: HTTPS Request (https://school-domain or *.trycloudflare.com)
        CFEdge->>CFD: Encrypted Outbound Tunnel Stream (No Open Firewall Ports)
        CFD->>Proxy: Forward HTTP + CF-Visitor / X-Forwarded-Proto: https
        Proxy->>Django: Proxy /api/v1/* & /media/* + X-Forwarded-Host
        Django->>Django: Validate JWT, RBAC & Trusted Origin
        Django->>DB: Query Live Records / Signed Media
        DB-->>Django: Live Rows + HTTPS-Resolved Media URLs
        Django-->>Proxy: JSON / Signed Media Stream
        Proxy-->>CFD: HTTP Response
        CFD-->>CFEdge: Encrypted Stream
        CFEdge-->>Client: HTTPS 200 OK (Zero Mixed-Content Errors)
    end
    Client-->>User: Render Live Dashboard, Webcam Scanner, GPS Map & 1080p IDs
```

---

## Figure 9 — Cross-Platform Deployment & Network Topology (Zero Docker)

**Description for Manuscript:** AttendSure deploys natively on standard school hardware without Docker, eliminating container overhead while maintaining full OS portability. The school server (Windows, macOS, or Linux) runs Nginx (`deploy/nginx.conf`, serving `/` static React build, `/api/v1/` Django API, and Django-authorized `/media/` via `internal; /_protected_media/` `X-Accel-Redirect`) behind an outbound-only Cloudflare Tunnel (`https://attendsure.app`), allowing secure HTTPS access from any device OS without static public IPs or router port forwarding.

```mermaid
flowchart TB
    subgraph CAMPUS["On-Premise School Network — Zero Docker"]
        subgraph HOST["School Host Server (Windows · macOS · Linux)"]
            DJ["Django 6.1 API (:8000)\n+ Celery Worker & Beat"]
            WEB["Nginx Reverse Proxy (:80)\n/ -> web/dist · /api/v1/ -> Django\n/media/ -> Django + X-Accel-Redirect"]
            PGDB[("PostgreSQL 16 (:5432)")]
            RDB[("Redis (:6379)")]
            CFDAEMON["Native cloudflared\nOutbound HTTPS Tunnel"]
            WEB --> DJ
            DJ --> PGDB
            DJ --> RDB
            CFDAEMON --> WEB
        end

        ROUTER["Campus Wi-Fi Router\n192.168.x.x LAN"]
        LAN_PC["Classroom Laptops / PCs\nWindows · macOS · Linux\nWebcam QR Scanner"]
        LAN_MOB["Teachers' Phones on Campus\nAndroid & iOS\nGPS Check-In + Scanner"]

        LAN_PC --> ROUTER
        LAN_MOB --> ROUTER
        ROUTER --> WEB
        ROUTER --> DJ
    end

    subgraph CLOUD["Cloudflare Global Edge — attendsure.app"]
        EDGE["Cloudflare Zero-Trust Edge\nDomain: attendsure.app + www\nAutomatic TLS 1.3 · Bypass Cache /api/*"]
    end

    subgraph REMOTE["Remote Authorized Staff (Home / Official Field Work)"]
        REM_DESK["Remote Desktop / Laptop\nWindows (.exe) · macOS (.dmg)\nLinux (.AppImage) · Browser"]
        REM_MOB["Remote Staff Mobile\nAndroid & iOS App / Browser\nMobile Data 4G / 5G"]
    end

    CFDAEMON -.->|"Outbound-Only Encrypted Tunnel"| EDGE
    REM_DESK -->|"HTTPS (443)"| EDGE
    REM_MOB -->|"HTTPS (443)"| EDGE
```

---

## Figure 10 — 1080p+ PVC ID Studio & DepEd / CSC Statutory Reporting Pipeline

**Description for Manuscript:** AttendSure strictly isolates its three institutional output pipelines so regulatory compliance is never compromised: (1) Official DepEd Region X Student IDs and DepEd Order No. 31 Employee IDs render at true 1080p+ (`1200 × 1920 px` per PVC side / `2064 × 1644 px` Front + Back sheet) across `.png`, `.jpeg`, `.jpg`, `.webp`, 300-DPI `.bmp`, `.pdf`, ZIP bulk packs, and duplex prints; (2) DepEd SF1, SF2, and SF4 reports use the official 3-logo DMOS letterhead; and (3) Statutory Civil Service Commission (CSC) Form No. 48 (DTR) exports remain strictly clean with zero unauthorized logos or letterheads.

```mermaid
flowchart LR
    SRC[("Live PostgreSQL 16\nStudents · Teachers · Attendance · DTR\nSchool Settings & 3 Seals")]

    subgraph IDPIPE["Pipeline A — 1080p+ PVC ID Studio"]
        STUID["DepEd Region X Student ID\nFront + Back · LRN · Gold Pill\nSigned Attendance QR"]
        EMPID["DepEd Order No. 31 Employee ID\nRed / Blue / Yellow Tiers\nVertical Position · Back QR"]
        RENDER["1080p+ High-Res Renderer\n1200x1920 PVC Side (300 DPI)\n2064x1644 Front+Back Sheet"]
        OUT_ID["Single & Bulk Outputs\n.PNG · .JPEG · .JPG · .WEBP · .BMP\nPKZIP Bulk · 1080p PDF · Print"]
        STUID --> RENDER
        EMPID --> RENDER
        RENDER --> OUT_ID
    end

    subgraph DEPEDPIPE["Pipeline B — Official DepEd Forms"]
        DMOS["DepEd DMOS 3-Logo Engine\nLeft Seal · Right Logo · School Emblem"]
        FORMS["SF1 School Register\nSF2 Daily Attendance\nSF4 Monthly Movement"]
        OUT_DEP["Official Exports\n.PDF · .XLS · .CSV · .DOC · .JSON · Print"]
        DMOS --> FORMS --> OUT_DEP
    end

    subgraph CSCPIPE["Pipeline C — Statutory CSC Form 48 DTR"]
        CLEAN["Strict Statutory Compliance Guard\nNO AttendSure Logo · NO Extra Letterhead"]
        DTR["Civil Service Form No. 48\nDaily AM/PM Arrival & Departure\nUndertime & Dept Head Approval"]
        OUT_CSC["Statutory DTR Print & Export\n.PDF · .XLS · .CSV · .DOC · .JSON · Print"]
        CLEAN --> DTR --> OUT_CSC
    end

    SRC --> STUID
    SRC --> EMPID
    SRC --> DMOS
    SRC --> CLEAN
```

---

## Manuscript Insertion Checklist (For Capstone Panel & Technical Advisers)

- **Chapter 1 / Conceptual Framework:** Reference **Figure 1** (System Architecture) and **Figure 4** (Context DFD Level 0) to explain how pure-software QR scanning and mobile GPS geofencing replace costly gate hardware.
- **Chapter 3 / Methodology & Technical Design:** Include **Figure 2** (3NF ERD), **Figure 3** (Use Case Diagram), **Figure 5** (DFD Level 1), **Figure 6** & **Figure 7** (Core System Flowcharts), **Figure 8** (Dual-Mode Sequence Diagram), and **Figure 9** (Zero-Docker Cross-OS Network Topology).
- **Chapter 4 / Results, Outputs & Compliance:** Include **Figure 10** (1080p+ PVC ID Studio & DepEd / CSC Statutory Reporting Pipeline) alongside sample 1080p ID cards and DepEd SF1/SF2/SF4/DTR printouts.
