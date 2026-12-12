# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Web Portal & Cross-OS Desktop App

The **AttendSure Web Portal & Desktop App** is the pure-software browser and cross-platform Electron desktop application (**Windows, macOS & Linux**) for **AttendSure: Geofencing System for Attendance and Loafing Monitoring**, serving school administrators, principals, department heads, teachers, and homeroom advisers. Built with **React 19.3**, **TypeScript 6.0**, **Vite 8.3**, and **Electron 45.5**, it runs on existing school laptops and desktop computers with built-in webcams over **Local School Network (LAN)** or **Cloudflare Tunnel (HTTPS)** — no extra scanner devices required.

---

## Quick Setup

Make sure the Django backend API is running first (default `http://127.0.0.1:8000`), then start the web portal or Windows desktop app from the `web/` directory:

```bash
cd web
npm install
npm run dev
```

Open `http://macasandig.attendsure.com.ph/` or `http://localhost:5173/` in your browser (or run `wa.bat 3000` to also open any custom port).

### Available Scripts

| Command | Description |
|---|---|
| `npm run dev` | Starts the Vite development server on port `80` + companion port `5173` on Windows (`http://macasandig.attendsure.com.ph/` and `http://localhost:5173/`), or port `5173` on macOS/Linux (non-privileged), with `/api` and `/media` proxying to `http://127.0.0.1:8000`. |
| `npm run build` | Runs TypeScript build checks (`tsc -b`) and bundles the production app into `web/dist/`. |
| `npm run preview` | Serves the production build locally for final verification. |
| `npx tsc --noEmit` | Runs strict TypeScript typechecking without writing output files. |
| `npm run lint` | Runs ESLint across the web source tree. |
| `npm run desktop:dev` | Launches the Vite dev server and Electron desktop app together on Windows, macOS, or Linux (`electron/dev-runner.cjs`). |
| `npm run desktop:preview` | Builds `web/dist/` and previews the packaged Electron desktop window (`app://attendsure` protocol). |
| `npm run desktop:build:current` | Builds the native Electron desktop installer for your current OS (`Windows`, `macOS`, or `Linux`). |
| `npm run desktop:build:win` | Builds the Windows NSIS installer (`x64` & `arm64`) and Portable `.exe` into `web/release/`. |
| `npm run desktop:build:mac` | Builds the macOS Apple Silicon (`arm64`) & Intel (`x64`) `.dmg` and `.zip` into `web/release/`. |
| `npm run desktop:build:linux` | Builds the Linux (`x64` & `arm64`) `.AppImage` and `.deb` packages into `web/release/`. |

---

## Environment Variables

Create a `web/.env.local` file when connecting to a custom API server:

```env
# Optional: override the backend API origin (without trailing /api/v1)
# VITE_API_URL takes priority; VITE_API_BASE_URL is also supported as a fallback.
VITE_API_URL=http://127.0.0.1:8000

# Optional: request timeout in milliseconds (default: 10000)
VITE_API_TIMEOUT_MS=10000
```

When `VITE_API_URL` / `VITE_API_BASE_URL` is omitted (`resolveBaseUrl()` in `src/api/client.ts`):
- Standard HTTP/HTTPS ports (`80` / `443`) — including the unified production endpoint **`https://attendsure.app/`** (and `https://www.attendsure.app/`), **Cloudflare Quick Tunnel** (`https://*.trycloudflare.com`), **Nginx**, and local Vite port-80 dev (`http://localhost/` or `http://macasandig.attendsure.com.ph/`) — automatically use the **same origin** (`/api/v1/`), eliminating CORS issues and enabling built-in webcam QR scanning remotely over HTTPS.
- Packaged Electron Desktop windows (`app://attendsure`) strictly connect to build-time `VITE_CLOUDFLARE_TUNNEL_URL` / `VITE_DESKTOP_API_URL` (defaulting to **`https://attendsure.app`** in `web/.env.production`) with zero user-editable Server Connection switchers in production UI, enforced `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, strict CSP, and DevTools disabled when packaged.
- Custom-port local and LAN hosts (`localhost`, `127.0.0.1`, `.local`, `192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`) continue working automatically in development (`npm run dev` / `npm run preview`, proxying `/api` and `/media` with forwarded HTTPS/Cloudflare headers).

## Responsive Mobile Web UI & PWA (`https://attendsure.app/`)
- **Adaptive Breakpoints:** Full desktop sidebar layout (`>= 1024px`), auto-collapsed tablet rail (`768px–1023px`), and native Mobile App-style bottom navigation bar + slide-over More drawer (`< 768px`) with safe-area insets, `>= 44px` tap targets, `>= 16px` mobile inputs (preventing iOS auto-zoom), stacked mobile cards (`.as-mobile-cards`), sticky attendance matrix columns (`.as-matrix-sticky-col`), and bottom-sheet modals.
- **PWA Installability (`web/public/manifest.webmanifest` & `web/public/sw.js`):** Supports "Add to Home Screen" standalone launch on Android Chrome and iOS Safari while strictly caching static app-shell assets only — **never** caching `/api/`, `/media/`, or authenticated responses.
- **Optimized Bundle Chunking (`vite.config.ts`):** Splits `vendor-maps` (Leaflet), `vendor-qr` (jsQR), `vendor-react`, `vendor-icons`, and `vendor-network` into independently cacheable chunks alongside lazy-loaded tab modules.

> **Camera Note:** Browser webcam access (`navigator.mediaDevices.getUserMedia`) requires a secure context (`https://`, `http://localhost`, or the Electron desktop app).

---

## Key Capabilities

### 1. Built-In Webcam QR Scanning & User-Scoped Offline Sync
- Uses any built-in laptop or USB webcam with `jsqr` to scan HMAC-SHA256 signed student QR ID cards (`ATTENDSURE:...`) directly in `ClassroomScanner.tsx`, supporting multi-camera switching, inverted/dark QR decoding, distinct audio chimes, and a 1-click **Manual Class List** shortcut.
- Prioritizes class periods scheduled for the current weekday (`ALL_WEEKDAYS`, `MWF`, `TTH`, or single days) while keeping off-day periods selectable for make-up sessions.
- Saves scans automatically in user-scoped browser `localStorage` (`attendsure_offline_qr_queue_<user_scope>`) whenever school Wi-Fi drops, then uploads batches through `POST /api/v1/attendance/offline-sync/` with duplicate-safe event IDs and per-item server confirmation once connectivity returns.

### 2. Campus GPS Boundary Map, Alerts & Teacher Duty Health
- Uses locally bundled **Leaflet** maps (Roads with automatic multi-provider HTTPS tile failover OSM → Esri World Street Map → CARTO Voyager, plus Satellite layer) in `GeofenceTab.tsx` to display the campus center pin, active school boundary circle (**20–5,000 meters**), and live teacher status pins with phone battery, charging, network, and GPS health telemetry.
- Displays live teacher duty states (**On Campus**, **Official Exit Pass**, **Outside Campus Alert**, **Signal Lost (On Duty)**, **Off Duty / Not Timed In**, and **Offline**), supports 1-to-1 bound phone reset for principals and admins (immediately revoking old sessions), lets leaders run campus audits and download Loafing Alerts & Campus Location History across all **5 unified formats (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) plus Print**.
- Teacher Time In / Time Out happens strictly on the teacher's 1-to-1 bound personal mobile phone using on-device face/fingerprint/PIN verification and Ed25519 challenge signatures over live campus GPS — zero raw face photos or biometric templates are stored on the server.

### 3. Official DepEd Forms, CSC Form 48 DTR & Manual Time Logs
- **DepEd SF1 (School Register):** Official 19-column section class list with complete learner details, split addresses, and guardian contact information; Print and all 5 export formats (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) always export the full unfiltered register with consistent DMOS 3-logo branding.
- **DepEd SF2 (Daily Attendance Report of Learners):** Monthly student attendance grid with official DepEd diagonal/X/triangle marks, daily totals, Average Daily Attendance (ADA), 10-row monthly summary, and 5-consecutive-absence flags.
- **DepEd SF4 (Monthly Learner Movement and Attendance):** Complete 39-column school-wide grade-level summary for school leaders and department heads.
- **CSC Form 48 (Daily Time Record / DTR) & Manual Time Logs:** Automatically populated monthly teacher DTR in exact statutory Civil Service Form No. 48 front-and-back layout (zero added/removed official content), enforcing the strict no-total rule on incomplete days, `DRAFT` watermark print/download lock until leader approval, and an off-sheet **Manual Time Logs** panel (`ManualTimeLogPanel`) for pending Department Head/Principal review.
- **Academic Records, Attendance Histories & SARDO Safety:** Student Academic Records & Class Load Slips, Student Attendance History, Personal Attendance History (`My Attendance`), 30-day **SARDO** early-warning table, **1-Click Emergency Campus Roll-Call**, and privacy-masked **DepEd Division Data Export** — all supporting unified `.pdf`, `.xls`, `.csv`, `.doc`, `.json`, and Print outputs.
- **Print & Export Packets:** Print-ready and 5-format downloadable (`.pdf`, `.xls`, `.csv`, `.doc`, `.json`) class schedules, class lists, inline-SVG student QR ID cards, and teacher directories, all consistently branded with the school's 3 uploaded DMOS letterhead logos.

### 4. Role Access, Notifications Bell, Alarms, Themes & Built-In Help
- Enforces the shared 5-profile staff access control rules (`ADMIN`, `PRINCIPAL`, `DEPT_HEAD`, teaching `TEACHER`, and non-teaching `TEACHER`) in `src/utils/permissions.ts`.
- Features a live **Notifications Bell Inbox** (`NotificationsSheetModal`, polling every 45 seconds across 7 role-scoped categories with per-tab sidebar badges), interactive **Schedule Alarms** with test chimes and snooze, **Light / Dark / High-Contrast** color modes (`ThemeContext.tsx`), pre-login **English / Filipino** (`EN`/`FIL`) landing page labels (`ComplianceContext.tsx`), an interactive **Onboarding Tour**, and a searchable in-app **User Manual**.
