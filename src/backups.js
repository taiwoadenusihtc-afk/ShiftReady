"use strict";
/* Nightly backups: one consistent copy of the database a day, at a set hour in the site time zone,
   keeping the newest N copies. Backups can also be made on demand from Settings. */
const fs = require("node:fs");
const path = require("node:path");
const core = require("../public/core.js");

const NAME = /^shiftready-(\d{8})-(\d{4})\.db$/;

function createBackups(store, { dir, hour = 2, keep = 14, log = () => {} }) {
  function stamp(now, tz) {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(now));
    const g = (t) => p.find((x) => x.type === t).value;
    return `${g("year")}${g("month")}${g("day")}-${g("hour")}${g("minute")}`;
  }
  function list() {
    let names = [];
    try { names = fs.readdirSync(dir).filter((n) => NAME.test(n)); } catch (e) { return []; }
    return names.sort().reverse().map((n) => { const st = fs.statSync(path.join(dir, n)); return { name: n, size: st.size, time: st.mtimeMs }; });
  }
  function prune() {
    list().slice(keep).forEach((b) => { try { fs.unlinkSync(path.join(dir, b.name)); } catch (e) { /* ignore */ } });
  }
  /** Make a backup now. Returns {name, size}. */
  async function run(by) {
    const s = await store.settings(), now = Date.now();
    let name = `shiftready-${stamp(now, s.timezone)}.db`;
    if (fs.existsSync(path.join(dir, name))) fs.unlinkSync(path.join(dir, name));   // same minute: replace
    const size = await store.backupTo(path.join(dir, name));
    prune();
    await store.audit(by || "system", "Backup made", `${name} (${Math.round(size / 1024)} KB)`);
    return { name, size };
  }
  /** Called every few minutes: makes the nightly backup once the hour has come. */
  async function tick(now = Date.now()) {
    try {
      const s = await store.settings(), today = core.dayKey(now, s.timezone);
      const h = +new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date(now));
      if (h < hour || (await store.meta("nightlyBackupDay")) === today) return null;
      const r = await run("system");
      await store.setMeta("nightlyBackupDay", today);
      return r;
    } catch (e) { log("nightly backup failed: " + e.message); try { await store.audit("system", "Backup failed", String(e.message).slice(0, 200)); } catch (x) { /* ignore */ } return null; }
  }
  async function status() {
    const l = list(), last = await store.meta("lastBackup");
    return { dir, hour, keep, count: l.length, last: last ? +last : null, backups: l.slice(0, keep) };
  }
  return { run, tick, list, status };
}

module.exports = { createBackups };
