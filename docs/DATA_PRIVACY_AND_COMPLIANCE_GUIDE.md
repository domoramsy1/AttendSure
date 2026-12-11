# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Data Privacy, Governance & School Compliance Guide

**Document Version:** 1.0.0  
**Effective Date:** December 11, 2026  
**Intended Audience:** School Principals, School Data Protection Officers (DPOs), School System Administrators / ICT Coordinators, and Capstone / Institutional Evaluators

---

This handbook gives deploying Philippine public and private schools a complete, ready-to-use governance pack to operate **AttendSure: Geofencing System for Attendance and Loafing Monitoring (v3)** in full alignment with the **Philippine Data Privacy Act of 2012 (Republic Act No. 10173)**, **National Privacy Commission (NPC)** circulars, **Department of Education (DepEd)** school form mandates, and **Civil Service Commission (CSC)** attendance rules.

---

## 1. Philippine Legal & Regulatory Compliance Matrix

| Law / Issuance | Requirement | How AttendSure Complies Technically & Operationally |
|---|---|---|
| **Republic Act No. 10173** *(Data Privacy Act of 2012)* & IRR | Lawful processing, proportionality, data minimization, security safeguards, and data subject rights. | Clean 3NF database collecting only required DepEd/CSC fields; zero raw server-side biometrics; zero off-duty GPS tracking; 5-role access isolation; privacy-coded Division Exports (`?anonymize=1`); permanent `AuditLog`. |
| **NPC Circular 16-01** *(Security of Personal Data in Government Agencies)* | Organizational, physical, and technical safeguards, access control, encryption in transit, and audit logging. | HTTPS/TLS + strict security headers (`X-Frame-Options: DENY`, `nosniff`, CSP, `no-store`), PBKDF2/Argon2 hashed passwords, 30-min JWT + rotating/blacklisted refresh tokens, immediate cross-device token revocation, 12-hour signed private media URLs via Nginx `X-Accel-Redirect`, and least-privilege native OS service hosting (no Docker required). |
| **NPC Circular 16-03** *(Personal Data Breach Management)* | Security incident response team, containment, and mandatory 72-hour notification to NPC and affected data subjects. | Instant account lockout, cross-device JWT revocation, **Reset Phone Lock**, detailed `AuditLog` forensics (user ID, table, record ID, changed fields, client IP, timestamp), and the 72-hour runbook in Section 5 below. |
| **DepEd Order No. 4, s. 2014 & DepEd Order No. 54, s. 2016** *(Official School Forms SF1, SF2, SF4, SF10)* | Standardized learner registers, daily attendance marks, monthly movement metrics, and permanent academic records. | Faithful 19-column **SF1**, **SF2** daily grid + 10-row monthly summary (counting both `Enrolled` and `Transferred In`), 39-column **SF4**, SF10-aligned **Academic Records**, unfiltered official exports across `.pdf`/`.xls`/`.csv`/`.doc`/`.json` + Print, and consistent **DepEd DMOS 3-logo** headers/footers. |
| **Civil Service Commission (CSC) Form No. 48 & Omnibus Rules** | Accurate daily A.M./P.M. time record, employee honor certification, and supervisor verification. | Pure statutory **CSC Form No. 48** front-and-back layout (no unauthorized banners), strict **no-total rule** on incomplete days, **`DRAFT`** print/download lock until peer leader approval, off-sheet **Manual Time Logs**, and two-person peer-review blocking self-approval. |
| **Republic Act No. 8792** *(E-Commerce Act)* & **RA 10175** *(Cybercrime Prevention Act)* | Integrity of electronic records and prevention of unauthorized access or falsification. | HMAC-SHA256 signed Student QR IDs, Ed25519 challenge-response teacher check-ins, anti-mock GPS & `GPS Jump Guard`, 5-strike login throttling, and permanent `AuditLog` trails. |

---

## 2. Privacy Impact Assessment (PIA) Summary Matrix

| School Workflow | Data Subjects | Key Privacy / Security Risks | Built-In Technical Controls | Residual Risk |
|---|---|---|---|---|
| **Classroom QR Attendance Scanning** | Minor Learners | Lost QR card exposing student home address; forged QR badges; Wi-Fi drop losing records. | QR carries signed opaque token only (zero address/phone in QR); HMAC-SHA256 signature verification; user-scoped offline queue with per-item server confirmation; visual photo check on screen. | **Low** |
| **Teacher Mobile Time In / Time Out & On-Duty GPS** | Teachers & Staff | Biometric template theft; off-duty location tracking; buddy punching; fake GPS apps. | Zero raw biometrics on server (on-device OS lock + Ed25519 key in `expo-secure-store`); GPS heartbeats stop immediately on Time Out; 1-to-1 phone binding; mock-GPS block + `GPS Jump Guard`. | **Low** |
| **Student Exit Passes & Excuse Proof Attachments** | Minor Learners *(Staff-Issued Only)* | Public exposure of uploaded clinic/excuse PDFs or photos; unauthorized edits. | Private `/media/` blocked to public; 12-hour HMAC signed URLs + `X-Accel-Redirect` + `private, no-store`; 2 MB limit + magic-byte validation; strictly internal staff access (zero parent accounts). | **Low** |
| **Official Document Exports & High-Speed Caching** | Learners & Staff | Cached PDF/CSV leaking across teachers or showing wrong signatory; spreadsheet formula injection. | SHA-256 server cache keys (`240s` TTL) strictly isolated by role scope + `user_id` for personal/signatory docs; instant version-counter invalidation on any data edit; `AuditLog` recorded even on cache hits; `60s` client caches cleared automatically on Sign Out; `sanitize_csv_cell` / formula neutralization across `.csv` and `.xls`. | **Low** |
| **DepEd Division Data Export (30 / 60 / 90 Days)** | Learners & Staff | Re-identification when sharing aggregate attendance analytics externally. | Personal ID masking (`?anonymize=1`) enabled by default using full-key HMAC-SHA256 coded privacy hashes; restricted exclusively to school leaders (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`). | **Low** |

---

## 3. Printable Template A — School Enrollment Data Privacy Notice (DepEd SF1 Learner Records)

> *Schools may attach this standard RA 10173 disclosure to their annual DepEd Learner Enrollment Form (`SF1`) and keep copies at the School Registrar's office. AttendSure is strictly an internal staff-only platform—neither learners nor parents/guardians hold user accounts or receive app notifications.*

```text
================================================================================
         SCHOOL ENROLLMENT DATA PRIVACY NOTICE (DEPED SF1 LEARNER RECORDS)
      AttendSure: Geofencing System for Attendance and Loafing Monitoring
            (In Compliance with Republic Act No. 10173 — DPA of 2012)
================================================================================

School Name: ______________________________________________________________
School ID:   ____________________   School Year: __________________________

To the Enrolling Learner and Legal Representative (DepEd SF1 Record),

To protect learner safety, reduce class cutting, identify learners needing early
academic support (SARDO), and prepare accurate Department of Education (DepEd)
School Forms (SF1, SF2, SF4, and SF10), our school operates AttendSure — a
strictly internal, pure-software attendance and school reporting system used
exclusively by authorized school personnel.

1. INFORMATION RECORDED (DEPED SF1–SF10 STATUTORY FIELDS):
   Official DepEd SF1 enrollment details (LRN, full name, sex, birth date, home
   address, optional school portrait photo, and required SF1 parent/guardian
   contact details), class schedule, daily and per-period attendance, and
   staff-issued student exit passes.

2. INTERNAL STAFF-ONLY SYSTEM (NO EXTERNAL USER ACCOUNTS):
   AttendSure has NO parent/guardian user accounts, NO student login accounts,
   and NO external app push notifications. Parent/guardian names and contact
   numbers are stored strictly as required DepEd SF1 school register metadata.

3. STUDENT QR ID CARD PRIVACY:
   Each student receives a signed AttendSure QR ID card scanned using the
   teacher's built-in laptop webcam or mobile phone camera. The QR code contains
   ONLY a tamper-proof school code — it does NOT contain the learner's home
   address, birth date, or SF1 guardian phone number. No student fingerprints or
   face-recognition templates are ever collected.

4. DATA PROTECTION & RIGHTS UNDER RA 10173:
   Learner records are accessible strictly to authorized school staff assigned
   to the learner's class or school leadership. Under the Data Privacy Act of
   2012, data subject inquiries, record access requests, or SF1 corrections may
   be directed to our School Registrar or Data Protection Officer (DPO):

   School DPO Name: _______________________________________________________
   Office / Email:  _______________________________________________________

ACKNOWLEDGMENT (SCHOOL ENROLLMENT RECORD):
I acknowledge receipt of this Data Privacy Notice covering the lawful internal
processing of DepEd SF1–SF10 enrollment and attendance records.

Learner's Full Name: ___________________________  Grade & Section: _________
Printed Name & Signature: _______________________________  Date: ___________
================================================================================
```

---

## 4. Printable Template B — Teacher & School Staff Privacy & Acceptable Use Acknowledgment

> *Schools may collect this signed form during staff onboarding or at the start of each school year.*

```text
================================================================================
      TEACHER & SCHOOL STAFF PRIVACY NOTICE AND ACCEPTABLE USE AGREEMENT
      AttendSure: Geofencing System for Attendance and Loafing Monitoring
================================================================================

School Name: ______________________________________________________________
Employee Name: _____________________________  Employee ID: ________________
Position / Role: ___________________________  Department:  ________________

I understand and agree to the following institutional policies for AttendSure:

1. ACCOUNT & 1-TO-1 PHONE BINDING:
   - My AttendSure account is strictly personal. I will not share my password
     or allow another person to use my account or bound phone to record Time In
     or Time Out.
   - If I replace or reset my smartphone, I will request a Reset Phone Lock
     from the School System Administrator or School Principal.

2. PRIVACY OF ON-DEVICE LOCK & DUTY-HOURS GPS:
   - My phone's Face Unlock, Fingerprint, or PIN runs strictly on my device;
     AttendSure NEVER collects or stores my raw face photos or fingerprints on
     the server.
   - Campus GPS verification and periodic on-duty heartbeats operate ONLY while
     I am clocked in during official school duty hours and stop immediately once
     I tap Time Out (and do not run on weekends or holidays).

3. HONEST ATTENDANCE, MANUAL LOGS & OFFICIAL RECORDS:
   - I will not use mock-GPS apps or tamper with student QR IDs.
   - I will review my daily attendance, file truthful Manual Time Logs when
     needed, route Official Locator Slips for peer leader approval, and verify
     my CSC Form No. 48 (DTR) and DepEd School Forms accurately.

4. CONFIDENTIALITY OF LEARNER & STAFF DATA (RA 10173):
   - I will safeguard all printed and exported school files (.pdf, .xls, .csv,
     .doc, .json) and will never share learner LRNs, addresses, guardian phone
     numbers, SARDO lists, or staff DTRs on social media or unauthorized chats.

I acknowledge receipt of the AttendSure User Manual, Terms of Service, Privacy
Policy, and Acceptable Use Policy.

Staff Signature over Printed Name: ________________________  Date: _________
Noted by (Principal / Admin):      ________________________  Date: _________
================================================================================
```

---

## 5. 72-Hour Security Incident & Personal Data Breach Response Runbook

Aligned with **NPC Circular 16-03**, school administrators and DPOs must execute the following 5 phases immediately upon discovering any suspected unauthorized access, stolen device, credential compromise, or accidental data leak:

### Phase 1: Detection & Immediate Containment (0–2 Hours)
1. **Lock or Deactivate Compromised Accounts:** Open **User Accounts** (`ADMIN`) and deactivate the affected staff account—`RevocationAwareJWTAuthentication` revokes all active JWT access tokens across all devices immediately.
2. **Unbind Lost/Stolen Phones:** Open **Teachers** or **Geofence & Loafing** (`ADMIN` or `PRINCIPAL`) and click **Reset Phone Lock** on the affected teacher to invalidate old device bindings and refresh tokens immediately.
3. **Rotate Passwords / Secrets:** Require immediate password resets for affected accounts; if server `.env` secrets (`SECRET_KEY`, database password, cache password) were exposed, rotate them immediately and restart the native backend service cleanly.
4. **Clear System Cache:** In **System Settings**, click **Clear System Cache** (`ADMIN` / `PRINCIPAL`) so no previously cached documents remain in memory.

### Phase 2: Forensic Assessment (2–12 Hours)
1. Open **System Settings → System Audit Logs** (`ADMIN` / `PRINCIPAL`) and export the relevant time window in `.csv` and `.json`.
2. Determine:
   - Which user account(s) and client IP address(es) were involved.
   - Exactly which tables, student/teacher records, or exported files were accessed or downloaded.
   - Whether sensitive personal information (minor learners' LRNs, addresses, guardian numbers, SARDO lists, or staff DTRs) was exposed outside authorized school control.

### Phase 3: Mandatory Notification Assessment (12–48 Hours)
Under **NPC Circular 16-03**, notification is mandatory within **72 hours** when all three criteria apply:
1. The breach involves **sensitive personal information** (including minor learners' school records or government-issued identifiers) or information enabling identity fraud;
2. There is reason to believe unauthorized acquisition occurred; and
3. The acquisition is likely to give rise to a real risk of serious harm to affected data subjects.

### Phase 4: Formal Notification (Within 72 Hours)
1. **Notify the National Privacy Commission (NPC):** Submit the breach report through the NPC Data Breach Notification Management System (DBNMS) at `https://privacy.gov.ph` detailing the nature of the breach, personal data involved, containment actions taken, and DPO contact details.
2. **Notify Affected Data Subjects:** Issue a clear plain-English (and Filipino, where appropriate) notice to affected school staff and—where minor learner SF1 records are affected—through the School Registrar/DPO's official school communication channel explaining what happened, what records were affected, what steps the school took, and who to contact for assistance.

### Phase 5: Recovery & Post-Incident Documentation (Days 3–14)
1. Patch the root cause (e.g., enforce workstation auto-lock, retrain staff, verify Nginx `https://attendsure.app` HTTPS & private `/media/` `X-Accel-Redirect` rules with zero public `/media/` alias, run `python scripts/audit_codebase.py` — verifying all 8 security/permission gates including 184 Web/Mobile role checks — and confirm all **224 automated backend tests** pass).
2. File a complete post-incident summary with the School Principal and DPO and submit any required NPC follow-up report.
3. Confirm staff can access and download the latest **User Manual, Terms of Service, Privacy Policy, and Acceptable Use Policy** inside both the Web Portal and Mobile App.

---

## 6. System Administrator Governance, Backup & Offboarding Checklist

### Weekly Routine
- [ ] Review **Notifications Bell Inbox** and **System Settings → Audit Logs** for unusual login lockouts, bulk exports, or unexpected role edits.
- [ ] Verify scheduled 15-minute Celery Beat campus audits and 2:30 AM JWT cleanup tasks are running cleanly.

### Monthly Routine (Before DepEd SF2/SF4 & CSC Form 48 Deadlines)
- [ ] Verify all school holidays for the month are entered in **Academic Setup → School Holidays**.
- [ ] Confirm all pending **Manual Time Logs** and **Official Locator Slips** are peer-reviewed before teachers submit monthly **CSC Form No. 48 (DTRs)**.
- [ ] Run a verified encrypted **PostgreSQL database backup** (`pg_dump`) and `media/` backup, and store an encrypted copy off-site (and run a quarterly restore test).
- [ ] Review and clear any stale test/temporary downloads on shared school office PCs.

### Staff Offboarding & School-Year End Routine
- [ ] **Resigned / Transferred Staff:** Immediately deactivate their user account in **User Accounts** and click **Reset Phone Lock** (do **not** hard-delete historical profiles needed for past SF1/SF2/SF4/DTR archives).
- [ ] **Graduated / Transferred-Out Students:** Update enrollment status (`Transferred Out` / `Completed`) so they remain preserved in multi-year **SF10 Academic Records** while stopping active daily QR scans.
- [ ] **Annual Privacy Review:** Review active user roles against the 5-profile matrix, purge expired raw GPS breadcrumb pings older than the School's approved retention window, and confirm the designated School DPO contact information is current in the published Privacy Policy.
