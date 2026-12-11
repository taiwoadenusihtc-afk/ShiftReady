"use strict";
/* SQLite storage for ShiftReady (Node's built-in node:sqlite, no native modules). */
const path = require("node:path");
const fs = require("node:fs");
const crypto = require("node:crypto");
const core = require("../public/core.js");

const SCHEMA = `
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, login TEXT NOT NULL UNIQUE COLLATE NOCASE, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('supervisor', 'compliance')), salt TEXT NOT NULL, hash TEXT NOT NULL,
  must_change INTEGER NOT NULL, active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL, updated INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL,
  created INTEGER NOT NULL, last_seen INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS technicians (id TEXT PRIMARY KEY, data TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, tech_id TEXT NOT NULL, time INTEGER NOT NULL,
  day TEXT NOT NULL, client_id TEXT UNIQUE, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS checks_day ON checks (day);
CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, tech_id TEXT NOT NULL, check_id TEXT NOT NULL,
  time INTEGER NOT NULL, day TEXT NOT NULL, data TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS actions_day ON actions (day);
CREATE TABLE IF NOT EXISTS audit (id INTEGER PRIMARY KEY AUTOINCREMENT, time INTEGER NOT NULL,
  user TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL);
`;

/** First-start accounts: user IDs "supervisor" and "compliance". */
const ACCOUNTS = [
  { login: "compliance", role: "compliance", name: "Compliance Officer" },
  { login: "supervisor", role: "supervisor", name: "Contractor Supervisor" },
];
const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,31}$/i;

function hashPin(pin, salt) {
  return crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex");
}

class Store {
  constructor(file, opts = {}) {
    if (file !== ":memory:") fs.mkdirSync(path.dirname(file), { recursive: true });
    this.file = file;
    const { DatabaseSync } = require("node:sqlite");       // loaded only when the SQLite file is used
    this.db = new DatabaseSync(file);
    this.migrate();
    this.db.exec(SCHEMA);
    if (!this.db.prepare("SELECT 1 FROM settings WHERE id = 1").get()) {
      this.db.prepare("INSERT INTO settings (id, data) VALUES (1, ?)").run(JSON.stringify(core.defaults()));
      const pins = { supervisor: opts.supervisorPin || "1234", compliance: opts.compliancePin || "0000" };
      for (const a of ACCOUNTS) this.addUser({ login: a.login, name: a.name, role: a.role, pin: pins[a.role], mustChange: true });
      this.audit("system", "Database created", "");
      this.createdNow = true;
    }
    this.setMeta("schema", "2");
  }

  /** Version 2.0/2.1 databases had one shared account per role: turn them into named users. */
  migrate() {
    const cols = this.db.prepare("PRAGMA table_info(users)").all().map((c) => c.name);
    if (!cols.length || cols.includes("login")) return;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const old = this.db.prepare("SELECT * FROM users").all();
      this.db.exec("DROP TABLE users; DROP TABLE IF EXISTS sessions;");
      this.db.exec(SCHEMA);
      for (const u of old) {
        this.db.prepare(`INSERT INTO users (id, login, name, role, salt, hash, must_change, active, created, updated)
          VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(crypto.randomUUID(), u.role, u.name, u.role, u.salt, u.hash, u.must_change, u.updated, u.updated);
      }
      this.db.prepare("INSERT INTO audit (time, user, event, detail) VALUES (?, 'system', 'Upgraded to named users', ?)")
        .run(Date.now(), "Shared accounts kept as user IDs supervisor and compliance; everyone signs in again");
      this.db.exec("COMMIT");
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  meta(key) { const r = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key); return r ? r.value : null; }
  setMeta(key, value) { this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, String(value)); }

  /** Run fn(t) in one transaction. fn may be async; it must only await this store's own (synchronous) calls,
   *  so no other request runs inside the transaction. */
  async tx(fn) {
    this.db.exec("BEGIN IMMEDIATE");
    try { const r = await fn(this); this.db.exec("COMMIT"); return r; }
    catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }
  get kind() { return "sqlite"; }
  ping() { this.db.prepare("SELECT 1").get(); return true; }

  // settings ---------------------------------------------------------------
  settings() {
    const s = JSON.parse(this.db.prepare("SELECT data FROM settings WHERE id = 1").get().data);
    return Object.assign(core.defaults(), s);
  }
  saveSettings(s) { this.db.prepare("UPDATE settings SET data = ? WHERE id = 1").run(JSON.stringify(s)); }

  // users ------------------------------------------------------------------
  static publicUser(u) { return u ? { id: u.id, login: u.login, name: u.name, role: u.role, mustChange: !!u.must_change, active: !!u.active, created: u.created } : null; }
  users() { return this.db.prepare("SELECT * FROM users ORDER BY role, name").all().map(Store.publicUser); }
  userRow(id) { return this.db.prepare("SELECT * FROM users WHERE id = ?").get(String(id)) || null; }
  userByLogin(login) { return this.db.prepare("SELECT * FROM users WHERE login = ?").get(String(login)) || null; }
  user(id) { return Store.publicUser(this.userRow(id)); }
  addUser({ login, name, role, pin, mustChange }) {
    const salt = crypto.randomBytes(16).toString("hex"), now = Date.now(), id = crypto.randomUUID();
    this.db.prepare(`INSERT INTO users (id, login, name, role, salt, hash, must_change, active, created, updated)
      VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`).run(id, login, name, role, salt, hashPin(pin, salt), mustChange ? 1 : 0, now, now);
    return this.user(id);
  }
  updateUser(id, patch) {
    const u = this.userRow(id); if (!u) return null;
    const name = patch.name !== undefined ? patch.name : u.name, active = patch.active !== undefined ? (patch.active ? 1 : 0) : u.active;
    this.db.prepare("UPDATE users SET name = ?, active = ?, updated = ? WHERE id = ?").run(name, active, Date.now(), id);
    return this.user(id);
  }
  countActive(role) { return this.db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = ? AND active = 1").get(role).n; }
  /** Check a PIN. Always does the same work, so timing does not reveal whether the user exists. */
  verifyPin(id, pin) {
    const u = this.userRow(id);
    if (!u || typeof pin !== "string") { hashPin("0000", "dummy-salt-dummy"); return false; }
    const a = Buffer.from(hashPin(pin, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  setPin(id, pin, mustChange) {
    const salt = crypto.randomBytes(16).toString("hex");
    this.db.prepare("UPDATE users SET salt = ?, hash = ?, must_change = ?, updated = ? WHERE id = ?")
      .run(salt, hashPin(pin, salt), mustChange ? 1 : 0, Date.now(), id);
  }

  // sessions ---------------------------------------------------------------
  createSession(userId, now = Date.now()) {
    const token = crypto.randomBytes(32).toString("base64url");
    this.db.prepare("INSERT INTO sessions (token_hash, user_id, created, last_seen) VALUES (?, ?, ?, ?)")
      .run(sha(token), userId, now, now);
    return token;
  }
  session(token, idleMs, maxMs, now = Date.now()) {
    if (!token) return null;
    const s = this.db.prepare("SELECT * FROM sessions WHERE token_hash = ?").get(sha(token));
    if (!s) return null;
    if (now - s.last_seen > idleMs || now - s.created > maxMs) { this.endSession(token); return null; }
    const u = this.userRow(s.user_id);
    if (!u || !u.active) { this.endSession(token); return null; }
    if (now - s.last_seen > 60e3) this.db.prepare("UPDATE sessions SET last_seen = ? WHERE token_hash = ?").run(now, s.token_hash);
    return { user: Store.publicUser(u) };
  }
  endSession(token) { if (token) this.db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(sha(token)); }
  endSessionsFor(userId, exceptToken) { return this.db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, exceptToken ? sha(exceptToken) : "").changes; }
  endAllSessions(exceptToken) { return this.db.prepare("DELETE FROM sessions WHERE token_hash != ?").run(exceptToken ? sha(exceptToken) : "").changes; }
  countSessions() { return this.db.prepare("SELECT COUNT(*) AS n FROM sessions").get().n; }
  pruneSessions(maxMs) { this.db.prepare("DELETE FROM sessions WHERE created < ?").run(Date.now() - maxMs); }

  // backups ----------------------------------------------------------------
  /** Consistent copy of the live database (safe while it is in use). */
  backupTo(file) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    this.db.exec("VACUUM INTO '" + String(file).replace(/'/g, "''") + "'");
    this.setMeta("lastBackup", Date.now());
    return fs.statSync(file).size;
  }

  // technicians -----------------------------------------------------------
  techs() {
    return this.db.prepare("SELECT data FROM technicians").all().map((r) => JSON.parse(r.data))
      .sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true }));
  }
  tech(id) { const r = this.db.prepare("SELECT data FROM technicians WHERE id = ?").get(String(id)); return r ? JSON.parse(r.data) : null; }
  putTech(t) {
    this.db.prepare("INSERT INTO technicians (id, data) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET data = excluded.data")
      .run(t.id, JSON.stringify(t));
  }

  // checks and actions ----------------------------------------------------
  checks(fromDay, toDay) {
    return this.db.prepare("SELECT data FROM checks WHERE day >= ? AND day <= ? ORDER BY time").all(fromDay, toDay).map((r) => JSON.parse(r.data));
  }
  check(id) { const r = this.db.prepare("SELECT data FROM checks WHERE id = ?").get(String(id)); return r ? JSON.parse(r.data) : null; }
  checkByClientId(cid) { const r = this.db.prepare("SELECT data FROM checks WHERE client_id = ?").get(String(cid)); return r ? JSON.parse(r.data) : null; }
  countChecks() { return this.db.prepare("SELECT COUNT(*) AS n FROM checks").get().n; }
  insertCheck(c, clientId) {
    this.db.prepare("INSERT INTO checks (id, tech_id, time, day, client_id, data) VALUES (?, ?, ?, ?, ?, ?)")
      .run(c.id, c.techId, c.time, c.day, clientId || null, JSON.stringify(c));
  }
  actions(fromDay, toDay) {
    return this.db.prepare("SELECT data FROM actions WHERE day >= ? AND day <= ? ORDER BY time").all(fromDay, toDay).map((r) => JSON.parse(r.data));
  }
  insertAction(a) {
    this.db.prepare("INSERT INTO actions (id, tech_id, check_id, time, day, data) VALUES (?, ?, ?, ?, ?, ?)")
      .run(a.id, a.techId, a.checkId, a.time, a.day, JSON.stringify(a));
  }
  purgeBefore(day) {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const a = this.db.prepare("DELETE FROM checks WHERE day < ?").run(day).changes;
      const b = this.db.prepare("DELETE FROM actions WHERE day < ?").run(day).changes;
      this.db.exec("COMMIT");
      return a + b;
    } catch (e) { this.db.exec("ROLLBACK"); throw e; }
  }

  // audit -----------------------------------------------------------------
  audit(user, event, detail) {
    this.db.prepare("INSERT INTO audit (time, user, event, detail) VALUES (?, ?, ?, ?)")
      .run(Date.now(), String(user).slice(0, 60), String(event).slice(0, 80), String(detail || "").slice(0, 300));
  }
  auditLog(limit) {
    return this.db.prepare("SELECT time, user, event, detail FROM audit ORDER BY id DESC LIMIT ?").all(limit).map((r) => ({ ...r }));
  }
  all(table) {
    if (table === "technicians") return this.techs();
    if (table === "checks") return this.db.prepare("SELECT data FROM checks ORDER BY time").all().map((r) => JSON.parse(r.data));
    if (table === "actions") return this.db.prepare("SELECT data FROM actions ORDER BY time").all().map((r) => JSON.parse(r.data));
    if (table === "users") return this.users();
    if (table === "audit") return this.db.prepare("SELECT time, user, event, detail FROM audit ORDER BY id").all().map((r) => ({ ...r }));
    throw new Error("unknown table");
  }
  close() { this.db.close(); }
}

function sha(s) { return crypto.createHash("sha256").update(s).digest("hex"); }

module.exports = { Store, ACCOUNTS, LOGIN_RE, hashPin };
