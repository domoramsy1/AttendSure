// AttendSure Web - Searchable User Manual Content (Synced with docs/USER_MANUAL.md & Mobile)
// File: D:\AttendSure\web\src\components\help\manualContent.ts

export type ManualRoleKey =
  | 'ALL'
  | 'ADMIN'
  | 'PRINCIPAL'
  | 'DEPT_HEAD'
  | 'TEACHER_TEACHING'
  | 'TEACHER_NON_TEACHING';

export type UserProfileKey = Exclude<ManualRoleKey, 'ALL'>;

export interface ManualRoleOption {
  key: ManualRoleKey;
  label: string;
}

export interface ManualStepItem {
  heading: string;
  detail: string;
}

export interface ManualFaqItem {
  question: string;
  answer: string;
  roles: UserProfileKey[];
}

export interface ManualSection {
  id: string;
  number: number;
  title: string;
  summary: string;
  roles: UserProfileKey[];
  highlights: string[];
  steps: ManualStepItem[];
  tip?: string;
  faqs?: ManualFaqItem[];
}

export const ALL_USER_PROFILES: UserProfileKey[] = [
  'ADMIN',
  'PRINCIPAL',
  'DEPT_HEAD',
  'TEACHER_TEACHING',
  'TEACHER_NON_TEACHING',
];

export const CLASSROOM_USER_PROFILES: UserProfileKey[] = [
  'ADMIN',
  'PRINCIPAL',
  'DEPT_HEAD',
  'TEACHER_TEACHING',
];

export const LEADER_USER_PROFILES: UserProfileKey[] = [
  'ADMIN',
  'PRINCIPAL',
  'DEPT_HEAD',
];

export const MANUAL_ROLE_OPTIONS: ManualRoleOption[] = [
  { key: 'ALL', label: 'All Roles' },
  { key: 'ADMIN', label: 'Admin' },
  { key: 'PRINCIPAL', label: 'Principal' },
  { key: 'DEPT_HEAD', label: 'Dept Head' },
  { key: 'TEACHER_TEACHING', label: 'Teaching Teacher' },
  { key: 'TEACHER_NON_TEACHING', label: 'Non-Teaching Staff' },
];

export const resolveUserProfileKey = (
  role?: string | null,
  canHandleClasses = true
): UserProfileKey => {
  const upper = String(role || '').trim().toUpperCase();
  if (upper === 'ADMIN') return 'ADMIN';
  if (upper === 'PRINCIPAL') return 'PRINCIPAL';
  if (upper === 'DEPT_HEAD') return 'DEPT_HEAD';
  return canHandleClasses ? 'TEACHER_TEACHING' : 'TEACHER_NON_TEACHING';
};

export const getProfileDisplayName = (profile: UserProfileKey): string => {
  switch (profile) {
    case 'ADMIN':
      return 'School System Admin';
    case 'PRINCIPAL':
      return 'School Principal';
    case 'DEPT_HEAD':
      return 'Department Head';
    case 'TEACHER_TEACHING':
      return 'Classroom Teacher / Adviser';
    case 'TEACHER_NON_TEACHING':
      return 'Non-Teaching School Staff';
  }
};

export const USER_MANUAL_SECTIONS: ManualSection[] = [
  {
    id: 'first-time-setup',
    number: 1,
    title: 'First-Time Sign-In, Personal Profile & Phone Setup',
    summary:
      'Sign in safely on Web or Mobile, update your personal information and profile photo, and prepare your personal phone for 1-to-1 campus check-ins.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Only the 5 school staff roles sign in to AttendSure — there is no parent user account or parent login.',
      'Your session refreshes automatically and signs out cleanly on just the device you choose (including Sign Out on first-login setup).',
      'Your phone pairs 1-to-1 with your account on your very first verified Time In.',
    ],
    steps: [
      {
        heading: 'Step 1: Connect via School Wi-Fi or Remote Cloudflare Tunnel (All OSes)',
        detail:
          'Works on Windows, macOS, Linux, Android, and iOS. On the Web or Desktop Sign-In screen, click Server Connection to switch between your school Cloudflare Tunnel https:// link and Local School Wi-Fi (http://192.168.x.x:8000) with live ping testing, or leave it on Automatic. On Mobile, tap the Server Address button to pick Remote (HTTPS) or School Wi-Fi (LAN), or tap Reset Default for automatic failover.',
      },
      {
        heading: 'Step 2: Sign in with your school account',
        detail:
          'Enter your assigned username (or Employee ID) and password from the School System Admin, then click Sign In. Entering 5 wrong passwords in a row triggers a 15-minute safety lockout (your Admin or Principal can unlock it anytime).',
      },
      {
        heading: 'Step 3: Complete or edit your personal details & password',
        detail:
          'On first login — or anytime via My Profile (top-right on Web) or Account -> Settings -> Profile & Alarms (Mobile) — update your First Name, Middle Name, Last Name, Suffix, Email, Mobile Number (09XXXXXXXXX or +63 format), and password (minimum 8 characters with letters and numbers). Changing your password signs out older sessions on all other devices automatically.',
      },
      {
        heading: 'Step 4: Add, change, or remove your profile photo',
        detail:
          'On Web, open My Profile and upload a clear photo (JPG/PNG/WebP, max 2 MB). On Mobile, open Account -> Settings -> Profile & Alarms, tap Take Photo, Gallery (square crop), or Remove Photo, then tap Save Profile Changes. Your portrait updates right away across Dashboard, Account, Settings, and your Digital Teacher ID Pass.',
      },
      {
        heading: 'Step 5: Turn on your phone screen lock & app permissions',
        detail:
          'Before your first mobile Time In, enable Face Unlock, Fingerprint, PIN, or Pattern in your phone Settings, and grant Location permission ("Allow while using" / "Allow all the time") plus Camera permission for scanning student QR IDs.',
      },
    ],
    tip: 'If you replace or reset your phone later, ask your School Admin or Principal to click "Reset Phone Lock" in the Teachers Directory so your new phone can pair smoothly.',
  },
  {
    id: 'teacher-time-in-out',
    number: 2,
    title: 'Teacher Time In & Time Out',
    summary:
      'Record your daily Time In and Time Out inside the AttendSure mobile app using your phone lock and school campus GPS — zero face photos or fingerprints are ever stored on the server.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Uses your own phone lock (Face Unlock, Fingerprint, or PIN) + a private signing key kept inside your phone.',
      'Zero raw face photos or biometric scans are ever uploaded or saved on the school server.',
      'Confirms you are standing inside the approved school campus GPS boundary (or holds a leader-approved Locator Slip).',
    ],
    steps: [
      {
        heading: 'Open Scanner / Time In-Out on Mobile',
        detail:
          'When you arrive on school grounds, open the AttendSure mobile app and tap Scanner (or Time In/Out for non-teaching staff) on the bottom 5-tab dock.',
      },
      {
        heading: 'Confirm GPS shows Inside Campus',
        detail:
          'Wait a few seconds for your GPS pin to lock inside the green school boundary ring. Step near a window or open hallway if indoor walls weaken GPS accuracy.',
      },
      {
        heading: 'Tap Time In and unlock with your phone',
        detail:
          'Tap the green Time In button and confirm your identity with your phone Face Unlock, Fingerprint, or PIN. Your phone signs the one-time check-in challenge with its private key and sends only the verified proof to the server.',
      },
      {
        heading: 'Tap Time Out before leaving school',
        detail:
          'At the end of your duty hours, open the same screen inside campus, tap Time Out, and unlock your phone once more. Background campus GPS pings stop right away after Time Out.',
      },
    ],
    tip: 'Only your bound personal phone can record your Time In and Time Out. Signing in on someone else’s phone will not pass the 1-to-1 phone check.',
  },
  {
    id: 'student-attendance-qr',
    number: 3,
    title: 'Taking Student Attendance (Camera QR & Offline Sync)',
    summary:
      'Scan signed student QR IDs with your built-in laptop webcam, PC webcam, or mobile phone camera — even when school internet drops.',
    roles: CLASSROOM_USER_PROFILES,
    highlights: [
      'Pure software: uses only the built-in camera on your laptop, PC webcam, or mobile phone.',
      'Every student QR ID carries a tamper-proof school signature tied to their 12-digit DepEd LRN.',
      'If Wi-Fi or mobile data disconnects, scans save safely on your device and auto-sync once back online.',
    ],
    steps: [
      {
        heading: 'Pick your active class period',
        detail:
          'Open QR Scanner on Web or Scanner -> Student QR on Mobile, then select the subject and section class list you are teaching right now.',
      },
      {
        heading: 'Point the camera at each student QR ID',
        detail:
          'Hold the printed or screen QR ID inside the camera box. AttendSure automatically records Present or Late using Manila time and plays a clear chime.',
      },
      {
        heading: 'Keep scanning even without internet',
        detail:
          'If the connection drops mid-class, keep scanning as usual. Each scan is stamped with its exact time and queued locally until signal returns, then uploaded automatically.',
      },
      {
        heading: 'Mark remaining unscanned students absent (Web & Mobile)',
        detail:
          'After checking the room, use "Mark Unscanned Absent" in Web My Classes or in Mobile Class List & Matrix — where you can switch sections, toggle Today / Previous Day, and pick a class period. Students with an active Exit Pass are marked Excused automatically.',
      },
    ],
    tip: 'If a student forgot their QR ID card, click "Manual Class List" in Web QR Scanner (or open My Classes) to mark them Present, Late, or Excused manually.',
  },
  {
    id: 'class-lists-directories-setup',
    number: 4,
    title: 'Class Lists, Directories, Schedules & Settings',
    summary:
      'Manage student enrollments, teacher records, academic schedules, school letterhead logos, and interface tools across Web and Mobile.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Both Enrolled and Transferred-In students stay active across every class list, QR scan, exit pass, and DepEd form.',
      'Web header tools include Notifications Bell Inbox (7 role-scoped categories), Offline Sync Status, My ID Pass, Theme Mode (Light/Dark/High-Contrast), Schedule Alarms, User Manual & Legal Policies, Guided Tour, and My Profile.',
      'Mobile uses a 5-tab bottom dock (Overview, Scanner / Time In/Out, Geofence, Passes, Account) with full directories and setup tools inside Account.',
    ],
    steps: [
      {
        heading: 'Review your assigned class lists & cutting flags',
        detail:
          'Teaching teachers open My Classes and Advisory (Web) or Account -> Class List & Matrix (Mobile) to check enrolled students, switch sections, compare Today vs Previous Day, export class lists, and spot cutting flags.',
      },
      {
        heading: 'Manage Students & Teachers Directories',
        detail:
          'Authorized staff open Students (4-tab DepEd SF1 form on Web / 3-tab on Mobile with portrait photo upload, live 12-digit LRN check, and Student QR ID pass) and Teachers (portrait photo, department, teaching toggle, and Reset Phone Lock).',
      },
      {
        heading: 'Inspect Academic Records, Student Attendance & My Attendance Histories',
        detail:
          'Open Academic Records (Class Load Slips & multi-year SF10 history), Student Attendance (summary totals & daily timelines), and My Attendance (personal lifetime attendance log) with Print and unified 5-format downloads (.pdf, .xls, .csv, .doc, .json).',
      },
      {
        heading: 'Keep schedules, rooms, and holidays updated (School Leaders)',
        detail:
          'Admins and authorized leaders manage school years, grade levels, sections, subjects, rooms, holidays, and class periods under Academic Setup (Web) or Account -> Academic Setup & Schedules and School Calendar (Mobile).',
      },
      {
        heading: 'Configure School Profile, 3 Logos, Maintenance & Audit Logs',
        detail:
          'Admins open System Settings (Web) or Account -> Settings (Mobile) to update school details, assign the School Principal, upload or remove all 3 official letterhead logos, run maintenance checks, unlock locked accounts, and review Audit Logs.',
      },
    ],
    tip: 'Save buttons wait until live duplicate checks (LRN, Username, Employee ID, Email, Mobile Number) finish verifying so duplicate records cannot slip through.',
  },
  {
    id: 'student-excuse-exit-passes',
    number: 5,
    title: 'Student Excuse & Exit Pass Process + Teacher Locator Slips',
    summary:
      'Issue Student Exit Passes with optional written excuse or clinic clearance proof and manage school-leader approval of Teacher Official Locator Slips with photo or PDF proof.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Strictly internal school staff workflow: there are no parent/guardian user accounts or parent notifications—class advisers and school leaders issue Student Exit Passes directly.',
      'Attach supporting proof via Camera Photo, Gallery Image, or PDF / Document Picker (up to 2 MB), replace or remove proof when editing, and view PDFs cleanly.',
      'Teacher Locator Slips submitted by non-leaders start as Pending Approval and require school leader approval before taking effect.',
    ],
    steps: [
      {
        heading: 'Student Excuse & Exit Pass Process (Staff-Issued Clearance)',
        detail:
          'When a student is excused from class or cleared for early dismissal (such as medical/clinic clearance or a verified written excuse letter), the student’s class adviser (for students in their advised section) or a school leader (Admin, Principal, or Department Head) opens Exit & Travel Passes (Web) or Passes (Mobile), optionally attaches a photo, gallery image, or PDF scan under "Written Excuse / Clearance Proof (Photo or PDF)", and issues the Student Exit Pass.',
      },
      {
        heading: 'Submit a Teacher Official Locator Slip',
        detail:
          'Any teacher leaving campus during duty hours for official DepEd business creates an Official Locator Slip with destination, reason, duration, and optional travel order proof (Camera, Gallery, or PDF/File). Requests by non-leaders start with a Pending Approval badge.',
      },
      {
        heading: 'Approve a Teacher Locator Slip (School Leaders)',
        detail:
          'An Admin, Principal, or Department Head filters by Pending Approval, reviews the slip and any attached proof photo or PDF, and clicks Approve. Once approved, the slip becomes Active (Authorized Off-Campus) and locked against edits or deletion by non-leaders.',
      },
      {
        heading: 'Inspect proof documents & mark Returned',
        detail:
          'Open any pass to preview attached photos or tap Open / View on attached PDF documents, replace or remove proof when editing, and click Mark Returned as soon as the student or teacher comes back to campus.',
      },
    ],
    tip: 'Remember to mark passes as Returned when the student or teacher comes back on campus so overdue pass alerts stay accurate.',
  },
  {
    id: 'campus-alerts-roll-call',
    number: 6,
    title: 'Monitoring Campus Alerts, Phone Health & Emergency Roll-Call',
    summary:
      'Watch live teacher campus presence, phone health status, outside-campus alerts, Signal Lost warnings, and run one-tap emergency evacuation roll-calls.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Shows live teacher phone health: battery level, charging state, network type, GPS on/off, and Battery Saver mode.',
      'Displays a Signal Lost warning badge (SIGNAL_LOST) when a timed-in teacher goes offline with an open lost-signal alert.',
      'Emergency Campus Roll-Call gives school heads an instant headcount during drills or emergencies.',
    ],
    steps: [
      {
        heading: 'Check the live Geofence & Loafing board',
        detail:
          'Open Geofence & Loafing (Web) or Account -> Campus Geofence Status (Mobile) to see every on-duty teacher’s distance from campus center along with their latest battery, network, GPS, and Signal Lost badges.',
      },
      {
        heading: 'Understand "Teacher Phone Signal Lost" alerts',
        detail:
          'If an on-duty teacher’s phone stops sending campus heartbeats for too long (for example, battery drained, GPS turned off, or app closed), AttendSure raises a "Teacher Phone Signal Lost" alert and displays the Signal Lost status badge so leaders can check in.',
      },
      {
        heading: 'Run Campus Audits & resolve alerts with review notes',
        detail:
          'Leaders on both Web and Mobile can tap Run Campus Audit to check for student cutting, expired passes, and lost phone signals; filter by Open, Resolved, or All; enter optional review remarks; and tap Excuse or Confirm.',
      },
      {
        heading: 'Export filtered Location History in 5 formats',
        detail:
          'Switch to Location History inside Geofence & Loafing, filter by teacher, date, search, or Inside/Outside status, and click Print or Export (.pdf, .xls, .csv, .doc, .json) with official DepEd 3-logo branding.',
      },
      {
        heading: 'Use Emergency Roll-Call during drills',
        detail:
          'Under SARDO & Safety, tap Emergency Roll-Call to verify every student and teacher currently on campus in real time.',
      },
    ],
    tip: 'Keeping GPS enabled and disabling strict battery killing for AttendSure prevents accidental "Teacher Phone Signal Lost" alerts during duty hours.',
  },
  {
    id: 'official-reports',
    number: 7,
    title: 'Printing Official Reports (SF1, SF2, SF4, Form 48, SARDO)',
    summary:
      'Generate ready-to-sign DepEd school forms, Civil Service Form 48 Daily Time Records, printable school packs, and SARDO early-warning reports directly from live attendance records.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'DepEd SF1 (19-column School Register), SF2 (Daily Attendance + 10-row summary), and SF4 (39-column Monthly Movement for school leaders) with consistent official 3-logo DepEd headers/footers and unfiltered full-form exports.',
      'Pure statutory CSC Form No. 48 (DTR) enforces the strict no-total rule on incomplete days, carries a DRAFT watermark lock until peer leader approval, and provides off-sheet Manual Time Logs.',
      'All reports support strictly 5 unified download formats (.pdf, .xls, .csv, .doc, .json) plus fast Print backed by smart caching.',
    ],
    steps: [
      {
        heading: 'Open DepEd Reports (SF1, SF2, SF4)',
        detail:
          'Teaching teachers and advisers open DepEd Reports (Web) or Account -> DepEd Forms (Mobile) to pick their section and month, inspect live attendance totals, adjust paper margins, and print or export to .pdf, .xls, .csv, .doc, or .json.',
      },
      {
        heading: 'Review SF4 school-wide movement (Leaders only)',
        detail:
          'Admins, Principals, and Department Heads can switch to SF4 for school-wide monthly movement, and open SARDO & Safety for privacy-masked DepEd Division Data Exports.',
      },
      {
        heading: 'File Manual Time Logs, Certify, Approve & Print CSC Form No. 48 (DTR)',
        detail:
          'Open My DTR (Web) or Account -> Daily Time Record (Mobile). File a Manual Time Log for any missing Arrival/Departure punch so monthly totals complete cleanly, tap Certify & Submit, and wait for a peer Department Head, Principal, or Admin to click Approve DTR — unlocking clean statutory printing and downloads.',
      },
      {
        heading: 'Check SARDO Early-Warning, Print Packs & Bulk 1080p+ PVC ID Cards',
        detail:
          'Open SARDO & Safety to review learners with repeated absences or tardiness, and use Bulk Student IDs (1080p) in Students/My Classes or Bulk Employee IDs (1080p) in Teachers to download single or bulk DepEd Region X Student IDs and DepEd Order No. 31 Employee IDs in .png, .jpeg, .jpg, .webp, 300-DPI .bmp (ZIP), 1080p .pdf, or Front + Back / Separate PVC Duplex print.',
      },
    ],
    tip: 'All times across SF2 and Form 48 follow Asia/Manila 12-hour AM/PM formatting automatically.',
  },
  {
    id: 'quick-fixes-faq',
    number: 8,
    title: 'Quick Fixes & Common Questions',
    summary:
      'Fast, everyday answers to the most common excuse letter, locator slip approval, profile photo, GPS, phone lock, offline sync, and sign-in questions.',
    roles: ALL_USER_PROFILES,
    highlights: [
      'Step-by-step fixes you can do in under a minute without waiting for tech support.',
      'Covers Student Exit Passes, Pending Approval locator slips, mobile profile photos, GPS drift, replacement phones, and offline sync.',
    ],
    steps: [
      {
        heading: 'Check the common fixes below first',
        detail:
          'Tap any question card below to expand the quick fix. If a setting requires a school leader (like resetting a bound phone or approving a locator slip), contact your Principal, Department Head, or System Admin.',
      },
    ],
    faqs: [
      {
        question: 'How do I connect to AttendSure from outside school or switch between School Wi-Fi and Remote Access?',
        answer:
          'From outside school, open your school’s secure Cloudflare Tunnel https:// link in your browser (or paste it into the Mobile App under the Server Address button). On Mobile, tap Remote (HTTPS) or School Wi-Fi (LAN) to switch manually, or tap Reset Default so the app automatically picks whichever connects fastest.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'Why did my laptop browser block my webcam when opening QR Scanner?',
        answer:
          'Web browsers allow webcam access only on https:// addresses (such as Cloudflare Tunnel), http://localhost, or inside the AttendSure Desktop App (Windows, macOS, and Linux). Open the https:// Cloudflare link or Desktop App, click the camera/lock icon beside the address bar, choose Allow Camera, and reload.',
        roles: CLASSROOM_USER_PROFILES,
      },
      {
        question: 'Do parents or guardians have accounts or receive alerts in AttendSure?',
        answer:
          'No. AttendSure is strictly an internal 5-role school staff system—there are no parent/guardian user accounts, no parent app, and no parent push notifications. Parent/guardian names and contact numbers exist solely as required DepEd SF1 (School Register) student demographic data. Student Exit Passes and Excused statuses are issued directly by the student’s class adviser or a school leader under Exit & Travel Passes.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'Why does my Teacher Official Locator Slip say "Pending Approval" instead of "Active"?',
        answer:
          'Locator slips submitted by non-leader teachers require approval from an Admin, Principal, or Department Head before taking effect. While Pending Approval, you can still edit or delete the slip, and it does not override campus geofence checks. Once approved, it becomes Active (Authorized Off-Campus).',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'Why is the TOTAL row blank on my DTR, or why is Print locked with a DRAFT watermark?',
        answer:
          'Two official Civil Service Form No. 48 integrity rules apply: (1) monthly undertime TOTAL stays blank whenever any recorded workday is missing Arrival or Departure — file a Manual Time Log below the sheet for leader approval; and (2) official printing and downloads unlock right after a peer Department Head, Principal, or Admin clicks Approve DTR.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'How do I update my profile photo or personal details on the mobile app?',
        answer:
          'Tap Account -> Settings -> Profile & Alarms. Choose Take Photo, Gallery, or Remove Photo for your profile portrait, update your name, email, mobile number, or password below, and tap Save Profile Changes. Your updates immediately sync across Account, Dashboard, Settings, and your Digital Teacher ID Pass.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'My GPS shows weak signal or slightly outside campus while I am inside a concrete classroom.',
        answer:
          'Thick roofs and metal ceilings can bounce GPS signals. Turn on Wi-Fi (even if not connected) and High Accuracy Location in phone settings, step near a window or open corridor for 10 seconds, then tap Refresh GPS before tapping Time In.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'The app says my phone has no screen lock set up when I try to Time In.',
        answer:
          'Teacher Time In requires an active on-device lock for security. Open your phone Settings -> Security / Lock Screen and turn on Fingerprint, Face Unlock, PIN, or Pattern. Return to AttendSure and try again — zero face photos or fingerprints ever leave your phone.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'I bought a new phone or factory-reset my old phone, and Time In says my account is linked to another device.',
        answer:
          'AttendSure protects your DTR with 1-to-1 phone binding. Ask your School Admin or Principal to open Teachers Directory, find your name, and click "Reset Phone Lock". Your very next verified Time In will automatically pair your new phone.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'School Wi-Fi went down while I was scanning student QR IDs. Did I lose those scans?',
        answer:
          'No! Offline scans and offline GPS duty pings are saved safely inside your device’s local queue with their original timestamps. As soon as your connection returns, AttendSure uploads them automatically and shows the synced count.',
        roles: CLASSROOM_USER_PROFILES,
      },
      {
        question: 'Why did a "Teacher Phone Signal Lost" alert appear for someone who is still inside campus?',
        answer:
          'That alert appears when an on-duty phone stops sending periodic heartbeats. Common causes are low battery power-saving mode, GPS turned off, or force-closing the app. Open AttendSure once to send a fresh heartbeat and check the battery/GPS badges.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'My session expired after being away for a long time. Will signing out sign me out on my other device?',
        answer:
          'AttendSure automatically refreshes your session in the background while active. If a refresh token eventually expires or you tap Sign Out, only that single device is signed out — your other signed-in computer or phone stays unaffected.',
        roles: ALL_USER_PROFILES,
      },
      {
        question: 'A newly transferred-in student does not appear on my printed SF2 yet.',
        answer:
          'Confirm the student’s status is set to "Enrolled" or "Transferred In" and that they are linked to your active section in Students Directory. Both statuses are automatically included in QR scanning, class lists, and DepEd reports.',
        roles: CLASSROOM_USER_PROFILES,
      },
    ],
  },
];
