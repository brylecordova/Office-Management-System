# CivicDesk Office Operations

Integrated office operations platform featuring walk-in client management, printable certificates of appearance, QR-based client queuing, lobby news portal, supply inventory tracking, internal requests, real-time staff chat, tamper-resistant clock-drift protection, and an Android companion APK powered by Capacitor.

---

## Requirements & Versions

| Requirement | Recommended Version | Notes |
| --- | --- | --- |
| **Node.js** | **24.x** (`>= 24.0.0`) | Required by `@capacitor/cli` v9 and used in all GitHub Actions workflows. |
| **npm** | Bundled with Node 24 | Or Bun (a `bun.lock` is also present). |
| **Java (JDK)** | **21** (Temurin / OpenJDK) | Required only for building the Android APK locally or via CI. |
| **Android SDK** | Platform **37**, Build-Tools **37.0.0** | Installed automatically in GitHub Actions; needed only for local APK builds. |
| **MongoDB** | Optional (6+ / Atlas) | Falls back cleanly to a local file store (`data/`) when `MONGODB_URI` is not set. |

> **Important:** Do **not** use Node.js 20 or 22 if you plan to run Capacitor CLI (`npx cap ...`) or build the Android APK. `@capacitor/cli@9` requires **Node.js 24.0.0 or newer**.

To check your installed versions:

```bash
node -v   # Should print v24.x.x or higher
java -version # For Android builds, should print 21.x.x
```

---

## Key Features

- **Walk-In Client Management** — Desk intake, multi-purpose tracking, live elapsed timers, paginated logs, and printable **Certificates of Appearance**.
- **Number Queuing** — Station management with custom 2-letter prefixes, QR ticket generation, live public display board, and voice announcements.
- **Lobby News Portal** — Full-screen display for slides, images/media, and announcements (accessible via `?mode=portal`).
- **Supply Inventory** — Stock levels with automatic normal/restock/critical classification, assignments, stock movement logs, and low-stock alerts.
- **Internal Requests** — Inbox/Sent task routing with status tracking and taggable request cards inside staff chat.
- **Chat & Notices** — General and direct-message channels over WebSocket with unread badges, replies, and tagged request links.
- **Deep-Link Navigation & Highlight** — Clicking notifications, dashboard shortcuts, or tagged request cards navigates directly to the record and highlights it with a blink-and-glow pulse.
- **Security & Clock-Drift Protection** — `scrypt` password hashing, role-based module permissions, and automatic lockout when a client's system clock drifts past the configured threshold.
- **Android Mobile App (Capacitor)** — Full feature parity packaged as an Android `.apk` with live local push notifications, optional FCM background push, and in-app server address configuration (**Settings → Config**, available only inside the mobile app).

---

## Quick Start (Local Development)

### 1. Clone the Repository

```bash
git clone https://github.com/brylecordova/Office-Management-System.git
cd Office-Management-System
```

### 2. Switch to Node.js 24 (if using nvm)

```bash
nvm install 24
nvm use 24
```

### 3. Install Dependencies

```bash
npm install
```

*(If a `package-lock.json` is present, you can use `npm ci`.)*

### 4. Configure Environment Variables (Optional)

Copy `.env.example` to `.env` and fill in only the values you need:

```bash
cp .env.example .env
```

The server starts cleanly on `http://localhost:3000` even with no `.env` file using its built-in local storage fallback.

### 5. Start the Development Server

```bash
npm run dev
```

Open `http://localhost:3000` in your browser.

**Initial sign-in credentials:**
- Username: `admin`
- Password: `admin`

> Change the default `admin` password immediately after first login under **My Account → Change Password**.

---

## Production Run

Build the frontend bundle and start the Express + WebSocket server:

```bash
npm run build
NODE_ENV=production npm start
```

On Windows PowerShell:

```powershell
npm run build
$env:NODE_ENV="production"
npm start
```

The server listens on `0.0.0.0:3000` (or `PORT` if set), making it reachable from other devices on the same LAN.

---

## Available Scripts

| Command | Description |
| --- | --- |
| `npm run dev` | Starts the Express + WebSocket server with Vite middleware (`tsx server.ts`). |
| `npm run build` | Compiles the production frontend bundle into `dist/`. |
| `npm start` | Starts the production Node.js server (`node server.ts`). |
| `npm run lint` | Runs TypeScript typechecking (`tsc --noEmit`). |
| `npx tsx --test src/utils/officeLogic.test.ts` | Runs the unit test suite for core office logic. |
| `npm run preview` | Previews the built `dist/` bundle with Vite. |
| `npm run clean` | Removes `dist/` and `server.js`. |

---

## Environment Variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `PORT` | No | `3000` | HTTP and WebSocket port for the server. |
| `NODE_ENV` | No | — | Set to `production` to serve the built `dist/` SPA instead of Vite dev middleware. |
| `APP_URL` | No | Request origin | Public base URL used when generating QR ticket links. |
| `MONGODB_URI` | No | Local file store | MongoDB connection string. When omitted or unreachable, data persists locally in `data/`. |
| `CLOCK_DRIFT_THRESHOLD_SECONDS` | No | `300` (min `60`) | Allowed clock difference between client and server before locking the account. |
| `IT_SUPPORT_PASSCODE` | No | First-run setup | Server-side passcode protecting the IT Support unlock console. If unset, the panel lets you set one on first visit. |
| `FCM_SERVER_KEY` | No | — | Optional Firebase Cloud Messaging server key for background Android push notifications. |
| `CORS_ALLOWED_ORIGINS` | No | Capacitor origins | Comma-separated extra origins allowed to make cross-origin API requests (in addition to `http://localhost`, `https://localhost`, `capacitor://localhost`, `ionic://localhost`). |
| `GEMINI_API_KEY` | No | — | Optional server-side API key if configured. |

Never commit `.env` or secrets to GitHub.

---

## Special URLs & Shortcuts

| URL / Shortcut | Purpose |
| --- | --- |
| `/?mode=kiosk` | Self-service Visitor Kiosk |
| `/?mode=queue-display` | Full-screen Queue Display Board |
| `/?mode=queue-ticket&station=<ID>` | Mobile Queue Ticket view (opened by QR code) |
| `/?mode=portal` | Full-screen Lobby News Portal (no exit button) |
| `/it-unlock-911-4DN` | IT Support console to unlock accounts locked by clock drift |
| `Ctrl + Shift + U` / `Cmd + Shift + U` | Keyboard shortcut to open the IT Support unlock console |

---

## Android APK Guide

The Android app wraps the full CivicDesk web interface with **Capacitor** (`capacitor.config.json`) and adds:
- Native Android notification permissions & high-importance alert channel (`civicdesk-alerts`)
- Live WebSocket alerts delivered as real Android notifications with **tap-to-open** deep linking
- Optional background Firebase Cloud Messaging (FCM) support
- Cleartext HTTP access for LAN/localhost servers (`network_security_config.xml`)
- In-app **Settings → Config** to point the APK at any server IP or `.local` hostname

### Option A: Download the APK from GitHub Actions (Recommended)

You do **not** need Android Studio or Java installed locally to build the APK.

1. Push your changes to `main` or `master` (or go to the **Actions** tab → **Build Android APK** → **Run workflow**).
2. Wait for the **Build CivicDesk Android APK** job to finish with a green checkmark.
3. Click on the completed workflow run.
4. Under **Artifacts** at the bottom of the page, click **`CivicDesk-Mobile-APK`** to download the zip file.
5. Extract the zip to get **`CivicDesk-Mobile-debug.apk`**.
6. Transfer it to your Android phone, open it, allow **Install unknown apps** when prompted, and install.

*(Optionally, admins can also upload the `.apk` in the web app under **Android App** so staff can download it directly on the office LAN.)*

### Option B: Build the APK Locally

Requires **Node.js 24+**, **JDK 21**, and **Android SDK Platform 37** / **Build-Tools 37.0.0**.

```bash
npm install
npm run lint
npm run build

# Generate the android/ folder if it does not exist yet
npx cap add android
npx cap sync android

# Configure cleartext LAN access, permissions, and launcher icons
node scripts/prepare-android.mjs

# Compile the debug APK
cd android
chmod +x gradlew
./gradlew assembleDebug --no-daemon
```

The generated APK will be at:

```text
android/app/build/outputs/apk/debug/app-debug.apk
```

### Optional: Enable Background FCM Push Notifications

Without Firebase, the app delivers **live Android local notifications** whenever it is connected to your server via WebSocket (ideal for LAN/office deployments).

To also receive push notifications when the app is completely closed:
1. Create a Firebase project and add an Android app with package name **`gov.csc.civicdesk`**.
2. Download `google-services.json`.
3. Add the contents of `google-services.json` as a GitHub Repository Secret named **`GOOGLE_SERVICES_JSON`**.
4. Set `FCM_SERVER_KEY` in the server's `.env` file.
5. Re-run the **Build Android APK** workflow.

---

## Connecting the Mobile App to Your Localhost Server

1. Connect the **host computer** and the **Android phone** to the **same Wi-Fi / LAN**.
2. Start CivicDesk on the host computer (`npm run dev` or `NODE_ENV=production npm start`).
3. Find the host computer's address:
   - **Windows:** run `ipconfig` and look for `IPv4 Address` (e.g., `192.168.1.50`), or use `hostname` + `.local`.
   - **macOS:** System Settings → Network → Wi-Fi (or `scutil --get LocalHostName` + `.local`).
   - **Linux:** `hostname -I` or `<hostname>.local`.
4. Open the CivicDesk Android app and tap **Config** on the Sign In screen (or go to **Settings → Config** after signing in).
5. Enter your server address:
   - Example IP: `192.168.1.50:3000`
   - Example mDNS: `office-pc.local:3000`
   - Example HTTPS: `https://office.yourdomain.com`
6. Tap **Test Connection** to verify reachability, latency, and database engine.
7. Tap **Save & Connect**, then sign in with your staff account.
8. Go to **Settings → Notifications**, tap **Allow Notifications**, and optionally tap **Send Test Alert**.

---

## GitHub Actions Workflows

| Workflow File | Triggers | What It Does |
| --- | --- | --- |
| `.github/workflows/ci-and-mobile-prep.yml` | Push / PR (`main`, `master`) | Installs dependencies on Node 24, runs `npm run lint`, unit tests, production web build, and verifies `mobile/` companion files. |
| `.github/workflows/build-android-apk.yml` | Push / PR / Manual (`workflow_dispatch`) | Installs dependencies on Node 24 + Java 21 + Android SDK 37, builds `dist/`, syncs Capacitor, runs `scripts/prepare-android.mjs`, compiles the debug APK, and uploads `CivicDesk-Mobile-APK` (retained 30 days). |

---

## Repository Structure

```text
├── .github/workflows/      # CI & Android APK build workflows
├── mobile/                 # Companion push contract, Expo metadata, and default icons
├── scripts/
│   └── prepare-android.mjs # Configures Android manifest, LAN HTTP access, icons & optional FCM
├── server/                 # Database initialization (MongoDB + local fallback) & security utils
├── src/
│   ├── components/         # UI modules (Walk-In, Queuing, Inventory, Requests, Chat, Settings, Admin, etc.)
│   ├── utils/              # Shared logic, unit tests, server URL config, and mobile notifications bridge
│   ├── api.ts              # Fetch/WebSocket client using configured server address
│   └── App.tsx             # App shell, navigation, WebSocket listener & deep-link routing
├── capacitor.config.json   # Capacitor mobile app config (gov.csc.civicdesk)
├── server.ts               # Express REST API, WebSocket server, CORS & static SPA hosting
├── .env.example            # Example environment variables (no secrets)
└── package.json            # Dependencies and npm scripts
```

---

## Troubleshooting

- **APK cannot connect / "Connection timed out"**
  - Confirm both devices are on the same Wi-Fi/LAN (avoid guest Wi-Fi with client isolation).
  - Allow inbound TCP traffic on port **`3000`** in Windows Defender Firewall / macOS Firewall / `ufw`.
  - If `<computername>.local:3000` does not resolve on your Android version or router, use the numeric LAN IP (`192.168.x.x:3000`) instead.
- **`ERESOLVE` or Capacitor Node version errors**
  - Confirm `node -v` reports **v24.x.x** or higher.
  - Ensure `package.json` keeps `"esbuild": "^0.28.0"` (required by `vite@8` and `tsx`).
- **Account locked for clock drift**
  - Check that the client device's date and time are set to **Automatic / Network time**.
  - Unlock the account from `/it-unlock-911-4DN` (or press `Ctrl+Shift+U` / `Cmd+Shift+U`).
- **Push notifications not appearing on Android**
  - Open **Settings → Notifications** in the app and verify **Permission Status** is `granted`.
  - Check Android system settings to ensure battery optimization is not stopping notifications for **CivicDesk Mobile**.
