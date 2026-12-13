# ShiftReady 2.4 — server package

Pre-shift readiness checks for the **Berri Gas Plant project technician team**.
One Node.js service holds the API, the database and the phone app. Supervisors open it in the
phone browser and install it to the home screen; nothing is installed from an app store.

Contact: Taiwo Adenusi · taiwo.adenusi@aramco.com

> ShiftReady is a screening aid that prompts a conversation. It is not a medical device, and its
> camera readings are unvalidated estimates. Use it alongside the plant heat stress procedure,
> not instead of it.

---

## 1. What is in the package

| Path | What it is |
|---|---|
| `server.js` | Starts the service (HTTP, or HTTPS when a certificate is given), housekeeping every 6 hours, nightly backups |
| `src/app.js` | The API: sign-in, users, sessions, technicians, consent, checks, actions, settings, exports, alerts, backups, audit log |
| `src/store.js` | The database as a SQLite file (built into Node.js 22, no separate database server) and the upgrade from 2.0/2.1 |
| `src/store-pg.js` | The same database on PostgreSQL, used when `DATABASE_URL` is set (container platforms without a lasting disk) |
| `src/alerts.js` | E-mail (SMTP) and webhook alerts on a Check in result |
| `src/backups.js` | Nightly and on-demand backups with retention |
| `public/` | The phone app: screens, camera analysis, Arabic text, offline queue, service worker, icons, fonts |
| `public/core.js` | Scoring, shifts, rechecks and analytics, shared by the phone and the server |
| `scripts/backup.js` | Manual backup from the command line |
| `test/` | 19 automated tests (`npm test`); 22 with `TEST_DATABASE_URL` set to an empty PostgreSQL test database |
| `Dockerfile`, `docker-compose.yml`, `.env.example` | Container build and run files |

### How it fits together

```
 Phone browser (installed app)            Company server
 ┌─────────────────────────────┐   HTTPS  ┌────────────────────────┐   ┌──────────────┐
 │ Face scan runs ON the phone │ ───────► │ Reverse proxy (TLS)    │──►│ ShiftReady   │──► SMTP relay / Teams webhook
 │ Video never leaves it       │          │ e.g. nginx / IIS / F5  │   │ Node.js :8080│     (Check in alerts only)
 │ Offline queue for checks    │ ◄─────── │                        │   │ SQLite /data │──► /data/backups (nightly)
 └─────────────────────────────┘          └────────────────────────┘   └──────────────┘
```

Only the numbers from a check go to the server (scores, pulse estimate, answers). No video, images
or face data are uploaded or stored anywhere.

---

## 2. Features

**Accounts**
- **Named users in two roles**: contractor supervisors (run checks, log actions) and compliance
  (review, manage people and settings). Every check, action and audit entry shows who did it.
- Sign-in with a user ID and PIN. PINs are stored hashed (scrypt). New users get a temporary PIN and
  must choose their own at first sign-in. Five wrong PINs lock that user ID for 60 seconds; 20 failed
  sign-ins from one device lock it for 10 minutes.
- Compliance adds users, renames them, resets PINs and deactivates leavers (which signs them out at once).
  At least one compliance account always stays active.
- **Sign out devices**: each user can sign out their other devices; compliance can sign out everyone
  (lost phone, PIN may be known). Changing a PIN signs out the person's other devices.

**The check**
- **Three ways to take the pulse**, chosen per check (compliance sets the default):
  - **Finger on camera** (default): the fingertip covers the phone's back camera and flash for 10 seconds; the
    flash turns on by itself where the browser allows it (Chrome and Samsung Internet on Android). The light
    through the finger carries a far stronger pulse signal than the face, so this is the most reliable phone method.
  - **Pulse oximeter**: the supervisor types the pulse and, optionally, the oxygen level (SpO2). An oxygen level
    below 95% lowers the body-signals score and below 92% gives a Check in result with advice to see the clinic.
  - **Face scan** (experimental): 10 seconds facing the front camera; works only in good, even light.
  - A weak finger or face reading at 10 seconds keeps scanning for up to 10 more seconds; a reading that is still
    weak is refused rather than guessed, with the frame rate and signal strength shown.
- Reaction test, hydration and heat questions, result with advice.
- **Camera consent** (face scan only): before a technician's first face scan, the supervisor reads the consent notice
  (English and Arabic, editable by compliance) and records the answer. A technician who declines is
  checked with the finger scan or an oximeter instead; the server refuses a face scan for them.
- **Without a pulse reading**: when no method works, the check goes ahead with a recorded reason; the score
  re-weights the other four areas.
- **Rechecks**: "Hydrate and recheck in 30 minutes" and "Rest break in a cooled shelter, then recheck"
  set a recheck time, shown as due and then overdue on the Team, Check and Actions tabs. The recheck is
  linked to the first check and its result replaces it for the day.
- **Day and night shifts**: each technician belongs to a shift; screens show one shift at a time. A
  night-shift check after midnight counts towards the day the shift started.
- **Arabic**: the technician-facing screens (consent, scan, reaction test, questions, result, advice,
  check-in chat, breathing exercise) switch between English and Arabic with a right-to-left layout.
  Supervisor and compliance screens stay in English.
- Offline working: a check saved without signal is kept on the phone and uploads by itself, never twice.

**Oversight**
- Overview with daily figures and findings; Analysis by area, status mix, heat relation, comparison.
- **Reports**: weekly and monthly team reports and a 30-day report per technician, on screen, printed or
  saved as PDF (two A4 pages for a month), or copied as text.
- **Alerts**: on a Check in result, an e-mail to the compliance addresses and/or a post to a Teams or
  chat webhook. Alerts name the technician, time, shift, supervisor and action, and carry **no scores
  or health readings**. Compliance can send a test alert.
- Privacy switch: compliance can hide scores from supervisors; the server removes them before sending.
- Audit log of sign-ins, PIN and user changes, settings, roster changes, consent, checks, actions,
  alerts, exports, backups and deletions. CSV exports of checks, actions, technicians, users and audit
  (protected against spreadsheet formula injection).

**Automatic weather and heat forecast** (new in 2.4)
- Every 30 minutes the server fetches the site temperature, humidity and a 12-hour forecast from
  Open-Meteo (open-meteo.com) for the site location (Berri Gas Plant: 26.96, 49.595 by default).
- The Heat tab shows the heat index now, the forecast for the next hours with its peak, and when the
  weather was last updated; "Update now" fetches it at once. Checks use the live temperature and humidity.
- The Team tab shows a banner when the forecast heat index will reach Extreme caution or worse.
- If the weather cannot be fetched, the last good values stay and the Heat tab says so; typed values
  still work. Compliance can switch automatic weather off or change the location in Settings.
- Free Open-Meteo use is for non-commercial use and needs the attribution shown in the app (CC BY 4.0).
  For production use at Aramco, IT should take an Open-Meteo commercial plan and set `WEATHER_API_KEY`,
  or keep automatic weather off. The server needs outbound HTTPS to `api.open-meteo.com`
  (or `customer-api.open-meteo.com` with a key).
- Forecasts can be wrong; the site thermometer and the plant heat stress procedure take priority.

**Administration**
- **Roster import** from a CSV file (`name, badge, shift`), with a preview; duplicates are skipped.
- **Nightly backups** kept on the server (newest 14 by default), plus "Back up now" in Settings.
- Retention applied automatically (30 days to 3 years).
- **Help and user guide** inside the app (the ? button), with sections for supervisors and compliance.
- Server-checked scores, security headers, a required request header against cross-site requests,
  HttpOnly SameSite session cookies, 12-hour idle and 24-hour total session limits.

---

## 3. Deploy (recommended: container behind the plant HTTPS proxy)

Phones only allow the camera on a secure (HTTPS) address, so the service must be reached over HTTPS.

1. **Get approvals first** (see section 9).
2. On a Linux server with Docker, copy this folder and set the starting PINs and, if wanted, e-mail:
   ```bash
   cp .env.example .env        # then edit it
   docker compose up -d --build
   docker compose ps           # should show "healthy" after ~30 s
   docker compose logs         # first lines show whether e-mail, webhook and backups are on
   ```
3. **Point the reverse proxy at it.** Example for nginx, with the company certificate:
   ```nginx
   server {
     listen 443 ssl http2;
     server_name shiftready.bgp.example.aramco.com;      # use the name IT assigns
     ssl_certificate     /etc/ssl/certs/shiftready.crt;
     ssl_certificate_key /etc/ssl/private/shiftready.key;
     client_max_body_size 1m;
     location / {
       proxy_pass http://127.0.0.1:8080;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_set_header X-Forwarded-Proto https;
     }
   }
   server { listen 80; server_name shiftready.bgp.example.aramco.com; return 301 https://$host$request_uri; }
   ```
4. Open the address on a phone on the company network or VPN. Sign in with user ID **compliance** and
   the starting compliance PIN (from `.env`, or printed once in `docker compose logs`), and choose a new PIN.
5. Under **People → ShiftReady users**, add each compliance officer and contractor supervisor by name
   with a temporary PIN. Then deactivate the starting **supervisor** account, or keep it as a spare.
6. Under **People → Technicians**, import the roster from CSV or add people one by one, with their shift.
7. Under **Settings**: replace the five work/rest plan texts with the plant heat stress procedure, check
   the shift start times, have the consent notice approved in both languages, and enter the alert
   e-mail addresses. Send a test alert.

### Without Docker

Node.js 22.13 or newer is needed (it includes the SQLite database).
```bash
npm ci --omit=dev
npm test                      # optional: 19 tests
TRUST_PROXY=1 COOKIE_SECURE=1 INITIAL_COMPLIANCE_PIN=7391 INITIAL_SUPERVISOR_PIN=4826 npm start
```
Run it as a service (systemd, or a Windows service wrapper) so it restarts after a reboot.

### Direct HTTPS without a proxy

Set `TLS_CERT` and `TLS_KEY` to the certificate and key files; the service then listens on HTTPS itself.

### Deploy on SnapDeploy (or another container platform)

SnapDeploy runs the container on its own `https://….snapdeploy.dev` address, so the live camera works on
phones. Its containers have no lasting disk, so ShiftReady keeps its data in a PostgreSQL add-on.

1. In SnapDeploy, **Add-ons → Add Service → PostgreSQL** (from $29 a month; a $1 trial runs for 12 hours).
   Daily backups with 30-day retention are included. It gives the app `DATABASE_URL` automatically.
2. **New Container → Deploy from GitHub**, connect GitHub and pick the ShiftReady repository. SnapDeploy
   builds the `Dockerfile`. Set the port to **8080** if it asks, and connect the PostgreSQL add-on.
3. Optional environment variables: `INITIAL_COMPLIANCE_PIN` and `INITIAL_SUPERVISOR_PIN` (otherwise random
   PINs are made), `PUBLIC_URL` (the app's address, for alert links), and the `SMTP_*` settings for e-mail.
4. **Deploy.** When it is live, open the container's **Logs** and find the line starting
   `First start.`: it gives the two starting PINs (shown once only). Then open the app's address on a phone.
5. The free tier puts the container to sleep after 15 minutes idle; the next visit wakes it in about
   60 to 90 seconds. Data is kept, because it lives in PostgreSQL. Always-On costs $12 a month.
6. Pushes to the repository redeploy automatically.

This puts ShiftReady on the public internet. Until IT security and data privacy have approved it, use it
with example data only, not real staff details.

**Test copy without PostgreSQL.** Leave out the add-on and set `TEST_MODE=true`, `INITIAL_COMPLIANCE_PIN` and
`INITIAL_SUPERVISOR_PIN`. ShiftReady then keeps its data in the container, which SnapDeploy wipes on every
redeploy and wake from sleep; each fresh start loads the example data again, and the two PINs work without
being changed. For trying the app only.

If the compliance PIN is ever lost, set `RESET_COMPLIANCE_PIN` to a temporary PIN, redeploy, sign in as
`compliance` (you must choose a new PIN), then delete the variable and redeploy.

### Upgrading from 2.0 or 2.1

Replace the program files and start it with the same data folder. On first start the database is
upgraded: the two shared accounts become users with the IDs **supervisor** and **compliance**, keeping
their PINs. Everyone signs in again with those IDs, and compliance then adds named users.
Make a backup first (section 6).

---

## 4. Settings (environment variables)

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | Port to listen on |
| `HOST` | `0.0.0.0` | Address to listen on |
| `DATA_DIR` | `./data` (`/data` in the container) | Where the SQLite database file lives |
| `DATABASE_URL` | – | PostgreSQL address (`postgres://user:pass@host:5432/db`); when set, ShiftReady uses PostgreSQL instead of the SQLite file |
| `DATABASE_SSL` | from the address | `true` to require a verified TLS connection, `no-verify` for TLS without checking the certificate, `false` for none; otherwise `sslmode=` in the address decides |
| `TLS_CERT`, `TLS_KEY` | – | Certificate and key files; when both are set the service uses HTTPS |
| `TRUST_PROXY` | off (`1` in the container) | Number of reverse proxies in front: lockouts and the audit log then see the real address, and the session cookie is marked Secure when the proxy says the visit is HTTPS |
| `COOKIE_SECURE` | on when HTTPS | `1` forces the Secure flag on the session cookie, `false` turns it off |
| `SESSION_IDLE_HOURS` | `12` | Sign-out after this much inactivity |
| `SESSION_MAX_HOURS` | `24` | Sign-out after this long in total |
| `INITIAL_COMPLIANCE_PIN` | random | PIN of user ID `compliance` on the very first start only |
| `INITIAL_SUPERVISOR_PIN` | random | PIN of user ID `supervisor` on the very first start only |
| `TEST_MODE` | – | `true` for a throwaway test copy: example data on every fresh start, starting PINs need no change. Never with real data |
| `RESET_COMPLIANCE_PIN` | – | Recovery: sets a temporary PIN for user ID `compliance` at start-up. Remove it straight after use |
| `WEATHER_API_KEY` | – | Open-Meteo commercial API key. Without it the free non-commercial service is used. Set to `none` on hosts that insist on a value |
| `SMTP_HOST`, `SMTP_FROM` | – | Mail relay and sender address; e-mail alerts are on when both are set |
| `SMTP_PORT` | `587` | Mail relay port |
| `SMTP_SECURE` | on for port 465 | `true` for TLS from the start (465), `false` for STARTTLS or plain |
| `SMTP_USER`, `SMTP_PASS` | – | Relay sign-in, if it needs one |
| `SMTP_TLS_REJECT_UNAUTHORIZED` | `true` | Set to `false` only for a relay with an internal certificate the server does not trust |
| `ALERT_WEBHOOK_URL` | – | Teams workflow or chat webhook that receives `{title, text}` JSON on a Check in result |
| `PUBLIC_URL` | – | The ShiftReady address, put as a link in alerts |
| `BACKUP_DIR` | `DATA_DIR/backups` | Where nightly backups go |
| `BACKUP_HOUR` | `2` | Site-time hour after which the day's backup is made |
| `BACKUP_KEEP` | `14` | How many backups to keep |
| `BACKUP_DISABLED` | – | `true` turns the built-in backups off (if IT backs up another way) |

The starting PINs are used once, when the database is created, and both must be changed at first sign-in.
Without `INITIAL_*_PIN`, ShiftReady makes random six-digit PINs and prints them once in the log
(`First start. Sign in with user ID 'compliance' and PIN …`).

---

## 5. Day-to-day

- **Supervisors**: Team shows who is ready on the shift; Check runs checks and rechecks; Actions lists
  rechecks, flagged technicians without an action, and the log. The ? button opens the user guide.
- **Compliance**: Overview (figures, findings, reports), Analysis, People (technicians, users, import),
  Settings (scoring, shifts, consent notice, alerts, heat plan, backups, exports, security, audit log).

---

## 6. Backups and restore

With PostgreSQL (`DATABASE_URL`), backups are the database service's job (SnapDeploy's add-on keeps daily
backups for 30 days); the built-in backups below are for the SQLite file only.

The database is one file, `shiftready.db`, in the data folder. It runs in write-ahead mode, so
**do not copy the file while the service runs**. ShiftReady makes a consistent backup every night
(after `BACKUP_HOUR`, site time) into `DATA_DIR/backups` and keeps the newest `BACKUP_KEEP`.
Compliance can also tap **Settings → Backups → Back up now**. From the command line:

```bash
docker compose exec shiftready node --disable-warning=ExperimentalWarning scripts/backup.js
```
Copy the `backups` folder to the plant backup storage every day (it is inside the data volume).

**Restore:** stop the service, replace `shiftready.db` in the data folder with the backup file
(delete any `shiftready.db-wal` and `shiftready.db-shm` beside it), start the service.

---

## 7. Phones

- Open the HTTPS address in Chrome (Android) or Safari (iPhone), sign in, then
  **Profile → Install ShiftReady** (Android) or **Share → Add to Home Screen** (iPhone).
- Allow the camera when asked. If the camera is blocked, **Record a clip** uses the phone's own
  camera app and analyses the video the same way.
- The face model (about 2.5 MB) downloads on the first scan and is then kept on the phone.
- **Finger scan**: rest the fingertip lightly over the back camera and the flash, without pressing; keep hand and
  phone still, ideally resting on a surface, for 10 seconds. On an iPhone the browser cannot switch the flash on,
  so use good light behind the finger, or a pulse oximeter.
- **Face scan**: good light on the face, no strong backlight, phone held still, 10 seconds.
- A 10-second face scan measures pulse only. Breathing, eye closure and blink rate need a scan of 20 seconds or
  more; compliance can set the scan length (10 to 60 seconds) under Settings.

---

## 8. Tested here

- 25 automated tests, 28 with PostgreSQL: the API tests run on both SQLite and PostgreSQL. They cover scoring, the check without a face scan, shift days, roster CSV parsing, heat index,
  camera signal analysis (10-second scans, noise rejection), CSV safety, time zones, and the full API
  (named users and roles, lockout, PIN resets, deactivation, signing out devices, consent, rechecks,
  privacy redaction, duplicate protection, import, alerts, exports, session expiry, purge), the upgrade
  of a 2.1 database, nightly backups, alert delivery to a real SMTP conversation, finger and oximeter pulse,
  and the weather service (forecast parsing, saving, failure handling, the off switch) with a stand-in for Open-Meteo.
- Weather screens checked in a phone-sized browser with forecast data and with the service unreachable.
  The live Open-Meteo service itself could not be reached from the test machine; its documented response
  format was used. After deploying, open Heat and check it says "Live weather from Open-Meteo, updated …".
- A browser run of the whole app on a phone-sized screen against the real server and a local mail
  server: first sign-ins, example data, CSV import with a duplicate skipped, adding a user, alert
  settings and a test e-mail, a backup, weekly and technician reports, the help guide, a new supervisor's
  first sign-in, consent recorded in Arabic, a live 10-second camera scan in Arabic, a Check in result
  with the alert e-mail received, a recheck without the face scan, and both shifts. No browser errors.
  The monthly report prints as two A4 pages.
- On PostgreSQL: the whole browser run above passed against a PostgreSQL server, the data (users, roster,
  checks) was all there after a server restart, and the container started on a port chosen by the platform,
  reported healthy and printed the starting PINs once.
- Earlier releases: the container runs as a non-root user, its health check reports healthy, data
  survives a restart and backups pass an integrity check.

---

## 9. Before going live

- **IT security / cyber:** hosting, network zone, certificate, SMTP relay or webhook, vulnerability scan
  of the image, backup copy to plant storage.
- **Data privacy / legal:** this handles health-related screening information about contractor
  staff. Agree the purpose, who sees what, retention, and approve the consent notice in both languages.
- **Arabic text:** have a native speaker at the plant review the technician screens (`public/i18n.js`)
  and the Arabic consent notice before go-live.
- **Medical / occupational health:** agree the Ready / Caution / Check in thresholds, the recheck times
  and the actions that follow each result.
- **HSE / heat stress owner:** confirm the work/rest plan text for each heat band.
- **Contractor management:** the technicians' employer should agree to the checks.
- **Pilot first:** run alongside the current process for a few weeks and compare before relying on it.

---

## 10. API summary

All under `/api`. Every change needs the header `X-ShiftReady: 1` and the session cookie.

| Method and path | Who | Purpose |
|---|---|---|
| `GET /health` | anyone | Liveness check |
| `GET /session` | anyone | Current user, site, and which features the server has |
| `POST /login`, `POST /logout` | anyone | Sign in with `{login, pin}`, or out |
| `POST /pin` | signed in | Change own PIN |
| `POST /sessions/end-others` | signed in | Sign out my other devices |
| `POST /sessions/end-all` | compliance | Sign out everyone else |
| `GET /users`, `POST /users`, `PATCH /users/:id`, `POST /users/:id/pin` | compliance | Manage users |
| `GET /data?days=` | signed in | Settings, technicians, checks, actions, current shift |
| `PUT /settings` | compliance | Scoring, privacy, retention, shifts, consent text, alert addresses, heat plans |
| `POST /weather/refresh` | signed in | Fetch the weather now (compliance at any time; supervisors at most once every 10 minutes while it is working) |
| `PUT /heat` | both | Today's conditions and the hourly outlook |
| `POST /technicians`, `POST /technicians/import`, `PATCH /technicians/:id` | compliance | Add, import, edit, deactivate, clear baseline |
| `POST /technicians/:id/consent` | both | Record camera consent (`given` or `declined`) |
| `POST /checks` | supervisor | Save a check or recheck (server recomputes the score) |
| `POST /actions` | supervisor | Log a follow-up action |
| `POST /alerts/test` | compliance | Send a test alert |
| `GET /backups`, `POST /backups` | compliance | Backup status; back up now |
| `GET /audit`, `GET /export/{checks,actions,technicians,users,audit}.csv` | compliance | Audit log and exports |
| `POST /example-data` | compliance | Training data, only into an empty database |
| `POST /purge` | compliance | Delete records past the retention period |
