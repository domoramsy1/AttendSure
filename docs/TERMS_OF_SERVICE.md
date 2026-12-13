# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Terms of Service

**Document Version:** 1.0.1  
**Effective Date:** December 12, 2026  
**Platform Scope:** AttendSure Web Portal, Desktop App (Electron — Windows, macOS & Linux), Mobile App (Android & iOS), and Backend Services  
**Governing Jurisdiction:** Republic of the Philippines

---

These Terms of Service ("**Terms**") govern access to and use of **AttendSure: Geofencing System for Attendance and Loafing Monitoring** ("**AttendSure**" or the "**Platform**") by deploying public or private educational institutions ("**School**", "**Institution**", or "**Client**") and their authorized school personnel ("**Authorized Users**" or "**Staff**").

By activating a school deployment, signing in to an AttendSure staff account, or operating any AttendSure application, the Institution and each Authorized User agree to be bound by these Terms, the [Privacy Policy](PRIVACY_POLICY.md), and the [Acceptable Use Policy](ACCEPTABLE_USE_POLICY.md).

> **Plain-English Summary (Key Points):**  
> - **School Staff Only:** Only the 5 authorized school staff roles log in—there are no parent/guardian or student user accounts.  
> - **Honest Attendance:** Use your own personal bound smartphone for Time In/Out; never share passwords or fake GPS locations.  
> - **Fair Two-Person Approval:** Leaders cannot approve their own DTRs, Manual Time Logs, Locator Slips, or campus alerts.  
> - **Your School Owns 100% of Its Data:** Export all records anytime in `.pdf`, `.xls`, `.csv`, `.doc`, or `.json` with zero vendor lock-in.  
> - **Official Sign-Off:** AttendSure automates tallying and formatting, while school officers verify official DepEd and CSC forms before signing.

---

## 1. Platform Purpose & Pure-Software Scope

1.1. **Educational Administration Only.** AttendSure is a pure-software school operations platform designed specifically for Philippine schools to record student classroom attendance, verify teacher on-campus duty presence, manage student exit passes and teacher official locator slips, monitor early-warning attendance risks (**SARDO**), and generate official **Department of Education (DepEd)** School Forms (`SF1`, `SF2`, `SF4`, `SF10`-aligned Academic Records) and **Civil Service Commission (CSC) Form No. 48 (Daily Time Record / DTR)**.

1.2. **Pure-Software Architecture.** AttendSure operates exclusively on existing general-purpose school computers, built-in laptop or PC webcams, and teachers' personal Android/iOS smartphones. AttendSure does **not** require, supply, or integrate with proprietary gate barriers, standalone timeclocks, or external card-reading hardware.

1.3. **No Commercial Resale or Consumer Use.** AttendSure is provided strictly for internal institutional school operations and may not be resold, sublicensed, or repurposed for non-educational commercial surveillance.

---

## 2. Authorized Users & Strict 5-Role Staff Access

2.1. **School Staff Only (No External Parent or Student Accounts).** Access to AttendSure is strictly restricted to active school personnel provisioned by the School System Administrator under one of five official staff role profiles:
1. **School System Administrator (`ADMIN`)**
2. **School Principal (`PRINCIPAL`)**
3. **Department Head (`DEPT_HEAD`)**
4. **Classroom Teacher / Homeroom Adviser (`TEACHER`, teaching)**
5. **Non-Teaching School Staff (`TEACHER`, non-teaching)**

2.2. **No Parent or Student Logins (DepEd SF1 Data Only).** AttendSure does not create or permit parent/guardian user accounts, parent push notifications, student login accounts, or external third-party accounts. Parent/guardian names and contact details exist exclusively as statutory **DepEd SF1 (School Register)** learner metadata on the student's record.

2.3. **Role-Based Access Boundaries.** Authorized Users agree to access only the classes, sections, learners, and administrative tools assigned to their role. Attempting to bypass role boundaries, access unassigned sections, or escalate privileges constitutes a material breach of these Terms and is logged in the immutable `AuditLog`.

---

## 3. Account Security, Credentials & 1-to-1 Phone Binding

3.1. **Personal Account Responsibility.** Each Authorized User is solely responsible for maintaining the confidentiality of their username, password, and active sessions. Passwords must meet minimum complexity standards (at least 8 characters including letters and numbers). Staff must never share credentials or leave signed-in workstations unattended.

3.2. **Automated Lockout & Token Revocation.** For institutional security, AttendSure automatically enforces:
- Rate limiting on sign-in endpoints and a **5-strike temporary lockout (15 minutes)** after repeated failed login attempts.
- Short-lived access tokens (30 minutes) paired with rotating, blacklisted **30-day refresh tokens** (offline-safe persistent mobile sessions stay signed in across temporary Wi-Fi/mobile-data outages until the user taps Sign Out; normal mobile sign-in preserves active classroom laptop Web Portal sessions).
- Mandatory single-use server challenge code (`biometric_nonce`) on teacher phone-lock Time In / Time Out checks.
- Immediate cross-device session revocation upon password change, **Reset Phone Lock**, role modification, account deactivation, or account deletion.

3.3. **1-to-1 Personal Phone Binding.** Teacher daily **Time In** and **Time Out** require the staff member's own bound smartphone equipped with an active OS screen lock (Face Unlock, Fingerprint, PIN, or Pattern). Signing in on a colleague's phone to record attendance on another person's behalf ("proxy punching" or "buddy punching") is strictly prohibited.

3.4. **Replacement or Lost Phones.** When an Authorized User replaces, repairs, or factory-resets their personal smartphone, they must immediately notify the **School System Administrator** or **School Principal** to execute **Reset Phone Lock**, which clears the old device binding and revokes older tokens prior to pairing the replacement phone.

---

## 4. Official Records Integrity (DepEd Forms & CSC Form No. 48)

4.1. **Institutional Verification Duty.** AttendSure automates attendance tallying, Manila-time (`Asia/Manila`) timestamps, and document formatting, but the **Institution and its signing officers** (Class Advisers, Department Heads, and the School Principal) remain solely responsible for verifying the accuracy of every official record before signing, certifying, or submitting it to DepEd, the Division Office, or the Civil Service Commission.

4.2. **DepEd School Forms (`SF1`, `SF2`, `SF4`, `SF10` Academic Records).**
- Both `Enrolled` and `Transferred In` learners are treated as active learners across all official forms and class lists.
- Official Print and 5-format downloads (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) always generate the complete, unfiltered statutory form regardless of on-screen search filters.
- Authorized Users must not alter official DepEd totals or manipulate exported documents to misrepresent learner enrollment or attendance.

4.3. **Statutory Civil Service Form No. 48 (DTR) & Two-Person Peer Review.**
- AttendSure renders CSC Form No. 48 strictly in its statutory layout without unauthorized headers or alterations.
- Monthly undertime `TOTAL` remains intentionally blank whenever any recorded workday has a missing Arrival or Departure entry (**Strict No-Total Rule**).
- Unapproved monthly DTRs remain marked **`DRAFT`** and locked from official printing and downloading until reviewed and approved by an authorized school leader (`DEPT_HEAD`, `PRINCIPAL`, or `ADMIN`).
- **Two-Person Integrity Rule:** Non-superuser school leaders are technically blocked from approving their own DTR, approving their own Manual Time Logs, approving/editing/cancelling their own approved Official Locator Slips, or excusing/resolving their own campus loafing alerts.

4.4. **Manual Time Logs & Supporting Proof Attachments.** Staff filing a **Manual Time Log** or uploading a photo/PDF proof of a written excuse/clearance letter or DepEd travel order (maximum 2 MB per file) warrant that every submitted entry and attached file is truthful, authentic, and lawful. Submitting fabricated excuses, falsified times, or altered travel orders is grounds for immediate administrative action under DepEd and Civil Service rules.

---

## 5. Acceptable Use & Prohibited Activities

Authorized Users must not:
1. Install, enable, or use mock-GPS, location-spoofing, emulator, or coordinate-manipulation software to falsify campus presence.
2. Forge, duplicate, modify, share screenshots of, or attempt to bypass HMAC-SHA256 signed student QR IDs (`ATTENDSURE:...`).
3. Upload malicious executables, scripts, oversized or corrupted files, or content unrelated to official school administration.
4. Probe, scan, reverse-engineer, bypass security headers, tamper with signed media URLs, or disrupt the Platform's servers, databases, or caches.
5. Export, photograph, or redistribute student LRNs, home addresses, guardian contact numbers, SARDO risk lists, or teacher DTRs to unauthorized persons, public websites, or personal social media platforms.

Detailed operational rules are set forth in the [Acceptable Use Policy](ACCEPTABLE_USE_POLICY.md).

---

## 6. Campus GPS & Duty-Hours Boundaries

6.1. **Duty-Hours Scope Only.** Mobile GPS verification, native OS campus boundary geofencing, and battery-saving periodic on-duty campus heartbeats (every **2.5 minutes / 150 seconds** in foreground and Android foreground service/background task, including offline satellite capture saved in local SQLite until internet returns) operate **strictly while a staff member is clocked in during official school duty hours** and stop automatically upon **Time Out**.

6.2. **Indoor Accuracy & Signal Handling.** Because concrete structures and weather can affect satellite signals, AttendSure accepts fixes up to **250 meters** accuracy, applies a server-side indoor accuracy cushion (up to **35 meters**), and filters sudden GPS jumps (`GPS Jump Guard`). Staff agree to set Location to **"Allow all the time"** and Battery to **"Unrestricted"** during duty hours and promptly report legitimate technical issues (such as dead battery or damaged GPS) via **Manual Time Logs** rather than attempting workarounds. Only the submitting teacher may cancel a pending Manual Time Log; school leaders must use formal Approve or Reject with review remarks, and declined official locator slips remain locked in the audit trail.

---

## 7. Data Ownership, Portability & Intellectual Property

7.1. **Institution Owns All School Data.** The deploying School retains 100% ownership and legal control over all student records, enrollment histories, attendance logs, teacher profiles, DTRs, exit passes, and uploaded school logos stored within its AttendSure instance ("**School Data**").

7.2. **Zero Vendor Lock-In (5 Open Export Formats).** The Institution may export its School Data at any time without exit fees in all five canonical formats—**`.pdf`**, **`.xls`**, **`.csv`**, **`.doc`**, and **`.json`**—including privacy-masked DepEd Division Data Export bundles.

7.3. **Platform Software Rights.** All AttendSure source code, user interface designs, database schemas, cryptographic verification workflows, and documentation remain the intellectual property of the AttendSure development team / project owners, licensed to the Institution in accordance with its deployment agreement.

---

## 8. Availability, Offline Queues & Performance Caching

8.1. **Offline Resilience.** AttendSure provides local offline queues on Web/Desktop and Mobile so teachers can continue scanning student QR IDs and recording duty heartbeats during internet interruptions. Offline records remain pending until the device reconnects and receives per-item server confirmation; the Institution is responsible for ensuring devices reconnect periodically to synchronize queued records before month-end report deadlines.

8.2. **High-Speed Versioned Caching.** To deliver fast report previews, rapid large-pack downloads (such as school-wide Student QR ID Cards), and instant re-downloads, AttendSure temporarily caches rendered export files on the server (`240s` TTL) under strict user-role and signatory keys, alongside short client-side download caches (`60s` TTL). Every cache invalidates automatically the moment any school, student, attendance, campus, or DTR record is edited, clears automatically on Sign Out, continues to record every export and print in `AuditLog`, and can also be cleared manually anytime by Administrators or Principals in **System Settings**.

8.3. **Dual-Mode Local & Remote HTTPS Access, Maintenance & Backups.** AttendSure runs natively on school servers without Docker and supports simultaneous local school Wi-Fi operation and encrypted remote HTTPS access (such as Cloudflare Tunnel). In self-hosted or school-managed deployments, the Institution's IT Administrator is responsible for regular PostgreSQL database backups, off-site archival, secure tunnel/HTTPS upkeep, and timely security updates.

---

## 9. Privacy & Data Protection

All processing of personal and sensitive personal information on AttendSure is governed by the **Philippine Data Privacy Act of 2012 (Republic Act No. 10173)**, its Implementing Rules and Regulations (IRR), and applicable National Privacy Commission (NPC) issuances, as fully detailed in the [Privacy Policy](PRIVACY_POLICY.md) and [Data Privacy & School Compliance Guide](DATA_PRIVACY_AND_COMPLIANCE_GUIDE.md). The deploying School acts as the **Personal Information Controller (PIC)** for all learner and personnel data within its instance.

---

## 10. Suspension, Termination & Offboarding

10.1. **Staff Offboarding.** When a teacher or staff member transfers, resigns, or separates from the School, the School System Administrator must promptly deactivate their account—immediately revoking all active sessions—while preserving historical attendance, SF1/SF2/SF4, DTR, and `AuditLog` records required by DepEd, CSC, and National Archives retention rules.

10.2. **Institutional Termination.** Upon termination of a school deployment, the Institution shall have a reasonable transition period (at least 30 days for hosted deployments, or direct database access for self-hosted deployments) to export all School Data in `.pdf`, `.xls`, `.csv`, `.doc`, and `.json` formats before production storage is securely wiped.

---

## 11. Disclaimers & Limitation of Liability

11.1. **As-Is Operational Tool.** AttendSure is provided as an educational records and campus monitoring software tool. While engineered with multi-layer security, validation, and offline recovery controls, the Platform depends on device hardware, operating system permissions, GPS satellite visibility, and network availability outside the Platform's control.

11.2. **Emergency Roll-Call Assistance.** The 1-Click Emergency Roll-Call feature is an auxiliary headcount aid based on recorded scans and check-ins and must always be paired with physical visual headcounts and the School's official Disaster Risk Reduction and Management (DRRM) evacuation procedures.

11.3. **Liability Cap.** To the fullest extent permitted by Philippine law, the AttendSure developers and deployment operators shall not be liable for indirect, incidental, special, or consequential damages arising from device loss, power or internet outages, inaccurate manual data entry by school personnel, or failure of the Institution to maintain required backups or physical security controls.

---

## 12. Governing Law & Dispute Resolution

These Terms are governed by and construed in accordance with the laws of the **Republic of the Philippines**, including Republic Act No. 10173 (Data Privacy Act of 2012), Republic Act No. 8792 (Electronic Commerce Act of 2000), Republic Act No. 10175 (Cybercrime Prevention Act of 2012), and applicable Department of Education (DepEd) and Civil Service Commission (CSC) regulations. Any institutional administrative dispute involving staff attendance or official school forms shall be resolved through the School's established DepEd / CSC administrative channels; any legal dispute not resolved amicably within thirty (30) days shall be brought exclusively before the proper courts of the Philippines where the deploying School or platform operator is domiciled.

---

## 13. Updates to These Terms & Institutional Contact

The Institution or Platform maintainer may update these Terms periodically to reflect new legal requirements, DepEd/CSC form updates, or security enhancements. Material changes will be documented with an updated version number and effective date, and communicated to Authorized Users upon notice. Staff can read, print, or download the latest **Terms of Service**, **Privacy Policy**, **Acceptable Use Policy**, and **User Manual** anytime in `.pdf`, `.xls`, `.csv`, `.doc`, or `.json` directly inside the AttendSure Web Portal, Desktop App, and Mobile App. Continued use of AttendSure after the effective date constitutes acceptance of the updated Terms.

**Institutional Administrator / Support Contact (Configured in `System Settings -> School Profile` upon School Deployment):**
- **School Name:** *(Populated from the School's live System Settings profile)*
- **School Head / Principal:** *(Assigned School Principal in System Settings)*
- **System Administrator:** *(School ICT Coordinator / Admin official email & contact)*
- **Data Protection Officer (DPO):** *(Designated School DPO name & official email)*
