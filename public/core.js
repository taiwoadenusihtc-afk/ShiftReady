/* ShiftReady core: settings, scoring, camera signal analysis and team analytics.
   Shared by the server (require) and the browser (window.SRCore). No dependencies.
   ShiftReady is a screening aid; its camera readings are unvalidated estimates. */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.SRCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const clampRound = (v) => Math.round(clamp(v, 0, 100));
  const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
  const isNum = (v) => typeof v === "number" && isFinite(v);

  /* ------------------------------------------------------------ settings */
  const AREA_KEYS = ["alert", "phys", "hyd", "heat", "mood"];
  const PERSONAL = ["alert", "phys", "hyd", "mood"];
  const AREA_NAMES = { alert: "Alertness", phys: "Body signals", hyd: "Hydration", heat: "Heat exposure", mood: "Stress" };
  const ACTIONS = ["Hydrate and recheck in 30 minutes", "Rest break in a cooled shelter, then recheck",
    "Reassign to light duty today", "Refer to the site clinic", "Cleared to work after review", "No action needed"];
  /** Minutes until a recheck is due after each action (actions not listed need no recheck). */
  const RECHECK_MINS = { "Hydrate and recheck in 30 minutes": 30, "Rest break in a cooled shelter, then recheck": 20 };
  /** Reasons a check can go ahead without the face scan. */
  const NO_SCAN_REASONS = ["Technician declined the camera", "Camera not available", "Scan failed in the conditions", "No pulse oximeter available"];
  const SHIFTS = { day: "Day shift", night: "Night shift" };
  /** Where a check's pulse came from. "camera" is the face scan. */
  const SCAN_SOURCES = { finger: "Finger on camera", oximeter: "Pulse oximeter", camera: "Face scan", sim: "Simulated", none: "No pulse reading", example: "Example data" };
  const PULSE_METHODS = ["finger", "oximeter", "face"];
  const STATUS = { good: "Ready", warn: "Caution", crit: "Check in", none: "Not taken" };
  const HEAT_BANDS = ["Below 27 C (Low)", "27 to 32 C (Caution)", "32 to 39 C (Extreme caution)",
    "39 to 51 C (Danger)", "51 C and above (Extreme danger)"];

  function defaults() {
    return {
      site: "Berri Gas Plant",
      team: "Project technician team",
      timezone: "Asia/Riyadh",
      ready: 75,
      caution: 55,
      weights: { alert: 30, phys: 25, hyd: 20, heat: 15, mood: 10 },
      supervisorSeesDetail: true,
      alertOnCheckIn: true,
      retentionDays: 90,
      scanSeconds: 10,
      reference: { pulse: 66, resp: 14, hrv: 55, rt: 320 },
      heatPlans: [
        "Normal work. Keep drinking water available.",
        "Normal work. Drink a cup of water every 20 minutes.",
        "45 minutes of work, then 15 minutes of rest in shade, each hour.",
        "30 minutes of work, then 30 minutes of rest in a cooled shelter, each hour. Work in pairs.",
        "Stop non-essential outdoor work. Essential tasks only, with continuous monitoring."],
      shiftStarts: { day: "06:00", night: "18:00" },
      pulseMethod: "finger",
      weatherAuto: true, siteLat: 26.96, siteLon: 49.595,          // Berri Gas Plant (Global Energy Monitor)
      alertEmails: [],
      emailOnCheckIn: true,
      consentText: "ShiftReady checks fitness for work at the start of the shift. With your agreement, the phone camera looks at your face for "
        + "a few seconds to estimate your pulse. The video stays on this phone and is never stored or sent. The results are seen by your "
        + "supervisor and the plant compliance team, used only to keep you safe at work, and deleted after the retention period. "
        + "You can say no to the camera and still be checked with the questions and the reaction test.",
      consentTextAr: "يتحقق تطبيق ShiftReady من جاهزيتك للعمل في بداية المناوبة. بموافقتك، تنظر كاميرا الهاتف إلى وجهك لبضع ثوانٍ "
        + "لتقدير نبضك. يبقى الفيديو على هذا الهاتف ولا يُحفظ ولا يُرسل أبداً. يطّلع على النتائج مشرفك وفريق الامتثال في المعمل، "
        + "وتُستخدم فقط للحفاظ على سلامتك في العمل، وتُحذف بعد انتهاء مدة الاحتفاظ. "
        + "يمكنك رفض الكاميرا وسيتم فحصك مع ذلك بالأسئلة واختبار سرعة الاستجابة.",
      siteTemp: 41,
      siteRH: 35,
      hourly: [[6, 33, 55], [7, 35, 50], [8, 37, 45], [9, 39, 40], [10, 41, 35], [11, 42, 33], [12, 43, 30],
               [13, 43, 30], [14, 42, 32], [15, 41, 35], [16, 39, 40], [17, 37, 45], [18, 35, 50]],
    };
  }

  /** Validate a settings object. Returns an error message or "" when valid. */
  function settingsError(s) {
    const w = s.weights || {};
    const sum = AREA_KEYS.reduce((a, k) => a + (isNum(w[k]) ? w[k] : NaN), 0);
    if (!(sum === 100) || AREA_KEYS.some((k) => !(w[k] >= 0))) return "The five weights must be 0 or more and add up to 100.";
    if (!(isNum(s.ready) && isNum(s.caution) && s.caution < s.ready && s.caution >= 20 && s.ready <= 95))
      return "Caution must be below Ready, with Caution at least 20 and Ready at most 95.";
    if (!Array.isArray(s.heatPlans) || s.heatPlans.length !== 5 || s.heatPlans.some((p) => typeof p !== "string" || !p.trim() || p.length > 400))
      return "Each of the five heat bands needs plan text (up to 400 characters).";
    if (![30, 90, 365, 1095].includes(s.retentionDays)) return "Retention must be 30, 90, 365 or 1095 days.";
    if (!(isNum(s.scanSeconds) && s.scanSeconds >= 10 && s.scanSeconds <= 60)) return "Scan length must be 10 to 60 seconds.";
    if (typeof s.site !== "string" || !s.site.trim() || s.site.length > 80) return "Enter a site name (up to 80 characters).";
    if (typeof s.team !== "string" || !s.team.trim() || s.team.length > 80) return "Enter a team name (up to 80 characters).";
    try { new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone }); } catch (e) { return "Unknown time zone."; }
    if (!PULSE_METHODS.includes(s.pulseMethod)) return "Choose how the pulse is taken by default.";
    if (typeof s.weatherAuto !== "boolean") return "Bad weather setting.";
    if (!(isNum(s.siteLat) && s.siteLat >= -90 && s.siteLat <= 90 && isNum(s.siteLon) && s.siteLon >= -180 && s.siteLon <= 180)) return "The site location must be a latitude (-90 to 90) and a longitude (-180 to 180).";
    const hm = /^([01]\d|2[0-3]):[0-5]\d$/, st = s.shiftStarts || {};
    if (!hm.test(st.day || "") || !hm.test(st.night || "") || toMin(st.day) >= toMin(st.night))
      return "Shift start times must be HH:MM, with the day shift starting before the night shift.";
    if (!Array.isArray(s.alertEmails) || s.alertEmails.length > 10 || s.alertEmails.some((e) => typeof e !== "string" || !/^[^\s@,;<>]{1,64}@[^\s@,;<>]{1,190}\.[a-z]{2,}$/i.test(e)))
      return "Alert e-mail addresses must be valid, up to 10.";
    for (const k of ["consentText", "consentTextAr"]) if (typeof s[k] !== "string" || !s[k].trim() || s[k].length > 1500) return "The consent notice is needed in both languages (up to 1500 characters each).";
    const he = heatError(s);
    return he;
  }

  function heatError(s) {
    if (!(isNum(s.siteTemp) && s.siteTemp >= 10 && s.siteTemp <= 60)) return "Air temperature must be 10 to 60 C.";
    if (!(isNum(s.siteRH) && s.siteRH >= 1 && s.siteRH <= 100)) return "Humidity must be 1 to 100%.";
    if (!Array.isArray(s.hourly) || s.hourly.length < 1 || s.hourly.length > 24) return "The hourly outlook needs 1 to 24 rows.";
    for (const r of s.hourly) {
      if (!Array.isArray(r) || r.length !== 3 || !(r[0] >= 0 && r[0] <= 23) || !(r[1] >= 10 && r[1] <= 60) || !(r[2] >= 1 && r[2] <= 100))
        return "Each outlook row needs an hour (0 to 23), a temperature (10 to 60 C) and a humidity (1 to 100%).";
    }
    return "";
  }

  /* ---------------------------------------------------------- heat index */
  /** Heat index in C: US NWS Rothfusz regression with its humidity adjustments. */
  function heatIndexC(tc, rh) {
    const T = tc * 9 / 5 + 32, R = rh;
    let hi = 0.5 * (T + 61 + (T - 68) * 1.2 + R * 0.094);
    if ((hi + T) / 2 >= 80) {
      hi = -42.379 + 2.04901523 * T + 10.14333127 * R - 0.22475541 * T * R - 0.00683783 * T * T
        - 0.05481717 * R * R + 0.00122874 * T * T * R + 0.00085282 * T * R * R - 0.00000199 * T * T * R * R;
      if (R < 13 && T >= 80 && T <= 112) hi -= ((13 - R) / 4) * Math.sqrt(Math.max(0, 17 - Math.abs(T - 95)) / 17);
      if (R > 85 && T >= 80 && T <= 87) hi += ((R - 85) / 10) * ((87 - T) / 5);
    }
    return (hi - 32) * 5 / 9;
  }

  function heatBand(hi, plans) {
    plans = plans || defaults().heatPlans;
    const edges = [27, 32, 39.4, 51];
    let i = edges.findIndex((e) => hi < e);
    if (i < 0) i = 4;
    return { index: i, key: ["good", "good", "warn", "crit", "crit"][i],
      label: ["Low", "Caution", "Extreme caution", "Danger", "Extreme danger"][i],
      score: [100, 85, 65, 40, 15][i], plan: plans[i] };
  }

  /* ------------------------------------------------------------- scoring */
  function physiology(scan, base) {
    let p = 0;
    const dp = scan.pulse - base.pulse;
    if (dp > 10) p += Math.min(40, (dp - 10) * 2);
    if (isNum(scan.resp)) { const dr = scan.resp - base.resp; if (dr > 4) p += Math.min(30, (dr - 4) * 5); }
    if (isNum(scan.spo2) && scan.spo2 < 95) p += Math.min(60, (95 - scan.spo2) * 8);   // oxygen level from a pulse oximeter
    if (isNum(scan.hrv) && scan.src === "sim") {              // camera HRV is too rough to score
      const drop = (base.hrv - scan.hrv) / base.hrv * 100;
      if (drop > 15) p += Math.min(40, (drop - 15) * 1.2);
    }
    return clampRound(100 - p);
  }

  function alertness(pvt, scan, sleep, base) {
    let p = 0;
    const slow = (pvt.mean - base.rt) / base.rt * 100;
    if (slow > 10) p += (slow - 10) * 1.5;
    p += pvt.lapses * 12 + pvt.falseStarts * 8;
    if (isNum(scan.perclos) && scan.perclos > 8) p += Math.min(30, (scan.perclos - 8) * 3);
    if (sleep < 5) p += 20; else if (sleep < 6) p += 10;
    return clampRound(100 - p);
  }

  function hydration(a) {
    let p = [0, 0, 0, 0, 15, 30, 50, 70, 85][a.urine] + [20, 10, 0, 0][a.fluids];
    p += 10 * ["thirst", "headache", "dizzy", "cramp"].filter((k) => a[k]).length;
    return clampRound(100 - p);
  }

  function heatScore(a, plans) {
    const b = heatBand(heatIndexC(a.temp, a.rh), plans);
    return clampRound(b.score - (a.work === 2 ? 10 : 0) - (a.ppe >= 1 ? 10 : 0));
  }

  const mood = (stress) => [0, 100, 85, 65, 45, 25][stress];

  function areas(scan, pvt, a, base, plans) {
    return { alert: alertness(pvt, scan, a.sleep, base), phys: scan.src === "none" ? null : physiology(scan, base),
      hyd: hydration(a), heat: heatScore(a, plans), mood: mood(a.stress) };
  }

  function band(v, s) { return v >= s.ready ? "good" : v >= s.caution ? "warn" : "crit"; }

  /** Weighted score and status. Heat cannot flag a person on its own. */
  function evaluate(d, dizzy, s, spo2) {
    const w = s.weights, used = AREA_KEYS.filter((k) => isNum(d[k]));      // an area not measured is left out and the rest re-weighted
    const wsum = used.reduce((acc, k) => acc + w[k], 0);
    const total = wsum > 0 ? Math.round(used.reduce((acc, k) => acc + d[k] * w[k], 0) / wsum) : 0;
    const low = PERSONAL.filter((k) => isNum(d[k]) && d[k] < 40).length;
    let status = band(total, s);
    if (low >= 1 && status === "good") status = "warn";
    if (low >= 2 || dizzy || (isNum(spo2) && spo2 < 92)) status = "crit";
    return { total, status };
  }

  /** Advice lines as keys with values, so each screen can show them in its own language. */
  function recommendationKeys(d, a, hi, noScan, spo2) {
    const r = [];
    if (a.dizzy) r.push(["dizzy"]);
    if (isNum(spo2) && spo2 < 92) r.push(["spo2low", spo2]); else if (isNum(spo2) && spo2 < 95) r.push(["spo2", spo2]);
    if (isNum(d.alert) && d.alert < 60) r.push(["alert"]);
    if (isNum(d.phys) && d.phys < 60) r.push(["phys"]);
    if (isNum(d.hyd) && d.hyd < 60) r.push(["hyd"]);
    if (isNum(d.heat) && d.heat < 70) r.push(["heat", Math.round(hi)]);
    if (a.stress >= 4) r.push(["stress"]);
    if (noScan) r.push(["noscan"]);
    if (!r.length) r.push(["clear"]);
    return r;
  }
  const REC_TEXT = {
    en: { dizzy: "Dizziness reported. Refer to the site clinic before any work starts.",
      spo2low: (v) => `Oxygen level is low (${v}%). Refer to the site clinic before any work starts.`,
      spo2: (v) => `Oxygen level is a little low (${v}%). Measure again after 5 minutes' rest; refer to the clinic if it stays below 95%.`,
      alert: "Reactions are slower than baseline. Keep off driving and critical tasks today.",
      phys: "Pulse is above the usual level. Rest in a cool place for 10 minutes, then check it again.",
      hyd: "Low on fluids. Water now, then about one cup every 15 to 20 minutes while working in the heat.",
      heat: (v) => `Heat index is ${v} C. Apply the work and rest plan on the Heat tab.`,
      stress: "High self-rated stress. Talk with the technician before the shift.",
      noscan: "No pulse reading today. Ask how they feel and watch for signs of heat illness during the shift.",
      clear: "Nothing to act on. Clear to start the shift." },
    ar: { dizzy: "تم الإبلاغ عن دوخة. يجب التوجه إلى عيادة الموقع قبل بدء أي عمل.",
      spo2low: (v) => `مستوى الأكسجين منخفض (${v}%). يجب التوجه إلى عيادة الموقع قبل بدء أي عمل.`,
      spo2: (v) => `مستوى الأكسجين منخفض قليلاً (${v}%). أعد القياس بعد 5 دقائق من الراحة، وراجع العيادة إذا بقي أقل من 95%.`,
      alert: "سرعة الاستجابة أبطأ من المعتاد. تجنّب القيادة والمهام الحرجة اليوم.",
      phys: "النبض أعلى من المعتاد. استرح في مكان بارد لمدة 10 دقائق ثم أعد قياسه.",
      hyd: "مستوى السوائل منخفض. اشرب الماء الآن، ثم كوباً كل 15 إلى 20 دقيقة أثناء العمل في الحر.",
      heat: (v) => `مؤشر الحرارة ${v} درجة مئوية. طبّق جدول العمل والراحة المعتمد.`,
      stress: "مستوى التوتر مرتفع حسب تقييمك. تحدّث مع المشرف قبل بدء المناوبة.",
      noscan: "لم يُقَس النبض اليوم. سيسألك المشرف عن حالتك ويتابع علامات الإجهاد الحراري أثناء المناوبة.",
      clear: "لا يوجد ما يستدعي إجراءً. جاهز لبدء المناوبة." },
  };
  function recText(keys, lang) {
    const T = REC_TEXT[lang] || REC_TEXT.en;
    return keys.map(([k, v]) => (typeof T[k] === "function" ? T[k](v) : T[k]));
  }
  function recommendations(d, a, hi, noScan, spo2) { return recText(recommendationKeys(d, a, hi, noScan, spo2), "en"); }
  function suggestedAction(status, d, a) {
    if (status === "good") return "No action needed";
    if (a.dizzy) return "Refer to the site clinic";
    if (isNum(d.hyd) && d.hyd < 60) return "Hydrate and recheck in 30 minutes";
    if (isNum(d.alert) && d.alert < 60) return "Reassign to light duty today";
    return "Rest break in a cooled shelter, then recheck";
  }

  function baselineFor(tech, s) {
    const b = Object.assign({}, s.reference);
    if (tech) {
      if (isNum(tech.basePulse)) b.pulse = tech.basePulse;
      if (isNum(tech.baseResp)) b.resp = tech.baseResp;
      if (isNum(tech.baseRT)) b.rt = tech.baseRT;
    }
    return b;
  }

  /** Validate the raw inputs of a check. Returns an error message or "". */
  function checkInputError(inp) {
    const sc = inp && inp.scan, pv = inp && inp.pvt, a = inp && inp.answers;
    if (!sc || !pv || !a) return "Incomplete check.";
    if (!SCAN_SOURCES[sc.src]) return "Unknown scan source.";
    if (sc.src === "none") { if (!NO_SCAN_REASONS.includes(sc.reason)) return "Give a reason for checking without a pulse reading."; }
    else if (!(isNum(sc.pulse) && sc.pulse >= 30 && sc.pulse <= 220)) return "Pulse must be 30 to 220 beats a minute.";
    if (sc.spo2 !== null && sc.spo2 !== undefined && (sc.src !== "oximeter" || !(isNum(sc.spo2) && sc.spo2 >= 70 && sc.spo2 <= 100))) return "Oxygen level must be 70 to 100%.";
    for (const k of ["resp", "hrv", "perclos", "blink"]) if (sc[k] !== null && sc[k] !== undefined && !(isNum(sc[k]) && sc[k] >= 0 && sc[k] <= 300)) return `Bad ${k}.`;
    if (!(isNum(pv.mean) && pv.mean >= 100 && pv.mean <= 3000)) return "Reaction time out of range.";
    if (!(Number.isInteger(pv.lapses) && pv.lapses >= 0 && pv.lapses <= 5)) return "Bad lapse count.";
    if (!(Number.isInteger(pv.falseStarts) && pv.falseStarts >= 0 && pv.falseStarts <= 50)) return "Bad false-start count.";
    if (!(Number.isInteger(a.urine) && a.urine >= 1 && a.urine <= 8)) return "Urine colour must be 1 to 8.";
    if (!(Number.isInteger(a.fluids) && a.fluids >= 0 && a.fluids <= 3)) return "Bad fluids answer.";
    if (!(isNum(a.sleep) && a.sleep >= 0 && a.sleep <= 14)) return "Sleep must be 0 to 14 hours.";
    if (!(Number.isInteger(a.stress) && a.stress >= 1 && a.stress <= 5)) return "Stress must be 1 to 5.";
    for (const k of ["thirst", "headache", "dizzy", "cramp"]) if (typeof a[k] !== "boolean") return "Bad symptom answer.";
    if (!(isNum(a.temp) && a.temp >= 10 && a.temp <= 60)) return "Air temperature must be 10 to 60 C.";
    if (!(isNum(a.rh) && a.rh >= 1 && a.rh <= 100)) return "Humidity must be 1 to 100%.";
    if (![0, 1, 2].includes(a.work) || ![0, 1, 2].includes(a.ppe)) return "Bad work or clothing answer.";
    return "";
  }

  /** Full check record from raw inputs. The server always recomputes this. */
  function computeCheck(inp, tech, s) {
    const base = baselineFor(tech, s);
    const sc = inp.scan, pv = inp.pvt, a = inp.answers;
    const d = areas(sc, pv, a, base, s.heatPlans), noScan = sc.src === "none";
    const spo2 = sc.src === "oximeter" && isNum(sc.spo2) ? Math.round(sc.spo2) : null;
    const ev = evaluate(d, a.dizzy, s, spo2);
    const hi = heatIndexC(a.temp, a.rh);
    const sym = [["thirst", "strong thirst"], ["headache", "headache"], ["dizzy", "dizziness"], ["cramp", "muscle cramps"]]
      .filter(([k]) => a[k]).map((x) => x[1]);
    const num = (v) => (isNum(v) ? v : null);
    return Object.assign({}, d, {
      total: ev.total, status: ev.status, dizzy: a.dizzy, note: sym.length ? "Reported " + sym.join(", ") : "",
      heatIndex: Math.round(hi * 10) / 10, src: sc.src, spo2,
      quality: noScan ? "Not scanned" : sc.src === "oximeter" ? "Pulse oximeter" : String(sc.quality || "").slice(0, 20),
      scanReason: noScan ? sc.reason : "",
      pulse: noScan ? null : num(sc.pulse), resp: noScan ? null : num(sc.resp), hrv: sc.src === "sim" ? num(sc.hrv) : null,
      perclos: sc.src === "camera" || sc.src === "sim" ? num(sc.perclos) : null, blink: sc.src === "camera" || sc.src === "sim" ? num(sc.blink) : null, rtMean: Math.round(pv.mean), lapses: pv.lapses,
      falseStarts: pv.falseStarts, urine: a.urine, fluids: a.fluids, sleep: a.sleep, stress: a.stress,
      temp: a.temp, rh: a.rh, work: a.work, ppe: a.ppe,
      recommendations: recommendations(d, a, hi, noScan, spo2), recKeys: recommendationKeys(d, a, hi, noScan, spo2),
    });
  }

  /** What a supervisor may see when compliance has hidden score detail. */
  function redactForSupervisor(c, s) {
    const weak = PERSONAL.filter((k) => isNum(c[k]) && c[k] < s.ready).map((k) => AREA_NAMES[k]);
    return { id: c.id, techId: c.techId, time: c.time, day: c.day, shift: c.shift, status: c.status, note: c.note,
      by: c.by, byId: c.byId, recheckOf: c.recheckOf || null, src: c.src, scanReason: c.scanReason || "",
      weakAreas: weak, redacted: true, recommendations: c.recommendations, recKeys: c.recKeys };
  }

  /* ----------------------------------------------- camera signal analysis */
  function periodogram(x, fs, f0, f1, step) {
    const N = x.length; let m = 0;
    for (let i = 0; i < N; i++) m += x[i];
    m /= N;
    const out = [];
    for (let f = f0; f <= f1 + 1e-9; f += step) {
      let re = 0, im = 0; const w = 2 * Math.PI * f / fs;
      for (let i = 0; i < N; i++) {
        const h = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)), v = (x[i] - m) * h;
        re += v * Math.cos(w * i); im -= v * Math.sin(w * i);
      }
      out.push({ f, p: re * re + im * im });
    }
    return out;
  }
  function biquad(type, f0, fs) {
    const w = 2 * Math.PI * f0 / fs, al = Math.sin(w) / (2 * Math.SQRT1_2), c = Math.cos(w), a0 = 1 + al;
    const b = type === "hp" ? [(1 + c) / 2, -(1 + c), (1 + c) / 2] : [(1 - c) / 2, 1 - c, (1 - c) / 2];
    return { b: b.map((v) => v / a0), a: [-2 * c / a0, (1 - al) / a0] };
  }
  function filt(x, q) {
    const y = new Float64Array(x.length); let x1 = 0, x2 = 0, y1 = 0, y2 = 0;
    for (let i = 0; i < x.length; i++) {
      const v = q.b[0] * x[i] + q.b[1] * x1 + q.b[2] * x2 - q.a[0] * y1 - q.a[1] * y2;
      x2 = x1; x1 = x[i]; y2 = y1; y1 = v; y[i] = v;
    }
    return y;
  }
  const filtfilt = (x, q) => filt(filt(x, q).reverse(), q).reverse();

  /**
   * Pulse and breathing from mean skin colour samples [{t (s), r, g, b}].
   * POS method (Wang et al. 2017). Refuses weak signals rather than guessing.
   */
  function analyse(samples) {
    const out = { pulse: null, resp: null, quality: "Poor", snr: 0, fps: null, why: "" };
    const S = samples;
    if (S.length < 60) { out.why = "No face was found for long enough."; return out; }
    out.fps = (S.length - 1) / Math.max(1e-6, S[S.length - 1].t - S[0].t);
    if (out.fps < 8) { out.why = "The camera frame rate was too low."; return out; }
    // Skip the first half second while auto-exposure settles. A 10-second scan leaves about 9 seconds to analyse.
    const fs = 30, tA = S[0].t + 0.5, tB = S[S.length - 1].t, N = Math.floor((tB - tA) * fs);
    if (N < fs * 7) { out.why = "The face was in view for less than 8 seconds."; return out; }
    const R = new Float64Array(N), G = new Float64Array(N), B = new Float64Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const t = tA + i / fs;
      while (j < S.length - 2 && S[j + 1].t < t) j++;
      const a = S[j], b = S[j + 1], k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
      R[i] = a.r + (b.r - a.r) * k; G[i] = a.g + (b.g - a.g) * k; B[i] = a.b + (b.b - a.b) * k;
    }
    if (mean(Array.from(G)) < 25) { out.why = "The image is too dark."; return out; }
    const L = Math.round(1.6 * fs), H = new Float64Array(N);
    for (let n = 0; n + L <= N; n++) {
      let mr = 0, mg = 0, mb = 0;
      for (let i = 0; i < L; i++) { mr += R[n + i]; mg += G[n + i]; mb += B[n + i]; }
      mr /= L; mg /= L; mb /= L;
      const s1 = new Float64Array(L), s2 = new Float64Array(L); let m1 = 0, m2 = 0;
      for (let i = 0; i < L; i++) {
        const r = R[n + i] / mr, g = G[n + i] / mg, b = B[n + i] / mb;
        s1[i] = g - b; s2[i] = -2 * r + g + b; m1 += s1[i]; m2 += s2[i];
      }
      m1 /= L; m2 /= L;
      let v1 = 0, v2 = 0;
      for (let i = 0; i < L; i++) { v1 += (s1[i] - m1) ** 2; v2 += (s2[i] - m2) ** 2; }
      const al = v2 > 0 ? Math.sqrt(v1 / v2) : 0; let mh = 0; const h = new Float64Array(L);
      for (let i = 0; i < L; i++) { h[i] = s1[i] + al * s2[i]; mh += h[i]; }
      mh /= L;
      for (let i = 0; i < L; i++) H[n + i] += h[i] - mh;
    }
    // Band-pass to the pulse range: removes slow lighting drift and head sway before looking for the peak.
    const Hf = filtfilt(filtfilt(H, biquad("hp", 0.65, fs)), biquad("lp", 3.5, fs));
    H.set(Hf);
    const sp = periodogram(H, fs, 0.75, 3, 0.01);
    let pk = sp[0]; sp.forEach((o) => { if (o.p > pk.p) pk = o; });
    let sig = 0, tot = 0;
    sp.forEach((o) => { tot += o.p; if (Math.abs(o.f - pk.f) <= 0.12) sig += o.p; });
    out.snr = tot > sig ? sig / (tot - sig) : 99;
    // Noise scores about 0.5. Short scans need a clearer peak because short windows make noise peakier.
    out.quality = out.snr >= 2.5 ? "Good" : out.snr >= (N < fs * 20 ? 1.5 : 1.2) ? "Fair" : "Poor";
    if (out.quality === "Poor") { out.why = "The pulse signal was too weak. Use brighter, even light and keep the head still."; return out; }
    // Short scans: a real pulse gives the same rate in the first and last parts of the scan; noise rarely does.
    if (N < fs * 20) {
      const M = Math.round(N * 0.7), pf = (x) => { const q = periodogram(x, fs, 0.75, 3, 0.01); let m = q[0]; q.forEach((o) => { if (o.p > m.p) m = o; }); return m.f; };
      const fa = pf(H.subarray(0, M)), fb = pf(H.subarray(N - M));
      if (Math.abs(fa - pk.f) > 0.1 || Math.abs(fb - pk.f) > 0.1) {
        out.quality = "Poor"; out.why = "The pulse reading was not steady. Keep the head still and try again."; return out;
      }
    }
    out.pulse = Math.round(pk.f * 60);
    // Breathing needs several full breaths: only estimated from 20 seconds of video or more.
    if (N < fs * 19) return out;
    const gm = mean(Array.from(G)), gn = Float64Array.from(G, (v) => v / gm);
    const rs = periodogram(filtfilt(gn, biquad("hp", 0.08, fs)), fs, 0.1, 0.7, 0.005);
    const inb = rs.filter((o) => o.f >= 0.13 && o.f <= 0.5);
    let rp = inb[0]; inb.forEach((o) => { if (o.p > rp.p) rp = o; });
    const med = rs.map((o) => o.p).sort((a, b) => a - b)[Math.floor(rs.length / 2)];
    const prom = med > 0 ? rp.p / med : 0;
    if (prom >= 6 && rp.f > 0.135 && rp.f < 0.495) out.resp = Math.round(rp.f * 60);
    return out;
  }

  /** True when a frame's mean colour looks like a fingertip over the lens: red-dominated and not black. */
  function fingerCovered(r, g, b) { return r > 40 && r > 1.4 * g && r > 1.4 * b; }

  /**
   * Pulse from a fingertip held over the back camera (contact PPG), from mean colour samples [{t, r, g, b}].
   * The light through the finger dims slightly with each heartbeat. Uses the red or green channel,
   * whichever carries the clearer pulse. Refuses weak or unsteady signals rather than guessing.
   */
  function analyseFinger(samples) {
    const out = { pulse: null, resp: null, quality: "Poor", snr: 0, fps: null, why: "", channel: "" };
    const S = samples;
    if (S.length < 60) { out.why = "The finger was not on the camera for long enough."; return out; }
    out.fps = (S.length - 1) / Math.max(1e-6, S[S.length - 1].t - S[0].t);
    if (out.fps < 8) { out.why = "The camera frame rate was too low."; return out; }
    const cov = S.filter((o) => fingerCovered(o.r, o.g, o.b)).length / S.length;
    if (cov < 0.9) { out.why = "The fingertip did not cover the camera the whole time."; return out; }
    const fs = 30, tA = S[0].t + 0.5, tB = S[S.length - 1].t, N = Math.floor((tB - tA) * fs);
    if (N < fs * 7) { out.why = "The finger was not on the camera for long enough."; return out; }
    const R = new Float64Array(N), G = new Float64Array(N);
    let j = 0;
    for (let i = 0; i < N; i++) {
      const t = tA + i / fs;
      while (j < S.length - 2 && S[j + 1].t < t) j++;
      const a = S[j], b = S[j + 1], k = b.t > a.t ? clamp((t - a.t) / (b.t - a.t), 0, 1) : 0;
      R[i] = a.r + (b.r - a.r) * k; G[i] = a.g + (b.g - a.g) * k;
    }
    const pf = (x) => { const q = periodogram(x, fs, 0.75, 3, 0.01); let m = q[0]; q.forEach((o) => { if (o.p > m.p) m = o; }); return m.f; };
    let best = null;
    for (const [name, X] of [["red", R], ["green", G]]) {
      const m = mean(Array.from(X));
      if (m < 5 || m > 250) continue;                         // black or saturated: no usable signal
      const x = Float64Array.from(X, (v) => -v / m);           // more blood = less light
      const xf = filtfilt(filtfilt(x, biquad("hp", 0.65, fs)), biquad("lp", 3.5, fs));
      const sp = periodogram(xf, fs, 0.75, 3, 0.01);
      let pk = sp[0]; sp.forEach((o) => { if (o.p > pk.p) pk = o; });
      let sig = 0, tot = 0;
      sp.forEach((o) => { tot += o.p; if (Math.abs(o.f - pk.f) <= 0.12) sig += o.p; });
      const snr = tot > sig ? sig / (tot - sig) : 99;
      if (!best || snr > best.snr) best = { name, xf, f: pk.f, snr };
    }
    if (!best) { out.why = "The picture was too dark or too bright. Cover the lens and the flash lightly with the fingertip."; return out; }
    out.snr = best.snr; out.channel = best.name;
    out.quality = best.snr >= 2.5 ? "Good" : best.snr >= (N < fs * 20 ? 1.5 : 1.2) ? "Fair" : "Poor";
    if (out.quality === "Poor") { out.why = "The pulse signal was too weak. Rest the fingertip lightly, without pressing, and keep still."; return out; }
    if (N < fs * 20) {
      const M = Math.round(N * 0.7), fa = pf(best.xf.subarray(0, M)), fb = pf(best.xf.subarray(N - M));
      if (Math.abs(fa - best.f) > 0.1 || Math.abs(fb - best.f) > 0.1) {
        out.quality = "Poor"; out.why = "The pulse reading was not steady. Keep the finger and the phone still and try again."; return out;
      }
    }
    out.pulse = Math.round(best.f * 60);
    return out;
  }

  /** Eye closure (%) and blinks a minute from eye-aspect-ratio samples [{t, e}]. Approximate. */
  function eyeMetrics(E) {
    if (!E || E.length < 40 || E[E.length - 1].t - E[0].t < 15) return { perclos: null, blink: null };   // needs a 20-second scan or longer
    const m = E.map((o) => o.e).sort((a, b) => a - b)[Math.floor(E.length * 0.6)], th = 0.72 * m;
    let closed = 0, blinks = 0, was = false;
    E.forEach((o) => { const c = o.e < th; if (c) closed++; if (c && !was) blinks++; was = c; });
    return { perclos: Math.round(closed / E.length * 100), blink: Math.round(blinks / ((E[E.length - 1].t - E[0].t) / 60)) };
  }

  const PROFILES = {
    rested: { pulse: 68, resp: 14, hrv: 52, perclos: 5, blink: 16 },
    tired: { pulse: 74, resp: 15, hrv: 38, perclos: 14, blink: 24 },
    heat: { pulse: 96, resp: 20, hrv: 27, perclos: 9, blink: 20 },
  };
  function simulated(name) { return Object.assign({ src: "sim", quality: "Simulated" }, PROFILES[name]); }

  /* ---------------------------------------------------------------- days */
  /** Local calendar day "YYYY-MM-DD" of a time (ms) in a time zone. */
  function dayKey(ms, tz) {
    const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" })
      .formatToParts(new Date(ms));
    const g = (t) => p.find((x) => x.type === t).value;
    return `${g("year")}-${g("month")}-${g("day")}`;
  }
  function addDays(key, n) {
    const d = new Date(key + "T12:00:00Z");
    d.setUTCDate(d.getUTCDate() + n);
    return d.toISOString().slice(0, 10);
  }
  function dayRange(endKey, n) { const out = []; for (let i = n - 1; i >= 0; i--) out.push(addDays(endKey, -i)); return out; }
  function fmtDay(key, opts) {
    return new Date(key + "T12:00:00Z").toLocaleDateString("en-GB", Object.assign({ timeZone: "UTC", day: "numeric", month: "short" }, opts || {}));
  }
  function fmtTime(ms, tz) { return new Date(ms).toLocaleTimeString("en-GB", { timeZone: tz, hour: "2-digit", minute: "2-digit" }); }
  /** The highest heat index in an hourly outlook [[hour, temp, rh]]: { hour, hi, band } or null. */
  function heatPeak(hourly) {
    let best = null;
    (hourly || []).forEach((r) => { const hi = heatIndexC(r[1], r[2]); if (!best || hi > best.hi) best = { hour: r[0], hi }; });
    if (best) best.band = heatBand(best.hi).label;
    return best;
  }
  function toMin(hm) { const p = String(hm).split(":"); return +p[0] * 60 + +p[1]; }
  /** The shift a moment belongs to, and its shift day: a night shift keeps the date it started on. */
  function shiftOf(ms, s) {
    const p = new Intl.DateTimeFormat("en-GB", { timeZone: s.timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date(ms));
    const m = +p.find((x) => x.type === "hour").value * 60 + +p.find((x) => x.type === "minute").value;
    const st = s.shiftStarts || defaults().shiftStarts, d0 = toMin(st.day), n0 = toMin(st.night), day = dayKey(ms, s.timezone);
    if (m >= d0 && m < n0) return { day, shift: "day" };
    return { day: m < d0 ? addDays(day, -1) : day, shift: "night" };
  }

  /* ----------------------------------------------------------- analytics */
  /** Latest check per technician per day: Map "techId|day" -> check. */
  function latestIndex(checks) {
    const m = new Map();
    for (const c of checks) {
      const k = c.techId + "|" + c.day, o = m.get(k);
      if (!o || c.time > o.time) m.set(k, c);
    }
    return m;
  }

  function makeAnalytics(data) {
    const techs = data.techs.filter((t) => t.active);
    const idx = latestIndex(data.checks);
    const actionsByCheck = new Map();
    data.actions.forEach((a) => { const l = actionsByCheck.get(a.checkId) || []; l.push(a); actionsByCheck.set(a.checkId, l); });
    const latest = (techId, day) => idx.get(techId + "|" + day) || null;
    const onShift = (t, shift) => !shift || (t.shift || "day") === shift;

    /** A recheck is due when the latest check's last action asks for one. */
    function recheckFor(c) {
      if (!c || c.status === "good") return null;
      const acts = (actionsByCheck.get(c.id) || []).slice().sort((a, b) => a.time - b.time), last = acts[acts.length - 1];
      if (!last || !RECHECK_MINS[last.action]) return null;
      return { due: last.time + RECHECK_MINS[last.action] * 60e3, action: last.action, checkId: c.id };
    }
    function roster(day, shift) {
      return techs.filter((t) => onShift(t, shift)).map((t) => {
        const c = latest(t.id, day);
        return { tech: t, check: c, status: c ? c.status : "none", total: c && isNum(c.total) ? c.total : null,
          actioned: c ? actionsByCheck.has(c.id) : false, recheck: recheckFor(c) };
      });
    }
    function rechecks(day, shift) { return roster(day, shift).filter((r) => r.recheck).sort((a, b) => a.recheck.due - b.recheck.due); }
    function dayStats(day, shift) {
      const rows = roster(day, shift), st = { n: rows.length, taken: 0, avg: null, good: 0, warn: 0, crit: 0, none: 0 };
      rows.forEach((r) => st[r.status]++);
      const tot = rows.map((r) => r.total).filter(isNum);
      st.taken = rows.filter((r) => r.check).length;
      st.avg = tot.length ? Math.round(mean(tot)) : null;
      return st;
    }
    function series(days) {
      return days.map((d) => {
        const st = dayStats(d);
        const his = data.checks.filter((c) => c.day === d && isNum(c.heatIndex)).map((c) => c.heatIndex);
        return Object.assign({ day: d, heat: his.length ? mean(his) : null }, st);
      });
    }
    function areaAverages(days) {
      const o = {};
      AREA_KEYS.forEach((k) => {
        const v = [];
        days.forEach((d) => roster(d).forEach((r) => { if (r.check && isNum(r.check[k])) v.push(r.check[k]); }));
        o[k] = v.length ? Math.round(mean(v)) : null;
      });
      return o;
    }
    function heatRelation(days) {
      const pts = series(days).filter((s) => isNum(s.avg) && isNum(s.heat)).map((s) => ({ x: s.heat, y: s.avg, day: s.day }));
      const r = { pts, slope: null, intercept: null, r: null };
      if (pts.length < 3) return r;
      const mx = mean(pts.map((p) => p.x)), my = mean(pts.map((p) => p.y));
      let sxy = 0, sxx = 0, syy = 0;
      pts.forEach((p) => { sxy += (p.x - mx) * (p.y - my); sxx += (p.x - mx) ** 2; syy += (p.y - my) ** 2; });
      if (sxx === 0 || syy === 0) return r;
      r.slope = sxy / sxx; r.intercept = my - r.slope * mx; r.r = sxy / Math.sqrt(sxx * syy);
      return r;
    }
    function technicianComparison(days) {
      return techs.map((t) => {
        const cs = days.map((d) => latest(t.id, d)).filter(Boolean);
        const tot = cs.map((c) => c.total).filter(isNum);
        return { tech: t, avg: tot.length ? Math.round(mean(tot)) : null,
          readyPct: cs.length ? Math.round(100 * cs.filter((c) => c.status === "good").length / cs.length) : null,
          checks: cs.length, days: days.length, flagged: cs.filter((c) => c.status !== "good").length };
      }).sort((a, b) => (a.avg === null ? 999 : a.avg) - (b.avg === null ? 999 : b.avg));
    }
    function weakAreas(day, s) {
      const flagged = roster(day).filter((r) => r.check && r.status !== "good").map((r) => r.check);
      const counts = {};
      PERSONAL.forEach((k) => { counts[k] = flagged.filter((c) => isNum(c[k]) ? c[k] < s.ready : (c.weakAreas || []).includes(AREA_NAMES[k])).length; });
      return { counts, n: flagged.length };
    }
    function openFollowUps(day, shift) { return roster(day, shift).filter((r) => (r.status === "warn" || r.status === "crit") && !r.actioned); }
    function techSeries(techId, days) { return days.map((d) => { const c = latest(techId, d); return { day: d, v: c && isNum(c.total) ? c.total : null, status: c ? c.status : "none" }; }); }

    function findings(day) {
      const st = dayStats(day);
      if (!st.n) return ["No active technicians on the roster."];
      if (!st.taken) return [`No checks recorded on ${fmtDay(day, { year: "numeric" })}.`];
      const out = [];
      const a = areaAverages([day]);
      const pk = PERSONAL.filter((k) => isNum(a[k])).sort((x, y) => a[x] - a[y])[0];
      if (pk) out.push(`${AREA_NAMES[pk]} is the weakest personal area, averaging ${a[pk]} out of 100.`);
      const prev = series(dayRange(addDays(day, -1), 7)).map((s) => s.avg).filter(isNum);
      if (prev.length && isNum(st.avg)) {
        const dlt = st.avg - Math.round(mean(prev));
        out.push(dlt === 0 ? `The team average of ${st.avg} is level with the previous 7 days.`
          : `The team average of ${st.avg} is ${Math.abs(dlt)} points ${dlt < 0 ? "below" : "above"} the previous 7 days.`);
      }
      const rel = heatRelation(dayRange(day, 14));
      if (isNum(rel.slope)) out.push(`Over the last 14 days, team readiness ${rel.slope < 0 ? "falls" : "rises"} about ${Math.abs(rel.slope).toFixed(1)} points for each 1 C rise in heat index (correlation ${rel.r.toFixed(2)}, ${rel.pts.length} days).`);
      const rep = technicianComparison(dayRange(day, 14)).filter((r) => r.flagged >= 7).length;
      if (rep) out.push(`${rep} technician${rep > 1 ? "s were" : " was"} below Ready on 7 or more of the last 14 days.`);
      out.push(st.none ? `${st.none} of ${st.n} technicians have not been checked.` : `All ${st.n} technicians were checked.`);
      const due = rechecks(day).filter((r) => r.recheck.due < (data.now || Date.now())).length;
      if (due) out.push(`${due} recheck${due > 1 ? "s are" : " is"} overdue.`);
      const ns = roster(day).filter((r) => r.check && r.check.src === "none").length;
      if (ns) out.push(`${ns} check${ns > 1 ? "s were" : " was"} done without a pulse reading.`);
      const open = openFollowUps(day).length;
      out.push(open ? `${open} flagged technician${open > 1 ? "s have" : " has"} no action recorded.` : "Every flagged technician has an action recorded.");
      return out;
    }

    function reportText(day, s) {
      const st = dayStats(day);
      const L = [`ShiftReady daily report: ${s.site}, ${s.team}`, fmtDay(day, { weekday: "long", year: "numeric", month: "long" }), "",
        `Checks completed: ${st.taken} of ${st.n}`];
      if (isNum(st.avg)) L.push(`Team average readiness: ${st.avg}`);
      L.push(`Ready ${st.good}, Caution ${st.warn}, Check in ${st.crit}, Not taken ${st.none}`, "", "Key findings:");
      findings(day).forEach((f) => L.push("- " + f));
      const acts = data.actions.filter((a) => a.day === day).sort((a, b) => a.time - b.time);
      L.push("", `Actions logged: ${acts.length}`);
      const byId = new Map(data.techs.map((t) => [t.id, t]));
      acts.forEach((a) => L.push(`- ${fmtTime(a.time, s.timezone)}  ${(byId.get(a.techId) || {}).name || "Unknown"}: ${a.action}`));
      L.push("", "Scores are a screening aid for a conversation, not a medical assessment.");
      return L.join("\n");
    }

    /** Figures for a period report (team, or one technician with techId). */
    function period(endDay, n, techId) {
      const days = dayRange(endDay, n), ids = new Set(techId ? [techId] : techs.map((t) => t.id));
      const cs = data.checks.filter((c) => ids.has(c.techId) && c.day >= days[0] && c.day <= endDay);
      const latestCs = []; days.forEach((d) => ids.forEach((id) => { const c = latest(id, d); if (c) latestCs.push(c); }));
      const acts = data.actions.filter((a) => ids.has(a.techId) && a.day >= days[0] && a.day <= endDay);
      const possible = n * ids.size, tot = latestCs.map((c) => c.total).filter(isNum);
      const st = { good: 0, warn: 0, crit: 0 }; latestCs.forEach((c) => { if (st[c.status] !== undefined) st[c.status]++; });
      const byAction = {}; acts.forEach((a) => { byAction[a.action] = (byAction[a.action] || 0) + 1; });
      return { days, from: days[0], to: endDay, possible, checked: latestCs.length, allChecks: cs.length,
        rechecks: cs.filter((c) => c.recheckOf).length, noScan: latestCs.filter((c) => c.src === "none").length,
        avg: tot.length ? Math.round(mean(tot)) : null, status: st, byAction, actions: acts.length,
        areas: (() => { const o = {}; AREA_KEYS.forEach((k) => { const v = latestCs.map((c) => c[k]).filter(isNum); o[k] = v.length ? Math.round(mean(v)) : null; }); return o; })(),
        series: days.map((d) => { const v = [...ids].map((id) => latest(id, d)).filter(Boolean).map((c) => c.total).filter(isNum); return { day: d, v: v.length ? Math.round(mean(v)) : null }; }) };
    }
    return { roster, rechecks, recheckFor, dayStats, series, areaAverages, heatRelation, technicianComparison, weakAreas, openFollowUps, findings, reportText, latest, techSeries, period };
  }

  /* ---------------------------------------------------------------- csv */
  function toCsv(rows, fields, tz) {
    const esc = (v) => {
      if (v === null || v === undefined) return "";
      if (typeof v === "boolean") return v ? "1" : "0";
      if (typeof v === "number") return isFinite(v) ? String(v) : "";
      let s = Array.isArray(v) ? v.join(" | ") : String(v);
      if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;                  // stop spreadsheet formula injection
      return /[",\n\r]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
    };
    const head = fields.join(",");
    const lines = rows.map((r) => fields.map((f) => {
      if ((f === "time" || f === "created") && isNum(r[f])) return new Date(r[f]).toLocaleString("sv-SE", { timeZone: tz });
      return esc(r[f]);
    }).join(","));
    return [head].concat(lines).join("\r\n") + "\r\n";
  }
  /** Parse CSV text (quotes, commas, CRLF) into rows of strings. */
  function parseCsv(text) {
    const rows = []; let row = [], f = "", q = false;
    text = String(text).replace(/^\ufeff/, "");
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (q) { if (ch === '"') { if (text[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; }
      else if (ch === '"') q = true;
      else if (ch === "," || ch === ";") { row.push(f); f = ""; }
      else if (ch === "\n" || ch === "\r") { if (ch === "\r" && text[i + 1] === "\n") i++; row.push(f); rows.push(row); row = []; f = ""; }
      else f += ch;
    }
    if (f !== "" || row.length) { row.push(f); rows.push(row); }
    return rows.map((r) => r.map((v) => v.trim())).filter((r) => r.some((v) => v));
  }
  /** Roster rows from CSV: columns name, badge, shift (header row optional). */
  function rosterFromCsv(text) {
    let rows = parseCsv(text), cols = { name: 0, badge: 1, shift: 2 };
    if (rows.length && /name/i.test(rows[0].join(" "))) {
      const h = rows[0].map((x) => x.toLowerCase());
      cols = { name: h.findIndex((x) => x.includes("name")), badge: h.findIndex((x) => x.includes("badge") || x === "id"), shift: h.findIndex((x) => x.includes("shift")) };
      rows = rows.slice(1);
    }
    return rows.map((r) => {
      const sh = String(cols.shift >= 0 ? r[cols.shift] || "" : "").toLowerCase();
      return { name: (r[cols.name] || "").replace(/\s+/g, " "), badge: cols.badge >= 0 ? r[cols.badge] || "" : "",
        shift: /night|^n$/.test(sh) ? "night" : "day" };
    });
  }
  const CSV_FIELDS = {
    technicians: ["id", "name", "badge", "shift", "active", "consentStatus", "consentTime", "basePulse", "baseResp", "baseRT", "created"],
    checks: ["id", "techId", "time", "day", "total", "status", "alert", "phys", "hyd", "heat", "mood", "dizzy", "note",
      "heatIndex", "src", "quality", "pulse", "resp", "perclos", "blink", "rtMean", "lapses", "falseStarts", "urine",
      "fluids", "sleep", "stress", "temp", "rh", "work", "ppe", "shift", "recheckOf", "spo2", "scanReason", "by"],
    actions: ["id", "techId", "checkId", "time", "day", "action", "note", "by"],
    users: ["login", "name", "role", "active", "created"],
    audit: ["time", "user", "event", "detail"],
  };

  /* -------------------------------------------------------- example data */
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }

  /** 12 technicians and 14 days of generated history ending today. For training only. */
  function exampleData(s, nowMs) {
    const r = mulberry32(20261114), today = dayKey(nowMs, s.timezone);
    const bases = [[92, 90, 86, 85], [88, 86, 80, 80], [80, 82, 72, 70], [93, 91, 88, 86], [86, 84, 78, 78], [78, 74, 66, 68],
      [88, 86, 82, 80], [84, 82, 76, 75], [90, 88, 84, 84], [82, 80, 70, 66], [86, 84, 80, 78], [85, 83, 78, 76]];
    const heat14 = [41, 42, 43, 44, 46, 47, 45, 43, 42, 44, 46, 48, 47, 48];
    const techs = bases.map((b, i) => ({ id: "T" + String(i + 1).padStart(3, "0"), name: "Technician " + String(i + 1).padStart(2, "0"),
      badge: "PT-" + (101 + i), shift: i < 9 ? "day" : "night", active: true, basePulse: null, baseResp: null, baseRT: null,
      consent: { status: i === 3 ? "declined" : "given", time: nowMs - 15 * 864e5, by: "Example data" }, created: nowMs - 15 * 864e5 }));
    const cur = shiftOf(nowMs, s), today2 = cur.day;
    const checks = [];
    for (let d = 0; d < 14; d++) {
      const day = addDays(today2, d - 13), hi = heat14[d], dayStart = Date.parse(day + "T06:00:00Z") - 3 * 3600e3;
      for (let i = 0; i < 12; i++) {
        let missed = r() < 0.07;
        const night = i >= 9, start = dayStart + (night ? 12 * 3600e3 : 0);
        if (d === 13) missed = i === 7 || i === 11 || (night && cur.shift === "day");
        if (start > nowMs - 60e3) missed = true;
        const j = () => r() - 0.5, b = bases[i].map((v) => v + 3), heavy = i >= 4 && i < 8;
        if (missed) continue;
        const c = { alert: clampRound(b[0] + j() * 14 - (hi > 46 ? 3 : 0)), phys: clampRound(b[1] - (hi - 42) + j() * 10),
          hyd: clampRound(b[2] - (hi - 42) * 1.5 + j() * 14), heat: clampRound(heatBand(hi).score - (heavy ? 10 : 0)),
          mood: clampRound(b[3] + j() * 16) };
        let dizzy = false, note = "";
        if (d === 13 && i === 5) { Object.assign(c, { alert: 58, phys: 44, hyd: 35, mood: 65 }); dizzy = true; note = "Reported dizziness, headache"; }
        const ev = evaluate(c, dizzy, s);
        const time = Math.min(nowMs - 60e3, start + Math.floor(r() * 1800e3));
        const nos = i === 3;
        checks.push(Object.assign(c, nos ? { phys: null } : {}, { id: `X${d}-${i}`, techId: techs[i].id, time, day, shift: night ? "night" : "day",
          total: nos ? evaluate(Object.assign({}, c, { phys: null }), dizzy, s).total : ev.total, status: ev.status, dizzy, note,
          heatIndex: hi, src: nos ? "none" : "example", quality: nos ? "Not scanned" : "Example", scanReason: nos ? "Technician declined the camera" : "", pulse: Math.round(66 + (hi - 41) * 2 + j() * 8), resp: Math.round(14 + j() * 3),
          hrv: null, perclos: null, blink: null, rtMean: Math.round(320 + j() * 60), lapses: 0, falseStarts: 0, urine: 2, fluids: 2,
          sleep: 7, stress: 2, temp: null, rh: null, work: heavy ? 2 : 1, ppe: 1, by: "Example data", recommendations: [] }, nos ? { pulse: null, resp: null } : {}));
      }
    }
    // Today's flagged check gets a recheck action so the example shows a recheck due
    const flagged = checks.find((c) => c.day === today2 && c.status === "warn");
    const actions = flagged ? [{ id: "XA1", techId: flagged.techId, checkId: flagged.id, time: flagged.time + 120e3, day: today2,
      action: "Hydrate and recheck in 30 minutes", note: "", by: "Example data" }] : [];
    return { techs, checks, actions };
  }

  return { defaults, settingsError, heatError, heatIndexC, heatBand, physiology, alertness, hydration, heatScore, mood, areas, band,
    evaluate, heatPeak, recommendations, recommendationKeys, recText, suggestedAction, shiftOf, toMin, parseCsv, rosterFromCsv,
    RECHECK_MINS, NO_SCAN_REASONS, SHIFTS, baselineFor, checkInputError, computeCheck, redactForSupervisor, analyse, eyeMetrics,
    simulated, PROFILES, analyseFinger, fingerCovered, SCAN_SOURCES, PULSE_METHODS, dayKey, addDays, dayRange, fmtDay, fmtTime, makeAnalytics, toCsv, CSV_FIELDS, exampleData,
    AREA_KEYS, PERSONAL, AREA_NAMES, ACTIONS, STATUS, HEAT_BANDS, clamp, isNum };
});
