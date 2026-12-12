# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Mobile Developer & Architecture Guide

This folder contains the **AttendSure Mobile** companion app for **AttendSure: Geofencing System for Attendance and Loafing Monitoring** (serving System Admin, School Principal, Department Head, Teaching Teachers / Advisers, and Non-Teaching School Staff).

It is built with **Expo SDK 58**, **React Native 0.88**, **React 19.3**, **TypeScript**, and **React Navigation (`@react-navigation/native` + `@react-navigation/native-stack`)**.

> **Important:** This app does **not** use Expo Router (`src/app/`). All navigation lives in `App.tsx`, `src/navigation/AppNavigator.tsx`, and `src/navigation/MainTabNavigator.tsx`.

---

## 1. Commands

Run commands inside `mobile/`:

```bash
npm install                   # Install dependencies
npx expo install <package>    # Add or update Expo-compatible native packages
npx expo start                # Start Expo dev server
npx expo start --android      # Launch on Android device / emulator
npx expo start --ios          # Launch on iOS simulator
npx tsc --noEmit              # Run TypeScript type checks
npx eas build --platform android --profile production # Production APK targeting https://attendsure.app/api/v1
```

Always check `package.json` for exact package versions before adding or updating native modules, and run `npx tsc --noEmit` plus `python ../scripts/audit_codebase.py` before finishing changes.

---

## 2. Navigation Architecture

### Root Stack (`App.tsx` -> `src/navigation/AppNavigator.tsx`)
- `App.tsx` wraps the app in `SafeAreaProvider` -> `ThemeProvider` -> `AuthProvider` -> `NavigationContainer` with a branded `SplashScreen` overlay.
- `AppNavigator.tsx` wraps authenticated screens inside `OfflineSyncProvider` and a single `TeacherDutyLocationProvider` (preventing duplicate foreground GPS watchers) and uses `createNativeStackNavigator<RootStackParamList>()`:
  - Signed out: `Login` (`LoginScreen`)
  - Signed in: `Main` (`MainTabNavigator`)

### 5-Tab Bottom Navigation Dock (`src/navigation/MainTabNavigator.tsx`)
`MainTabNavigator.tsx` renders a floating 5-tab dock adapted to the signed-in staff member's permissions (`canScanStudentQr(user)` and `canViewTab(user, tab)`), plus the **Notifications Bell Inbox** (`NotificationsSheetModal`), auto-launching `OnboardingGuideModal` (once on first sign-in, replayable anytime via `attendsure:open-onboarding-tour`), and `ScheduleAlarmModal`:

1. **`Overview`** (`home` -> `DashboardScreen`): Daily attendance summary, live teacher duty status from `TeacherDutyLocationContext`, and quick shortcuts.
2. **`Scanner`** / **`Time In/Out`** (`scanner` -> `ScannerScreen`):
   - Composed from focused sub-components under `src/components/scanner/`: `StudentQrScannerMode.tsx` (back-camera `expo-camera` student QR scanning with offline local queue auto-sync) and `TeacherCheckInMode.tsx` (on-device phone lock + Ed25519 challenge-response signing + campus GPS Time In / Time Out).
   - Non-teaching staff (`can_handle_classes=False`) see Teacher Time In/Out only (student QR mode is hidden).
3. **`Geofence`** (`geofence` -> `GeofenceStatusScreen`): Live campus GPS boundary distance, phone health indicators (battery percentage, charging status, network type, GPS on/off, battery saver), outside-campus alerts, **`TEACHER_SIGNAL_LOST` ("Teacher Phone Signal Lost")** alert filters, and filtered 5-format **Location History** export.
4. **`Passes`** (`gate_pass` -> `GatePassScreen`): Student Exit Passes (hidden for non-teaching staff) and Teacher Official Locator Slips with photo/PDF proof and 5-format exports.
5. **`Account`** (`menu` -> `MenuScreen`): Account menu and sub-screens rendered inside `MainTabNavigator`:
   - `class_list` -> `AdvisoryMatrixScreen` (hidden for non-teaching staff)
   - `students` -> `StudentsScreen` (hidden for non-teaching staff)
   - `student_attendance` -> `StudentAttendanceHistoryScreen` (hidden for non-teaching staff)
   - `my_attendance` -> `MyAttendanceHistoryScreen` (all 5 staff profiles)
   - `teachers` -> `TeachersScreen` (school leaders only)
   - `schedules` -> `SchedulesScreen` (school leaders only)
   - `users` -> `UsersScreen` (`ADMIN` only)
   - `sardo_safety` -> `SardoSafetyScreen` (hidden for non-teaching staff; includes Operations Summary, 30/60/90-day Division Export & Emergency Roll-Call)
   - `reports` -> `ReportsScreen` (DepEd SF1, SF2, SF4 + all 5 Official Print Packs; SF4 restricted to school leaders)
   - `calendar` -> `CalendarScreen` (school holidays, suspensions, and schedules)
   - `dtr` -> `DTRReportView` (CSC Form 48 Daily Time Record + off-sheet `ManualTimeLogModal`, monthly submission, and leader switcher)
   - `help` -> `UserManualScreen` (searchable everyday-English 8-section User Manual with role filters, expandable FAQs, Legal Policies, 5-format downloads, and Guided Tour launcher)
   - `settings` -> `SettingsScreen` (profile, portrait photo, password, 3 logos, maintenance, audit logs, alarms, theme mode, and help shortcuts)

---

## 3. Role-Based Access Control (`src/utils/permissions.ts`)

`mobile/src/utils/permissions.ts` mirrors `web/src/utils/permissions.ts` and `backend/common/permissions.py` across all **5 staff profiles**:
- `ADMIN`
- `PRINCIPAL`
- `DEPT_HEAD`
- `TEACHER` with `can_handle_classes=true` (teaching teacher / homeroom adviser)
- `TEACHER` with `can_handle_classes=false` (non-teaching school staff)

Never hardcode inline role string checks inside screens; always call the exported helpers (`canScanStudentQr`, `canIssueStudentExitPass`, `canApproveOrCancelLocatorSlip`, `canViewClassList`, `canViewReports`, `canViewSf4`, `canEditGeofence`, `canResolveLoafing`, `canResetBoundDevice`, `canViewTab`). Gate 3 of `scripts/audit_codebase.py` validates this file automatically.

---

## 4. Centralized Theme Tokens & UI Rules

- **Single Source of Truth:** `mobile/src/theme/tokens.ts` defines `PALETTES` (`light`, `dark`, `high-contrast`), `FONTS`, `SPACING`, `RADIUS`, `QR_COLORS`, and `SCANNER_OVERLAY_COLORS`.
- **Re-Export & Shared Styles:** `mobile/src/constants/theme.ts` re-exports all tokens from `../theme/tokens` and provides `createUiStyles(palette)`, `isSafeUrl()`, `cleanText()`, and `getFriendlyErrorMessage()`.
- **Strict Audit Gate 5 Rule:** **Never write hardcoded hex colors (`#xxxxxx`) inside `mobile/src/screens/*.tsx`.** Always read colors from `useThemeMode().palette` or exported tokens from `../constants/theme`.
- **Plain-English Vocabulary Rule:** Always use **teacher** (or **adviser**) and **class list** in UI copy, comments, and identifiers. Never introduce banned vocabulary or foreign acronyms.

---

## 5. Built-In Camera, On-Device Verification & Campus GPS Services

| Service / Context File | What It Does |
|---|---|
| `src/services/biometricService.ts` | Uses `expo-local-authentication` (`getEnrolledLevelAsync`, `authenticateAsync` with `disableDeviceFallback: false`) so teachers verify identity via phone **Face Unlock, Fingerprint, or PIN/Pattern**. Generates and stores a per-user **Ed25519 asymmetric key pair** (`@noble/curves/ed25519.js` + `@noble/hashes/sha2.js`) inside `expo-secure-store`, sends only the public key & key ID during device enrollment, and signs every Time In / Time Out challenge payload (`userId:deviceId:timestampMs:action:nonce`) locally. Zero raw face photos or private keys ever leave the phone. |
| `src/services/deviceService.ts` | Creates and caches a 1-to-1 hardware-backed phone UUID (`attendsure_hardware_device_uuid`) in `expo-secure-store` (with Android ID / iOS Vendor ID or random cryptographic fallback) sent on teacher check-ins and GPS pings to prevent proxy clock-ins. |
| `src/context/TeacherDutyLocationContext.tsx` | Mounted once inside `AppNavigator.tsx` to manage the single foreground GPS watcher and heartbeat loop while a teacher is on duty, eliminating overlapping 45-second intervals across `DashboardScreen`, `GeofenceStatusScreen`, and `MainTabNavigator`, with clean stop on Time Out or sign-out. |
| `src/services/telemetryService.ts` | Collects live GPS coordinates + phone health telemetry (`battery_percent`, `is_charging`, `is_low_power_mode`, `network_type`, `is_gps_enabled`, `app_state`, `ping_source`) and sends pings (`POST /api/v1/campus/ping/`). Rejects mocked GPS (`loc.mocked`), invalid coordinates, and weak GPS accuracy (> 250 m), and queues failed pings into the unified offline GPS queue without stripping fields. |
| `src/services/backgroundLocation.ts` | Registers **`ATTENDSURE_TEACHER_DUTY_GPS_TASK`** (`Location.startLocationUpdatesAsync`, battery-saving 2.5-minute / 150s `Balanced` accuracy interval, `distanceInterval: 0`, plain-English foreground notification *"AttendSure — Campus location check is active while on duty"*) AND **`ATTENDSURE_TEACHER_DUTY_GEOFENCE_TASK`** (`Location.startGeofencingAsync` native OS boundary enter/exit wakeup) via `expo-task-manager`. Captures `client_ping_uuid`, `Asia/Manila` ISO timestamps, local `zone_status`, and `app_state: 'CLOSED'` headless state, immediately saving to SQLite when offline without touching auth tokens. Paired with `BackgroundTrackingSetupCard.tsx` guiding **"Allow all the time"** location + Android **"Unrestricted"** battery setup. |
| `src/services/offlineDb.ts` & `src/services/offlineQueue.ts` | WAL-enabled `expo-sqlite` (`attendsure_offline_v1.db` with Web AsyncStorage fallback and automatic migration from legacy AsyncStorage keys) storing up to **2,000** offline GPS pings (`client_ping_uuid`, batch-synced chronologically via `POST /api/v1/campus/pings/offline-sync/`), student QR scans (`client_scan_uuid`, synced via `POST /api/v1/attendance/offline-sync/`), and queued offline actions. Offline cached class lists strictly hold only the logged-in teacher's assigned classes (`mine_only=1`) and clear cleanly on Logout. |
| `src/context/AuthContext.tsx`, `src/context/OfflineSyncContext.tsx` & `src/api/client.ts` | Standardized on **JWT access + 30-day rotating/blacklisted refresh tokens** stored in `expo-secure-store` with in-memory token mirror, `@react-native-community/netinfo` connectivity-gated single-flight refresh mutex, and securely backed-up cached user profile. Temporary Wi-Fi/mobile-data drops, timeouts, `403`, or `5xx` errors NEVER clear tokens or sign the user out — logout occurs strictly on explicit Sign Out or a confirmed Django JSON HTTP `401` from `/api/v1/accounts/token/refresh/`. |
| `modules/attendsure-downloads/` & `src/utils/mobileExport.ts` | Local autolinked Expo native module (`AttendSureDownloadsModule`) saving real binary files (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`, `.png`/`.jpg`) directly to Android public `Downloads` (`MediaStore.Downloads`, API 29–35+, zero Share Sheet popup) and iOS 16.4+ Files `Documents/Downloads/` (`UIFileSharingEnabled`, `.runOnQueue(.main)` deadlock-free UI dispatch), showing a saved-file dialog with optional Open File and explicit Share buttons. |
| `src/services/configService.ts` & `plugins/withLocalNetworkSecurity.js` | Production builds (`!__DEV__`) strictly connect via HTTPS to build-time `EXPO_PUBLIC_API_BASE_URL` (`https://attendsure.app/api/v1`) with `android:usesCleartextTraffic="false"` and zero exposed server switcher UI on Login or Settings screens. Local development (`__DEV__`) preserves automatic LAN / Metro discovery (`EXPO_PUBLIC_LOCAL_API_URL`). |
| `src/services/soundService.ts` | Plays clear vibration/audio feedback cues on successful, duplicate, or invalid student QR camera scans and foreground schedule alarms. |

---

## 6. Key Project Structure

```text
mobile/
├── App.tsx                          # Providers + NavigationContainer + SplashScreen
├── app.json                         # Expo SDK 58 config, camera/location/biometric permissions & plugins
├── package.json                     # Dependencies (@noble/curves, expo-*, react-native-svg, etc.)
└── src/
    ├── api/                         # client.ts (JWT Bearer + silent refresh), endpoints.ts (all /api/v1/)
    ├── branding/                    # AttendSureLogo, AttendSureBadge, BrandLogos
    ├── components/
    │   ├── common/                  # AttendSureLogo, MobileExportBar, NotificationsSheetModal, ChipRow, ImageUploadField, ScheduleAlarmModal, etc.
    │   ├── help/                    # manualContent, legalContent, onboardingSteps, OnboardingIllustrations, OnboardingGuideModal
    │   ├── reports/                 # DTRReportView, ManualTimeLogModal, ReportPageSetupModal, ReportPackScopeFilter, ReportScheduleClassListPreview
    │   ├── scanner/                 # StudentQrScannerMode, TeacherCheckInMode
    │   └── settings/                # AuditLogsSection, MaintenanceSection, SchoolSetupSection
    ├── constants/theme.ts           # Re-exports theme/tokens.ts + shared UI styles & error formatters
    ├── context/                     # AuthContext, OfflineSyncContext, ThemeContext, TeacherDutyLocationContext
    ├── navigation/                  # AppNavigator (native-stack + GPS provider), MainTabNavigator (5-tab dock)
    ├── screens/                     # Dashboard, Scanner, GeofenceStatus, GatePass, Menu, AdvisoryMatrix, Calendar, Reports, Students, StudentAttendanceHistory, MyAttendanceHistory, Teachers, Schedules, Users, SardoSafety, Settings, UserManual, Login
    ├── services/                    # biometricService, deviceService, telemetryService, backgroundLocation, gpsJumpFilter, offlineQueue, authService, configService, soundService, scheduleAlarmService, teacherService
    ├── theme/tokens.ts              # Centralized color palettes (light, dark, high-contrast) & typography
    ├── types/                       # TypeScript interfaces (including notifications.ts)
    └── utils/                       # permissions.ts, mobileExport.ts, alertLabels.ts, formatters.ts, helpers.ts
```

---

## 7. Security & Native Build Rules

- Configure permissions and native plugins (`expo-local-authentication`, `expo-location`, `expo-splash-screen`) in `app.json`; do not hand-edit generated `ios/` or `android/` folders if Continuous Native Generation is used.
- Keep `isSafeUrl()` checks on all remote media URLs (`photo_url`, school logos) before rendering images.
- Never log auth tokens, `expo-secure-store` Ed25519 private keys, or raw student personal details to console output.
- Always enforce offline queue endpoint validation (`isAllowedRelativeEndpoint`) and discard mocked GPS coordinates locally before queuing or transmitting.
