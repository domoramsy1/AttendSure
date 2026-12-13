# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Privacy Policy

**Document Version:** 1.0.1  
**Effective Date:** December 12, 2026  
**Legal Compliance Framework:** Republic Act No. 10173 (Philippine Data Privacy Act of 2012), its Implementing Rules and Regulations (IRR), National Privacy Commission (NPC) Circulars, DepEd School Form Guidelines, and Civil Service Commission (CSC) Rules  
**Applies To:** AttendSure Web Portal, Desktop App (Electron — Windows, macOS & Linux), Mobile App (Android & iOS), and Backend Services

---

This Privacy Policy explains clearly, in plain everyday English, what personal information **AttendSure: Geofencing System for Attendance and Loafing Monitoring** ("**AttendSure**") collects, why it is collected, what AttendSure **never** collects, how information is protected, how long it is kept, and how school staff and learners' legal representatives can exercise their rights under the **Philippine Data Privacy Act of 2012 (Republic Act No. 10173)**.

---

## 1. Who Controls Your Data (Personal Information Controller)

- **Personal Information Controller (PIC):** The deploying **School** (public DepEd school or private school) is the Personal Information Controller that determines the lawful educational purposes for collecting and processing learner and staff records in AttendSure.
- **School Data Protection Officer (DPO):** Each deploying School designates a Data Protection Officer (or ICT/Privacy focal person) to oversee compliance, review data access requests, and coordinate with the National Privacy Commission (NPC) when needed.
- **Internal Staff-Only Platform:** AttendSure is operated strictly by authorized school staff (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, Classroom `TEACHER` / Adviser, and Non-Teaching `TEACHER`). There are **no parent/guardian user accounts, no parent app, no parent push notifications, no student login accounts, no advertisers, and no third-party data brokers**.

---

## 2. What AttendSure NEVER Collects (Privacy-by-Design Guarantees)

Before listing what is stored, AttendSure enforces four strict technical privacy boundaries:

1. **Zero Raw Biometrics on the Server:** AttendSure **never** captures, transmits, or stores raw face photos for biometric matching, face geometry templates, iris scans, voiceprints, or fingerprints on any server. Teacher identity checks run **100% locally on the teacher's own phone** via the phone's built-in operating system lock (`expo-local-authentication`) paired with a private **Ed25519** cryptographic key locked inside `expo-secure-store`. Only the teacher's asymmetric public key is stored on the server.
2. **Zero Off-Duty GPS Tracking:** Teacher campus GPS pings run **only while the teacher is clocked in during official school duty hours** and stop immediately the moment the teacher taps **Time Out**, as well as on weekends and school holidays. AttendSure does **not** track personal movements after work hours or at home.
3. **Zero Third-Party Ads or Behavioral Tracking:** AttendSure contains zero advertising SDKs, zero social media tracking pixels, zero cross-site marketing cookies, and never sells or rents school data to any third party.
4. **Zero Exposed Learner PII Inside QR Codes:** Student QR ID cards contain only a compact, server-signed opaque token (`ATTENDSURE:<lrn>|<qr_token>:<hmac_signature>`). Scanning a student's QR card with a regular phone camera app outside AttendSure never reveals the student's home address, birth date, religion, or guardian phone number.

---

## 3. Exact Inventory of Personal Information Collected

AttendSure stores only the minimum records necessary to fulfill Philippine DepEd and Civil Service Commission statutory duties, organized in a strict Third Normal Form (3NF) database:

### A. School Staff & Teacher Information
| Data Category | Exact Fields Stored | Lawful Purpose |
|---|---|---|
| **Account & Identity** | Username, hashed password, full name (`first_name`, `middle_name`, `last_name`, `suffix`), Employee ID, role, department, position title, teaching vs. non-teaching flag, active status, optional account portrait photo. | Staff sign-in, 5-role access control, class scheduling, DepEd form signatories, and Digital Teacher ID Pass. |
| **Contact Details** | Official email address and mobile phone number. | Administrative coordination and staff directory. |
| **Device & Cryptographic Verification** | 1-to-1 `bound_device_id`, device model name, asymmetric public key (`biometric_public_key`, `biometric_key_algorithm`, `biometric_key_id`). *(Never stores private keys or raw biometrics.)* | Prevents proxy Time In ("buddy punching") and authenticates teacher check-ins cryptographically. |
| **Daily Time Records (DTR)** | Daily Time In / Time Out timestamps (`Asia/Manila`), attendance status, verification method, check-in/check-out coordinates, Manual Time Log requests & reasons, monthly DTR submission and leader approval timestamps. | Statutory **Civil Service Form No. 48 (DTR)** generation, payroll/leave verification, and administrative integrity. |
| **On-Duty Campus GPS & Phone Health** | Timestamped latitude, longitude, GPS accuracy (meters), zone status (`On Campus`, `Official Exit Pass`, `Outside`, `Off Duty`), battery %, charging/battery-saver flag, network type (`Wi-Fi`/`Cellular`/`None`), GPS enabled state, app state (`App Open` / `Background` / `Closed`), and unique `client_ping_uuid` for duplicate-free offline sync. | Verifies on-campus presence during duty hours (including offline periods via durable on-device SQLite queue), detects signal-loss/loafing alerts, and supports Emergency Roll-Call. |
| **Official Locator Slips** | Destination, reason, valid time window, peer-approval metadata, return timestamp, and optional uploaded travel order / memo image or PDF (max 2 MB). | Authorizes official off-campus DepEd business and prevents false loafing alerts or incorrect DTR undertime. |

### B. Student (Learner) Records & Statutory DepEd SF1 Metadata
| Data Category | Exact Fields Stored | Lawful Purpose |
|---|---|---|
| **Learner Identity & SF1 Demographics** | 12-digit DepEd **LRN**, full name, sex, date of birth, optional student portrait photo (for visual verification during QR scanning and QR ID cards), mother tongue, ethnic group (IP), religion, 4Ps/CCT beneficiary indicator, and normalized home address (house/street/sitio, barangay, municipality/city, province). | Mandatory **DepEd School Form 1 (SF1 — School Register)**, learner identification, and SARDO intervention support. |
| **DepEd SF1 Parent / Guardian Contact Fields** | Father's name, mother's maiden name, guardian's name, relationship, and guardian contact number. *(Stored strictly as statutory DepEd SF1 demographic metadata on the student record—there are no parent/guardian user accounts, portals, or notifications in AttendSure.)* | Mandatory **DepEd SF1 (School Register)** fields and Student ID emergency contact info for official school office use. |
| **Enrollment & Academic History** | School year, grade level, section, Senior High School track/strand/elective cluster, enrollment status (`Enrolled`, `Transferred In`, `Transferred Out`, `Dropped Out`), promotion status, enrolled subjects, and final subject remarks. | **SF1**, **SF2**, **SF4**, Class Load Slips, and **SF10-aligned Multi-Year Academic Records**. |
| **Daily & Period Attendance** | Daily attendance status, per-period attendance status (`Present`, `Late`, `Absent`, `Excused`), scan timestamp (`Asia/Manila`), recording teacher ID, offline sync UUID, and cutting-class incident flags. | **DepEd SF2**, **SF4**, Advisory Cutting Matrix, Student Attendance History, and 30-day **SARDO** early-warning intervention. |
| **Student Exit Passes & Supporting Proofs** | Reason for excuse/early release, valid time window, issuing adviser/leader, return timestamp, and optional photo or PDF scan of the written excuse or school clearance note (max 2 MB). | Staff-issued documentation for excused absences or early dismissal and accurate SF2 Excused status. |

### C. System Security & Accountability Logs (`AuditLog`)
- Every sign-in, failed login attempt/lockout, password change, device lock reset, record creation/edit/deletion, DTR/Manual Time Log/Locator Slip review, loafing resolution, and **every report export or print (including cache hits)** records: acting user ID, action type, affected table and record ID, changed fields summary, client IP address, and Manila timestamp.

---

## 4. Lawful Basis for Processing (Republic Act No. 10173)

AttendSure processes personal and sensitive personal information strictly under the lawful criteria of **Sections 12 and 13 of Republic Act No. 10173**:
1. **Legal & Statutory Obligation (Sec. 12(c) & Sec. 13(b)):** Compliance with mandatory Department of Education (DepEd) school register, attendance, learner movement, and permanent record directives (`SF1`, `SF2`, `SF4`, `SF10`) and Civil Service Commission (CSC) attendance reporting (`CSC Form No. 48`).
2. **Vital Interests & Learner Safety (Sec. 12(d) & Sec. 13(c)):** Protecting minor learners through period-by-period cutting-class detection, verified exit pass tracking, 30-day SARDO dropout-prevention outreach, and 1-Click Emergency Evacuation Roll-Call.
3. **Public Function & Institutional Employment Administration (Sec. 12(e)):** Fulfilling public education administration, payroll/DTR verification, and official travel accountability for school personnel.
4. **Informed Consent (Sec. 12(a) & Sec. 13(a)):** Where optional items are provided (such as optional portrait photos or guardian contact details during enrollment), processing is supported by the School's Enrollment Privacy Notice and Staff Privacy Acknowledgment.

---

## 5. How Information Is Shared & Protected From Unauthorized Disclosure

5.1. **Strict Internal Need-to-Know Isolation.** AttendSure enforces synchronized 5-role access control on the backend, web portal, and mobile app:
- Non-teaching staff cannot view any student record, class list, or academic report.
- Classroom teachers can view, scan, and export data **only** for sections and students in their own assigned class periods; homeroom advisers access **only** their own assigned advisory section(s) for Advisory, SF1/SF2, and SARDO; Department Heads are strictly scoped to teachers and classes within their own department.
- Server-side document caches strictly isolate cached export files by user scope and signatory identity so Teacher A can never receive Teacher B's or an Administrator's cached file.

5.2. **Official DepEd & CSC Submissions (With Privacy Masking).**
- Official school forms (`SF1`, `SF2`, `SF4`, `Form 48`) are generated strictly by authorized personnel for lawful submission to DepEd Schools Division Offices, DepEd LIS/EBEIS processes, or Civil Service / payroll offices.
- **DepEd Division Data Export** (`/api/v1/reports/division-export/`, selectable **30 / 60 / 90-day** windows) enables **Personal ID Masking (`?anonymize=1`) by default**, replacing direct learner LRNs and staff identifiers with full-key **HMAC-SHA256** coded privacy hashes before external analytics sharing.

5.3. **No Unauthorized Third-Party Sharing.** AttendSure never shares school records with external marketing firms, commercial analytics services, or unauthorized third parties. Disclosure outside the School occurs only when required by DepEd/CSC mandate, valid court order, or statutory law enforcement process.

---

## 6. Organizational, Physical & Technical Security Safeguards

AttendSure implements layered security controls aligned with **NPC Circular 16-01 (Security of Personal Data in Government Agencies)** and OWASP standards:

- **Transport & Web Security:** Production HTTPS/TLS encryption, strict `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: same-origin`, strict Content Security Policy (CSP), and `Cache-Control: no-store, private` on authentication, profile, and sensitive export responses.
- **Authentication & Session Protection:** Industry-standard salted password hashing, 30-minute JWT access tokens, rotating and blacklisted **30-day refresh tokens** (with offline-safe session retention so temporary Wi-Fi/mobile-data drops never force re-login; normal mobile sign-in rotates only prior mobile refresh tokens without kicking out active classroom laptop Web sessions), mandatory single-use server `biometric_nonce` on teacher check-ins, immediate cross-device access-token revocation on password change/device reset/deactivation, and 5-strike login lockouts.
- **Protected Media & Upload Safety:** Student photos, teacher photos, and Exit Pass excuse-letter PDFs are **never publicly browsable**. Every private media file requires either an authenticated sign-in session or a **12-hour signed link** streamed privately through Nginx (`X-Accel-Redirect`), with `Content-Security-Policy: default-src 'none'; sandbox` enforced on uploaded `exit_passes/` attachments so PDFs can never execute scripts. Uploaded images and PDFs are verified for real file type headers, capped at safe image dimensions (16 MP / 6,000 px), and limited to 2 MB per file.
- **Anti-Injection & Anti-Tampering:** Safe parameterized database queries (blocking SQL injection), strict HTML escaping (`escapeHtml`) across all print and office templates, sandboxed Electron desktop printing (removing any `<script>` or redirect tags), and automatic spreadsheet formula neutralization on `.csv` and `.xls` exports and imports.
- **Two-Person Integrity & Immutable Audit Trail:** Peer-review enforcement blocks self-approval of DTRs, Manual Time Logs, and Locator Slips and blocks self-resolution of loafing alerts, backed by permanent `AuditLog` entries.

---

## 7. Data Retention & Secure Disposal Schedule

Each deploying School must maintain retention periods aligned with **DepEd**, **Civil Service Commission**, and **National Archives of the Philippines (NAP)** General Records Disposition Schedules:

| Record Type | Recommended Active Retention | Archival / Disposal Rule |
|---|---|---|
| **Student Academic Records (`SF10`-aligned), Enrollment & `SF1` Registers** | Active throughout enrollment + permanent school archive | Retained permanently or transferred per DepEd SF10 / NAP archival rules. |
| **Daily & Class Attendance Logs (`SF2` / `SF4`) & SARDO Records** | Current school year + at least 5 years | Archived offline in encrypted backups; securely purged once statutory retention expires. |
| **Teacher Daily Time Records (`CSC Form No. 48`) & Manual Time Logs** | At least 5–10 years (per COA / CSC audit schedules) | Retained in secure school archive for Commission on Audit / CSC verification. |
| **Student Exit Passes & Hardcopy Proof Attachments (Photos/PDFs)** | Current school year + 2 years | Securely deleted from media storage and database once school-year audit closes. |
| **Raw Campus GPS Location Pings (`TeacherLocationPing`)** | 90 days to 1 school year (configurable by School) | Summary DTR timestamps remain in `TeacherDailyAttendance`; raw high-frequency GPS breadcrumb pings should be purged annually once DTR periods are finalized. |
| **System `AuditLog` Records** | At least 3–5 years | Retained for security forensics and NPC compliance audits. |
| **Expired Refresh Tokens (JWT Blacklist)** | Automated daily cleanup | Purged automatically every day at **2:30 AM (Asia/Manila)** via scheduled Celery Beat task. |
| **Device Offline Queues (`localStorage` / `expo-sqlite`)** | Cleared immediately upon server per-item sync confirmation (GPS pings older than 24h auto-pruned; up to 2,000 pings retained in WAL SQLite) | User-scoped storage and offline class lists cleared on account switch or explicit Sign Out. |

---

## 8. Protection of Minors' Personal Information

Because Philippine high school learners are generally minors (under 18 years old):
- Learner information and required DepEd SF1 parent/guardian contact details are collected strictly through official school enrollment under the authority of the School.
- Signed Student QR ID cards expose **no plaintext sensitive demographics** (no home address, birth date, or SF1 guardian phone number).
- Statutory RA 10173 requests regarding a minor learner's school records are handled offline through the School's Registrar, Principal, or Data Protection Officer—AttendSure maintains zero external parent or student user accounts.

---

## 9. Your Rights Under the Philippine Data Privacy Act (RA 10173)

Every school staff member—and any authorized legal representative acting for a minor learner via the School Registrar or DPO—has the following statutory rights under **Section 16 of Republic Act No. 10173**:

1. **Right to Be Informed:** Know what personal data is collected, how it is used, how long it is kept, and who has access.
2. **Right to Access:** Staff may view/export their own personal attendance history (**My Attendance**) and DTR (**My DTR**); requests for a minor learner's SF1 enrollment, Academic Record, or attendance timeline are handled directly by the School Registrar or Homeroom Adviser.
3. **Right to Rectification (Correction):** Request prompt correction of inaccurate names, birth dates, LRN typos, addresses, SF1 guardian contact numbers, or attendance entries (supported by **Manual Time Logs** for teachers and adviser/registrar edits for students).
4. **Right to Object:** Object to optional non-statutory processing (such as uploading an optional profile portrait photo, which can be removed anytime in **Profile & Alarms**).
5. **Right to Erasure or Blocking:** Request blocking or deletion of data that is incomplete, outdated, unlawfully obtained, or no longer necessary for DepEd/CSC statutory obligations (subject to mandatory DepEd/COA/CSC public record retention laws).
6. **Right to Data Portability:** Obtain personal records in structured, commonly used electronic formats (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`).
7. **Right to Damages & Right to File a Complaint:** Seek indemnity for damages resulting from unlawful processing and lodge a formal complaint with the **National Privacy Commission (NPC)** at `https://privacy.gov.ph` if privacy concerns are not resolved by the School's Data Protection Officer.

---

## 10. Local Device Storage & Browser Storage Disclosure

AttendSure uses minimal essential local storage solely for authentication, offline reliability, and user interface preferences (zero advertising cookies):

| Storage Mechanism | Keys / Data Stored | Purpose & Clearing Behavior |
|---|---|---|
| **Web `localStorage` / `sessionStorage`, IndexedDB & Memory Cache** | Session tokens/user profile metadata, user-scoped offline QR scan queue (`attendsure_offline_qr_queue_<user>`), IndexedDB offline class lists and cached avatars, theme preference (`Light`/`Dark`/`High-Contrast`), sound effects preference, page setup margins, schedule alarm settings, and a short in-memory export file cache (max 25 files, 60s TTL). | Keeps offline scans safe during Wi-Fi outages, avoids duplicate server downloads, and remembers UI preferences. Private cached data, avatars, auth tokens, and export caches clear automatically on Sign Out. |
| **Mobile `expo-secure-store`** | JWT access/refresh tokens, 1-to-1 device identifier, and the teacher's hardware-backed **Ed25519 private signing key**. | Encrypted OS keystore/keychain storage; private key never leaves the phone. Tokens clear on Sign Out. |
| **Mobile `AsyncStorage` & Memory Cache** | Cached user profile metadata, offline QR scan queue (`attendsure_offline_qr_scans`), offline GPS queue (`attendsure_unified_gps_queue_v3`), cached school letterhead logo images (max 32 entries), short in-memory export cache (max 20 files, 60s TTL), and UI preferences. | Enables offline classroom scanning, fast mobile report exports, and reliable duty check-in sync; user-scoped caches clear automatically when switching accounts or signing out. |

---

## 11. Personal Data Breach Notification (NPC Circular 16-03)

In the event of a confirmed or reasonably suspected personal data breach involving unauthorized access, acquisition, or disclosure of sensitive personal information that presents a real risk of serious harm:
1. The School's System Administrator and Data Protection Officer will immediately contain the incident (revoking affected JWT sessions, locking compromised accounts, resetting bound devices, and preserving `AuditLog` forensics).
2. In accordance with **NPC Circular 16-03**, the School's DPO will notify both the **National Privacy Commission (NPC)** and affected data subjects (school staff and, via official school channels, any affected minor learners' legal representatives) **within seventy-two (72) hours** upon knowledge of a notifiable breach, detailing the nature of the breach, personal data possibly involved, containment measures taken, and assistance steps.

---

## 12. Contact the School Data Protection Officer (DPO)

For privacy inquiries, data correction/access requests, or incident reports, contact your deploying School's Data Protection Officer (staff may also read, print, or download this Privacy Policy anytime inside both the Web Portal and Mobile App):

- **School Name:** *(Configured in `System Settings -> School Profile`)*
- **Data Protection Officer (DPO):** *(Designated School DPO Name)*
- **Office Address:** *(Official School Address from School Profile)*
- **Official Email:** *(Official School / DPO Email from School Profile)*
- **Telephone / Mobile:** *(Official School Contact Number from School Profile)*
- **National Privacy Commission (NPC):** 5th Floor, Philippine International Convention Center (PICC), Vicente Sotto St., Pasay City, Metro Manila · `https://privacy.gov.ph`
