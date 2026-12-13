# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Acceptable Use Policy (AUP)

**Document Version:** 1.0.2  
**Effective Date:** December 11, 2026  
**Applies To:** All School System Administrators, School Principals, Department Heads, Classroom Teachers / Homeroom Advisers, and Non-Teaching School Staff using AttendSure

---

This Acceptable Use Policy ("**AUP**") sets clear, everyday rules for the safe, honest, and lawful use of **AttendSure: Geofencing System for Attendance and Loafing Monitoring** ("**AttendSure**") across school computers, laptops, webcams, and personal smartphones. Compliance with this Policy protects learners' privacy under **Republic Act No. 10173 (Data Privacy Act of 2012)** and preserves the legal integrity of official **DepEd School Forms** and **Civil Service Form No. 48 (DTR)** records.

> **5 Everyday Golden Rules for Every Staff Member:**  
> 1. Keep your login password and bound phone strictly personal—never punch in for a colleague.  
> 2. Visually match each student's face with the screen photo when scanning QR IDs.  
> 3. Never use fake-GPS apps, and always tap **Time Out** before leaving school.  
> 4. Always route personal DTRs, Manual Time Logs, and Locator Slips to another leader for peer approval.  
> 5. Never post exported learner lists, addresses, guardian numbers, or DTRs on social media or open group chats.

---

## 1. Account Hygiene & Credential Protection

1. **One Staff Member, One Account:** Never share your AttendSure username, password, or signed-in browser/desktop session with another employee, student, or external visitor.
2. **Strong Passwords:** Use a unique password of at least 8 characters combining letters and numbers. Change your password immediately via **My Profile** if you suspect anyone saw or copied it—doing so automatically signs out all other active sessions.
3. **Lock Unattended Workstations:** Always lock your classroom laptop/PC (`Win + L`) or click **Sign Out** when stepping away from a shared school computer so unauthorized persons cannot scan QR codes, edit class lists, or export learner data.

---

## 2. Responsible Use of Cameras & Signed Student QR IDs

1. **Built-In Cameras Only for Attendance:** Use your laptop webcam, PC webcam, or phone camera inside AttendSure strictly to scan official HMAC-SHA256 signed AttendSure student QR IDs (`ATTENDSURE:...`) during assigned class periods or to attach verified hardcopy excuse letters / official memos.
2. **Visual Identity Verification:** When scanning a student's QR ID, visually match the student in front of you with the student name and portrait photo displayed on screen to prevent a student from scanning a classmate's QR ID card.
3. **No Screenshot Sharing or QR Forgery:** Staff must never distribute raw student QR ID images publicly or allow students to check in using forwarded photos of another learner's QR badge.
4. **Honest Manual Class List Overrides:** When using **Manual Class List** or **Mark Unscanned Absent**, record accurate statuses (`Present`, `Late`, `Absent`, `Excused`) based on actual classroom presence or a verified active Student Exit Pass.

---

## 3. Personal Smartphone Binding & Campus GPS Integrity

1. **Use Your Own Bound Phone:** Teacher **Time In** and **Time Out** must be completed personally by the employee using their own 1-to-1 bound smartphone with an active OS screen lock (Face Unlock, Fingerprint, PIN, or Pattern).
2. **Zero Proxy Punching ("Buddy Punching"):** Handing your phone to a colleague—or using a colleague's phone—to record Time In, Time Out, or campus presence is strictly prohibited and constitutes falsification of official time records under Civil Service rules.
3. **Zero GPS Spoofing:** Installing or running mock-location apps, fake-GPS tools, location emulators, or coordinate spoofers to bypass the school campus boundary is strictly forbidden. AttendSure automatically flags and blocks mock GPS, invalid speeds, and sudden location jumps (`GPS Jump Guard`).
4. **Reasonable Duty-Hours Phone Care:** During official duty hours while clocked in, keep Location Services enabled and exclude AttendSure from aggressive battery killers so periodic on-duty heartbeats work reliably without triggering false **Teacher Phone Signal Lost** alerts. Remember to tap **Time Out** before leaving school so tracking stops automatically.
5. **Honest Manual Time Logs:** Use **File Manual Time Log** strictly for genuine missed punches (such as a dead phone battery, weak GPS malfunction, or forgotten phone), providing truthful Arrival/Departure times and an accurate explanation for leader review.

---

## 4. Two-Person Integrity & Official Approvals

1. **No Self-Approval:** School leaders (`DEPT_HEAD`, `PRINCIPAL`, and non-superuser `ADMIN`) must never attempt to approve their own DTR, approve their own Manual Time Log, approve/modify their own approved Official Locator Slip, or excuse their own campus loafing alert. Always route personal requests to a peer leader or superior officer.
2. **Verify Before Approving:** Before approving a **Teacher Official Locator Slip**, **Manual Time Log**, or **Monthly DTR (CSC Form No. 48)**, reviewing leaders must inspect attached travel orders/proofs, verify all workdays have complete Arrival/Departure entries, and review any `(!)` campus loafing notices.
3. **Verify Written Excuse or Clearance Proof:** Before issuing a **Student Exit Pass**, the Class Adviser or School Leader must verify the supporting written excuse letter or clinic/school clearance (attaching a clear photo or PDF scan up to 2 MB when applicable) and mark the pass **Returned** if the learner returns to campus.

---

## 5. Safe Handling of Exported & Printed School Documents

1. **Confidentiality of Learner & Staff Records:** Exported **SF1**, **SF2**, **SF4**, **Academic Records (SF10)**, **Student Attendance Histories**, **SARDO Risk Lists**, **School Operations Summaries**, **Print Packs (Class Lists, Schedules, Student QR ID Cards, Teacher Directories)**, **Exit Passes Logs**, **Campus Location Histories**, **Audit Logs**, and **CSC Form No. 48 (DTR)** files (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) contain protected personal information under **RA 10173** on both Web/Desktop and Mobile.
2. **No Social Media or Unencrypted Public Sharing:** Never post screenshots, photos, PDFs, Excel sheets, CSVs, Word documents, or JSON bundles containing student LRNs, home addresses, guardian contact numbers, cutting alerts, or teacher DTRs on public websites, social media pages, or unauthorized personal chat groups.
3. **Use Privacy Masking for External Sharing:** Whenever generating **DepEd Division Data Exports** (30, 60, or 90-day windows) for aggregate reporting or external review, keep **Mask Personal IDs (`anonymize=1`)** enabled unless full identifiers are legally mandated by an official DepEd directive.
4. **Secure Physical Storage & Disposal:** Store printed registers, student QR ID sheets, and signed DTRs in locked school cabinets or offices. Shred or cross-cut spoiled, outdated, or misprinted copies—never discard learner data in open trash bins or reuse sheets as scratch paper.
5. **Clean Shared Devices:** After downloading exported files onto a shared school workstation or mobile device, move them to the official school archive folder and delete temporary copies from the device's `Downloads` or Share folder.

---

## 6. System Integrity & Prohibited Technical Actions

Authorized Users must never:
- Attempt to inspect, download, or modify records belonging to unassigned sections or other teachers by manipulating URLs, API parameters, or browser storage.
- Upload files containing malware, scripts, invalid file headers, or non-school personal media into profile photo, school logo, or exit-pass proof fields.
- Run automated scrapers, stress tools, or unauthorized scripts against the school server.
- Tamper with `AuditLog` entries, bypass offline queue integrity, or modify system configuration files without School System Administrator authorization.

---

## 7. Reporting Violations & Enforcement

1. **Report Incidents Immediately:** Report any lost/stolen bound phone, suspected unauthorized account access, accidentally leaked document, or technical security flaw immediately to your **School System Administrator**, **School Principal**, and **School Data Protection Officer (DPO)**.
2. **Audit Accountability:** Every login, record edit, approval, phone reset, and document export/print is logged permanently in AttendSure's `AuditLog`.
3. **Consequences of Violation:** Violations of this Acceptable Use Policy may result in immediate account suspension, mandatory retraining, and administrative or legal proceedings under applicable **Department of Education (DepEd)** child-protection and employee discipline rules, **Civil Service Commission (CSC)** regulations on falsification of official documents, and **Republic Act No. 10173 / Republic Act No. 10175**.
