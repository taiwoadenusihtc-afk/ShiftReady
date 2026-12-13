"use strict";
/* ShiftReady HTTP API and static file server. */
const express = require("express");
const path = require("node:path");
const crypto = require("node:crypto");
const core = require("../public/core.js");
const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/i;
const { checkInMessage } = require("./alerts.js");
const VERSION = require("../package.json").version;

const COOKIE = "sr_session";
const ROLES = { supervisor: "Contractor supervisor", compliance: "Compliance" };
const PIN_RE = /^\d{4,12}$/;

function createApp(store, cfg) {
  cfg = Object.assign({ cookieSecure: true, idleHours: 12, maxHours: 24, trustProxy: false, now: () => Date.now(),
    alerts: null, backups: null, weather: null, log: () => {} }, cfg);
  const idleMs = cfg.idleHours * 3600e3, maxMs = cfg.maxHours * 3600e3;
  const lock = new Map();      // login -> { fails, until }
  const ipFails = new Map();   // ip -> { n, since }

  const app = express();
  app.disable("x-powered-by");
  if (cfg.trustProxy) {
    // "1" or "2" = that many proxy hops; "true" = trust all; otherwise an address list as Express takes it.
    const tp = String(cfg.trustProxy).trim();
    app.set("trust proxy", /^\d+$/.test(tp) ? parseInt(tp, 10) : tp === "true" ? true : tp);
  }

  // ---------------------------------------------------------------- headers
  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": [
        "default-src 'self'", "script-src 'self' 'unsafe-eval'", "style-src 'self' 'unsafe-inline'",
        "img-src 'self' data: blob:", "media-src 'self' blob:", "connect-src 'self'", "worker-src 'self' blob:",
        "font-src 'self'", "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-ancestors 'none'"].join("; "),
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
      "Permissions-Policy": "camera=(self), microphone=(), geolocation=(), payment=()",
      "Cross-Origin-Opener-Policy": "same-origin",
      "X-Frame-Options": "DENY",
    });
    if (cfg.cookieSecure || req.secure) res.set("Strict-Transport-Security", "max-age=31536000");
    next();
  });

  // ------------------------------------------------------------- api basics
  const api = express.Router();
  // Route handlers may be async: pass their errors to the error handler below.
  for (const m of ["get", "post", "put", "patch", "delete"]) {
    const orig = api[m].bind(api);
    api[m] = (p, ...hs) => orig(p, ...hs.map((h) => (h.length === 4 ? h : (req, res, next) => {
      try { const r = h(req, res, next); if (r && typeof r.then === "function") r.catch(next); } catch (e) { next(e); }
    })));
  }
  api.use(express.json({ limit: "256kb" }));
  api.use(async (req, res, next) => { try {
    res.set("Cache-Control", "no-store");
    // Cross-site requests cannot set this header without a CORS preflight, which we never allow.
    if (req.method !== "GET" && req.get("X-ShiftReady") !== "1") return res.status(403).json({ error: "Missing request header." });
    const token = readCookie(req, COOKIE);
    const s = await store.session(token, idleMs, maxMs, cfg.now());
    req.token = token;
    req.user = s ? s.user : null;
    req.role = s ? s.user.role : null;
    next();
  } catch (e) { next(e); } });
  const need = (...roles) => (req, res, next) => {
    if (!req.user) return res.status(401).json({ error: "Please sign in again." });
    if (roles.length && !roles.includes(req.role)) return res.status(403).json({ error: "Your account cannot do that." });
    next();
  };
  const who = (req) => (req.user ? req.user.name : "unknown");
  const settings = () => Promise.resolve(store.settings());
  const shiftNow = async () => core.shiftOf(cfg.now(), await settings());
  const today = async () => (await shiftNow()).day;
  const bad = (res, msg) => res.status(400).json({ error: msg });
  const features = () => ({
    alerts: cfg.alerts ? cfg.alerts.configured : { email: false, webhook: false },
    backups: Boolean(cfg.backups),
    storage: store.kind || "sqlite",
    weather: Boolean(cfg.weather),
  });

  api.get("/health", async (req, res) => res.json({ ok: true, version: VERSION }));

  api.get("/session", async (req, res) => {
    const s = await settings();
    res.json({ user: req.user, site: s.site, team: s.team, version: VERSION, features: features() });
  });

  // ---------------------------------------------------------------- sign-in
  api.post("/login", async (req, res) => {
    const login = String((req.body || {}).login || "").trim().toLowerCase().slice(0, 40), pin = (req.body || {}).pin;
    if (!login) return bad(res, "Enter your user ID.");
    const now = cfg.now(), ip = req.ip || "";
    const f = ipFails.get(ip);
    if (f && now - f.since < 10 * 60e3 && f.n >= 20) return res.status(429).json({ error: "Too many failed sign-ins from this device. Try again in 10 minutes." });
    const l = lock.get(login) || { fails: 0, until: 0 };
    if (now < l.until) return res.status(429).json({ error: `Too many wrong PINs. Try again in ${Math.ceil((l.until - now) / 1000)} seconds.` });
    const row = await store.userByLogin(login);
    const ok = (await store.verifyPin(row ? row.id : "", typeof pin === "string" ? pin : "")) && row && row.active;
    if (!ok) {
      l.fails += 1;
      if (l.fails >= 5) { l.fails = 0; l.until = now + 60e3; }
      lock.set(login, l);
      const g = f && now - f.since < 10 * 60e3 ? f : { n: 0, since: now }; g.n++; ipFails.set(ip, g);
      await store.audit(login, "Failed sign-in", ip);
      return res.status(401).json({ error: l.until > now ? "Too many wrong PINs. Sign-in is locked for 60 seconds." : "That user ID and PIN do not match." });
    }
    lock.delete(login);
    const token = await store.createSession(row.id, now);
    setCookie(res, COOKIE, token, cfg.cookieSecure || req.secure, maxMs);
    await store.audit(row.name, "Signed in", "");
    res.json({ user: await store.user(row.id) });
  });

  api.post("/logout", async (req, res) => {
    if (req.user) await store.audit(who(req), "Signed out", "");
    await store.endSession(req.token);
    setCookie(res, COOKIE, "", cfg.cookieSecure || req.secure, 0);
    res.json({ ok: true });
  });

  api.post("/pin", need(), async (req, res) => {
    const { current, pin } = req.body || {};
    if (typeof pin !== "string" || !PIN_RE.test(pin)) return bad(res, "A PIN must be 4 to 12 digits.");
    if (!req.user.mustChange && !(await store.verifyPin(req.user.id, typeof current === "string" ? current : ""))) return bad(res, "Your current PIN is not correct.");
    if (await store.verifyPin(req.user.id, pin)) return bad(res, "Choose a PIN different from the current one.");
    await store.setPin(req.user.id, pin, false);
    await store.endSessionsFor(req.user.id, req.token);
    await store.audit(who(req), "PIN changed", "Other devices signed out");
    res.json({ ok: true });
  });

  api.post("/sessions/end-others", need(), async (req, res) => {
    const n = await store.endSessionsFor(req.user.id, req.token);
    await store.audit(who(req), "Signed out other devices", `${n} sessions`);
    res.json({ ended: n });
  });
  api.post("/sessions/end-all", need("compliance"), async (req, res) => {
    const n = await store.endAllSessions(req.token);
    await store.audit(who(req), "Signed out all devices", `${n} sessions`);
    res.json({ ended: n });
  });

  // ------------------------------------------------------------------ users
  api.get("/users", need("compliance"), async (req, res) => res.json({ users: await store.users() }));

  api.post("/users", need("compliance"), async (req, res) => {
    const b = req.body || {};
    const login = String(b.login || "").trim().toLowerCase(), name = cleanName(b.name), role = b.role;
    if (!LOGIN_RE.test(login)) return bad(res, "User IDs are 3 to 32 letters, digits, dots, dashes or underscores.");
    if (!name || name.length > 60) return bad(res, "Enter the person's name (up to 60 characters).");
    if (!ROLES[role]) return bad(res, "Choose a role.");
    if (typeof b.pin !== "string" || !PIN_RE.test(b.pin)) return bad(res, "The temporary PIN must be 4 to 12 digits.");
    if (await store.userByLogin(login)) return bad(res, "That user ID is already taken.");
    const u = await store.addUser({ login, name, role, pin: b.pin, mustChange: true });
    await store.audit(who(req), "User added", `${name} (${login}), ${ROLES[role]}`);
    res.status(201).json({ user: u });
  });

  api.patch("/users/:id", need("compliance"), async (req, res) => {
    const u = await store.user(req.params.id), b = req.body || {};
    if (!u) return res.status(404).json({ error: "User not found." });
    const patch = {};
    if (b.name !== undefined) { const n = cleanName(b.name); if (!n || n.length > 60) return bad(res, "Enter the person's name (up to 60 characters)."); patch.name = n; }
    if (typeof b.active === "boolean" && b.active !== u.active) {
      if (!b.active && u.id === req.user.id) return bad(res, "You cannot deactivate your own account.");
      if (!b.active && u.role === "compliance" && (await store.countActive("compliance")) <= 1) return bad(res, "Keep at least one active compliance account.");
      patch.active = b.active;
    }
    const nu = await store.updateUser(u.id, patch);
    if (patch.active === false) await store.endSessionsFor(u.id);
    await store.audit(who(req), patch.active === false ? "User deactivated" : patch.active ? "User reactivated" : "User changed", `${nu.name} (${nu.login})`);
    res.json({ user: nu });
  });

  api.post("/users/:id/pin", need("compliance"), async (req, res) => {
    const u = await store.user(req.params.id), pin = (req.body || {}).pin;
    if (!u) return res.status(404).json({ error: "User not found." });
    if (u.id === req.user.id) return bad(res, "Change your own PIN under Profile.");
    if (typeof pin !== "string" || !PIN_RE.test(pin)) return bad(res, "The temporary PIN must be 4 to 12 digits.");
    await store.setPin(u.id, pin, true);
    await store.endSessionsFor(u.id);
    await store.audit(who(req), "PIN reset", `${u.name} (${u.login}) must choose a new PIN at next sign-in`);
    res.json({ ok: true });
  });

  // ------------------------------------------------------------------- data
  api.get("/data", need(), async (req, res) => {
    const s = await settings(), sh = await shiftNow();
    const days = Math.max(1, Math.min(400, parseInt(req.query.days, 10) || 31));
    const to = sh.day, from = core.addDays(to, -(days - 1));
    let techs = await store.techs(), checks = await store.checks(from, to);
    const actions = await store.actions(from, to);
    if (req.role === "supervisor") {
      techs = techs.filter((t) => t.active);
      if (!s.supervisorSeesDetail) checks = checks.map((c) => core.redactForSupervisor(c, s));
    }
    const weather = cfg.weather ? await cfg.weather.status() : null;
    res.json({ settings: s, techs, checks, actions, today: to, shift: sh.shift, from, serverTime: cfg.now(), role: req.role, features: features(), weather });
  });

  api.put("/settings", need("compliance"), async (req, res) => {
    const cur = await settings(), inp = req.body || {};
    const next = Object.assign({}, cur);
    for (const k of Object.keys(core.defaults())) if (k in inp) next[k] = inp[k];
    if (typeof next.site === "string") next.site = next.site.trim();
    if (typeof next.team === "string") next.team = next.team.trim();
    if (Array.isArray(next.alertEmails)) next.alertEmails = [...new Set(next.alertEmails.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
    const err = core.settingsError(next);
    if (err) return bad(res, err);
    await store.saveSettings(next);
    await store.audit(who(req), "Settings changed", diffKeys(cur, next));
    if (cfg.weather && next.weatherAuto && (!cur.weatherAuto || cur.siteLat !== next.siteLat || cur.siteLon !== next.siteLon || cur.timezone !== next.timezone)) {
      await cfg.weather.refresh(true);                       // new location or just switched on: fetch straight away
      return res.json({ settings: await settings() });
    }
    res.json({ settings: next });
  });

  api.post("/weather/refresh", need(), async (req, res) => {
    if (!cfg.weather) return bad(res, "Automatic weather is not available on this server.");
    const comp = req.role === "compliance", cur = await cfg.weather.status();
    // supervisors: at most one fetch every 10 minutes while the weather is working
    const st = !comp && cur.updated && !cur.error && Date.now() - cur.updated < 10 * 60e3 ? cur : await cfg.weather.refresh(comp);
    res.json({ weather: st, settings: await settings() });
  });

  api.put("/heat", need(), async (req, res) => {
    const cur = await settings(), inp = req.body || {};
    const next = Object.assign({}, cur, pick(inp, ["siteTemp", "siteRH", "hourly"]));
    const err = core.heatError(next);
    if (err) return bad(res, err);
    await store.saveSettings(next);
    await store.audit(who(req), "Heat conditions updated", `${next.siteTemp} C, ${next.siteRH}%`);
    res.json({ settings: next });
  });

  // ------------------------------------------------------------ technicians
  function techError(name, badge, shift, all, selfId) {
    if (!name || name.length > 60) return "Enter a name (up to 60 characters).";
    if (badge.length > 20) return "Badge numbers are up to 20 characters.";
    if (!core.SHIFTS[shift]) return "Choose the day or night shift.";
    if (all.some((t) => t.id !== selfId && t.name.toLowerCase() === name.toLowerCase())) return `${name} is already on the roster.`;
    if (badge && all.some((t) => t.id !== selfId && (t.badge || "").toLowerCase() === badge.toLowerCase())) return `Badge ${badge} is already in use.`;
    return "";
  }
  const newTech = (name, badge, shift) => ({ id: crypto.randomUUID(), name, badge, shift, active: true, basePulse: null, baseResp: null, baseRT: null,
    consent: null, created: cfg.now() });

  api.post("/technicians", need("compliance"), async (req, res) => {
    const b = req.body || {}, name = cleanName(b.name), badge = String(b.badge || "").trim(), shift = b.shift || "day";
    const err = techError(name, badge, shift, await store.techs());
    if (err) return bad(res, err);
    const t = newTech(name, badge, shift);
    await store.putTech(t);
    await store.audit(who(req), "Technician added", `${name} (${badge}), ${core.SHIFTS[shift]}`);
    res.status(201).json({ tech: t });
  });

  api.post("/technicians/import", need("compliance"), async (req, res) => {
    const rows = (req.body || {}).rows;
    if (!Array.isArray(rows) || !rows.length || rows.length > 500) return bad(res, "Send 1 to 500 rows.");
    const all = await store.techs(), added = [], skipped = [];
    await store.tx(async (tx) => {
      for (let i = 0; i < rows.length; i++) {
        const r = rows[i], name = cleanName(r && r.name), badge = String((r && r.badge) || "").trim(), shift = (r && r.shift) || "day";
        const err = techError(name, badge, shift, all);
        if (err) { skipped.push({ row: i + 1, name, error: err }); continue; }
        const t = newTech(name, badge, shift);
        await tx.putTech(t); all.push(t); added.push(t);
      }
    });
    await store.audit(who(req), "Roster imported", `${added.length} added, ${skipped.length} skipped`);
    res.json({ added: added.length, skipped });
  });

  api.patch("/technicians/:id", need("compliance"), async (req, res) => {
    const t = await store.tech(req.params.id);
    if (!t) return res.status(404).json({ error: "Technician not found." });
    const b = req.body || {}, changes = [];
    if (b.name !== undefined || b.badge !== undefined || b.shift !== undefined) {
      const name = b.name !== undefined ? cleanName(b.name) : t.name, badge = b.badge !== undefined ? String(b.badge).trim() : (t.badge || "");
      const shift = b.shift !== undefined ? b.shift : (t.shift || "day");
      const err = techError(name, badge, shift, await store.techs(), t.id);
      if (err) return bad(res, err);
      if (name !== t.name) changes.push("name"); if (badge !== (t.badge || "")) changes.push("badge"); if (shift !== (t.shift || "day")) changes.push("shift");
      Object.assign(t, { name, badge, shift });
    }
    if (typeof b.active === "boolean" && b.active !== t.active) { t.active = b.active; changes.push(b.active ? "reactivated" : "deactivated"); }
    if (b.clearBaseline === true) { t.basePulse = t.baseResp = t.baseRT = null; changes.push("baseline cleared"); }
    await store.putTech(t);
    if (changes.length) await store.audit(who(req), "Technician changed", `${t.name}: ${changes.join(", ")}`);
    res.json({ tech: t });
  });

  api.post("/technicians/:id/consent", need(), async (req, res) => {
    const t = await store.tech(req.params.id), status = (req.body || {}).status;
    if (!t || (!t.active && req.role === "supervisor")) return res.status(404).json({ error: "Technician not found." });
    if (!["given", "declined"].includes(status)) return bad(res, "Consent must be given or declined.");
    t.consent = { status, time: cfg.now(), by: who(req) };
    await store.putTech(t);
    await store.audit(who(req), status === "given" ? "Camera consent given" : "Camera consent declined", t.name);
    res.json({ tech: t });
  });

  // ------------------------------------------------------------ checks
  api.post("/checks", need("supervisor"), async (req, res) => {
    const b = req.body || {};
    if (typeof b.clientId !== "string" || !/^[\w-]{8,64}$/.test(b.clientId)) return bad(res, "Missing check id.");
    const dup = await store.checkByClientId(b.clientId);
    if (dup) return res.json({ check: dup, duplicate: true });
    const tech = await store.tech(b.techId);
    if (!tech || !tech.active) return bad(res, "That technician is not on the active roster.");
    const err = core.checkInputError(b);
    if (err) return bad(res, err);
    if (b.scan.src === "camera" && tech.consent && tech.consent.status === "declined") return bad(res, "This technician has declined the camera. Check without the scan, or record their consent first.");
    const s = await settings(), now = cfg.now();
    // Checks saved while offline keep their own time if it is within the last 24 hours.
    let time = now;
    if (core.isNum(b.clientTime) && b.clientTime <= now + 5 * 60e3 && b.clientTime >= now - 24 * 3600e3) time = Math.min(b.clientTime, now);
    const sh = core.shiftOf(time, s);
    let recheckOf = null;
    if (b.recheckOf) { const p = await store.check(b.recheckOf); if (p && p.techId === tech.id) recheckOf = p.id; }
    const c = Object.assign({ id: crypto.randomUUID(), techId: tech.id, time, day: sh.day, shift: sh.shift, recheckOf, by: who(req), byId: req.user.id },
      core.computeCheck(b, tech, s));
    let action = null;
    if (b.action && b.action.action) {
      if (!core.ACTIONS.includes(b.action.action)) return bad(res, "Unknown action.");
      action = { id: crypto.randomUUID(), techId: tech.id, checkId: c.id, time, day: c.day, action: b.action.action,
        note: String(b.action.note || "").trim().slice(0, 200), by: who(req), byId: req.user.id };
    }
    await store.tx(async (tx) => {
      await tx.insertCheck(c, b.clientId);
      if (action) await tx.insertAction(action);
      if (b.saveBaseline === true && c.src !== "none") {
        if (["camera", "finger", "oximeter"].includes(c.src)) tech.basePulse = c.pulse;
        if (c.src === "camera" && core.isNum(c.resp)) tech.baseResp = c.resp;
        tech.baseRT = c.rtMean;
        await tx.putTech(tech);
      }
      await tx.audit(who(req), recheckOf ? "Recheck saved" : "Check saved", `${tech.name}: ${c.total}, ${core.STATUS[c.status]}${c.src === "none" ? ", no pulse reading" : ", pulse by " + (core.SCAN_SOURCES[c.src] || c.src).toLowerCase()}${time < now - 60e3 ? " (saved offline)" : ""}`);
      if (action) await tx.audit(who(req), "Action logged", `${tech.name}: ${action.action}`);
      if (b.saveBaseline === true && c.src !== "none") await tx.audit(who(req), "Baseline saved", tech.name);
    });
    if (c.status === "crit" && s.emailOnCheckIn) sendCheckInAlert(tech, c, action, who(req)).catch((e) => cfg.log("alert failed: " + e.message));
    res.status(201).json({ check: s.supervisorSeesDetail ? c : core.redactForSupervisor(c, s), action });
  });

  async function sendCheckInAlert(tech, check, action, by) {
    const al = cfg.alerts, s = await settings();
    if (!al || (!al.configured.webhook && !(al.configured.email && s.alertEmails.length))) return;
    const msg = checkInMessage({ tech, check, action, settings: s, by, publicUrl: al.publicUrl, fmtTime: core.fmtTime, shiftName: core.SHIFTS[check.shift].toLowerCase() });
    const r = await al.send(Object.assign(msg, { to: s.alertEmails }));
    for (const x of r) await store.audit("system", x.ok ? "Alert sent" : "Alert failed", `${x.channel}: ${tech.name}${x.ok ? "" : ", " + x.error}`);
  }

  api.post("/actions", need("supervisor"), async (req, res) => {
    const b = req.body || {};
    const c = await store.check(b.checkId);
    if (!c) return res.status(404).json({ error: "Check not found." });
    if (!core.ACTIONS.includes(b.action)) return bad(res, "Unknown action.");
    const now = cfg.now(), s = await settings();
    const a = { id: crypto.randomUUID(), techId: c.techId, checkId: c.id, time: now, day: c.day,
      action: b.action, note: String(b.note || "").trim().slice(0, 200), by: who(req), byId: req.user.id };
    await store.insertAction(a);
    const t = await store.tech(c.techId);
    await store.audit(who(req), "Action logged", `${t ? t.name : c.techId}: ${a.action}`);
    res.status(201).json({ action: a });
  });

  // ------------------------------------------------------- admin and data
  api.get("/audit", need("compliance"), async (req, res) => {
    res.json({ audit: await store.auditLog(Math.max(1, Math.min(2000, parseInt(req.query.limit, 10) || 300))) });
  });

  api.get("/export/:type", need("compliance"), async (req, res) => {
    const type = String(req.params.type).replace(/\.csv$/, "");
    if (!core.CSV_FIELDS[type]) return res.status(404).json({ error: "Unknown export." });
    const s = await settings();
    let rows = await store.all(type);
    if (type === "technicians") rows = rows.map((t) => Object.assign({}, t, { consentStatus: t.consent ? t.consent.status : "", consentTime: t.consent ? t.consent.time : null, shift: t.shift || "day" }));
    const csv = core.toCsv(rows.map((r) => (r.consentTime ? Object.assign({}, r, { consentTime: new Date(r.consentTime).toLocaleString("sv-SE", { timeZone: s.timezone }) }) : r)), core.CSV_FIELDS[type], s.timezone);
    await store.audit(who(req), "Data exported", type);
    res.set({ "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="ShiftReady_${type}_${await today()}.csv"` });
    res.send("﻿" + csv);
  });

  api.post("/alerts/test", need("compliance"), async (req, res) => {
    const al = cfg.alerts, s = await settings();
    if (!al || (!al.configured.email && !al.configured.webhook)) return bad(res, "IT has not set up e-mail or a webhook on the server.");
    if (al.configured.email && !s.alertEmails.length && !al.configured.webhook) return bad(res, "Add at least one alert e-mail address and save the settings first.");
    const r = await al.send({ subject: "ShiftReady: test alert", to: s.alertEmails,
      text: `This is a test alert from ShiftReady at ${s.site}, sent by ${who(req)}. Real alerts are sent when a check gives a Check in result.` });
    for (const x of r) await store.audit(who(req), x.ok ? "Test alert sent" : "Test alert failed", `${x.channel}${x.ok ? "" : ": " + x.error}`);
    res.json({ results: r });
  });

  api.get("/backups", need("compliance"), async (req, res) => {
    if (!cfg.backups) return res.json({ enabled: false });
    res.json(Object.assign({ enabled: true }, await cfg.backups.status()));
  });
  api.post("/backups", need("compliance"), async (req, res) => {
    if (!cfg.backups) return bad(res, "Backups are not set up on this server.");
    try { res.json(await cfg.backups.run(who(req))); }
    catch (e) { await store.audit(who(req), "Backup failed", String(e.message).slice(0, 200)); res.status(500).json({ error: "The backup failed: " + e.message }); }
  });

  api.post("/example-data", need("compliance"), async (req, res) => {
    if ((await store.countChecks()) > 0 || (await store.techs()).length > 0) return bad(res, "Example data can only be loaded into an empty database.");
    const ex = core.exampleData(await settings(), cfg.now());
    await store.tx(async (tx) => {
      for (const t of ex.techs) await tx.putTech(t);
      for (const c of ex.checks) await tx.insertCheck(c, null);
      for (const a of ex.actions) await tx.insertAction(a);
    });
    await store.audit(who(req), "Example data loaded", "12 technicians, 14 days");
    res.json({ ok: true });
  });

  api.post("/purge", need("compliance"), async (req, res) => {
    const s = await settings();
    const n = await store.purgeBefore(core.addDays(await today(), -s.retentionDays));
    await store.audit(who(req), "Old records deleted", `${n} records older than ${s.retentionDays} days`);
    res.json({ removed: n });
  });

  api.use((req, res) => res.status(404).json({ error: "Not found." }));
  api.use((err, req, res, next) => {   // eslint-disable-line no-unused-vars
    if (err.type === "entity.parse.failed") return bad(res, "Malformed request.");
    if (err.type === "entity.too.large") return res.status(413).json({ error: "Request too large." });
    console.error(err);
    res.status(500).json({ error: "Something went wrong on the server." });
  });
  app.use("/api", api);

  // ---------------------------------------------------------------- static
  app.use(express.static(path.join(__dirname, "..", "public"), {
    index: "index.html",
    setHeaders: (res, file) => {
      res.set("Cache-Control", /models\.js$|face-api\.js$/.test(file) ? "public, max-age=604800" : "no-cache");
      if (file.endsWith(".webmanifest")) res.set("Content-Type", "application/manifest+json");
    },
  }));
  return app;
}

function cleanName(v) { return String(v || "").trim().replace(/\s+/g, " "); }
function readCookie(req, name) {
  const h = req.headers.cookie || "";
  for (const part of h.split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}
function setCookie(res, name, value, secure, maxMs) {
  res.append("Set-Cookie", `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${Math.floor(maxMs / 1000)}${secure ? "; Secure" : ""}`);
}
function pick(o, keys) { const r = {}; keys.forEach((k) => { if (k in o) r[k] = o[k]; }); return r; }
function diffKeys(a, b) { return Object.keys(b).filter((k) => JSON.stringify(a[k]) !== JSON.stringify(b[k])).join(", ") || "no changes"; }

module.exports = { createApp, VERSION };
