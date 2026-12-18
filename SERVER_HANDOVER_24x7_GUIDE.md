# AttendSure: Geofencing System for Attendance and Loafing Monitoring
## Complete Server Handover, 24/7 Home Wi-Fi Hosting & Cloudflare Web Setup Guide

**Target Public URL:** `https://attendsure.app`  
**Host OS:** Windows 10 / 11 (100% Native — PostgreSQL + Django/Uvicorn + Nginx + Cloudflare Tunnel)  
**Router Port Forwarding Required:** **None** (works behind any PLDT, Converge, Globe, or Starlink home Wi-Fi / CGNAT)  

This guide explains how to bundle **all live data** from your PC and move the server to your remote teammate's Windows PC so **AttendSure: Geofencing System for Attendance and Loafing Monitoring** runs **24/7 automatically** on their home Wi-Fi.

---

## Quick Overview: How Everything Fits Together

```text
Teachers' Phones (4G/5G) & School Laptops (Web/Desktop)
                      │
                      ▼  HTTPS (https://attendsure.app)
         Cloudflare Global Edge (SSL + DNS + Cache Bypass)
                      │
                      ▼  Encrypted Outbound Tunnel (No Router Setup Needed)
   Teammate's Home Wi-Fi PC (Runs 24/7 Automatically on Windows Boot)
     ├── Cloudflared Windows Service  ──► forwards traffic to 127.0.0.1:80
     ├── Native Nginx (Port 80)       ──► serves Web Portal (web/dist/)
     │                                    & proxies /api/ + /media/ to :8000
     ├── Django Backend (Port 8000)   ──► Uvicorn + a2wsgi (backend/run_server.py)
     └── PostgreSQL 18 Service (:5432)──► All live school, student & teacher data
```

### What Moves via GitHub vs. Private Handover Bundle

| Item | How It Moves | Why |
|---|---|---|
| All source code (Backend, Web, Mobile, Scripts) | **GitHub (`git clone`)** | Clean, always up to date, zero machine-specific files |
| Live PostgreSQL database (`attendsure_live_db.sql`) | **Encrypted Private Bundle** | Contains live school data, student attendance, DTRs, GPS logs, and accounts |
| Uploaded photos & files (`backend\media\`) | **Encrypted Private Bundle** | Contains DepEd/school logos, student portraits, teacher photos, and exit-pass proofs (protected under RA 10173, excluded from Git) |
| Live `backend\.env` (including **`SECRET_KEY`**) | **Encrypted Private Bundle** | Keeping the **exact same `SECRET_KEY`** ensures **all already-printed student QR IDs continue scanning** and teachers stay logged in |
| Cloudflare Tunnel Token (`cloudflare_tunnel_token.txt`) | **Encrypted Private Bundle** | Links your teammate's PC to `https://attendsure.app` over home Wi-Fi |

> **Never include** `backend\venv\`, `web\node_modules\`, `mobile\node_modules\`, or `.git\` in the bundle, and **never commit** the handover bundle to GitHub.

---

## Part 1: Cloudflare Web Dashboard Configuration

Choose **Option A** if `https://attendsure.app` is **already working** on Cloudflare right now, or **Option B** if you are setting up Cloudflare for the first time (or creating a brand-new tunnel/domain).

---

### Option A: You Already Have `https://attendsure.app` on Cloudflare (Fastest — 2 Minutes)

If `https://attendsure.app` was already serving from your PC via Cloudflare Tunnel:

1. **You do NOT need to change DNS, SSL/TLS, or Cache Rules** in Cloudflare Web — they already point to your Named Tunnel.
2. **Make sure ONLY ONE PC runs the tunnel at a time:**
   - Stop and disable `Cloudflared` on **your PC** *before* exporting the database (`export_server_bundle.ps1 -StopLiveTraffic` does this automatically).
   - Never let both PCs run the same tunnel simultaneously, or Cloudflare will send half of all requests to your PC and half to your teammate's PC (splitting the database).
3. **Where to view or copy your existing Tunnel Token in Cloudflare Web:**
   - Open **https://one.dash.cloudflare.com** (Cloudflare Zero Trust).
   - In the left sidebar, click **Networks → Tunnels**.
   - Click your existing tunnel (for example, **`attendsure-prod`**) → click **Configure**.
   - Under the **Overview** tab, click **Windows** → copy the long token right after `cloudflared.exe service install ` (starts with `eyJhIjoi...`).
   - *(Note: If you run `export_server_bundle.ps1` as Administrator on your PC, it automatically copies your active token from `C:\ProgramData\cloudflared\token` into `cloudflare_tunnel_token.txt` inside the bundle.)*
4. **Verify after your teammate finishes Part 3:**
   - Open **https://one.dash.cloudflare.com → Networks → Tunnels** → click your tunnel.
   - Confirm **Status** is green (**HEALTHY**) and **Connectors** shows **1 active connector** (your teammate's PC).

---

### Option B: Complete First-Time Cloudflare Web Setup (Click-by-Click)

Follow every step below if you are setting up a fresh Cloudflare account, domain, or tunnel.

#### Step B1: Add Your Domain to Cloudflare
1. Sign in to **https://dash.cloudflare.com**.
2. Click **Add a domain** → enter `attendsure.app` → choose the **Free** plan.
3. Cloudflare will display **2 nameservers** (e.g., `alice.ns.cloudflare.com` and `bob.ns.cloudflare.com`).
4. Sign in to your domain registrar (where you bought `attendsure.app`) and replace the registrar's nameservers with those 2 Cloudflare nameservers.
5. Wait until `attendsure.app` shows **Active** (green check) in Cloudflare (usually 5–30 minutes).

#### Step B2: Create a Permanent Named Tunnel
1. Open **https://one.dash.cloudflare.com** (Cloudflare Zero Trust — uses the same Cloudflare login).
2. In the left menu, go to **Networks → Tunnels**.
3. Click **Create a tunnel**.
4. Select **Cloudflared** → click **Next**.
5. Enter a clear tunnel name: **`attendsure-prod`** → click **Save tunnel**.
6. Under **Choose your environment**, select **Windows (64-bit)**.
7. Copy the long **Tunnel Token** shown after `cloudflared.exe service install ` (starts with `eyJhIjoi...`). Save it safely — you will give this token to your teammate's PC in Part 3.

#### Step B3: Add Public Hostnames (Connect Domain to Local Nginx Port 80)
Still inside your tunnel setup screen, open the **Public Hostname** tab and add **two** hostnames:

1. **Root Domain (`attendsure.app`):**
   - Click **Add a public hostname**.
   - **Subdomain:** *(leave completely blank)*
   - **Domain:** `attendsure.app`
   - **Path:** *(leave blank)*
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:80`
   - Click **Save hostname**.
2. **WWW Subdomain (`www.attendsure.app`):**
   - Click **Add a public hostname**.
   - **Subdomain:** `www`
   - **Domain:** `attendsure.app`
   - **Path:** *(leave blank)*
   - **Service Type:** `HTTP`
   - **URL:** `127.0.0.1:80`
   - Click **Save hostname**.

> **Verify DNS Records:** Open **https://dash.cloudflare.com → `attendsure.app` → DNS → Records**. Confirm both `@` (`attendsure.app`) and `www` appear as **CNAME** records pointing to `<tunnel-uuid>.cfargotunnel.com` with **Proxy status = Proxied (Orange Cloud)**. Delete any old `A` records for `@` or `www` if they conflict.

#### Step B4: Configure SSL/TLS (HTTPS Security)
Open **https://dash.cloudflare.com** → click **`attendsure.app`**:

1. Go to **SSL/TLS → Overview**:
   - Select **Full** *(never pick Off or Flexible; Cloudflare secures browser/mobile traffic with TLS 1.3 at the edge and sends it through the encrypted `cloudflared` tunnel to your PC)*.
2. Go to **SSL/TLS → Edge Certificates**:
   - **Always Use HTTPS:** **ON**
   - **Automatic HTTPS Rewrites:** **ON**
   - **Minimum TLS Version:** **TLS 1.2**

#### Step B5: Create the Mandatory Cache Rule (CRITICAL)
Without this rule, Cloudflare could accidentally cache live login/attendance API responses or private student photos.

1. In **https://dash.cloudflare.com → `attendsure.app`**, go to **Caching → Cache Rules**.
2. Click **Create rule**.
3. **Rule name:** `Bypass AttendSure API and Protected Media`
4. Under **When incoming requests match...**, select **Custom filter expression**, click **Edit expression**, and paste this exact line:
   ```text
   (starts_with(http.request.uri.path, "/api/")) or (starts_with(http.request.uri.path, "/media/")) or (starts_with(http.request.uri.path, "/admin/"))
   ```
5. Under **Then... → Cache eligibility**, select **Bypass cache**.
6. Click **Deploy**.

#### Step B6: Recommended Compatibility Settings (Prevents Mobile App & Camera Issues)
Check these three settings in **https://dash.cloudflare.com → `attendsure.app`**:

| Cloudflare Menu | Setting | Recommended Value | Why |
|---|---|---|---|
| **Security → Bots** | **Bot Fight Mode** | **OFF** | Bot Fight Mode can accidentally block AttendSure Mobile App HTTP requests on 4G/5G with `403 Forbidden`. |
| **Speed → Optimization → Content Optimization** | **Rocket Loader** | **OFF** | Prevents interference with React 19 and browser webcam QR scanning. |
| **Network** | **HTTP/2**, **HTTP/3 (with QUIC)**, **WebSockets** | **ON** (default) | Faster mobile/web loading on Philippine cellular networks. |

---

## Part 2: Export the Full Handover Bundle on YOUR PC

Run these steps on the **current server PC** when you are ready to hand over hosting:

### Step 1: Run the One-Command Exporter
1. Right-click **Windows PowerShell** → **Run as Administrator**.
2. Run:
   ```powershell
   cd D:\AttendSure
   .\scripts\export_server_bundle.ps1 -StopLiveTraffic
   ```

What this script automatically does:
- Stops and disables `Cloudflared` on your PC so zero scans happen after the backup and split-brain traffic is impossible.
- Stops the local AttendSure backend cleanly.
- Exports **100% of the live PostgreSQL database** (`attendsure_live_db.sql`) with `--no-owner --no-privileges --encoding=UTF8`.
- Archives all **uploaded media files** (`backend\media\*`) into `attendsure_media.zip`.
- Copies your live `backend\.env` into `backend.env` (preserving `SECRET_KEY` so every printed student QR ID stays valid).
- Captures your active Cloudflare Tunnel Token into `cloudflare_tunnel_token.txt` (if installed on your PC).
- Saves SHA-256 verification checksums in `BUNDLE_MANIFEST.json`.
- Places everything safely **outside** the Git repository at **`D:\AttendSure_Server_Handover`**.

> *(Tip: If you only want to do a practice test export without taking your current server offline yet, omit `-StopLiveTraffic`.)*

### Step 2: Encrypt and Send Privately
Because the bundle contains real student photos, staff accounts, and your `SECRET_KEY`, **never send it unencrypted**:

1. Install **7-Zip** (https://www.7-zip.org/) if you don't already have it.
2. Right-click **`D:\AttendSure_Server_Handover`** → **7-Zip → Add to archive...**
   - **Archive format:** `7z` (or `zip`)
   - **Encryption method:** `AES-256`
   - **Enter password:** Choose a strong password (16+ characters)
   - *(For `.7z`, also check **"Encrypt file names"**)*
3. Upload the encrypted file to a private Google Drive / OneDrive link (shared **only** with your teammate's email) or send directly.
4. Send the **archive link** and the **decryption password** through **two separate channels** (e.g., email for the link, Messenger/SMS for the password).

---

## Part 3: Set Up the 24/7 Server on Your Teammate's PC

### Step 1: Install Required Free Software (One-Time, ~10 Minutes)
Have your teammate install these on their Windows 10/11 PC:

| Tool | Download / Install Command | Important Note |
|---|---|---|
| **Python 3.12+** | https://www.python.org/downloads/ | Check **"Add python.exe to PATH"** on the first installer screen! |
| **Node.js 20 LTS+** | https://nodejs.org/ | Use default installer options. |
| **Git** | https://git-scm.com/downloads | Use default installer options. |
| **PostgreSQL 18** | https://www.postgresql.org/download/windows/ | Match major version **18** so the SQL dump restores cleanly. Remember the `postgres` password you set during setup! |
| **Nginx for Windows** | https://nginx.org/en/download.html | Download the latest **Stable version** zip (`nginx-1.26.x.zip` or newer) and extract so `nginx.exe` is at **`C:\nginx\nginx.exe`**. |
| **Cloudflare Tunnel** | Open PowerShell and run:<br>`winget install --id Cloudflare.cloudflared` | Installs `cloudflared.exe` natively. |
| **7-Zip** | https://www.7-zip.org/ | Needed to extract the password-protected handover bundle. |

> **Close and reopen PowerShell** after installing the tools above so `python`, `node`, `npm`, `git`, and `cloudflared` are recognized in `PATH`.

### Step 2: Clone AttendSure & Extract the Encrypted Bundle
1. Open PowerShell and clone the code to **`D:\AttendSure`** (or `C:\AttendSure` — the setup script adjusts Nginx paths automatically):
   ```powershell
   cd D:\
   git clone https://github.com/domoramsy1/AttendSure.git
   cd D:\AttendSure
   ```
2. Using 7-Zip, extract the password-protected handover archive to a temporary folder **outside** the Git repo, such as:
   ```text
   C:\Temp\AttendSure_Server_Handover
   ```
   Confirm it contains `attendsure_live_db.sql`, `attendsure_media.zip`, `backend.env`, and `cloudflare_tunnel_token.txt`.

### Step 3: Run the One-Command 24/7 Server Installer
1. Right-click **Windows PowerShell** → **Run as Administrator**.
2. If Windows blocks `.ps1` scripts on a fresh PC, allow signed/local scripts once:
   ```powershell
   Set-ExecutionPolicy -Scope CurrentUser RemoteSigned
   ```
3. Run the automated setup script:
   ```powershell
   cd D:\AttendSure
   .\scripts\setup_24x7_server.ps1 -BundleDir "C:\Temp\AttendSure_Server_Handover"
   ```
   *(If `cloudflare_tunnel_token.txt` was not inside the bundle, add `-TunnelToken "<YOUR_CLOUDFLARE_TOKEN>"` to the command above.)*

When prompted once, type the **local `postgres` superuser password** your teammate chose when installing PostgreSQL 18.

**Everything the script sets up automatically:**
1. Verifies SHA-256 integrity checksums on the database dump and media archive.
2. Restores `backend\.env` with production settings (`DEBUG=False`, `TRUST_CLOUDFLARE_HEADERS=True`, `USE_NGINX_X_ACCEL_REDIRECT=True`, `USE_REDIS_CACHE=False` for single-process Uvicorn+a2wsgi on Windows) while **preserving the exact `SECRET_KEY`**.
3. Extracts all school logos, student portraits, teacher photos, and proof attachments into `backend\media\`.
4. Sets PostgreSQL to **Automatic** startup, creates `attendsure_admin` and `attendsure_v3_db`, and imports 100% of the live database.
5. Creates `backend\venv\`, installs Python packages, runs Django migrations, collects static files, and runs `check --deploy`.
6. Builds the optimized React 19 production bundle into `web\dist\`.
7. Installs and starts **all 3 remaining 24/7 boot-time services** (so all 4 services start automatically when Windows boots, **even before anyone signs in**):
   - **PostgreSQL** (`Automatic` Windows Service)
   - **AttendSureBackendServer** (`NT AUTHORITY\SYSTEM` Scheduled Task running `backend\run_server.py` on port `8000`, waits for PostgreSQL on boot, auto-restarts on crash)
   - **AttendSureNginx** (`NT AUTHORITY\SYSTEM` Scheduled Task running `C:\nginx\nginx.exe` on port `80` with hardened `deploy\nginx.conf`)
   - **Cloudflared** (`Automatic` Windows Service maintaining the encrypted tunnel to `https://attendsure.app` and auto-reconnecting if home Wi-Fi blinks)
8. Disables Windows AC Sleep and Hibernate so the PC stays awake 24/7.
9. Schedules **AttendSureDailyDbBackup** at **2:00 AM daily** saving compressed SQL backups to `D:\AttendSure_Backups` (auto-keeping the last 14 days).

---

## Part 4: Verify Everything Is Live & Secure

Run these checks in PowerShell on the teammate's PC (type **`curl.exe`**, not `curl`):

### 1. Public API Health & Cloudflare Cache Bypass (`200 OK`)
```powershell
curl.exe -i https://attendsure.app/api/v1/health/db/
```
- Confirm **`HTTP/2 200`**, `"status": "CONNECTED"`, and **`cf-cache-status: BYPASS`** (or `DYNAMIC` — **never** `HIT`).

### 2. Private Media Protection (`401` and `404`)
```powershell
# Must return HTTP/2 401 (anonymous access blocked)
curl.exe -i https://attendsure.app/media/students/test.jpg

# Must return HTTP/2 404 (internal Nginx handoff hidden)
curl.exe -i https://attendsure.app/_protected_media/students/test.jpg
```

### 3. Browser & Mobile Cellular Check
1. Open **https://attendsure.app/** in Chrome/Edge → sign in as an admin/principal account → verify student counts, teacher photos, and school logos all load cleanly with zero console errors.
2. On a phone with **Wi-Fi turned OFF (4G/5G cellular ON)**, open the existing **AttendSure Mobile App** (no APK rebuild needed!):
   - Sign in as a teacher (or test existing session).
   - Scan an already-printed **Student QR ID** → verify it scans cleanly (confirms `SECRET_KEY` matched!).
   - Test **Campus GPS Check-In** → verify it appears immediately on **https://attendsure.app/**.

### 4. Clean Up Private Handover Files (Security!)
Once live access is verified:
- **Teammate's PC:** Permanently delete `C:\Temp\AttendSure_Server_Handover` and the downloaded `.7z`/`.zip` archive (empty Recycle Bin).
- **Your PC:** Delete the cloud upload link and remove `D:\AttendSure_Server_Handover` once no longer needed.

---

## Part 5: Keeping the Home Wi-Fi Server Running 24/7

The setup script already disables Sleep/Hibernate on AC power and installs boot-time auto-start for all 4 services. Complete these 4 physical/Windows settings on the teammate's PC for true 24/7 uptime:

1. **Prevent Wi-Fi Adapter Power-Off:**
   - Press `Win + X` → **Device Manager** → expand **Network adapters**.
   - Right-click the **Wi-Fi adapter** → **Properties** → **Power Management** tab.
   - **Uncheck** *"Allow the computer to turn off this device to save power"* → **OK**.
   - *(Best option: connect an Ethernet cable from the PC directly to the home router if it is nearby — even more reliable than Wi-Fi.)*
2. **Laptop Lid Setting (If Hosting on a Laptop):**
   - Open **Control Panel → Power Options → Choose what closing the lid does**.
   - Set **Plugged in → Do nothing** → **Save changes**.
3. **Survive Brownouts Automatically:**
   - Plug both the PC and the home Wi-Fi router into a small **UPS** (uninterruptible power supply).
   - In the PC's **BIOS / UEFI** settings, set **Restore on AC Power Loss** (also called *AC Power Recovery*) to **Power On**. When electricity comes back after a long outage, the PC powers itself on and all 4 services come online automatically before the Windows login screen.
4. **Off-Site Daily Backups:**
   - The script automatically saves a compressed daily database backup at 2:00 AM to **`D:\AttendSure_Backups\`** (using `scripts\backup_database.ps1`).
   - Point Google Drive for Desktop or OneDrive to sync **`D:\AttendSure_Backups`** privately so you always have an off-site backup if the PC's hard drive ever fails.
   - You can also run a manual backup anytime:
     ```powershell
     cd D:\AttendSure
     .\scripts\backup_database.ps1
     ```

---

## Part 6: Everyday Operations & Troubleshooting

### Checking Server Status & Logs
```powershell
cd D:\AttendSure

# Check Backend status, PID, local health, and Cloudflare HTTPS health
.\scripts\manage_backend_service.ps1 -Action status

# View recent backend logs
.\scripts\manage_backend_service.ps1 -Action logs

# Check all 4 core services at once
Get-Service postgresql*, Cloudflared | Format-Table Name, Status, StartType
Get-ScheduledTask -TaskName "AttendSureBackendServer", "AttendSureNginx", "AttendSureDailyDbBackup" | Format-Table TaskName, State
```

### Pulling Future Code Updates Without Losing Any Data
Whenever new code is pushed to GitHub, run these commands in **Administrator PowerShell** on the teammate's PC (your database, `backend\.env`, and `backend\media\` are untouched):

```powershell
cd D:\AttendSure

# 1. Take a quick safety backup first
.\scripts\backup_database.ps1

# 2. Pull latest code from GitHub
git pull origin main

# 3. Update backend dependencies, migrations & static files
cd D:\AttendSure\backend
.\venv\Scripts\pip.exe install -r requirements.txt
.\venv\Scripts\python.exe manage.py migrate --noinput
.\venv\Scripts\python.exe manage.py collectstatic --noinput

# 4. Rebuild production React web portal
cd D:\AttendSure\web
npm ci
npm run build

# 5. Restart backend (and reload Nginx config if deploy\nginx.conf changed)
cd D:\AttendSure
.\scripts\manage_backend_service.ps1 -Action restart
```

### Troubleshooting Table

| Symptom | Cause & Exact Fix |
|---|---|
| `nginx: bind() to 0.0.0.0:80 failed` | Another app (IIS or Vite dev server) is using Port 80. Run `net stop w3svc` (Admin PowerShell) or find the app with `Get-NetTCPConnection -LocalPort 80`, close it, then run `Start-ScheduledTask -TaskName "AttendSureNginx"`. |
| `502 Bad Gateway` on `https://attendsure.app` | Nginx or the Django backend isn't running locally. Run `.\scripts\manage_backend_service.ps1 -Action status` and `Start-ScheduledTask -TaskName "AttendSureNginx"`. Check `backend\logs\backend_server.log` and `C:\nginx\logs\error.log`. |
| `psql` fails on `SET transaction_timeout = 0;` during import | The teammate installed PostgreSQL 16 or earlier instead of **PostgreSQL 18**. Install PostgreSQL 18 and re-run `setup_24x7_server.ps1 -ForceResetDb`. |
| Cloudflare Zero Trust shows **2 connectors** | The old PC is still running `Cloudflared`! Immediately run `Stop-Service Cloudflared; Set-Service Cloudflared -StartupType Disabled` on the old PC. |
| Mobile App gets `403` on 4G/5G while Web works | Turn **OFF** **Bot Fight Mode** in Cloudflare Dashboard → **Security → Bots**. |
| Printed Student QR IDs say "Invalid QR Code" | `backend\.env` on the teammate's PC has a different `SECRET_KEY` than the old PC. Copy the exact `SECRET_KEY` from `backend.env` in the handover bundle and restart the backend. |
| Need to rotate the Cloudflare Tunnel Token | In `one.dash.cloudflare.com` → **Networks → Tunnels**, delete the old tunnel or create a new tunnel pointing `attendsure.app` & `www.attendsure.app` to `http://127.0.0.1:80`, then run `cloudflared service uninstall` followed by `cloudflared service install <NEW_TOKEN>`. |
