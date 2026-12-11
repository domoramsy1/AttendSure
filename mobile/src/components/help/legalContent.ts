// AttendSure Mobile - Legal & Governance Content (Synced with Web & docs/)
// File: D:\AttendSure\mobile\src\components\help\legalContent.ts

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
    shortLabel: 'Terms',
    version: 'Version 1.0.0',
    effectiveDate: 'December 11, 2026',
    subtitle:
      'Institutional agreement governing authorized Philippine school staff use of AttendSure: Geofencing System for Attendance and Loafing Monitoring (Web Portal, Cross-OS Desktop App, and Mobile App).',
    clauses: [
      {
        heading: '1. Pure-Software Educational Purpose',
        body: 'AttendSure is a pure-software school platform built for Philippine public and private schools to record student attendance, verify teacher on-campus duty presence, manage student exit passes and teacher official locator slips, monitor 30-day SARDO early warnings, and generate official DepEd School Forms (SF1, SF2, SF4, SF10-aligned Academic Records) and Civil Service Form No. 48 (DTR). It runs exclusively on existing school computers, built-in webcams, and personal smartphones with zero extra hardware.',
      },
      {
        heading: '2. Authorized School Staff Only (5 Official Role Profiles)',
        body: 'Access is restricted strictly to active school personnel provisioned by the School System Administrator: System Admin, School Principal, Department Head, Classroom Teacher / Adviser, and Non-Teaching Staff.',
        bullets: [
          'There are no parent/guardian user accounts, no parent push notifications, and no student login accounts anywhere in AttendSure.',
          'Parent/guardian names and contact details exist strictly as statutory DepEd SF1 (School Register) learner metadata.',
          'Users must access only classes, learners, and tools authorized for their assigned role.',
        ],
      },
      {
        heading: '3. Account Security & 1-to-1 Phone Binding',
        body: 'Each staff member is responsible for keeping their username, password (at least 8 characters with letters and numbers), and signed-in devices secure.',
        bullets: [
          'Five consecutive wrong passwords trigger a temporary 15-minute account lockout.',
          'Teacher Time In and Time Out require your own 1-to-1 bound smartphone with an active OS screen lock (Face Unlock, Fingerprint, PIN, or Pattern).',
          'Proxy punching ("buddy punching") or sharing phones/accounts is strictly prohibited.',
          'When replacing or resetting your phone, ask your School System Admin or Principal to run Reset Phone Lock.',
        ],
      },
      {
        heading: '4. Official DepEd & CSC Form No. 48 Integrity',
        body: 'The School and its signing officers remain responsible for verifying official forms prior to signing or submission.',
        bullets: [
          'Both Enrolled and Transferred In students stay active across QR scanning, class lists, and DepEd forms.',
          'SF1, SF2, and SF4 exports (.pdf, .xls, .csv, .doc, .json + Print) always export complete, unfiltered official forms with consistent official 3-logo DepEd headers and footers.',
          'CSC Form No. 48 (DTR) preserves its statutory layout, leaves monthly TOTAL blank when any recorded workday is missing Arrival or Departure, and locks official printing/downloads under a DRAFT watermark until approved by another authorized leader.',
          'Two-person peer review blocks non-superuser leaders from self-approving their own DTR, Manual Time Logs, or Locator Slips, or resolving their own campus alerts.',
        ],
      },
      {
        heading: '5. School Data Ownership & Governing Law',
        body: 'The deploying School owns 100% of all School Data and may export anytime in .pdf, .xls, .csv, .doc, or .json. These Terms are governed by the laws of the Republic of the Philippines, including Republic Act No. 10173, Republic Act No. 8792, Republic Act No. 10175, and DepEd/CSC regulations.',
      },
    ],
  },
  privacy: {
    key: 'privacy',
    title: 'Privacy Policy (RA 10173)',
    shortLabel: 'Privacy',
    version: 'Version 1.0.0',
    effectiveDate: 'December 11, 2026',
    subtitle:
      'Plain-English privacy disclosures aligned with the Philippine Data Privacy Act of 2012 (Republic Act No. 10173) and National Privacy Commission (NPC) rules.',
    clauses: [
      {
        heading: '1. Personal Information Controller',
        body: 'The deploying School is the Personal Information Controller (PIC) responsible for learner and staff records processed in AttendSure, overseen by the School Principal and the designated School Data Protection Officer (DPO).',
      },
      {
        heading: '2. Privacy-by-Design: What AttendSure NEVER Collects',
        body: 'AttendSure enforces strict privacy boundaries by design:',
        bullets: [
          'Zero Raw Biometrics on the Server: Face Unlock, Fingerprint, or PIN runs 100% locally on your phone using an Ed25519 private key locked in secure phone storage. Zero raw face photos or biometric templates are ever uploaded to the server.',
          'Zero Off-Duty GPS Tracking: Campus GPS checks run strictly while clocked in during official school duty hours and stop immediately upon Time Out, on weekends, and on school holidays.',
          'Zero Third-Party Ads or Trackers: AttendSure never sells or shares school data with advertisers or brokers.',
          'Zero Exposed Learner PII Inside QR Codes: Signed Student QR IDs carry only an opaque HMAC-SHA256 verified token—never home addresses or guardian phone numbers.',
        ],
      },
      {
        heading: '3. Exact Personal Information Processed',
        body: 'AttendSure stores only minimum records required for DepEd and CSC school duties:',
        bullets: [
          'School Staff: Account details, full name, Employee ID, role, department, position, official email/mobile, optional profile portrait, 1-to-1 bound device ID & public verification key, Time In/Out logs, Manual Time Logs, Official Locator Slips (optional proof up to 2 MB), and duty-hours campus GPS & phone health status (battery, internet, and GPS on/off).',
          'Learners & Statutory DepEd SF1 Metadata (SF1–SF10): 12-digit LRN, full name, sex, birth date, optional portrait photo, normalized address, mother tongue/IP/religion/4Ps indicators, DepEd SF1 parent/guardian name, relationship, and contact (SF1 metadata only; zero parent accounts), enrollment & subject history, attendance logs, and staff-issued Student Exit Passes (optional written excuse/clearance proof up to 2 MB).',
          'Audit Trail: Permanent AuditLog records of logins, edits, approvals, phone resets, and document exports/prints.',
        ],
      },
      {
        heading: '4. Security Safeguards & Data Subject Rights (RA 10173)',
        body: 'Protected by HTTPS encryption, 30-minute sign-in tokens with instant cross-device sign-out on security changes, 12-hour signed private media links, role-isolated caches, formula-safe exports, and privacy-masked DepEd Division Exports (coded privacy hashing). Under Section 16 of RA 10173, school staff (and authorized legal representatives of minor learners via the School Registrar or DPO) hold the rights to be informed, access, correct, object to optional processing, obtain portable exports (.pdf/.xls/.csv/.doc/.json), and contact the School DPO or National Privacy Commission (privacy.gov.ph). Notifiable breaches follow the 72-hour NPC Circular 16-03 protocol.',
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
      'Everyday device care, honest attendance recording, and learner data confidentiality rules for all school staff.',
    clauses: [
      {
        heading: '1. Account & Device Care',
        body: 'Never share your login password or leave signed-in devices unattended. Update your password immediately in Account -> Settings if you suspect unauthorized access.',
      },
      {
        heading: '2. Honest QR Scanning & Visual Verification',
        body: 'Use built-in cameras strictly for classroom QR attendance and verified excuse/travel proofs. Match each student visually with the portrait shown on screen and never accept forwarded screenshots of another student’s QR badge.',
      },
      {
        heading: '3. Personal Phone & Campus GPS Honesty',
        body: 'Complete Time In and Time Out personally on your own bound phone. Never hand your phone to a colleague for proxy punching and never use mock-GPS or spoofing apps (blocked by GPS Jump Guard). Keep Location Services on during duty hours and tap Time Out before leaving school.',
      },
      {
        heading: '4. Two-Person Peer Review & Document Confidentiality',
        body: 'Verify written excuse or clinic clearance slips before issuing Student Exit Passes, verify travel memos before approving Locator Slips, file truthful Manual Time Logs, and never share exported SF1/SF2/SF4, Academic Records, SARDO lists, Location History, or DTRs on social media or unauthorized group chats. Report lost phones or suspected leaks immediately to your Principal, System Admin, and School DPO.',
      },
    ],
  },
};
