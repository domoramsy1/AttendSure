// AttendSure Web - Legal & Governance Content (Synced with docs/TERMS_OF_SERVICE.md, PRIVACY_POLICY.md & ACCEPTABLE_USE_POLICY.md)
// File: D:\AttendSure\web\src\components\help\legalContent.ts

export type LegalDocKey = 'terms' | 'privacy' | 'aup';

export interface LegalClause {
  heading: string;
  body: string;
  bullets?: string[];
}

export interface LegalDocument {
  key: LegalDocKey;
  title: string;
  shortLabel: string;
  version: string;
  effectiveDate: string;
  subtitle: string;
  clauses: LegalClause[];
}

export const LEGAL_DOCUMENTS: Record<LegalDocKey, LegalDocument> = {
  terms: {
    key: 'terms',
    title: 'Terms of Service',
    shortLabel: 'Terms of Service',
    version: 'Version 1.0.0',
    effectiveDate: 'December 11, 2026',
    subtitle:
      'Institutional agreement governing authorized Philippine school staff use of AttendSure: Geofencing System for Attendance and Loafing Monitoring (Web Portal, Cross-OS Desktop App, and Mobile App).',
    clauses: [
      {
        heading: '1. Pure-Software Educational Purpose',
        body: 'AttendSure is a pure-software school operations platform built for Philippine public and private schools to record student attendance, verify teacher on-campus duty presence, manage student exit passes and teacher official locator slips, track 30-day SARDO early warnings, and prepare official DepEd School Forms (SF1, SF2, SF4, SF10-aligned Academic Records) and Civil Service Form No. 48 (Daily Time Record / DTR). AttendSure runs exclusively on existing school computers, built-in webcams, and personal smartphones with zero extra gate or card hardware.',
      },
      {
        heading: '2. Authorized School Staff Only (5 Official Role Profiles)',
        body: 'Access to AttendSure is restricted strictly to school personnel provisioned by the School System Administrator under one of five role profiles: School System Administrator (ADMIN), School Principal (PRINCIPAL), Department Head (DEPT_HEAD), Classroom Teacher / Homeroom Adviser (teaching TEACHER), and Non-Teaching School Staff (non-teaching TEACHER).',
        bullets: [
          'There are no parent/guardian user accounts, no parent push notifications, and no student login accounts anywhere in AttendSure.',
          'Parent/guardian names and contact numbers exist strictly as statutory DepEd SF1 (School Register) learner demographic metadata.',
          'Users must access only classes, learners, and tools authorized for their assigned role.',
        ],
      },
      {
        heading: '3. Account Security & 1-to-1 Phone Binding',
        body: 'Each staff member is responsible for protecting their username, password (minimum 8 characters with letters and numbers), and active sessions.',
        bullets: [
          'Five consecutive wrong passwords trigger an automatic 15-minute account lockout.',
          'Teacher Time In and Time Out require the staff member’s own 1-to-1 bound smartphone with an active OS screen lock (Face Unlock, Fingerprint, PIN, or Pattern).',
          'Proxy punching ("buddy punching") or sharing phones/accounts to record another person’s attendance is strictly prohibited.',
          'When replacing or resetting a bound phone, contact your School System Administrator or Principal to run Reset Phone Lock.',
        ],
      },
      {
        heading: '4. Official DepEd & CSC Form No. 48 Integrity',
        body: 'AttendSure automates Manila-time (Asia/Manila) recording and official layouts, while the School and its signing officers remain responsible for verifying every record prior to signing or submission.',
        bullets: [
          'Both Enrolled and Transferred In students are automatically treated as active learners across QR scanning, class lists, and official DepEd forms.',
          'SF1, SF2, and SF4 Print and 5-format downloads (.pdf, .xls, .csv, .doc, .json) always export complete, unfiltered official forms with consistent official 3-logo DepEd headers and footers.',
          'Civil Service Form No. 48 (DTR) preserves its pure statutory layout, keeps monthly TOTAL blank whenever any recorded workday is missing Arrival or Departure, and locks official printing/downloads under a DRAFT watermark until approved by another authorized school leader.',
          'Two-person peer review technically blocks non-superuser leaders from self-approving their own DTR, Manual Time Logs, or Locator Slips, or resolving their own campus alerts.',
        ],
      },
      {
        heading: '5. School Data Ownership & Zero Vendor Lock-In',
        body: 'The deploying School owns 100% of all student, teacher, attendance, academic, and DTR data inside its AttendSure instance and may export complete records anytime in five open formats (.pdf, .xls, .csv, .doc, .json).',
      },
      {
        heading: '6. Availability, Offline Queues & Governing Law',
        body: 'Offline QR scans and duty pings remain queued safely on the device until confirmed by the server upon reconnection. Versioned caching speeds up downloads while invalidating automatically upon data edits and preserving permanent AuditLog trails. These Terms are governed by the laws of the Republic of the Philippines, including Republic Act No. 10173, Republic Act No. 8792, Republic Act No. 10175, and applicable DepEd and Civil Service Commission rules.',
      },
    ],
  },
  privacy: {
    key: 'privacy',
    title: 'Privacy Policy (RA 10173)',
    shortLabel: 'Privacy Policy',
    version: 'Version 1.0.0',
    effectiveDate: 'December 11, 2026',
    subtitle:
      'Plain-English privacy disclosures aligned with the Philippine Data Privacy Act of 2012 (Republic Act No. 10173) and National Privacy Commission (NPC) rules.',
    clauses: [
      {
        heading: '1. Personal Information Controller',
        body: 'The deploying School acts as the Personal Information Controller (PIC) responsible for all learner and staff records processed in AttendSure, overseen by the School Principal and the designated School Data Protection Officer (DPO).',
      },
      {
        heading: '2. Privacy-by-Design: What AttendSure NEVER Collects',
        body: 'AttendSure enforces strict technical privacy guarantees by design:',
        bullets: [
          'Zero Raw Biometrics on the Server: Face Unlock, Fingerprint, or PIN verification runs 100% locally on the teacher’s phone using an Ed25519 private key locked in secure device storage. Zero raw face photos or biometric templates are ever uploaded to the server.',
          'Zero Off-Duty GPS Tracking: Campus GPS checks run strictly while a teacher is clocked in during official duty hours and stop immediately upon Time Out, on weekends, and on school holidays.',
          'Zero Third-Party Ads or Trackers: AttendSure never sells, rents, or shares school data with advertisers or external brokers.',
          'Zero Exposed Learner PII Inside QR Codes: Signed Student QR IDs carry only an opaque HMAC-SHA256 verified token—scanning one outside AttendSure never exposes home addresses, birth dates, or guardian phone numbers.',
        ],
      },
      {
        heading: '3. Exact Personal Information Processed',
        body: 'AttendSure collects only data required for lawful DepEd and CSC school administration:',
        bullets: [
          'School Staff: Account credentials (hashed password), full name, Employee ID, role, department, position, official email/mobile, optional profile portrait, 1-to-1 bound phone ID & public verification key, daily Time In/Out logs, Manual Time Logs, Official Locator Slips (and optional proof up to 2 MB), and duty-hours campus GPS & phone health status (battery, internet, and GPS on/off).',
          'Learners & Statutory DepEd SF1 Metadata (SF1–SF10): 12-digit LRN, full name, sex, birth date, optional school portrait, normalized address, mother tongue/IP/religion/4Ps indicators, DepEd SF1 parent/guardian name, relationship, and contact number (strictly as SF1 metadata with zero parent user accounts), enrollment & subject history, daily/period attendance, and staff-issued Student Exit Passes with optional written excuse/clearance scan (up to 2 MB).',
          'Accountability Logs: Permanent AuditLog entries recording logins, record edits, approvals, phone lock resets, and every document export or print.',
        ],
      },
      {
        heading: '4. Security Safeguards & Privacy-Masked Exports',
        body: 'AttendSure protects all school data using HTTPS encryption, short-lived 30-minute sign-in tokens with immediate cross-device sign-out on security changes, 5-strike login lockouts, 12-hour signed private media links (never publicly browsable), strict file-type and 2 MB upload checks, role-isolated server caches, and formula-safe exports. DepEd Division Data Exports enable Personal ID Masking (coded privacy hashing) by default.',
      },
      {
        heading: '5. Retention & Data Subject Rights Under RA 10173',
        body: 'Academic registers (SF1/SF10), attendance logs (SF2/SF4), and CSC Form No. 48 DTRs follow DepEd, CSC, and National Archives retention rules, while expired refresh tokens are purged daily at 2:30 AM (Manila time). Under Section 16 of RA 10173, school staff (and authorized legal representatives of minor learners via the School Registrar or DPO) hold the right to be informed, access records, request corrections, object to optional processing (such as optional portrait photos), request portability (.pdf/.xls/.csv/.doc/.json), and contact the School DPO or the National Privacy Commission (privacy.gov.ph). In case of a notifiable breach, the School follows the mandatory 72-hour NPC Circular 16-03 notification protocol.',
      },
    ],
  },
  aup: {
    key: 'aup',
    title: 'Acceptable Use Policy',
    shortLabel: 'Acceptable Use',
    version: 'Version 1.0.0',
    effectiveDate: 'December 11, 2026',
    subtitle:
      'Everyday integrity, device care, and document confidentiality rules for all AttendSure school staff users.',
    clauses: [
      {
        heading: '1. Account & Workstation Safety',
        body: 'Never share your login credentials or leave signed-in school computers unlocked. Change your password right away in My Profile if you suspect unauthorized access.',
      },
      {
        heading: '2. Honest Camera QR Scanning & Visual Checks',
        body: 'Use built-in laptop, PC, or phone cameras strictly for official classroom QR scanning and hardcopy excuse/travel proofs. Visually confirm each student matches the portrait shown on screen, and never allow students to scan screenshots of a classmate’s QR ID card.',
      },
      {
        heading: '3. Personal Phone & Campus GPS Honesty',
        body: 'Record Time In and Time Out personally on your own bound smartphone. Never hand your phone to a colleague for proxy punching, and never install mock-GPS or location-spoofing apps (automatically blocked by AttendSure’s GPS Jump Guard). Keep Location Services enabled while on duty and remember to tap Time Out before leaving campus.',
      },
      {
        heading: '4. Two-Person Peer Review & Document Accuracy',
        body: 'Always verify written excuse or clinic clearance slips before issuing Student Exit Passes, verify travel memos before approving Official Locator Slips, file truthful Manual Time Logs for genuine missed punches, and route personal DTRs/requests to another authorized leader for peer approval.',
      },
      {
        heading: '5. Safeguarding Printed & Exported School Files',
        body: 'Never post exported SF1, SF2, SF4, Academic Records, SARDO risk lists, Campus Location History logs, or DTRs on social media or unauthorized group chats. Store printed records securely, shred spoiled copies, delete temporary downloads from shared PCs, and report any lost phone or suspected breach immediately to your Principal, System Admin, and School DPO.',
      },
    ],
  },
};

export const LEGAL_DOC_ORDER: LegalDocKey[] = ['terms', 'privacy', 'aup'];
