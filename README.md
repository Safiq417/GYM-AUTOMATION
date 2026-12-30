# GymPilot Pro — Gym Automation & Management

Single-gym management app with members, attendance check-ins, dues/receipts, expenses/cash profit, leads, follow-ups, Reception mode, live Excel reports (7 sheets), encrypted daily backups, and optional WhatsApp Business automation (Interakt / Meta Cloud API).

Zero npm dependencies. Requires **Node.js 24+**.

## Run Locally (Windows)

```cmd
cd Client
node app\server.cjs --open
```

Open `http://127.0.0.1:4387`.

## Deploy on Render (Demo / Live Check)

1. Connect this GitHub repo to Render as a **Web Service** (or use `render.yaml` Blueprint).
2. Build Command: *(leave empty)*
3. Start Command: `node Client/app/server.cjs`
4. Environment variables (auto-set by `render.yaml`):
   - `NODE_VERSION=24`
   - `GYMPILOT_HOST=0.0.0.0`
   - `GYMPILOT_ALLOW_REMOTE_SETUP=1`
   - `GYMPILOT_HOME=/tmp/gympilot-data` *(ephemeral on Free tier — use a Persistent Disk path like `/var/data` for real live gyms)*
   - `GYMPILOT_ORIGIN` is auto-read from Render's `RENDER_EXTERNAL_URL`.
5. Health Check Path: `/healthz`

> **Note:** On Render's Free tier, data stored under `/tmp/gympilot-data` resets when the service sleeps/redeploys. Always attach a Persistent Disk (or use local install + external backups) for real gym records.

## Run Tests

```cmd
npm test
```
