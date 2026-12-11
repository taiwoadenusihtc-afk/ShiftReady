"use strict";
/* In-memory storage for a throwaway test copy: no database at all. Everything is lost when the process
   stops. Same operations as store.js, so the API runs unchanged on it. */
const crypto = require("node:crypto");
const core = require("../public/core.js");

const ACCOUNTS = [
  { login: "compliance", role: "compliance", name: "Compliance Officer" },
  { login: "supervisor", role: "supervisor", name: "Contractor Supervisor" },
];
function hashPin(pin, salt) { return crypto.scryptSync(String(pin), salt, 32, { N: 16384, r: 8, p: 1 }).toString("hex"); }
const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const clone = (o) => (o === null || o === undefined ? o : JSON.parse(JSON.stringify(o)));
const publicUser = (u) => (u ? { id: u.id, login: u.login, name: u.name, role: u.role, mustChange: !!u.must_change, active: !!u.active, created: u.created } : null);
const byTime = (a, b) => a.time - b.time;

class MemoryStore {
  constructor(opts = {}) {
    this.s = { meta: new Map(), settings: core.defaults(), users: new Map(), sessions: new Map(), techs: new Map(),
      checks: new Map(), clientIds: new Map(), actions: new Map(), audit: [], auditId: 0 };
    const pins = { supervisor: opts.supervisorPin || "1234", compliance: opts.compliancePin || "0000" };
    for (const a of ACCOUNTS) this.addUser({ login: a.login, name: a.name, role: a.role, pin: pins[a.role], mustChange: true });
    this.audit("system", "Database created", "in memory (test copy)");
    this.createdNow = true;
  }
  get kind() { return "memory"; }
  ping() { return true; }
  async tx(fn) { return fn(this); }
  meta(k) { return this.s.meta.has(k) ? this.s.meta.get(k) : null; }
  setMeta(k, v) { this.s.meta.set(k, String(v)); }

  settings() { return Object.assign(core.defaults(), clone(this.s.settings)); }
  saveSettings(x) { this.s.settings = clone(x); }

  users() { return [...this.s.users.values()].sort((a, b) => (a.role + a.name).localeCompare(b.role + b.name)).map(publicUser); }
  userRow(id) { return clone(this.s.users.get(String(id))) || null; }
  userByLogin(login) { const l = String(login).toLowerCase(); return clone([...this.s.users.values()].find((u) => u.login.toLowerCase() === l)) || null; }
  user(id) { return publicUser(this.s.users.get(String(id))); }
  addUser({ login, name, role, pin, mustChange }) {
    const salt = crypto.randomBytes(16).toString("hex"), now = Date.now(), id = crypto.randomUUID();
    this.s.users.set(id, { id, login: String(login).toLowerCase(), name, role, salt, hash: hashPin(pin, salt), must_change: !!mustChange, active: true, created: now, updated: now });
    return this.user(id);
  }
  updateUser(id, patch) {
    const u = this.s.users.get(id); if (!u) return null;
    if (patch.name !== undefined) u.name = patch.name;
    if (patch.active !== undefined) u.active = !!patch.active;
    u.updated = Date.now();
    return this.user(id);
  }
  countActive(role) { return [...this.s.users.values()].filter((u) => u.role === role && u.active).length; }
  verifyPin(id, pin) {
    const u = id ? this.s.users.get(String(id)) : null;
    if (!u || typeof pin !== "string") { hashPin("0000", "dummy-salt-dummy"); return false; }
    const a = Buffer.from(hashPin(pin, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  setPin(id, pin, mustChange) {
    const u = this.s.users.get(id); if (!u) return;
    u.salt = crypto.randomBytes(16).toString("hex"); u.hash = hashPin(pin, u.salt); u.must_change = !!mustChange; u.updated = Date.now();
  }

  createSession(userId, now = Date.now()) {
    const token = crypto.randomBytes(32).toString("base64url");
    this.s.sessions.set(sha(token), { user_id: userId, created: now, last_seen: now });
    return token;
  }
  session(token, idleMs, maxMs, now = Date.now()) {
    if (!token) return null;
    const s = this.s.sessions.get(sha(token));
    if (!s) return null;
    if (now - s.last_seen > idleMs || now - s.created > maxMs) { this.endSession(token); return null; }
    const u = this.s.users.get(s.user_id);
    if (!u || !u.active) { this.endSession(token); return null; }
    s.last_seen = now;
    return { user: publicUser(u) };
  }
  endSession(token) { if (token) this.s.sessions.delete(sha(token)); }
  endSessionsFor(userId, except) {
    const keep = except ? sha(except) : ""; let n = 0;
    for (const [k, v] of this.s.sessions) if (v.user_id === userId && k !== keep) { this.s.sessions.delete(k); n++; }
    return n;
  }
  endAllSessions(except) {
    const keep = except ? sha(except) : ""; let n = 0;
    for (const k of [...this.s.sessions.keys()]) if (k !== keep) { this.s.sessions.delete(k); n++; }
    return n;
  }
  countSessions() { return this.s.sessions.size; }
  pruneSessions(maxMs) { const cut = Date.now() - maxMs; for (const [k, v] of this.s.sessions) if (v.created < cut) this.s.sessions.delete(k); }

  techs() { return [...this.s.techs.values()].map(clone).sort((a, b) => a.name.localeCompare(b.name, "en", { numeric: true })); }
  tech(id) { return clone(this.s.techs.get(String(id))) || null; }
  putTech(t) { this.s.techs.set(t.id, clone(t)); }

  checks(from, to) { return [...this.s.checks.values()].filter((c) => c.day >= from && c.day <= to).sort(byTime).map(clone); }
  check(id) { return clone(this.s.checks.get(String(id))) || null; }
  checkByClientId(cid) { const id = this.s.clientIds.get(String(cid)); return id ? this.check(id) : null; }
  countChecks() { return this.s.checks.size; }
  insertCheck(c, clientId) {
    if (this.s.checks.has(c.id) || (clientId && this.s.clientIds.has(clientId))) throw new Error("duplicate check");
    this.s.checks.set(c.id, clone(c)); if (clientId) this.s.clientIds.set(clientId, c.id);
  }
  actions(from, to) { return [...this.s.actions.values()].filter((a) => a.day >= from && a.day <= to).sort(byTime).map(clone); }
  insertAction(a) { this.s.actions.set(a.id, clone(a)); }
  purgeBefore(day) {
    let n = 0;
    for (const [k, c] of this.s.checks) if (c.day < day) { this.s.checks.delete(k); n++; }
    for (const [k, cid] of this.s.clientIds) if (!this.s.checks.has(cid)) this.s.clientIds.delete(k);
    for (const [k, a] of this.s.actions) if (a.day < day) { this.s.actions.delete(k); n++; }
    return n;
  }

  audit(user, event, detail) {
    this.s.audit.push({ id: ++this.s.auditId, time: Date.now(), user: String(user).slice(0, 60), event: String(event).slice(0, 80), detail: String(detail || "").slice(0, 300) });
    if (this.s.audit.length > 5000) this.s.audit.splice(0, this.s.audit.length - 5000);
  }
  auditLog(limit) { return this.s.audit.slice(-limit).reverse().map(({ time, user, event, detail }) => ({ time, user, event, detail })); }
  all(table) {
    if (table === "technicians") return this.techs();
    if (table === "checks") return [...this.s.checks.values()].sort(byTime).map(clone);
    if (table === "actions") return [...this.s.actions.values()].sort(byTime).map(clone);
    if (table === "users") return this.users();
    if (table === "audit") return this.s.audit.map(({ time, user, event, detail }) => ({ time, user, event, detail }));
    throw new Error("unknown table");
  }
  close() {}
}

module.exports = { MemoryStore };
