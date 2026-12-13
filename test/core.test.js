const test = require("node:test");
const assert = require("node:assert/strict");
const C = require("../public/core.js");

const f2c = (f) => (f - 32) * 5 / 9;
test("heat index matches the NWS table", () => {
  for (const [t, rh, hi] of [[90, 50, 95], [100, 40, 109], [96, 60, 116], [104, 40, 119], [86, 85, 102], [80, 40, 80]])
    assert.ok(Math.abs(C.heatIndexC(f2c(t), rh) - f2c(hi)) <= 1.2, `${t}F ${rh}%`);
});
test("heat bands", () => {
  assert.equal(C.heatBand(26.9).label, "Low");
  assert.equal(C.heatBand(27).label, "Caution");
  assert.equal(C.heatBand(39.4).key, "crit");
  assert.equal(C.heatBand(60).score, 15);
});
const s = C.defaults();
const answers = { urine: 2, fluids: 2, sleep: 7, stress: 2, thirst: false, headache: false, dizzy: false, cramp: false, temp: 30, rh: 40, work: 1, ppe: 0 };
const pvt = { mean: 320, lapses: 0, falseStarts: 0 };
test("rested technician is Ready; dizziness is Check in; heat alone never flags", () => {
  const c = C.computeCheck({ scan: C.simulated("rested"), pvt, answers }, null, s);
  assert.equal(c.status, "good");
  const c2 = C.computeCheck({ scan: C.simulated("heat"), pvt, answers: { ...answers, urine: 7, dizzy: true, temp: 46, rh: 30 } }, null, s);
  assert.equal(c2.status, "crit");
  assert.ok(c2.note.includes("dizziness"));
  assert.equal(C.evaluate({ alert: 100, phys: 100, hyd: 100, heat: 15, mood: 100 }, false, s).status, "good");
  assert.equal(C.evaluate({ alert: 100, phys: 100, hyd: 35, heat: 100, mood: 100 }, false, s).status, "warn");
});
test("baseline changes body-signal scoring; camera HRV ignored", () => {
  const scan = { pulse: 80, resp: 14, hrv: 5, src: "camera", quality: "Good" };
  assert.ok(C.computeCheck({ scan, pvt, answers }, null, s).phys < 100);
  assert.equal(C.computeCheck({ scan, pvt, answers }, { basePulse: 78 }, s).phys, 100);
});
test("input validation", () => {
  assert.equal(C.checkInputError({ scan: C.simulated("rested"), pvt, answers }), "");
  assert.notEqual(C.checkInputError({ scan: { ...C.simulated("rested"), pulse: 400 }, pvt, answers }), "");
  assert.notEqual(C.checkInputError({ scan: C.simulated("rested"), pvt, answers: { ...answers, urine: 9 } }), "");
  assert.equal(C.settingsError(s), "");
  assert.notEqual(C.settingsError({ ...s, weights: { ...s.weights, alert: 31 } }), "");
  assert.notEqual(C.settingsError({ ...s, caution: 80 }), "");
});
function trace(fps, secs, hz, respHz, gain, noise, jitter, seed) {
  let a = seed; const rnd = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
  const g = () => { let u = 0; for (let i = 0; i < 6; i++) u += rnd(); return (u - 3) * Math.SQRT2; };
  const n = Math.round(fps * secs), skin = [180, 130, 110], k = [0.4, 1, 0.3], out = [];
  for (let i = 0; i < n; i++) {
    const t = (i + (jitter || 0) * (rnd() - 0.5)) / fps;
    const v = skin.map((c, ch) => c * (1 + gain * k[ch] * Math.sin(2 * Math.PI * hz * t) + 0.006 * Math.sin(2 * Math.PI * respHz * t)) + noise * g());
    out.push({ t, r: v[0], g: v[1], b: v[2] });
  }
  return out.sort((x, y) => x.t - y.t);
}
test("pulse and breathing from synthetic face colour", () => {
  const r = C.analyse(trace(30, 36, 1.2, 0.25, 0.01, 0.3, 0, 7));
  assert.equal(r.pulse, 72); assert.equal(r.resp, 15); assert.equal(r.quality, "Good");
  assert.ok(Math.abs(C.analyse(trace(18, 34, 1.3, 0.25, 0.01, 0.3, 0.8, 11)).pulse - 78) <= 2);
});
test("noise and short traces are refused", () => {
  const r = C.analyse(trace(30, 30, 1.2, 0.25, 0, 1.5, 0, 3));
  assert.equal(r.pulse, null); assert.ok(r.why);
  assert.equal(C.analyse(trace(30, 5, 1.2, 0.25, 0.01, 0.3, 0, 5)).pulse, null);    // too short
});
test("10-second scan: pulse measured, breathing and eyes withheld", () => {
  for (const [hz, bpm, seed] of [[1.0, 60, 3], [1.2, 72, 5], [1.6, 96, 9]]) {
    const r = C.analyse(trace(24, 10, hz, 0.25, 0.01, 0.3, 0.5, seed));
    assert.ok(Math.abs(r.pulse - bpm) <= 2, `${bpm}: got ${r.pulse}`);
    assert.equal(r.resp, null);
  }
  const eyes = Array.from({ length: 200 }, (_, i) => ({ t: i / 20, e: 0.3 }));
  assert.equal(C.eyeMetrics(eyes).perclos, null);                                       // 10 s of eyes: not enough
  let a = 9; const rnd = () => { a = (a * 16807) % 2147483647; return a / 2147483647; };
  let fp = 0;                                                                           // drifting light, no pulse
  for (let k = 0; k < 300; k++) {
    let x = 0, y = 0, z = 0;
    const w = Array.from({ length: 240 }, (_, i) => ({ t: i / 24, r: 150 + (x += rnd() - 0.5), g: 110 + (y += rnd() - 0.5), b: 90 + (z += rnd() - 0.5) }));
    if (C.analyse(w).pulse !== null) fp++;
  }
  assert.ok(fp <= 6, `drift accepted ${fp}/300`);
});
test("days in the site time zone", () => {
  const t = Date.parse("2026-11-17T22:30:00Z");             // 01:30 on the 18th in Riyadh
  assert.equal(C.dayKey(t, "Asia/Riyadh"), "2026-11-18");
  assert.equal(C.dayKey(t, "UTC"), "2026-11-17");
  assert.deepEqual(C.dayRange("2026-03-01", 3), ["2026-02-27", "2026-02-28", "2026-03-01"]);
});
test("example data and analytics", () => {
  const now = Date.parse("2026-11-18T09:00:00Z");
  const ex = C.exampleData(s, now);
  const A = C.makeAnalytics({ techs: ex.techs, checks: ex.checks, actions: ex.actions, now });
  const today = C.dayKey(now, s.timezone);
  const st = A.dayStats(today);                       // 12:00 in Riyadh: the night shift has not started yet
  assert.equal(st.n, 12); assert.equal(st.none, 4); assert.equal(st.crit >= 1, true);
  assert.equal(st.good + st.warn + st.crit + st.none, 12);
  const day = A.dayStats(today, "day");
  assert.equal(day.n, 9); assert.equal(day.none, 1);
  const rc = A.rechecks(today);
  assert.equal(rc.length, 1); assert.equal(rc[0].recheck.due, ex.actions[0].time + 30 * 60e3);
  const p = A.period(today, 7);
  assert.equal(p.days.length, 7); assert.ok(p.checked > 50 && p.checked <= p.possible); assert.ok(p.noScan >= 6);
  assert.ok(ex.checks.filter((c) => c.src === "none").every((c) => c.phys === null && c.pulse === null));
  const rel = A.heatRelation(C.dayRange(today, 14));
  assert.ok(rel.slope < 0);
  assert.ok(A.findings(today).length >= 4);
  assert.ok(A.reportText(today, s).startsWith("ShiftReady daily report"));
  assert.ok(ex.checks.every((c) => c.time < now));
});
test("check without the face scan: body signals left out and the rest re-weighted", () => {
  const inp = { scan: { src: "none", reason: "Camera not available" }, pvt: { mean: 320, lapses: 0, falseStarts: 0 },
    answers: { urine: 2, fluids: 2, sleep: 7, stress: 2, thirst: false, headache: false, dizzy: false, cramp: false, temp: 30, rh: 30, work: 1, ppe: 0 } };
  assert.equal(C.checkInputError(inp), "");
  assert.notEqual(C.checkInputError({ ...inp, scan: { src: "none", reason: "felt like it" } }), "");
  const c = C.computeCheck(inp, null, s);
  assert.equal(c.phys, null); assert.equal(c.pulse, null); assert.equal(c.scanReason, "Camera not available");
  const w = s.weights, used = ["alert", "hyd", "heat", "mood"];
  assert.equal(c.total, Math.round(used.reduce((a, k) => a + c[k] * w[k], 0) / used.reduce((a, k) => a + w[k], 0)));
  assert.ok(c.recommendations.some((r) => r.startsWith("No pulse reading")));
  assert.equal(C.recText(c.recKeys, "ar").length, c.recommendations.length);
});
test("finger on camera: pulse found, uncovered lens and noise refused", () => {
  const gen = (bpm, secs, noise, cover, seed) => {
    let a = seed; const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647 - 0.5; };
    return Array.from({ length: secs * 24 }, (_, i) => { const t = i / 24, p = Math.sin(2 * Math.PI * bpm / 60 * t);
      return cover ? { t, r: 200 - 3 * p + noise * r(), g: 60 - 1.5 * p + noise * r(), b: 40 + noise * r() } : { t, r: 90 + noise * r(), g: 85 + noise * r(), b: 80 + noise * r() }; });
  };
  for (const bpm of [55, 72, 100, 140]) assert.ok(Math.abs(C.analyseFinger(gen(bpm, 10, 2, true, bpm)).pulse - bpm) <= 2, String(bpm));
  assert.equal(C.analyseFinger(gen(72, 10, 2, false, 3)).pulse, null);
  assert.equal(C.analyseFinger(gen(72, 5, 2, true, 3)).pulse, null);                    // too short
  let fp = 0;
  for (let k = 0; k < 200; k++) { let a = k + 11, d = 0; const r = () => { a = (a * 16807) % 2147483647; return a / 2147483647 - 0.5; };
    if (C.analyseFinger(Array.from({ length: 240 }, (_, i) => { d += r() * 0.6; return { t: i / 24, r: 200 + d + 2 * r(), g: 60 + 0.4 * d + 2 * r(), b: 40 + r() }; })).pulse !== null) fp++; }
  assert.ok(fp <= 4, `noise accepted ${fp}/200`);
});
test("pulse oximeter: oxygen level scored, low level means Check in", () => {
  const base = { pvt: { mean: 320, lapses: 0, falseStarts: 0 }, answers: { urine: 2, fluids: 2, sleep: 7, stress: 2, thirst: false, headache: false, dizzy: false, cramp: false, temp: 30, rh: 30, work: 1, ppe: 0 } };
  const ok = C.computeCheck({ ...base, scan: { src: "oximeter", pulse: 70, spo2: 98 } }, null, s);
  assert.equal(ok.status, "good"); assert.equal(ok.spo2, 98); assert.equal(ok.phys, 100);
  const low = C.computeCheck({ ...base, scan: { src: "oximeter", pulse: 70, spo2: 90 } }, null, s);
  assert.equal(low.status, "crit"); assert.ok(low.recommendations[0].includes("90%"));
  assert.notEqual(C.checkInputError({ ...base, scan: { src: "oximeter", pulse: 70, spo2: 60 } }), "");
  assert.notEqual(C.checkInputError({ ...base, scan: { src: "finger", pulse: 70, spo2: 97 } }), "", "oxygen only from an oximeter");
  assert.equal(C.checkInputError({ ...base, scan: { src: "oximeter", pulse: 70 } }), "", "oxygen is optional");
  assert.equal(C.computeCheck({ ...base, scan: { src: "finger", pulse: 70, quality: "Good" } }, null, s).quality, "Good");
});
test("shift days and roster CSV", () => {
  assert.deepEqual(C.shiftOf(Date.parse("2026-11-18T02:00:00Z"), s), { day: "2026-11-17", shift: "night" });   // 05:00 Riyadh
  assert.deepEqual(C.shiftOf(Date.parse("2026-11-18T03:00:00Z"), s), { day: "2026-11-18", shift: "day" });     // 06:00
  assert.deepEqual(C.shiftOf(Date.parse("2026-11-18T15:00:00Z"), s), { day: "2026-11-18", shift: "night" });   // 18:00
  const rows = C.rosterFromCsv('Badge;Full name;Shift\r\nPT-1;"Ali, Hassan";Night\r\nPT-2;Sam Lee;\r\n');
  assert.deepEqual(rows, [{ name: "Ali, Hassan", badge: "PT-1", shift: "night" }, { name: "Sam Lee", badge: "PT-2", shift: "day" }]);
  assert.deepEqual(C.rosterFromCsv("Ann,PT-9,day"), [{ name: "Ann", badge: "PT-9", shift: "day" }]);
});
test("CSV quoting and formula injection guard", () => {
  const csv = C.toCsv([{ name: 'A, "B"', badge: "=1+1" }], ["name", "badge"], "UTC");
  assert.ok(csv.includes('"A, ""B"""')); assert.ok(csv.includes("'=1+1"));
});
