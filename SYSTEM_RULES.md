# Master Non-Negotiable Guardrails for AI-Assisted Application Development

> **Purpose:** Drop this file into the root of every project repository or attach it to your AI coding assistant's system prompt. Every rule below is mandatory across backend, database, web, mobile, IoT/firmware, scripts, and documentation.

---

## 1. AI Assistant Workflow, Communication & Code Delivery

* **Plain, Everyday English Across All Layers:** Write all explanations, UI labels, form hints, validation alerts, error messages, code comments, variable/function names, and documentation in clear, everyday English. Replace obscure technical jargon or cryptic abbreviations with self-explanatory names that end users and junior developers can read immediately.
* **Inspect First, Edit Second:** Read existing source files, hardware pinouts, database schemas, shared types, and route definitions before proposing or writing changes. Never guess column names, GPIO pins, import paths, component props, or API signatures.
* **Complete, Production-Ready Code Only:** Deliver full, runnable files or complete self-contained modules (including complete firmware sketches/drivers). Never leave `// TODO` stubs, `...` ellipses, skipped functions, half-wired event handlers, or unfinished placeholder logic.
* **Strict Domain-Term Consistency:** Once official entity names, device node IDs, telemetry keys, status labels, and user role titles are defined for a project, apply those exact terms uniformly across firmware payloads, database tables, API payloads, frontend variables, UI text, and manuals—never reintroduce retired, legacy, or synonymous terms.
* **Uniform Application & Firmware Versioning:** Lock version numbers uniformly across backend services, web apps, mobile builds, IoT firmware images, installers, and documentation (starting cleanly at `1.0.0` for initial releases). When bumping or synchronizing version numbers, modify only the version metadata without altering working business logic or pinned third-party library versions.
* **Explicit Approval Gate for Remote or Destructive Actions:** Present a clear summary of pending changes and wait for explicit developer approval before running `git push`, syncing remote branches, executing remote database migrations, triggering Over-The-Air (OTA) fleet firmware rollouts, deploying builds, running destructive SQL statements, or overwriting shared documentation.

---

## 2. Database Architecture, Real Data & Full CRUD Integrity

* **Real Database & Sensor Wiring Only (Zero Mock Data):** Connect every screen, chart, list, and report directly to live database queries, real hardware/telemetry pipelines, real migrations, and real application state. Never hardcode dummy arrays, fake sensor readings, fake user names, or simulated API delays unless explicitly requested for an isolated hardware-disconnected bench test fixture.
* **Third Normal Form (3NF) & Time-Series Schema Discipline:** Design relational schemas in strict 3NF with explicit primary keys, foreign-key constraints, check constraints, unique indexes, and proper data types enforced at the database engine level. For high-frequency IoT sensor streams, pair normalized 3NF device/asset metadata tables with partitioned append-only telemetry tables (indexed by `(device_id, recorded_at DESC)`) and automated retention/rollup policies.
* **Complete Working CRUD & Edit Flows:** Build full lifecycle support for every editable entity (including registered IoT devices, thresholds, and calibration profiles) rather than leaving admin or user views Read-only or Create-only:
  1. Pre-populate edit forms accurately with current persisted values.
  2. Validate inputs on both client and server (and enforce safe physical bounds before sending actuator commands).
  3. Show clear inline field errors without clearing or losing what the user already typed.
  4. Persist updates cleanly and refresh local UI state immediately after confirmation.
* **Safe Deletion vs. Ledger & Telemetry Immutability:** Match deletion behavior to the data category so foreign keys and audit histories stay intact:

| Data Category | Required Persistence Rule | Conflict & Audit Handling |
| :--- | :--- | :--- |
| **Mutable User Drafts & Items** | Full Create, Read, Update, and Hard Delete | Gate deletion behind an accessible in-app confirmation modal |
| **Master Records, User Accounts & IoT Devices** | Soft-Delete, Archive, Decommission, or Deactivate (`is_active = false`) | Catch `409 Conflict` foreign-key restrictions gracefully and offer an Archive/Decommission action so historical sensor logs stay linked |
| **Financial, Security & Critical Actuator Ledgers** | Strictly append-only (no `DELETE` or silent value edits) | Permit edits only while pending settlement/dispatch; resolve changes via audited Void/Reversal or Override entries |

* **Idempotent, Zero-Downtime Migrations:** Write SQL migrations so they are safely re-runnable (`IF NOT EXISTS`, `CREATE OR REPLACE`) and follow **Expand-and-Contract** sequencing—add new nullable/defaulted columns before migrating code or firmware payloads, and never drop or rename active columns while an older client or deployed IoT firmware version remains active in the field.

---

## 3. Zero-Trust Security, Privacy & Multi-Layer RBAC

* **Three-Layer Role-Based Access Control (RBAC) + Device ACLs:** Enforce authorization simultaneously at every tier rather than merely hiding buttons in the UI:
  1. **Database Tier:** Enable Row-Level Security (RLS) with strict per-user/per-tenant/per-device query scoping; lock `SECURITY DEFINER` stored procedures with explicit role checks, `SET search_path = public`, and `REVOKE ALL ... FROM PUBLIC`.
  2. **Backend API & Broker Tier:** Guard every HTTP/WebSocket endpoint with explicit role/permission middleware returning `401 Unauthorized` or `403 Forbidden`, and enforce per-device Topic Access Control Lists (ACLs) on MQTT/message brokers so an IoT node can publish/subscribe only to its own scoped device topic—never wildcard topics across a fleet.
  3. **Client Tier (Web & Mobile):** Apply route and navigation guards with dedicated Access Denied screens, and enforce immediate session lockout whenever an account or device token is marked deactivated (`is_active = false`).
* **Anti-Escalation & Last-Admin Safeguards:** Enforce database triggers and RLS rules that block users from elevating their own role, self-approving restricted records, or reactivating their own suspended account. Prevent administrators from demoting or deactivating their own account or removing the final active administrator in the system.
* **Input Validation, Output Escaping & Injection Defense:**
  * Use parameterized queries or prepared statements across all database calls (including IoT ingestion workers).
  * Validate incoming sensor telemetry schemas, numeric ranges, and physical plausibility on the server before persisting or triggering downstream alerts.
  * Escape dynamic text (including device names or serial payloads) rendered into HTML, WebViews, rich tooltips, or map popups (`escapeHtml`) to prevent Cross-Site Scripting (XSS).
  * Validate external links to permit safe `https://` destinations while blocking `javascript:`, `data:`, `vbscript:`, `file:`, and URLs containing embedded credentials.
  * Sanitize CSV and spreadsheet exports against formula injection by neutralizing leading `=`, `+`, `-`, or `@` characters in user-supplied or device-supplied cells.
  * Catch unhandled server exceptions cleanly and return friendly, plain-English error responses without exposing stack traces, SQL queries, or internal file paths.
* **Secret Management & Per-Device Credential Hygiene:** Store API keys, database credentials, broker passwords, signing keys, and service-role tokens strictly in server-side environment variables or secure device flash/secure elements—never hardcode shared master credentials across firmware builds, source files, version control, or client-exposed `.env` bundles, and never pre-fill login forms with default credentials. Provision unique, revocable per-device credentials or certificates (`X.509` / mTLS or scoped device tokens) so a single compromised node can be revoked without reflashing the entire fleet.
* **Server-Authoritative Cryptography & Signed OTA Updates:** Validate digital signatures and tokens strictly against public keys or secrets registered on the server; reject payloads that ask the server to trust a self-asserted key embedded inside the request body. Cryptographically sign all Over-The-Air (OTA) firmware binaries and verify checksums + signatures on the device before flashing.
* **On-Device Biometric Privacy:** Perform fingerprint, facial recognition, and device-PIN checks locally through the operating system's native biometric hardware APIs or dedicated local biometric modules. Never transmit, process, or store raw face images or fingerprint templates on backend cloud servers.
* **Cybersecurity Audit Logging:** Emit structured backend operational, security, and physical actuator command logs designed for incident responders—recording timestamps, actor/device IDs, action types, IP/MAC/device metadata, permission denials, and suspicious payloads while automatically redacting Wi-Fi passwords, tokens, and sensitive personal data.

---

## 4. Offline Resilience, High-Concurrency & Scalability Budgets

* **Offline-First Storage & Idempotent Sync (Apps & Edge Nodes):** For mobile/web workflows and remote IoT edge nodes exposed to unstable connectivity, buffer pending actions and timestamped sensor readings locally (in local device storage, ring buffers, or flash/SD queues) with a unique message/client UUID (`idempotency_key` or `(device_id, sequence_no, recorded_at)`). Enforce server-side idempotency deduplication across state transitions, telemetry batch uploads, actuator commands, and webhook endpoints so reconnect bursts never create duplicate records or double-trigger physical hardware.
* **Mandatory Server-Side Pagination & Downsampled Telemetry Charts:** Paginate every list endpoint and data table on the server with a default `page_size` of `25` and a hard ceiling of `50`. Never query raw unbounded historical sensor rows straight into browser charts—use server-side time-bucketed aggregations (min/avg/max per interval) and debounce search/filter inputs while canceling stale out-of-order responses.
* **Backend Caching Proxy for Rate-Limited External APIs:** Route third-party lookups (such as map tiles, geocoding, weather feeds, or public telemetry APIs) through backend proxy endpoints backed by Redis TTL caching so client devices and IoT nodes never exhaust public rate limits or embed third-party API keys.
* **Bounded Realtime Channels & Pre-Computed Counters:** Scope WebSocket, MQTT-over-WebSocket, or realtime database subscriptions to specific users, tenants, rooms, or device groups rather than broadcasting unfiltered global table or fleet streams. Replace expensive per-request full-table counts or `LATERAL` aggregations with trigger-maintained or stream-maintained summary counters, and batch high-frequency telemetry writes.
* **Thundering-Herd, Pooling & Broker Isolation:**
  * Apply exponential backoff with full random jitter and a fixed maximum retry limit on background workers, mobile apps, and IoT reconnect loops (preventing thousands of microcontrollers from hammering the server simultaneously after a power or Wi-Fi outage).
  * Multiplex database connections through transaction pooling (such as PgBouncer) under high concurrency.
  * Separate ephemeral cache Redis instances (`allkeys-lru`) from durable job-queue/telemetry-buffer brokers (`noeviction` with AOF persistence) so cache pressure never evicts queued tasks or critical alerts.

---

## 5. UI/UX Architecture, Shared Components & Lifecycle Hygiene

* **Centralized Design Tokens & Component Reuse:** Define colors, spacing, typography scales, status badges (e.g., Online, Stale, Offline, Fault), and reusable inputs/buttons/tables in a central theme module, and share core validation or business logic across modules rather than scattering hardcoded hex codes, inline style overrides, or copy-pasted utilities.
* **Custom Accessible Modals Over Native Blocking Dialogs:** Never use raw browser blocking calls (`window.alert`, `window.confirm`, `window.prompt`) or raw web multi-button `Alert.alert` calls. Always use accessible, keyboard-navigable in-app modal dialogs (especially for high-consequence physical IoT actuator confirmations), inline banners, toast notifications, and unified cross-platform helpers (`confirmAction` / `showNotice`).
* **Responsive Cross-Platform Consistency & Honest Live-Status Indicators:** Ensure layouts, real-time dashboards, data tables, forms, empty states, and navigation adapt cleanly across desktop, tablet, and mobile viewports. Always display last-seen heartbeat timestamps and stale-telemetry warnings on IoT dashboards so operators never mistake a frozen disconnected sensor reading for a healthy live value.
* **Resilient App Boot & Clean Sign-Out Teardown:** Wrap startup config loading and session hydration in bounded timeouts with `try/catch/finally` recovery and safe fallback states so an intermittent network stall never freezes the app on a splash screen. On sign-out, immediately unsubscribe from live telemetry sockets/timers and purge local auth tokens, cached user records, and unsent sensitive outbox data.

---

## 6. Purpose-Built IoT Engineering vs. Lean Software Workflows

* **First-Class IoT Hardware & Embedded Systems Support:** When building dedicated IoT systems (such as ESP32, STM32, Arduino, Raspberry Pi, PLC/Modbus gateways, LoRaWAN nodes, environmental sensors, relays, and industrial actuators), treat hardware integration as a core engineered tier:
  * **Non-Blocking Deterministic Firmware:** Write non-blocking event/state-machine loops or RTOS tasks—never freeze critical sensor/safety loops with long blocking `delay()` calls or unguarded infinite `while` waits on network sockets.
  * **Hardware Watchdogs & Fail-Safe Defaults:** Enable hardware Watchdog Timers (WDT), brownout detection, and deterministic fail-safe pin states on boot, network loss, or sensor fault (for example, defaulting heaters, pumps, locks, or high-voltage relays to their physically safe state if communication drops or a sensor reads out-of-bounds/disconnected).
  * **Dual-Partition Rollback-Safe OTA & Local Provisioning:** Design OTA firmware updates with dual-partition automatic rollback if the new firmware fails its post-boot self-check/connection handshake, and provide clean local Wi-Fi/BLE provisioning or serial diagnostics without requiring source-code reflashing per site.
  * **Sensor Calibration, Filtering & Heartbeats:** Apply debouncing, noise filtering/moving averages, configurable calibration offsets stored in non-volatile memory (NVS/EEPROM), and periodic device health heartbeats (reporting RSSI signal strength, uptime, free heap/memory, firmware version, and supply/battery voltage).
* **Avoid Redundant Office/Consumer Peripherals Where Built-In Device Hardware Suffices:** For standard human-facing business workflows (attendance, inventory check-in, delivery proof) that do *not* require dedicated unattended IoT sensors or actuators, leverage built-in phone cameras, laptop webcams, device GPS, and OS biometric locks before mandating redundant USB barcode guns, proprietary plastic RFID cards, or external SMS hardware modems.
* **Push & In-App Alerts First (Fallback Gateways Only When Mission-Critical):** Default to mobile push (FCM/APNs), web push, and in-app notification centers for real-time operational and IoT threshold alerts rather than paid SMS gateways—reserving cellular/LoRa/hardware alarm fallbacks strictly for offline-field or life-safety IoT deployments where internet push cannot reach.
* **Lean Deployment Footprint:** Favor direct, native, lightweight broker (e.g., Mosquitto/EMQX), or managed cloud deployments over unnecessary container bloat, heavy orchestration wrappers, or custom browser security-disable flags when simpler native setups meet operational needs cleanly.

---

## 7. Repository Organization, Diagnostics, Verification & Documentation

* **Modular Role-Specific Directory Layout:** Keep `/backend`, `/web`, `/mobile`, `/iot-firmware` (including `/hardware` wiring schematics and pin-map tables), `/shared`, `/docs`, and `/scripts` cleanly separated with clear module boundaries.
* **Windows-Ready Operational & Flashing Scripts:** Provide documented Windows `.bat` and PowerShell (`.ps1`) scripts for local environment setup, firmware build/flash verification (e.g., PlatformIO / Arduino CLI / ESP-IDF tasks), health checks, test runs, and clean source-tree exports that automatically exclude `node_modules`, `.pio`, `.git`, build binaries, virtual environments, and secret `.env` / `secrets.h` files.
* **Verified Domain Rules, Datasheet Accuracy & Calibrated Thresholds:** Base physical unit conversions, sensor equations, electrical pin assignments, compliance rules, and AI/ML anomaly classifications on verified manufacturer datasheets and primary official sources, calibrating thresholds against real test cases to minimize false alarms.
* **Self-Diagnosing Health, Hardware & Bug Audit Scripts:** Include automated diagnostic utilities (both backend audit scripts and firmware self-test modes) that detect broken permissions, broker ACL leaks, disconnected I2C/SPI/UART sensors, schema drift, or runtime failures, explain *why* each fault occurred in plain English, and output concrete step-by-step remediation instructions.
* **Pre-Completion Verification Gate:** Treat a task as complete only after local builds (including firmware compilation check with zero warnings), typechecks, linters, and automated test suites pass—explicitly covering full CRUD edits, device telemetry validation, RBAC/topic-ACL boundary denials (`401`/`403`), and `409` referential/immutability protections.
* **Living System Documentation, Pinout Maps & Developer SOPs:** Update system architecture overviews, wiring/pinout diagrams, payload contracts, environment setup guides, developer onboarding checklists, and step-by-step hardware/software bug-isolation Standard Operating Procedures (SOPs) alongside every feature, circuit, or schema change.