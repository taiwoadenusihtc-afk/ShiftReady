"use strict";
/* ShiftReady server. Configuration comes from environment variables; see README.md.
   Storage: PostgreSQL when DATABASE_URL is set (container platforms without a lasting disk),
   otherwise a SQLite file in DATA_DIR (company server). */
const http = require("node:http");
const https = require("node:https");
const fs = require("node:fs");
const path = require("node:path");
const { Store } = require("./src/store.js");
const { createApp, VERSION } = require("./src/app.js");
const { createAlerts } = require("./src/alerts.js");
const { createBackups } = require("./src/backups.js");
const { createWeather } = require("./src/weather.js");
const core = require("./public/core.js");

// Settings left as "", "none", "off", "false" or "-" count as not set (some platforms insist on a value for every variable).
const UNSET = /^\s*(|none|off|false|-|n\/a)\s*$/i;
const env = Object.fromEntries(Object.entries(process.env).filter(([, val]) => !UNSET.test(String(val))));
const DATA_DIR = path.resolve(env.DATA_DIR || path.join(__dirname, "data"));
const PORT = parseInt(env.PORT || "8080", 10);
const HOST = env.HOST || "0.0.0.0";
const tls = env.TLS_CERT && env.TLS_KEY;
const trustProxy = env.TRUST_PROXY || false;
// The session cookie is always marked Secure on HTTPS (directly, or through a proxy when TRUST_PROXY is set).
const cookieSecure = env.COOKIE_SECURE ? env.COOKIE_SECURE !== "false" : Boolean(tls);
const log = (m) => console.log(new Date().toISOString(), m);
// Starting PINs, used only when the database is created. Without them, random ones are made and printed once in the log.
const crypto = require("node:crypto");
const randomPin = () => String(crypto.randomInt(0, 1e6)).padStart(6, "0");
const pins = { supervisorPin: env.INITIAL_SUPERVISOR_PIN || randomPin(), compliancePin: env.INITIAL_COMPLIANCE_PIN || randomPin() };

async function openStore() {
  if (!env.DATABASE_URL) return new Store(path.join(DATA_DIR, "shiftready.db"), pins);
  const { PgStore } = require("./src/store-pg.js");
  for (let i = 1; ; i++) {              // the database may still be starting: keep trying for about two minutes
    try { return await PgStore.open(env.DATABASE_URL, Object.assign({ ssl: env.DATABASE_SSL }, pins)); }
    catch (e) {
      if (i >= 24) throw e;
      log(`PostgreSQL not reachable yet (${e.message}); retrying in 5 s`);
      await new Promise((r) => setTimeout(r, 5000));
    }
  }
}

async function main() {
  const store = await openStore();
  // TEST_MODE (for a throwaway test copy whose data resets): example data is loaded on every fresh start and the
  // starting PINs work without being changed. Never use it with real staff data.
  const testMode = env.TEST_MODE === "true";
  if (testMode && store.createdNow) {
    const ex = core.exampleData(await store.settings(), Date.now());
    await store.tx(async (tx) => {
      for (const t of ex.techs) await tx.putTech(t);
      for (const c of ex.checks) await tx.insertCheck(c, null);
      for (const a of ex.actions) await tx.insertAction(a);
    });
    for (const u of await store.users()) await store.setPin(u.id, u.login === "compliance" ? pins.compliancePin : pins.supervisorPin, false);
    await store.audit("system", "Test mode", "Example data loaded; starting PINs need no change");
    console.log("TEST MODE: example data loaded. Data resets whenever the container restarts. Do not enter real staff details.");
  }
  if (store.createdNow) {
    console.log("First start. Sign in with user ID 'compliance' and PIN " + (env.INITIAL_COMPLIANCE_PIN ? "from INITIAL_COMPLIANCE_PIN" : pins.compliancePin)
      + ", and user ID 'supervisor' and PIN " + (env.INITIAL_SUPERVISOR_PIN ? "from INITIAL_SUPERVISOR_PIN" : pins.supervisorPin) + (testMode ? ". (Test mode: no PIN change needed.)" : ". Both must be changed at first sign-in."));
  }
  // Recovery: RESET_COMPLIANCE_PIN sets a temporary PIN for user ID "compliance" (remove the variable afterwards).
  if (env.RESET_COMPLIANCE_PIN) {
    const u = await store.userByLogin("compliance");
    if (!/^\d{4,12}$/.test(env.RESET_COMPLIANCE_PIN)) console.log("RESET_COMPLIANCE_PIN must be 4 to 12 digits; ignored.");
    else if (!u) console.log("RESET_COMPLIANCE_PIN: there is no user ID 'compliance'; ignored.");
    else {
      await store.setPin(u.id, env.RESET_COMPLIANCE_PIN, true);
      if (u.active === false || u.active === 0) await store.updateUser(u.id, { active: true });
      await store.endSessionsFor(u.id);
      await store.audit("system", "PIN reset", "compliance, from RESET_COMPLIANCE_PIN at start-up");
      console.log("The PIN of user ID 'compliance' was reset from RESET_COMPLIANCE_PIN. Remove that variable now.");
    }
  }
  const alerts = createAlerts(env, log);
  // Built-in backups copy the SQLite file; a PostgreSQL service keeps its own backups.
  const backups = store.kind !== "sqlite" || env.BACKUP_DISABLED === "true" ? null : createBackups(store, {
    dir: path.resolve(env.BACKUP_DIR || path.join(DATA_DIR, "backups")),
    hour: Math.max(0, Math.min(23, parseInt(env.BACKUP_HOUR || "2", 10))),
    keep: Math.max(1, Math.min(365, parseInt(env.BACKUP_KEEP || "14", 10))), log,
  });
  // Automatic weather from Open-Meteo (WEATHER_API_KEY: commercial customer API). Compliance can turn it off in Settings.
  const weather = createWeather(store, { apiKey: env.WEATHER_API_KEY || "", log });
  const app = createApp(store, {
    cookieSecure, trustProxy, alerts, backups, weather, log,
    idleHours: parseFloat(env.SESSION_IDLE_HOURS || "12"), maxHours: parseFloat(env.SESSION_MAX_HOURS || "24"),
  });
  const server = tls
    ? https.createServer({ cert: fs.readFileSync(env.TLS_CERT), key: fs.readFileSync(env.TLS_KEY) }, app)
    : http.createServer(app);

  const bs = backups ? await backups.status() : null;
  server.listen(PORT, HOST, () => {
    console.log(`ShiftReady ${VERSION} on ${tls ? "https" : "http"}://${HOST}:${PORT}  storage: ${store.kind === "sqlite" ? "SQLite in " + DATA_DIR : "PostgreSQL"}`);
    if (!tls && !trustProxy) console.log("Note: phones only allow the camera on HTTPS. Use TLS_CERT/TLS_KEY or an HTTPS reverse proxy.");
    console.log(`Alerts: e-mail ${alerts.configured.email ? "on" : "off"}, webhook ${alerts.configured.webhook ? "on" : "off"}. Backups: ${bs ? bs.dir + " at " + bs.hour + ":00, keep " + bs.keep : store.kind === "sqlite" ? "off" : "by the database service"}`);
  });

  // Housekeeping every 6 hours: expire sessions, delete records past the retention period.
  async function housekeeping() {
    try {
      await store.pruneSessions(24 * 3600e3);
      const s = await store.settings();
      const cutoff = core.addDays(core.shiftOf(Date.now(), s).day, -s.retentionDays);
      const n = await store.purgeBefore(cutoff);
      if (n) await store.audit("system", "Old records deleted", `${n} records older than ${s.retentionDays} days`);
    } catch (e) { console.error("housekeeping failed", e); }
  }
  housekeeping();
  setInterval(housekeeping, 6 * 3600e3).unref();
  if (backups) { backups.tick(); setInterval(() => backups.tick(), 10 * 60e3).unref(); }
  weather.refresh(); setInterval(() => weather.refresh(), 30 * 60e3).unref();

  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => { server.close(() => { Promise.resolve(store.close()).finally(() => process.exit(0)); }); setTimeout(() => process.exit(0), 3000).unref(); });
  }
}

main().catch((e) => { console.error("ShiftReady could not start:", e.message); process.exit(1); });
