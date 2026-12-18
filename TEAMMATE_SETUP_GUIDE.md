# AttendSure: Geofencing System for Attendance and Loafing Monitoring — Teammate Local Replica & Remote HTTPS Setup Guide

**Document Version:** 1.0.3  
**Last Updated:** December 12, 2026  
**Target Remote Endpoint:** `https://attendsure.app` (Cloudflare Tunnel `cloudflared` + Native Nginx + Django + React + Expo Mobile)  
**Primary Host OS:** Windows 10/11 (with full macOS & Linux teammate notes)  
**Deployment Mode:** 100% Native Non-Docker (`Nginx` + `Django` + `PostgreSQL 16` + `React 19` + `Expo SDK 58`)  

> **Moving the Live Server to a Teammate's PC for 24/7 Home Wi-Fi Hosting?**  
> Follow the dedicated automated handover guide in **`SERVER_HANDOVER_24x7_GUIDE.md`**, which includes one-command host export (`scripts\export_server_bundle.ps1`), one-command 24/7 restore & boot-time service installation (`scripts\setup_24x7_server.ps1`), daily automated backups (`scripts\backup_database.ps1`), and the full click-by-click Cloudflare Web Dashboard setup.

---

## 1. Unified Architecture Overview (`https://attendsure.app`)

AttendSure runs natively without Docker and supports **both** an exact local replica (`http://localhost` / `http://127.0.0.1`) and unified remote HTTPS access at **`https://attendsure.app`** behind ISP CGNAT using Cloudflare Tunnel (`cloudflared`):

| Route | Upstream Target | Security & Caching Rule |
|---|---|---|
| `https://attendsure.app/` | Nginx static root (`web/dist/`) | React 19 SPA; `index.html` is `no-cache`; hashed `/assets/*` cached 1 year |
| `https://attendsure.app/api/v1/` | Django REST API (`127.0.0.1:8000`) | Cloudflare Cache Rule **Bypass Cache**; strict CORS/CSRF allowlists & JWT auth |
| `https://attendsure.app/media/` | Django authorization gate → Nginx `internal; /_protected_media/` (`X-Accel-Redirect`) | **Never** exposed via public Nginx `alias`/`root`; private photos & exit-pass PDFs require a 12-hour HMAC `?sig=` token or JWT Bearer session |

---

## 2. Prerequisites & Exact Verified Versions

Install these tools before cloning (verified against the active AttendSure `v1.0.0` workspace):

| Tool / Runtime | Verified Version | Minimum Supported | Install Command / Download |
|---|---|---|---|
| **Python** | `3.14.3` | `3.12+` | https://www.python.org/downloads/ (check **"Add python.exe to PATH"** on Windows) |
| **Node.js & npm** | `Node 26.14.0` / `npm 11.21.3` | `Node 20 LTS+` | https://nodejs.org/ |
| **Git** | `2.53.0` | `2.40+` | https://git-scm.com/downloads |
| **PostgreSQL** | `16.x` | `15+` (or SQLite 3 for quick local dev) | https://www.postgresql.org/download/ |
| **Nginx (Native)** | `1.26+` | `1.24+` | Windows: https://nginx.org/en/download.html · macOS: `brew install nginx` · Ubuntu: `sudo apt install nginx` |
| **Cloudflare Tunnel (`cloudflared`)** | Latest | Latest | Windows: `winget install --id Cloudflare.cloudflared` · macOS: `brew install cloudflared` · Linux: Cloudflare APT/RPM repo |
| **Redis** *(optional in local dev)* | `7.x` / `8.x` | Required only for multi-worker prod | Local dev works out of the box with `USE_REDIS_CACHE=False` |
| **Chrome or Edge** | Latest | Any modern version | Used by `scripts/export_docs_pdf.py` to generate branded documentation PDFs |
| **Expo / EAS CLI** *(Mobile)* | `Expo SDK 58` | `eas-cli >= 12.0.0` | `npm install -g eas-cli` (plus Expo Go app on Android/iOS for dev testing) |

Verify your installed tools in PowerShell (Windows) or Terminal (macOS/Linux):

```powershell
python --version
node --version
npm --version
git --version
psql --version
cloudflared --version
```

---

## 3. Clone Repository & Configure Environment Files

### 3.1 Clone (or Pull Latest)

```powershell
# Windows (recommended path matching deploy/nginx.conf defaults)
cd D:\
git clone https://github.com/domoramsy1/AttendSure.git
cd D:\AttendSure

# macOS / Linux
# git clone https://github.com/domoramsy1/AttendSure.git
# cd AttendSure
```

### 3.2 Create Local `.env` Files from Tracked Templates

Real `.env` files are strictly gitignored so secrets never leak. Copy the tracked templates first:

```powershell
# Windows PowerShell
Copy-Item backend\.env.example backend\.env
Copy-Item mobile\.env.example mobile\.env

# macOS / Linux
# cp backend/.env.example backend/.env
# cp mobile/.env.example mobile/.env
```

### 3.3 Generate a Strong `SECRET_KEY` and Edit `backend/.env`

Generate a secure random secret key:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(50))"
```

Open `backend/.env` and set the required variables:

| Variable | Local Development Replica | Production (`https://attendsure.app` + Nginx + `cloudflared`) |
|---|---|---|
| `DEBUG` | `True` | `False` |
| `SECRET_KEY` | Paste generated 64+ char key | Paste generated 64+ char key (must be non-default) |
| `DB_ENGINE` | `postgresql` *(or `sqlite3` for zero-Postgres local dev)* | `postgresql` |
| `DB_NAME` | `attendsure_v3_db` | `attendsure_v3_db` |
| `DB_USER` | `attendsure_admin` | `attendsure_admin` |
| `DB_PASSWORD` | Your local PostgreSQL password | Strong unique PostgreSQL password |
| `DB_HOST` / `DB_PORT` | `127.0.0.1` / `5432` | `127.0.0.1` / `5432` |
| `USE_REDIS_CACHE` | `False` *(single-process local dev)* | `True` *(with running Redis on `127.0.0.1:6379`)* |
| `ALLOWED_HOSTS` | Keep template list (includes `localhost,127.0.0.1,attendsure.app,www.attendsure.app`) | Keep template list (never use `*`) |
| `CORS_ALLOWED_ORIGINS` | Keep template list (includes `https://attendsure.app`, `https://www.attendsure.app`, `http://localhost:5173`) | Keep template list |
| `CSRF_TRUSTED_ORIGINS` | Keep template list (includes `https://attendsure.app`, `https://www.attendsure.app`) | Keep template list |
| `TRUST_CLOUDFLARE_HEADERS` | `False` *(auto-enabled by `start_demo.ps1 -Mode cloudflare`)* | `True` |
| `USE_NGINX_X_ACCEL_REDIRECT` | `False` *(Django serves media directly on `runserver`)* | `True` *(Nginx streams via `internal; /_protected_media/`)* |
| `ENABLE_HTTPS_STRICT` | `False` | `False` if serving LAN HTTP + Cloudflare HTTPS together; `True` if HTTPS-only |

### 3.4 Configure `mobile/.env`

Open `mobile/.env` and confirm both URLs (replace `192.168.100.9` with your own PC's LAN IP from `ipconfig` / `ifconfig`):

```env
# Primary remote HTTPS production endpoint (works over 4G/5G anywhere)
EXPO_PUBLIC_API_BASE_URL=https://attendsure.app/api/v1

# Optional local Wi-Fi server (auto-raced on startup when on the same Wi-Fi)
EXPO_PUBLIC_LOCAL_API_URL=http://192.168.x.x:8000
```

> **Web Portal `.env` files:** `web/.env.development` and `web/.env.production` are already tracked in Git and work automatically with zero changes (relative same-origin `/api/v1` in production and `http://localhost:8000` in dev; `https://attendsure.app` for Electron Desktop).

---

## 4. Backend Setup & Clean Data Restore (`attendsure_full_data.json`)

### 4.1 Create Virtual Environment & Install Python Dependencies

```powershell
# Windows PowerShell (from D:\AttendSure)
cd backend
python -m venv venv
.\venv\Scripts\Activate.ps1
python -m pip install --upgrade pip
pip install -r requirements.txt
```

*(macOS / Linux: run `python3 -m venv venv && source venv/bin/activate && pip install -r requirements.txt`.)*

### 4.2 Create the PostgreSQL Database & User

Open a PostgreSQL shell (`psql -U postgres`) and run:

```sql
CREATE USER attendsure_admin WITH PASSWORD 'YOUR_LOCAL_DB_PASSWORD';
CREATE DATABASE attendsure_v3_db OWNER attendsure_admin ENCODING 'UTF8';
GRANT ALL PRIVILEGES ON DATABASE attendsure_v3_db TO attendsure_admin;
\c attendsure_v3_db
GRANT ALL ON SCHEMA public TO attendsure_admin;
```

*(Quick zero-PostgreSQL alternative for testing only: set `DB_ENGINE=sqlite3` in `backend/.env` and skip the SQL step above.)*

### 4.3 Run Migrations & Load the Full System Fixture

> **Important — Avoiding Seed / Duplicate Key Conflicts:**  
> Do **NOT** run `seed_competition_demo` or `createsuperuser` before loading `attendsure_full_data.json` — the fixture already contains all 25 staff accounts, school settings, 264 students, 9 sections, 28 class periods, and 7,764 total records.  
> If you previously created records in your local database and want a clean exact replica, run `python manage.py flush --noinput` immediately before `loaddata`.

```powershell
# Inside D:\AttendSure\backend with venv activated
python manage.py migrate --noinput
python manage.py loaddata attendsure_full_data.json
python manage.py collectstatic --noinput
```

Expected output from `loaddata`:

```text
Installed 7764 object(s) from 1 fixture(s)
```

Verify the restored database health & checks:

```powershell
python manage.py check
python manage.py test apps.accounts apps.attendance apps.campus apps.school apps.reports apps.students
```

*(Expected: `System check identified no issues (0 silenced)` and `Ran 239 tests ... OK`.)*

---

## 5. Media Assets (`backend/media/`)

The database fixture references **263 media files** (`3` DepEd/school letterhead logos, `17` teacher photos, `240` student photos, and `3` exit-pass proof attachments; `262` present on disk totaling **`3.43 MB`**; full local `backend/media/` folder is `884` files / **`27.35 MB`**).

Because `backend/media/` contains student and staff photos and excuse-letter PDFs, it is **strictly excluded from Git** (`.gitignore`) to comply with **RA 10173 (Philippine Data Privacy Act)**. Without `backend/media/`, the app still works without crashing, but school logos on reports and student/teacher portraits will show initials/fallbacks instead of photos.

### 5.1 Host Step — Package `backend/media/` for Private Sharing

```powershell
# Run on the host machine (creates a zip outside the Git working tree)
Compress-Archive -Path "D:\AttendSure\backend\media\*" -DestinationPath "D:\AttendSure_media_bundle.zip" -Force
```

Share `AttendSure_media_bundle.zip` privately (e.g., encrypted Drive link or direct LAN transfer).

### 5.2 Teammate Step — Extract Into `backend/media/`

```powershell
# Windows PowerShell
Expand-Archive -Path "C:\Users\<YOU>\Downloads\AttendSure_media_bundle.zip" -DestinationPath "D:\AttendSure\backend\media" -Force

# macOS / Linux
# unzip ~/Downloads/AttendSure_media_bundle.zip -d ~/AttendSure/backend/media/
```

Confirm that `school_logos/`, `students/`, `teachers/`, `avatars/`, and `exit_passes/` sit directly inside `backend/media/`.

---

## 6. Running Locally (Exact Replica Across All Platforms)

### Option A: One-Command Windows Local Launcher

```powershell
# From D:\AttendSure (starts Backend :8000 + Web Portal :80/:5173 locally with zero internet needed)
.\start_demo.ps1 -Mode local
```

### Option B: Manual 3-Terminal Setup (Windows, macOS & Linux)

**Terminal 1 — Django Backend API (Port `8000`):**

```powershell
cd D:\AttendSure\backend
.\venv\Scripts\Activate.ps1
python manage.py runserver 0.0.0.0:8000
```

- Health check URL: `http://127.0.0.1:8000/api/v1/health/db/`

**Terminal 2 — React Web Portal (Port `5173`, plus companion Port `80` on Windows):**

```powershell
cd D:\AttendSure\web
npm install
npm run dev
```

- Browser URLs: `http://localhost:5173/` (and `http://localhost/` on Windows)
- Optional Electron Desktop window: `npm run desktop:dev`

**Terminal 3 — Expo Mobile App (Port `8081`):**

```powershell
cd D:\AttendSure\mobile
npm install
npx expo start
```

- Press `a` for Android Emulator, `i` for iOS Simulator, `w` for Mobile Web, or scan the QR code in **Expo Go** on a phone connected to the same Wi-Fi.
- Inside the Mobile app, tap the **Server Address** icon on the Sign-In screen at any time to toggle between **Remote (`https://attendsure.app`)** and **School Wi-Fi (`http://<YOUR-LAN-IP>:8000`)**.

---

## 7. Ready-to-Use Demo & Staff Accounts

All accounts below exist directly inside `backend/attendsure_full_data.json`:

| Role Profile | Username | Default Password (`seed_competition_demo`) | Access Scope |
|---|---|---|---|
| **System Administrator (`ADMIN`)** | `demo_admin` *(also `asadmin2`, `asadmin3`)* | `AttendSure2026!` | Full system, Academic Setup, Users, Teachers, Geofence, Audit Logs |
| **School Principal (`PRINCIPAL`)** | `demo_principal` *(also `asprincipal1`, `asprincipal2`)* | `AttendSure2026!` | Full visibility, Students, Geofence, DTR/Locator approvals, SF4, Audit Logs |
| **Department Head (`DEPT_HEAD`)** | `demo_dept_head` *(also `asdepthead`, `asdepthead2`, `asdepthead3`)* | `AttendSure2026!` | Dept oversight, QR Scanner, DTR/Exit Pass/Locator approvals, SF4 |
| **Teaching Teacher / Adviser (`TEACHER`)** | `demo_teacher` *(also `asteacher`, `asteacher2`–`asteacher9`)* | `AttendSure2026!` | Assigned QR scanning, Adviser Matrix, Student Exit Passes, SF1/SF2, Personal DTR |
| **Non-Teaching Staff (`TEACHER`, `can_handle_classes=False`)** | `aspascual` | Reset via `changepassword` below | Personal Dashboard, Mobile Time In/Out, Geofence, Locator Slips, Personal DTR |

### Resetting a Password or Creating Your Own Superuser

```powershell
cd D:\AttendSure\backend
.\venv\Scripts\Activate.ps1

# Set a local test password on any loaded account (e.g., non-teaching staff or admin)
python manage.py changepassword aspascual
python manage.py changepassword demo_admin

# Or create a brand-new local Admin account
python manage.py createsuperuser
```

> **Mobile Phone Binding Note:** Teacher Time In / Time Out binds 1-to-1 to a phone ID. If a demo teacher account is already bound to another phone, sign in as `demo_admin` or `demo_principal` on Web → **Teachers** → click **Reset Phone Lock** for that teacher so your phone can bind cleanly on next sign-in.

---

## 8. Cloudflare Remote Setup (`https://attendsure.app` via `cloudflared` + Native Nginx)

This setup exposes your Windows 10/11 host PC behind ISP CGNAT over encrypted HTTPS at **`https://attendsure.app`** without opening any router ports or needing a static IPv4 address.

### 8.1 Cloudflare Dashboard — Click-by-Click Configuration

1. **Add Domain to Cloudflare:**
   - Sign in to https://dash.cloudflare.com → add `attendsure.app` → point your domain registrar's nameservers to the two Cloudflare nameservers shown.
2. **Create a Named Cloudflare Tunnel:**
   - Go to **Zero Trust** (`https://one.dash.cloudflare.com`) → **Networks** → **Tunnels** → **Create a tunnel**.
   - Select **Cloudflared** → Name it **`attendsure-prod`** → **Save tunnel**.
   - Copy the **Tunnel Token** shown under Windows installation (`eyJhIjoi...`) — keep this secret and never commit it to Git!
3. **Add Public Hostnames (Single-Domain Unified Routing):**
   - Open the **Public Hostname** tab → **Add a public hostname**:
     - **Hostname 1:** Domain = `attendsure.app` · Subdomain = *(blank)* · Service Type = **`HTTP`** · URL = **`127.0.0.1:80`**
     - **Hostname 2:** Domain = `attendsure.app` · Subdomain = **`www`** · Service Type = **`HTTP`** · URL = **`127.0.0.1:80`**
   - *(Cloudflare automatically creates the proxied `CNAME` DNS records for both `attendsure.app` and `www.attendsure.app`.)*
4. **Configure SSL/TLS:**
   - In the Cloudflare dashboard for `attendsure.app`, open **SSL/TLS → Overview** → set mode to **Full** (note: `.app` is HSTS-preloaded globally, so browsers always require HTTPS; Cloudflare terminates TLS 1.3 at the edge and tunnels traffic over encrypted QUIC/HTTP2 to `cloudflared`).
   - Open **SSL/TLS → Edge Certificates** → enable **Always Use HTTPS** and **Automatic HTTPS Rewrites**.
5. **Create the Mandatory Cloudflare Cache Rule (Bypass Cache for API, Media & Admin):**
   - Open **Caching → Cache Rules** → **Create rule**.
   - **Rule name:** `Bypass AttendSure API and Protected Media`
   - **When incoming requests match:** Click **Edit expression** and paste:
     ```text
     (starts_with(http.request.uri.path, "/api/")) or (starts_with(http.request.uri.path, "/media/")) or (starts_with(http.request.uri.path, "/admin/"))
     ```
   - **Then → Cache eligibility:** Select **Bypass cache**.
   - Click **Deploy**.

### 8.2 Build React Production Bundle & Start Native Production Stack (Windows)

1. **Build the React Web Portal into `web/dist/`:**
   ```powershell
   cd D:\AttendSure\web
   npm ci
   npm run build
   ```
   *(Uses `web/.env.production`: relative `/api/v1` for Web at `https://attendsure.app/` and `https://attendsure.app` for Electron Desktop.)*
2. **Prepare `backend/.env` for production Nginx + Tunnel:**
   - Set `DEBUG=False`, `TRUST_CLOUDFLARE_HEADERS=True`, `USE_NGINX_X_ACCEL_REDIRECT=True`, and a strong `SECRET_KEY`.
   - Run static collection: `.\backend\venv\Scripts\python.exe backend\manage.py collectstatic --noinput`
3. **Start Django Backend (`127.0.0.1:8000`):**
   ```powershell
   cd D:\AttendSure\backend
   .\venv\Scripts\python.exe run_server.py
   ```
   *(Or install auto-start background task via `.\scripts\install_backend_autostart.ps1`. On Linux/macOS VPS/hosts, use Gunicorn: `gunicorn config.wsgi:application --bind 127.0.0.1:8000 --workers 4` via `deploy/attendsure-backend.service.example`.)*
4. **Start Native Nginx (`127.0.0.1:80`) with Hardened `deploy/nginx.conf`:**
   - Extract Nginx for Windows (e.g., to `C:\nginx\`).
   - Copy `D:\AttendSure\deploy\nginx.conf` to `C:\nginx\conf\nginx.conf` (verify line 9 `include mime.types;` matches your Nginx install path — on Windows change `/etc/nginx/mime.types` to `mime.types`, and verify `root D:/AttendSure/web/dist;`, `alias D:/AttendSure/backend/staticfiles/;`, and `internal; alias D:/AttendSure/backend/media/;` match your actual repo path!).
   - Test config and launch:
     ```powershell
     cd C:\nginx
     .\nginx.exe -t
     Start-Process .\nginx.exe
     ```
   - Confirm zero direct public `/media/` `alias` exists in `nginx.conf` — only `location /media/ { proxy_pass http://attendsure_backend; }` and `location /_protected_media/ { internal; alias ...; }`.
5. **Start Native Cloudflare Tunnel (`cloudflared`):**
   ```powershell
   # Option A — Run interactively with Dashboard Token (or via scripts\start_cloudflare_tunnel.ps1)
   .\scripts\start_cloudflare_tunnel.ps1 -Token "<YOUR_CLOUDFLARE_TUNNEL_TOKEN>" -PublicUrl "https://attendsure.app"

   # Option B — Install as a permanent auto-starting Windows Service (Admin PowerShell)
   cloudflared service install <YOUR_CLOUDFLARE_TUNNEL_TOKEN>
   ```
   *(Alternatively, for quick development demos without Nginx, run `.\start_demo.ps1 -Mode cloudflare -TunnelToken "<YOUR_TOKEN>" -PublicUrl "https://attendsure.app"`.)*

### 8.3 Build Production Desktop & Mobile Apps Pointing to `https://attendsure.app/api/v1`

- **Electron Desktop App (`v1.0.0` — Windows / macOS / Linux):**
  ```powershell
  cd D:\AttendSure\web
  npm run desktop:build:win     # Outputs AttendSure-Setup-v1.0.0.exe & AttendSure-Portable-v1.0.0-x64.exe into web/release/
  # macOS: npm run desktop:build:mac
  # Linux: npm run desktop:build:linux
  ```
- **Mobile App (`v1.0.0` — Android APK / iOS 16.4+ Build via EAS):**
  `mobile/eas.json` pins `"EXPO_PUBLIC_API_BASE_URL": "https://attendsure.app/api/v1"` and `"EXPO_PUBLIC_ALLOW_CLEARTEXT_LAN": "false"` across all production/preview profiles. Public Server Connection switchers have been removed from Login and Settings screens; local LAN discovery remains active automatically in `__DEV__` (`npx expo start`) builds only. Direct-to-Downloads binary exports (`mobile/modules/attendsure-downloads/`) are autolinked natively for Android `MediaStore.Downloads` (API 29–35+) and iOS 16.4+ Files, alongside `expo-sqlite` WAL offline queues and `@react-native-community/netinfo` offline-safe 30-day persistent sessions.
  ```powershell
  cd D:\AttendSure\mobile
  npm ci
  npx eas login
  npx eas build --platform android --profile preview
  # Or production profile:
  # npx eas build --platform android --profile production
  # iOS (requires Apple Developer account):
  # npx eas build --platform ios --profile production
  ```
- **Web PWA ("Add to Home Screen") on Mobile Browsers (`https://attendsure.app/`):**
  - **Android Chrome:** Open `https://attendsure.app/` → tap the browser menu (**⋮**) → **Add to Home screen / Install app**.
  - **iOS Safari:** Open `https://attendsure.app/` → tap **Share** → **Add to Home Screen**.
  - *Note:* Classroom Student QR Scanning works directly in the mobile web browser over HTTPS; Teacher on-device face/lock + campus GPS check-in requires the installed **AttendSure Mobile App**.

---

## 9. Verification & Troubleshooting Checklist

### 9.1 Automated `curl.exe` & Browser Checks (Run from PowerShell)

> Note: Always type **`curl.exe`** in Windows PowerShell (`curl` alone is an alias for `Invoke-WebRequest`).

1. **API Health & Cloudflare Bypass Cache Check:**
   ```powershell
   curl.exe -i https://attendsure.app/api/v1/health/db/
   ```
   - Expected: `HTTP/2 200`, JSON body `{"ok": true, "status": "CONNECTED", "timezone": "Asia/Manila", ...}`, and `cf-cache-status: BYPASS` (or `DYNAMIC`, never `HIT`).
2. **Web Portal HTTPS & Security Headers Check:**
   ```powershell
   curl.exe -I https://attendsure.app/
   ```
   - Expected: `HTTP/2 200`, `x-frame-options: DENY`, `x-content-type-options: nosniff`, `content-security-policy: ...`.
3. **Private `/media/` Direct Access MUST Be Blocked (`401`):**
   ```powershell
   curl.exe -i https://attendsure.app/media/students/photo_42f0d3bb9fc6433bbfdc8921c1a2fa9f.jpg
   ```
   - Expected: **`HTTP/2 401`** (`Sign in is required to view student photos and school attachments.`). Must **NEVER** return `200`.
4. **Internal Nginx `X-Accel-Redirect` Path MUST Be Hidden (`404`):**
   ```powershell
   curl.exe -i https://attendsure.app/_protected_media/students/photo_42f0d3bb9fc6433bbfdc8921c1a2fa9f.jpg
   ```
   - Expected: **`HTTP/2 404`**.
5. **Signed Media URL Works Over `https://attendsure.app` (`200`):**
   - Open `https://attendsure.app/` in Chrome/Edge → open **DevTools (F12) → Network & Console**.
   - Sign in as `demo_admin` → confirm **zero CORS errors**, **zero CSRF 403 errors**, and **zero Mixed Content warnings**.
   - Open **Students** → inspect any student portrait URL → confirm it begins with `https://attendsure.app/media/students/...?sig=...` and returns **`200 OK`**.
   - Confirm Dashboard counts match the exact fixture (`264` active students, `9` active sections, `25` active staff).
6. **Mobile Remote Cellular Test (Wi-Fi OFF, 4G/5G ON):**
   - Disconnect phone from Wi-Fi so it uses cellular data only.
   - Open AttendSure Mobile → verify server address is `https://attendsure.app` → sign in as `demo_teacher`.
   - Test **Student QR Scan**, **Campus GPS Check-In / Ping**, and opening **Reports (SF1/SF2/DTR)** — verify live changes appear immediately on `https://attendsure.app/` in the browser.

### 9.2 Common Windows / PowerShell Fixes

| Symptom | Root Cause & Exact Fix |
|---|---|
| `cannot be loaded because running scripts is disabled on this system` | Run once in PowerShell: `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` |
| `loaddata` fails with `UnicodeDecodeError` or `JSONDecodeError` | Never export fixtures with PowerShell `>` redirection (writes UTF-16). Always use Django's `-o` flag: `python manage.py dumpdata ... -o backend\attendsure_full_data.json`. |
| `&&` causes a parser error in Windows PowerShell 5.1 | Replace `&&` with `;` in PowerShell 5.1, or run commands on separate lines. |
| `nginx: [emerg] bind() to 0.0.0.0:80 failed (10013 / 10048)` | Another process (IIS, World Wide Web Publishing Service, or Vite dev server) is holding Port 80. Stop Vite or IIS (`net stop w3svc`), or find the PID using PowerShell `Get-NetTCPConnection -LocalPort 80`. |
| Mobile phone on campus Wi-Fi cannot reach `http://<LAN-IP>:8000` | Allow inbound TCP `8000` (and `80` / `5173`) in Windows Defender Firewall for the Private network profile: `New-NetFirewallRule -DisplayName "AttendSure API 8000" -Direction Inbound -Protocol TCP -LocalPort 8000 -Action Allow -Profile Private`. |
| `DisallowedHost` or `403 CSRF verification failed` on `https://attendsure.app` | Confirm `backend/.env` has `attendsure.app,www.attendsure.app` in `ALLOWED_HOSTS` and `https://attendsure.app,https://www.attendsure.app` in `CSRF_TRUSTED_ORIGINS` & `CORS_ALLOWED_ORIGINS`, then restart Django. |
| Signed `/media/` URLs start with `http://` instead of `https://` | Confirm Nginx sends `proxy_set_header X-Forwarded-Proto $forwarded_proto;` (and `127.0.0.1` is in `$trusted_proto_proxy`), and `settings.py` has `SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")` and `USE_X_FORWARDED_HOST = True`. |
