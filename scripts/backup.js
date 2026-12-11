/* Safe online backup of the ShiftReady database (works while the server runs).
   Usage: node scripts/backup.js [target-file]
   Default target: $DATA_DIR/backups/shiftready-YYYYMMDD-HHMM.db */
const path = require("node:path"), fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");
const dir = process.env.DATA_DIR || path.join(__dirname, "..", "data");
const src = path.join(dir, "shiftready.db");
if (!fs.existsSync(src)) { console.error("No database at " + src); process.exit(1); }
const stamp = new Date().toISOString().replace(/[-:]/g, "").replace("T", "-").slice(0, 13);
const out = path.resolve(process.argv[2] || path.join(dir, "backups", `shiftready-${stamp}.db`));
fs.mkdirSync(path.dirname(out), { recursive: true });
if (fs.existsSync(out)) { console.error("Target exists: " + out); process.exit(1); }
const db = new DatabaseSync(src);
db.exec("VACUUM INTO '" + out.replace(/'/g, "''") + "'");
db.close();
const chk = new DatabaseSync(out, { readOnly: true });
const ok = chk.prepare("PRAGMA integrity_check").get();
const n = chk.prepare("SELECT count(*) AS n FROM checks").get().n;
chk.close();
console.log(`Backup written: ${out} (${n} checks, integrity ${Object.values(ok)[0]})`);
