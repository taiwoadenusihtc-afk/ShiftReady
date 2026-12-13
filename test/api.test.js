const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const net = require("node:net");
const { DatabaseSync } = require("node:sqlite");
const { Store, hashPin } = require("../src/store.js");
const { createApp } = require("../src/app.js");
const { createAlerts } = require("../src/alerts.js");
const { createBackups } = require("../src/backups.js");
const C = require("../public/core.js");

let clock = Date.parse("2026-11-18T05:00:00Z");          // 08:00 in Riyadh: day shift
// The API tests run on SQLite, and on PostgreSQL too when TEST_DATABASE_URL names an empty test database.
const PG_URL = process.env.TEST_DATABASE_URL;
const KINDS = ["sqlite", "memory"].concat(PG_URL ? ["postgres"] : []);
async function makeStore(kind) {
  if (kind === "sqlite") return new Store(":memory:");
  if (kind === "memory") { const { MemoryStore } = require("../src/store-memory.js"); return new MemoryStore(); }
  const pg = require("pg"), c = new pg.Client({ connectionString: PG_URL });
  await c.connect();
  await c.query("DROP TABLE IF EXISTS meta, settings, users, sessions, technicians, checks, actions, audit CASCADE");
  await c.end();
  const { PgStore } = require("../src/store-pg.js");
  return PgStore.open(PG_URL);
}
function boot(extra = {}) {
  const store = extra.store || new Store(":memory:");
  const app = createApp(store, Object.assign({ cookieSecure: false, now: () => clock }, extra));
  return new Promise((ok) => { const srv = app.listen(0, () => ok({ store, srv, base: `http://127.0.0.1:${srv.address().port}` })); });
}
function client(base) {
  let cookie = "";
  return async function call(method, url, body, headers = {}) {
    const r = await fetch(base + url, { method, headers: Object.assign({ "Content-Type": "application/json", "X-ShiftReady": "1", Cookie: cookie }, headers),
      body: body === undefined ? undefined : JSON.stringify(body) });
    const sc = r.headers.get("set-cookie");
    if (sc) cookie = sc.split(";")[0];
    const text = await r.text();
    let json = null; try { json = JSON.parse(text); } catch (e) { json = text; }
    return { status: r.status, body: json, headers: r.headers };
  };
}
const answers = { urine: 2, fluids: 2, sleep: 7, stress: 2, thirst: false, headache: false, dizzy: false, cramp: false, temp: 40, rh: 30, work: 1, ppe: 1 };
const pvt = { mean: 330, lapses: 0, falseStarts: 0 };
async function signIn(call, login, pin, newPin) {
  const r = await call("POST", "/api/login", { login, pin });
  assert.equal(r.status, 200, `sign in ${login}`);
  if (r.body.user.mustChange) assert.equal((await call("POST", "/api/pin", { pin: newPin })).status, 200);
  return r.body.user;
}

for (const kind of KINDS) test(`named users, roles, checks, privacy, exports (${kind})`, async (t) => {
  clock = Date.parse("2026-11-18T05:00:00Z");
  const sent = [];
  const alerts = { configured: { email: true, webhook: false }, publicUrl: "https://shiftready.example",
    send: async (m) => { sent.push(m); return [{ channel: "email", ok: true }]; } };
  const { store, srv, base } = await boot({ alerts, store: await makeStore(kind) });
  t.after(() => srv.close());
  const sup = client(base), comp = client(base), anon = client(base), sup2 = client(base);

  assert.equal((await anon("GET", "/api/data")).status, 401);
  assert.equal((await anon("POST", "/api/login", { login: "supervisor", pin: "1234" }, { "X-ShiftReady": "" })).status, 403, "missing CSRF header");
  const h = await anon("GET", "/api/health");
  assert.ok(h.headers.get("content-security-policy").includes("frame-ancestors 'none'"));
  assert.equal((await anon("GET", "/api/session")).body.accounts, undefined, "no list of accounts before sign-in");

  // first sign-in must change PIN; user IDs are not case sensitive
  let r = await sup("POST", "/api/login", { login: "Supervisor", pin: "1234" });
  assert.equal(r.status, 200); assert.equal(r.body.user.mustChange, true); assert.equal(r.body.user.login, "supervisor");
  assert.equal((await sup("POST", "/api/pin", { pin: "12" })).status, 400);
  assert.equal((await sup("POST", "/api/pin", { pin: "482916" })).status, 200);
  r = await sup("GET", "/api/session"); assert.equal(r.body.user.mustChange, false);
  assert.equal((await sup("POST", "/api/pin", { current: "0000", pin: "555555" })).status, 400, "current PIN needed now");
  assert.equal((await anon("POST", "/api/login", { login: "nobody", pin: "1234" })).body.error, "That user ID and PIN do not match.");

  // lockout after five wrong PINs
  for (let i = 0; i < 5; i++) await anon("POST", "/api/login", { login: "compliance", pin: "9999" });
  assert.equal((await anon("POST", "/api/login", { login: "compliance", pin: "0000" })).status, 429);
  clock += 61e3;
  const me = await signIn(comp, "compliance", "0000", "73915");

  // user administration
  assert.equal((await sup("GET", "/api/users")).status, 403);
  r = await comp("POST", "/api/users", { login: "ahmed.ali", name: "Ahmed Ali", role: "supervisor", pin: "2468" });
  assert.equal(r.status, 201); const ahmed = r.body.user;
  assert.equal((await comp("POST", "/api/users", { login: "AHMED.ALI", name: "Other", role: "supervisor", pin: "2468" })).status, 400, "user IDs are unique");
  assert.equal((await comp("POST", "/api/users", { login: "x", name: "Bad", role: "supervisor", pin: "2468" })).status, 400);
  assert.equal((await comp("POST", "/api/users", { login: "boss.man", name: "Boss", role: "admin", pin: "2468" })).status, 400);
  assert.equal((await comp("PATCH", `/api/users/${me.id}`, { active: false })).status, 400, "not yourself");
  assert.equal((await comp("GET", "/api/users")).body.users.length, 3);
  assert.equal((await comp("GET", "/api/users")).body.users[0].hash, undefined, "no PIN hashes leave the server");
  await signIn(sup2, "ahmed.ali", "2468", "135790");

  // roster
  assert.equal((await sup("POST", "/api/technicians", { name: "X" })).status, 403);
  assert.equal((await comp("POST", "/api/example-data")).status, 200);
  assert.equal((await comp("POST", "/api/example-data")).status, 400, "only once");
  r = await comp("POST", "/api/technicians", { name: "Technician 13", badge: "PT-113", shift: "day" });
  assert.equal(r.status, 201);
  const t13 = r.body.tech.id;
  assert.equal((await comp("POST", "/api/technicians", { name: "technician 13" })).status, 400);
  assert.equal((await comp("POST", "/api/technicians", { name: "Technician 14", shift: "evening" })).status, 400);
  r = await comp("POST", "/api/technicians/import", { rows: [{ name: "Night One", badge: "PT-201", shift: "night" }, { name: "Technician 13", badge: "PT-999" },
    { name: "", badge: "" }, { name: "Night Two", badge: "PT-101" }] });
  assert.equal(r.body.added, 1); assert.equal(r.body.skipped.length, 3);

  r = await sup("GET", "/api/data?days=14");
  assert.equal(r.body.techs.length, 14); assert.equal(r.body.shift, "day");
  const today = r.body.today;
  assert.ok(r.body.checks.length > 100); assert.ok(r.body.actions.length >= 1, "example recheck action");

  assert.equal((await comp("PUT", "/api/settings", { alertEmails: ["hse@example.com"] })).status, 200);
  // consent
  assert.equal((await sup("POST", `/api/technicians/${t13}/consent`, { status: "maybe" })).status, 400);
  r = await sup("POST", `/api/technicians/${t13}/consent`, { status: "declined" });
  assert.equal(r.body.tech.consent.status, "declined"); assert.equal(r.body.tech.consent.by, "Contractor Supervisor");

  // a check is scored on the server, whatever the client sends; camera refused after a decline
  const body = { clientId: "abc12345-0001", techId: t13, scan: C.simulated("heat"), pvt, answers: { ...answers, dizzy: true, urine: 7 },
    action: { action: "Refer to the site clinic", note: "walked over" }, saveBaseline: true, total: 100, status: "good" };
  r = await sup("POST", "/api/checks", { ...body, scan: { ...C.simulated("heat"), src: "camera" } });
  assert.equal(r.status, 400, "declined consent blocks a camera scan");
  r = await sup("POST", "/api/checks", body);
  assert.equal(r.status, 201); assert.equal(r.body.check.status, "crit"); assert.equal(r.body.check.day, today); assert.equal(r.body.check.shift, "day");
  assert.equal(r.body.check.by, "Contractor Supervisor"); assert.equal(r.body.action.note, "walked over");
  await new Promise((ok) => setTimeout(ok, 50));
  assert.equal(sent.length, 1, "Check in alert sent"); assert.ok(sent[0].subject.includes("Technician 13"));
  assert.ok(!/bpm|pulse|hydration|alertness|\b\d{2,3}\/100/i.test(sent[0].text), "no readings in the alert");
  const again = await sup("POST", "/api/checks", body);
  assert.equal(again.body.duplicate, true, "offline retries are idempotent");
  assert.equal((await sup("POST", "/api/checks", { ...body, clientId: "abc12345-0002", scan: { ...body.scan, pulse: 900 } })).status, 400);
  assert.equal((await comp("POST", "/api/checks", { ...body, clientId: "abc12345-0003" })).status, 403);

  // no face scan, as a recheck by the second supervisor
  r = await sup2("POST", "/api/checks", { clientId: "abc12345-0006", techId: t13, scan: { src: "none", reason: "Technician declined the camera" }, pvt, answers,
    recheckOf: (await comp("GET", "/api/data?days=1")).body.checks.find((c) => c.techId === t13).id });
  assert.equal(r.status, 201); assert.equal(r.body.check.phys, null); assert.equal(r.body.check.src, "none");
  assert.ok(r.body.check.recheckOf); assert.equal(r.body.check.by, "Ahmed Ali");
  assert.equal((await sup2("POST", "/api/checks", { clientId: "abc12345-0007", techId: t13, scan: { src: "none" }, pvt, answers })).status, 400, "a reason is needed");

  // offline check with an older client time keeps it
  r = await sup("POST", "/api/checks", { ...body, clientId: "abc12345-0004", clientTime: clock - 3600e3, action: null, saveBaseline: false });
  assert.equal(r.body.check.time, clock - 3600e3);

  // baseline saved from the simulated scan: reaction time only
  r = await comp("GET", "/api/data?days=1");
  const tech = r.body.techs.find((x) => x.id === t13);
  assert.equal(tech.baseRT, 330); assert.equal(tech.basePulse, null);

  // compliance hides detail from supervisor
  const s = r.body.settings;
  assert.equal((await comp("PUT", "/api/settings", { ...s, weights: { ...s.weights, alert: 50 } })).status, 400);
  assert.equal((await comp("PUT", "/api/settings", { shiftStarts: { day: "19:00", night: "07:00" } })).status, 400);
  assert.equal((await comp("PUT", "/api/settings", { alertEmails: ["not-an-address"] })).status, 400);
  assert.equal((await comp("PUT", "/api/settings", { supervisorSeesDetail: false, site: "  Berri Gas Plant ", alertEmails: ["HSE@Example.com", "hse@example.com"] })).status, 200);
  r = await sup("GET", "/api/data?days=1");
  assert.deepEqual(r.body.settings.alertEmails, ["hse@example.com"]);
  const red = r.body.checks.find((c) => c.techId === t13 && !c.recheckOf);
  assert.equal(red.redacted, true); assert.equal(red.total, undefined); assert.ok(red.weakAreas.includes("Hydration"));
  assert.equal((await sup("PUT", "/api/settings", { ready: 60 })).status, 403);
  assert.equal((await sup("PUT", "/api/heat", { siteTemp: 44, siteRH: 30 })).status, 200);
  assert.equal((await sup("PUT", "/api/heat", { siteTemp: 99 })).status, 400);

  // test alert
  r = await comp("POST", "/api/alerts/test");
  assert.equal(r.status, 200); assert.equal(r.body.results[0].ok, true); assert.deepEqual(sent[1].to, ["hse@example.com"]);

  // deactivated technicians leave the supervisor roster
  await comp("PATCH", `/api/technicians/${t13}`, { active: false });
  r = await sup("GET", "/api/data?days=1");
  assert.equal(r.body.techs.some((x) => x.id === t13), false);
  assert.equal((await sup("POST", "/api/checks", { ...body, clientId: "abc12345-0005" })).status, 400);

  // actions, audit, export
  const cid = (await comp("GET", "/api/data?days=1")).body.checks[0].id;
  assert.equal((await sup("POST", "/api/actions", { checkId: cid, action: "Rest break in a cooled shelter, then recheck" })).status, 201);
  assert.equal((await sup("POST", "/api/actions", { checkId: cid, action: "Fire them" })).status, 400);
  r = await comp("GET", "/api/audit?limit=500");
  const events = r.body.audit.map((a) => a.event);
  for (const e of ["Failed sign-in", "Signed in", "PIN changed", "User added", "Check saved", "Recheck saved", "Action logged", "Settings changed",
    "Technician changed", "Example data loaded", "Roster imported", "Camera consent declined", "Alert sent", "Test alert sent"])
    assert.ok(events.includes(e), e);
  r = await comp("GET", "/api/export/checks.csv");
  assert.equal(r.status, 200); assert.ok(r.headers.get("content-disposition").includes("ShiftReady_checks_"));
  assert.ok(String(r.body).split("\n").length > 100); assert.ok(String(r.body).split("\n")[0].includes("recheckOf"));
  r = await comp("GET", "/api/export/technicians.csv"); assert.ok(String(r.body).includes("declined"));
  r = await comp("GET", "/api/export/users.csv"); assert.ok(String(r.body).includes("ahmed.ali")); assert.ok(!String(r.body).includes("salt"));
  assert.equal((await sup("GET", "/api/export/checks.csv")).status, 403);

  // compliance resets a supervisor PIN: signed out everywhere and must choose a new one
  assert.equal((await comp("POST", `/api/users/${ahmed.id}/pin`, { pin: "246810" })).status, 200);
  assert.equal((await sup2("GET", "/api/data")).status, 401);
  r = await sup2("POST", "/api/login", { login: "ahmed.ali", pin: "246810" });
  assert.equal(r.body.user.mustChange, true);
  // deactivating a user ends their sessions and blocks sign-in
  assert.equal((await comp("PATCH", `/api/users/${ahmed.id}`, { active: false })).status, 200);
  assert.equal((await sup2("GET", "/api/data")).status, 401);
  assert.equal((await sup2("POST", "/api/login", { login: "ahmed.ali", pin: "246810" })).status, 401);
  // sign out all devices: everyone but the caller
  r = await comp("POST", "/api/sessions/end-all");
  assert.ok(r.body.ended >= 1);
  assert.equal((await sup("GET", "/api/data")).status, 401);
  assert.equal((await comp("GET", "/api/data")).status, 200);

  // sessions expire after the idle limit
  clock += 13 * 3600e3;
  assert.equal((await comp("GET", "/api/data")).status, 401);

  // malformed JSON
  const raw = await fetch(base + "/api/login", { method: "POST", headers: { "Content-Type": "application/json", "X-ShiftReady": "1" }, body: "{bad" });
  assert.equal(raw.status, 400);
  assert.equal((await anon("GET", "/api/session")).body.features.storage, kind);
  await store.close();
});

for (const kind of KINDS) test(`night shift checks keep the date the shift started (${kind})`, async (t) => {
  clock = Date.parse("2026-11-18T22:30:00Z");                  // 01:30 on the 19th in Riyadh
  const { store, srv, base } = await boot({ store: await makeStore(kind) });
  t.after(() => srv.close());
  const comp = client(base), sup = client(base);
  await signIn(comp, "compliance", "0000", "73915");
  await signIn(sup, "supervisor", "1234", "482916");
  const tid = (await comp("POST", "/api/technicians", { name: "Night Tech", shift: "night" })).body.tech.id;
  let r = await sup("GET", "/api/data?days=2");
  assert.equal(r.body.today, "2026-11-18"); assert.equal(r.body.shift, "night");
  r = await sup("POST", "/api/checks", { clientId: "night-0001", techId: tid, scan: C.simulated("rested"), pvt, answers });
  assert.equal(r.body.check.day, "2026-11-18"); assert.equal(r.body.check.shift, "night");
  clock = Date.parse("2026-11-18T05:00:00Z");
  await store.close();
});

test("databases from 2.0 and 2.1 move to named users", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-")), file = path.join(dir, "shiftready.db");
  const db = new DatabaseSync(file);
  db.exec(`CREATE TABLE users (role TEXT PRIMARY KEY, name TEXT NOT NULL, salt TEXT NOT NULL, hash TEXT NOT NULL, must_change INTEGER NOT NULL, updated INTEGER NOT NULL);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, role TEXT NOT NULL, created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
    CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
    CREATE TABLE audit (id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL, user TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL);`);
  db.prepare("INSERT INTO settings VALUES (1, ?)").run(JSON.stringify({ site: "Berri Gas Plant" }));
  for (const [role, name, pin] of [["supervisor", "Contractor Supervisor", "4821"], ["compliance", "Compliance Officer", "9137"]])
    db.prepare("INSERT INTO users VALUES (?, ?, 'salty-salt-salty', ?, 0, 1)").run(role, name, hashPin(pin, "salty-salt-salty"));
  db.prepare("INSERT INTO sessions VALUES ('x', 'supervisor', 1, 1)").run();
  db.close();
  const store = new Store(file);
  const us = store.users();
  assert.deepEqual(us.map((u) => u.login).sort(), ["compliance", "supervisor"]);
  assert.ok(store.verifyPin(store.userByLogin("supervisor").id, "4821"), "existing PINs still work");
  assert.equal(store.countSessions(), 0, "everyone signs in again");
  assert.ok(store.auditLog(5).some((a) => a.event === "Upgraded to named users"));
  store.close();
});

test("backups: consistent copy, nightly once, newest kept", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "sr-")), store = new Store(path.join(dir, "db", "shiftready.db"));
  const b = createBackups(store, { dir: path.join(dir, "backups"), hour: 2, keep: 2 });
  const r = await b.run("tester");
  const copy = new DatabaseSync(path.join(dir, "backups", r.name), { readOnly: true });
  assert.equal(copy.prepare("SELECT COUNT(*) AS n FROM users").get().n, 2); copy.close();
  const night = Date.parse("2026-11-18T00:30:00Z");               // 03:30 in Riyadh
  assert.ok(await b.tick(night), "nightly backup made");
  assert.equal(await b.tick(night + 600e3), null, "only once a night");
  assert.equal(await b.tick(Date.parse("2026-11-18T21:30:00Z")), null, "00:30 next day: before the backup hour");
  for (let i = 0; i < 3; i++) { fs.writeFileSync(path.join(dir, "backups", `shiftready-2026010${i}-0200.db`), "x"); }
  await b.run("tester");
  assert.equal(b.list().length, 2, "keeps the newest 2");
  store.close();
});

test("alerts go out over real SMTP", async (t) => {
  const got = [];
  const smtp = net.createServer((sock) => {
    let data = false, buf = "";
    sock.write("220 test ESMTP\r\n");
    sock.on("data", (d) => {
      buf += d.toString();
      let i;
      while ((i = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (data) { if (line === ".") { data = false; sock.write("250 queued\r\n"); } else got.push(line); continue; }
        if (/^EHLO|^HELO/i.test(line)) sock.write("250 test\r\n");
        else if (/^DATA/i.test(line)) { data = true; sock.write("354 go\r\n"); }
        else if (/^QUIT/i.test(line)) { sock.write("221 bye\r\n"); sock.end(); }
        else sock.write("250 ok\r\n");
      }
    });
  });
  await new Promise((ok) => smtp.listen(0, "127.0.0.1", ok));
  t.after(() => smtp.close());
  const al = createAlerts({ SMTP_HOST: "127.0.0.1", SMTP_PORT: String(smtp.address().port), SMTP_SECURE: "false", SMTP_FROM: "shiftready@example.com", SMTP_IGNORE_TLS: "true" });
  assert.equal(al.configured.email, true);
  const r = await al.send({ subject: "ShiftReady: test", text: "Hello from the test", to: ["hse@example.com"] });
  assert.equal(r[0].ok, true, JSON.stringify(r));
  assert.ok(got.some((l) => l.includes("Hello from the test")));
});

for (const kind of KINDS) test(`purge removes only records past the retention period (${kind})`, async (t) => {
  const { store, srv } = await boot({ store: await makeStore(kind) });
  t.after(() => srv.close());
  const s = await store.settings();
  const old = { id: "old", techId: "t", time: 0, day: C.addDays(C.dayKey(clock, s.timezone), -100) };
  const recent = { id: "new", techId: "t", time: 1, day: C.dayKey(clock, s.timezone) };
  await store.insertCheck(old, null); await store.insertCheck(recent, null);
  assert.equal(await store.purgeBefore(C.addDays(C.dayKey(clock, s.timezone), -90)), 1);
  assert.equal(await store.countChecks(), 1);
  await store.close();
});

test("automatic weather: forecast parsed, saved, failures recorded, manual fallback kept", async () => {
  const { createWeather, parseForecast, forecastUrl } = require("../src/weather.js");
  const { MemoryStore } = require("../src/store-memory.js");
  const now = Date.parse("2026-07-15T09:20:00Z");                     // 12:20 in Riyadh
  const hours = Array.from({ length: 48 }, (_, i) => `2026-07-${String(15 + Math.floor(i / 24)).padStart(2, "0")}T${String(i % 24).padStart(2, "0")}:00`);
  const answer = { current: { temperature_2m: 43.4, relative_humidity_2m: 38 },
    hourly: { time: hours, temperature_2m: hours.map((_, i) => 30 + (i % 24) * 0.6), relative_humidity_2m: hours.map(() => 40) } };
  const w = parseForecast(answer, now, "Asia/Riyadh");
  assert.equal(w.siteTemp, 43.5); assert.equal(w.siteRH, 38);
  assert.equal(w.hourly.length, 13); assert.equal(w.hourly[0][0], 12); assert.equal(w.hourly[12][0], 0);   // from the current hour, past midnight
  assert.ok(forecastUrl(26.96, 49.595, "Asia/Riyadh", "").startsWith("https://api.open-meteo.com/v1/forecast?latitude=26.96&longitude=49.595"));
  assert.ok(forecastUrl(26.96, 49.595, "Asia/Riyadh", "k1").includes("customer-api.open-meteo.com") && forecastUrl(1, 2, "UTC", "k1").includes("apikey=k1"));

  const store = new MemoryStore();
  let calls = 0, mode = "ok";
  const fetchFn = async () => { calls++; if (mode === "down") throw new Error("connect ECONNREFUSED"); return { ok: true, json: async () => answer }; };
  const wx = createWeather(store, { fetchFn, now: () => now });
  let st = await wx.refresh();
  assert.equal(st.error, ""); assert.equal(st.updated, now);
  assert.equal(store.settings().siteTemp, 43.5); assert.equal(store.settings().hourly.length, 13);
  mode = "down"; st = await wx.refresh();
  assert.ok(st.error.includes("ECONNREFUSED")); assert.equal(st.updated, now, "the last good update is kept");
  assert.equal(store.settings().siteTemp, 43.5, "the last good values stay in use");
  await wx.refresh();
  assert.equal(store.auditLog(50).filter((a) => a.event === "Weather update failed").length, 1, "a failure is logged once, not every 30 minutes");
  store.saveSettings(Object.assign(store.settings(), { weatherAuto: false })); mode = "ok";
  const before = calls; await wx.refresh(); assert.equal(calls, before, "switched off: no fetch");
  await wx.refresh(true); assert.equal(calls, before + 1, "compliance can still fetch on demand");
  assert.ok(C.settingsError(Object.assign(C.defaults(), { siteLat: 123 })));
  const pk = C.heatPeak([[12, 44, 40], [13, 46, 35], [14, 41, 30]]);
  assert.equal(pk.hour, 13); assert.ok(pk.hi > 50); assert.equal(pk.band, "Extreme danger");
});
