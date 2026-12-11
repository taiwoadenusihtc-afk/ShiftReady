"use strict";
/* PostgreSQL storage for ShiftReady: the same operations as store.js (SQLite), for hosts without a
   lasting disk (SnapDeploy, other container platforms). Chosen when DATABASE_URL is set. */
const crypto = require("node:crypto");
const pg = require("pg");
const core = require("../public/core.js");
const { ACCOUNTS, hashPin } = require("./store.js");

pg.types.setTypeParser(20, (v) => (v === null ? null : parseInt(v, 10)));     // BIGINT and COUNT(*) as numbers

const SCHEMA = `
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS settings (id INTEGER PRIMARY KEY CHECK (id = 1), data JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, login TEXT NOT NULL, name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('supervisor', 'compliance')), salt TEXT NOT NULL, hash TEXT NOT NULL,
  must_change BOOLEAN NOT NULL, active BOOLEAN NOT NULL DEFAULT TRUE, created BIGINT NOT NULL, updated BIGINT NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS users_login ON users (lower(login));
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, created BIGINT NOT NULL, last_seen BIGINT NOT NULL);
CREATE TABLE IF NOT EXISTS technicians (id TEXT PRIMARY KEY, data JSONB NOT NULL);
CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY, tech_id TEXT NOT NULL, time BIGINT NOT NULL, day TEXT NOT NULL,
  client_id TEXT UNIQUE, data JSONB NOT NULL);
CREATE INDEX IF NOT EXISTS checks_day ON checks (day);
CREATE TABLE IF NOT EXISTS actions (id TEXT PRIMARY KEY, tech_id TEXT NOT NULL, check_id TEXT NOT NULL, time BIGINT NOT NULL,
  day TEXT NOT NULL, data JSONB NOT NULL);
CREATE INDEX IF NOT EXISTS actions_day ON actions (day);
CREATE TABLE IF NOT EXISTS audit (id BIGSERIAL PRIMARY KEY, time BIGINT NOT NULL, actor TEXT NOT NULL, event TEXT NOT NULL, detail TEXT NOT NULL);
`;

const sha = (s) => crypto.createHash("sha256").update(s).digest("hex");
const publicUser = (u) => (u ? { id: u.id, login: u.login, name: u.name, role: u.role, mustChange: !!u.must_change, active: !!u.active, created: u.created } : null);
const byName = (a, b) => a.name.localeCompare(b.name, "en", { numeric: true });

class PgStore {
  /** Connect, create the tables if needed and set up the first accounts. */
  static async open(url, opts = {}) {
    const ssl = sslOption(url, opts.ssl);
    const pool = new pg.Pool({ connectionString: url, ssl, max: opts.max || 10, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 });
    pool.on("error", (e) => console.error("PostgreSQL pool error:", e.message));
    const s = new PgStore(pool, null);
    const c = await pool.connect();
    try {
      await c.query("SELECT pg_advisory_lock(424242)");          // one instance sets up the database at a time
      await c.query(SCHEMA);
      const have = await c.query("SELECT 1 FROM settings WHERE id = 1");
      if (!have.rowCount) {
        const t = new PgStore(pool, c);
        await c.query("BEGIN");
        try {
          await c.query("INSERT INTO settings (id, data) VALUES (1, $1)", [JSON.stringify(core.defaults())]);
          const pins = { supervisor: opts.supervisorPin || "1234", compliance: opts.compliancePin || "0000" };
          for (const a of ACCOUNTS) await t.addUser({ login: a.login, name: a.name, role: a.role, pin: pins[a.role], mustChange: true });
          await t.audit("system", "Database created", "PostgreSQL");
          await c.query("COMMIT");
          s.createdNow = true;
        } catch (e) { await c.query("ROLLBACK"); throw e; }
      }
      await c.query("INSERT INTO meta (key, value) VALUES ('schema', '2') ON CONFLICT (key) DO UPDATE SET value = excluded.value");
    } finally {
      await c.query("SELECT pg_advisory_unlock(424242)").catch(() => {});
      c.release();
    }
    return s;
  }

  constructor(pool, client) { this.pool = pool; this.client = client; this.kind = "postgres"; }
  q(sql, params) { return (this.client || this.pool).query(sql, params); }
  async one(sql, params) { const r = await this.q(sql, params); return r.rows[0] || null; }
  async rows(sql, params) { return (await this.q(sql, params)).rows; }

  /** Run fn(t) in one transaction; t has the same methods as the store. */
  async tx(fn) {
    if (this.client) return fn(this);
    const c = await this.pool.connect(), t = new PgStore(this.pool, c);
    try {
      await c.query("BEGIN");
      const r = await fn(t);
      await c.query("COMMIT");
      return r;
    } catch (e) { await c.query("ROLLBACK").catch(() => {}); throw e; }
    finally { c.release(); }
  }
  async ping() { await this.q("SELECT 1"); return true; }

  async meta(key) { const r = await this.one("SELECT value FROM meta WHERE key = $1", [key]); return r ? r.value : null; }
  async setMeta(key, value) { await this.q("INSERT INTO meta (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = excluded.value", [key, String(value)]); }

  // settings ---------------------------------------------------------------
  async settings() { const r = await this.one("SELECT data FROM settings WHERE id = 1"); return Object.assign(core.defaults(), r ? r.data : {}); }
  async saveSettings(s) { await this.q("UPDATE settings SET data = $1 WHERE id = 1", [JSON.stringify(s)]); }

  // users ------------------------------------------------------------------
  async users() { return (await this.rows("SELECT * FROM users ORDER BY role, name")).map(publicUser); }
  userRow(id) { return this.one("SELECT * FROM users WHERE id = $1", [String(id)]); }
  userByLogin(login) { return this.one("SELECT * FROM users WHERE lower(login) = lower($1)", [String(login)]); }
  async user(id) { return publicUser(await this.userRow(id)); }
  async addUser({ login, name, role, pin, mustChange }) {
    const salt = crypto.randomBytes(16).toString("hex"), now = Date.now(), id = crypto.randomUUID();
    await this.q(`INSERT INTO users (id, login, name, role, salt, hash, must_change, active, created, updated)
      VALUES ($1, $2, $3, $4, $5, $6, $7, TRUE, $8, $8)`, [id, String(login).toLowerCase(), name, role, salt, hashPin(pin, salt), !!mustChange, now]);
    return this.user(id);
  }
  async updateUser(id, patch) {
    const u = await this.userRow(id); if (!u) return null;
    await this.q("UPDATE users SET name = $1, active = $2, updated = $3 WHERE id = $4",
      [patch.name !== undefined ? patch.name : u.name, patch.active !== undefined ? !!patch.active : u.active, Date.now(), id]);
    return this.user(id);
  }
  async countActive(role) { return (await this.one("SELECT COUNT(*) AS n FROM users WHERE role = $1 AND active", [role])).n; }
  async verifyPin(id, pin) {
    const u = id ? await this.userRow(id) : null;
    if (!u || typeof pin !== "string") { hashPin("0000", "dummy-salt-dummy"); return false; }
    const a = Buffer.from(hashPin(pin, u.salt), "hex"), b = Buffer.from(u.hash, "hex");
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  }
  async setPin(id, pin, mustChange) {
    const salt = crypto.randomBytes(16).toString("hex");
    await this.q("UPDATE users SET salt = $1, hash = $2, must_change = $3, updated = $4 WHERE id = $5", [salt, hashPin(pin, salt), !!mustChange, Date.now(), id]);
  }

  // sessions ---------------------------------------------------------------
  async createSession(userId, now = Date.now()) {
    const token = crypto.randomBytes(32).toString("base64url");
    await this.q("INSERT INTO sessions (token_hash, user_id, created, last_seen) VALUES ($1, $2, $3, $3)", [sha(token), userId, now]);
    return token;
  }
  async session(token, idleMs, maxMs, now = Date.now()) {
    if (!token) return null;
    const s = await this.one("SELECT * FROM sessions WHERE token_hash = $1", [sha(token)]);
    if (!s) return null;
    if (now - s.last_seen > idleMs || now - s.created > maxMs) { await this.endSession(token); return null; }
    const u = await this.userRow(s.user_id);
    if (!u || !u.active) { await this.endSession(token); return null; }
    if (now - s.last_seen > 60e3) await this.q("UPDATE sessions SET last_seen = $1 WHERE token_hash = $2", [now, s.token_hash]);
    return { user: publicUser(u) };
  }
  async endSession(token) { if (token) await this.q("DELETE FROM sessions WHERE token_hash = $1", [sha(token)]); }
  async endSessionsFor(userId, exceptToken) { return (await this.q("DELETE FROM sessions WHERE user_id = $1 AND token_hash <> $2", [userId, exceptToken ? sha(exceptToken) : ""])).rowCount; }
  async endAllSessions(exceptToken) { return (await this.q("DELETE FROM sessions WHERE token_hash <> $1", [exceptToken ? sha(exceptToken) : ""])).rowCount; }
  async countSessions() { return (await this.one("SELECT COUNT(*) AS n FROM sessions")).n; }
  async pruneSessions(maxMs) { await this.q("DELETE FROM sessions WHERE created < $1", [Date.now() - maxMs]); }

  // technicians -----------------------------------------------------------
  async techs() { return (await this.rows("SELECT data FROM technicians")).map((r) => r.data).sort(byName); }
  async tech(id) { const r = await this.one("SELECT data FROM technicians WHERE id = $1", [String(id)]); return r ? r.data : null; }
  async putTech(t) { await this.q("INSERT INTO technicians (id, data) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET data = excluded.data", [t.id, JSON.stringify(t)]); }

  // checks and actions ----------------------------------------------------
  async checks(fromDay, toDay) { return (await this.rows("SELECT data FROM checks WHERE day >= $1 AND day <= $2 ORDER BY time", [fromDay, toDay])).map((r) => r.data); }
  async check(id) { const r = await this.one("SELECT data FROM checks WHERE id = $1", [String(id)]); return r ? r.data : null; }
  async checkByClientId(cid) { const r = await this.one("SELECT data FROM checks WHERE client_id = $1", [String(cid)]); return r ? r.data : null; }
  async countChecks() { return (await this.one("SELECT COUNT(*) AS n FROM checks")).n; }
  async insertCheck(c, clientId) {
    await this.q("INSERT INTO checks (id, tech_id, time, day, client_id, data) VALUES ($1, $2, $3, $4, $5, $6)", [c.id, c.techId, c.time, c.day, clientId || null, JSON.stringify(c)]);
  }
  async actions(fromDay, toDay) { return (await this.rows("SELECT data FROM actions WHERE day >= $1 AND day <= $2 ORDER BY time", [fromDay, toDay])).map((r) => r.data); }
  async insertAction(a) {
    await this.q("INSERT INTO actions (id, tech_id, check_id, time, day, data) VALUES ($1, $2, $3, $4, $5, $6)", [a.id, a.techId, a.checkId, a.time, a.day, JSON.stringify(a)]);
  }
  purgeBefore(day) {
    return this.tx(async (t) => (await t.q("DELETE FROM checks WHERE day < $1", [day])).rowCount + (await t.q("DELETE FROM actions WHERE day < $1", [day])).rowCount);
  }

  // audit -----------------------------------------------------------------
  async audit(user, event, detail) {
    await this.q("INSERT INTO audit (time, actor, event, detail) VALUES ($1, $2, $3, $4)",
      [Date.now(), String(user).slice(0, 60), String(event).slice(0, 80), String(detail || "").slice(0, 300)]);
  }
  auditLog(limit) { return this.rows('SELECT time, actor AS "user", event, detail FROM audit ORDER BY id DESC LIMIT $1', [limit]); }
  async all(table) {
    if (table === "technicians") return this.techs();
    if (table === "checks") return (await this.rows("SELECT data FROM checks ORDER BY time")).map((r) => r.data);
    if (table === "actions") return (await this.rows("SELECT data FROM actions ORDER BY time")).map((r) => r.data);
    if (table === "users") return this.users();
    if (table === "audit") return this.rows('SELECT time, actor AS "user", event, detail FROM audit ORDER BY id');
    throw new Error("unknown table");
  }
  close() { return this.pool.end(); }
}

/** TLS for the database connection: off for a private network unless the address or DATABASE_SSL asks for it. */
function sslOption(url, mode) {
  const m = String(mode || "").toLowerCase();
  if (m === "false" || m === "off" || m === "disable") return false;
  if (m === "no-verify") return { rejectUnauthorized: false };
  if (m === "true" || m === "require" || m === "verify") return { rejectUnauthorized: true };
  return /[?&]sslmode=(require|verify-ca|verify-full)/i.test(url) ? undefined : false;   // let pg read sslmode from the address
}

module.exports = { PgStore, sslOption };
