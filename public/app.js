/* ShiftReady phone app. Talks to window.SRApi (server or hosted adapter) and uses window.SRCore and window.SRText. */
(function () {
  "use strict";
  const C = window.SRCore, API = window.SRApi, TX = window.SRText;
  const $ = (s, el) => (el || document).querySelector(s);
  const $$ = (s, el) => Array.from((el || document).querySelectorAll(s));
  const app = $("#app");
  const esc = (v) => String(v === null || v === undefined ? "" : v).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const isNum = C.isNum;
  const store = { get: (k, d) => { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch (e) { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, v); } catch (e) { /* storage blocked */ } } };
  const S = { user: null, info: null, data: null, A: null, tab: null, screen: "login", flow: null, detailId: null, detailFrom: null,
    overviewDay: null, ovShift: "", shiftView: null, anDays: 14, logDays: 0, peopleQ: "", peopleMode: "techs", users: null, importRows: null,
    audit: null, backups: null, installEvt: null, offline: false, report: null, lang: store.get("shiftready.lang", "en") };

  /* ------------------------------------------------------------ helpers */
  const ROLE_TABS = {
    supervisor: [["team", "Team"], ["check", "Check"], ["heat", "Heat"], ["actions", "Actions"], ["profile", "Profile"]],
    compliance: [["overview", "Overview"], ["analysis", "Analysis"], ["people", "People"], ["settings", "Settings"], ["profile", "Profile"]],
  };
  const ICON = {
    team: '<circle cx="8" cy="9" r="3"/><circle cx="17" cy="10" r="2.5"/><path d="M2 20c0-3.3 2.7-5 6-5s6 1.7 6 5M15 15.5c3.5-.4 7 1 7 4.5"/>',
    check: '<path d="M3 12h4l2-5 4 10 2-5h6"/>',
    heat: '<circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
    actions: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M3.5 6l1.2 1.2L7 5M3.5 12l1.2 1.2L7 11M3.5 18l1.2 1.2L7 17"/>',
    overview: '<rect x="3" y="3" width="8" height="8" rx="1.5"/><rect x="13" y="3" width="8" height="5" rx="1.5"/><rect x="13" y="11" width="8" height="10" rx="1.5"/><rect x="3" y="14" width="8" height="7" rx="1.5"/>',
    analysis: '<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>',
    people: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6 8-6s8 2 8 6"/>',
    settings: '<path d="M4 7h10M18 7h2M4 17h2M10 17h10"/><circle cx="16" cy="7" r="2"/><circle cx="8" cy="17" r="2"/>',
    profile: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="10" r="3"/><path d="M6.5 18.5c1-2.3 3-3.5 5.5-3.5s4.5 1.2 5.5 3.5"/>',
  };
  const LOGO = (lg) => `<div class="logo${lg ? " lg" : ""}" aria-hidden="true"><svg viewBox="0 0 48 48"><path class="r" d="M39.04 20.53A16 16 0 1 1 28.14 10.55"/><path class="t" d="M16.5 26.5l6 6L40 9"/></svg></div>`;
  const PILL_ICON = { good: "✓", warn: "!", crit: "✕", none: "–" };
  const pill = (s, label) => `<span class="pill ${s}"><i>${PILL_ICON[s]}</i>${esc(label || C.STATUS[s])}</span>`;
  const COL = { good: "var(--good)", warn: "var(--warn)", crit: "var(--crit)", none: "var(--ink-3)" };
  const settings = () => S.data.settings;
  const tz = () => settings().timezone;
  const techById = (id) => S.data.techs.find((t) => t.id === id) || null;
  const redacted = () => S.user.role === "supervisor" && !settings().supervisorSeesDetail;
  const fmtTime = (ms) => C.fmtTime(ms, tz());
  const fmtWhen = (ms) => new Date(ms).toLocaleString("en-GB", { timeZone: tz(), day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  const uid = () => (crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2, 12));
  const initials = (name) => String(name || "?").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0].toUpperCase()).join("") || "?";
  const roleName = (r) => (r === "supervisor" ? "Contractor supervisor" : "Compliance");
  const shiftName = (k) => C.SHIFTS[k || "day"];
  const ring = (pct, color, size, label) => {
    const c = 2 * Math.PI * 56;
    return `<div class="ring${size < 100 ? " sm" : ""}" style="width:${size}px;height:${size}px"><svg viewBox="0 0 132 132" width="${size}" height="${size}" aria-hidden="true"><circle cx="66" cy="66" r="56" fill="none" stroke="rgba(128,128,170,.25)" stroke-width="10"/><circle cx="66" cy="66" r="56" fill="none" stroke="${color}" stroke-width="10" stroke-linecap="round" stroke-dasharray="${c * Math.max(0, Math.min(100, pct)) / 100} ${c}"/></svg><div class="v"><span class="big num">${label}</span></div></div>`;
  };
  /** The coming hours' heat peak as a sentence, or "" below the Caution band. */
  const weatherFresh = () => { const w = S.data.weather; return !!(w && w.auto && w.updated && Date.now() - w.updated < 3 * 3600e3); };
  const peakLine = () => {
    if (!weatherFresh()) return "";                       // only a real, recent forecast (not the sample outlook)
    const pk = C.heatPeak(settings().hourly); if (!pk || pk.hi < 27) return "";
    return `Heat index forecast peaks at ${Math.round(pk.hi)} C around ${String(pk.hour).padStart(2, "0")}:00 (${pk.band}).`;
  };
  const weatherLine = () => {
    const w = S.data.weather;
    if (!w || !w.auto) return "Conditions entered by hand.";
    if (w.error && !w.updated) return `Automatic weather is not working yet: ${w.error}.`;
    return `Live weather from Open-Meteo, updated ${w.updated ? fmtTime(w.updated) : "–"}${weatherFresh() ? "" : ", may be out of date"}${w.error ? ` (last try failed: ${w.error})` : ""}.`;
  };
  const consentLabel = (t) => (!t.consent ? "Camera consent not recorded" : t.consent.status === "given" ? "Camera consent given" : "Declined the camera");
  const recheckLabel = (rc) => (rc.due <= Date.now() ? `Recheck overdue since ${fmtTime(rc.due)}` : `Recheck due ${fmtTime(rc.due)}`);

  function toast(msg, ms) {
    const t = $("#toast"); t.textContent = msg; t.hidden = false;
    clearTimeout(toast.t); toast.t = setTimeout(() => { t.hidden = true; }, ms || 3500);
  }
  function modal(title, bodyHtml, buttons, onOpen) {
    return new Promise((resolve) => {
      const m = $("#modal");
      $("#modalTitle").textContent = title;
      $("#modalBody").innerHTML = bodyHtml;
      $("#modalActions").innerHTML = buttons.map((b, i) => `<button class="btn${b.primary ? " primary" : ""}" data-i="${i}">${esc(b.label)}</button>`).join("");
      m.hidden = false;
      const done = (v) => { m.hidden = true; m.onclick = null; document.removeEventListener("keydown", key); resolve(v); };
      const key = (e) => { if (e.key === "Escape") done(null); };
      document.addEventListener("keydown", key);
      m.onclick = async (e) => {
        const b = e.target.closest("[data-i]");
        if (b) {
          const btn = buttons[+b.dataset.i];
          if (btn.check) { const ok = await btn.check(); if (!ok) return; }
          done(btn.value);
        } else if (e.target === m) done(null);
      };
      if (onOpen) onOpen($("#modalBody"));
      const first = $("#modalBody input,#modalBody select,#modalBody textarea") || $("#modalActions .primary") || $("#modalActions button"); if (first) first.focus();
    });
  }
  const alertBox = (title, msg) => modal(title, `<p>${esc(msg)}</p>`, [{ label: "OK", primary: true, value: true }]);
  const confirmBox = (title, msg, yes) => modal(title, `<p>${esc(msg)}</p>`, [{ label: "Cancel", value: false }, { label: yes, primary: true, value: true }]);

  async function guard(fn) {
    try { return await fn(); }
    catch (e) {
      if (e && e.status === 401 && S.user) { S.user = null; await showLogin("Your session ended. Sign in again."); return undefined; }
      await alertBox("That did not work", (e && e.message) || "Something went wrong.");
      return undefined;
    }
  }
  function busy(btn, on, text) {
    if (!btn) return;
    if (on) { btn.dataset.label = btn.textContent; btn.disabled = true; if (text) btn.textContent = text; }
    else { btn.disabled = false; if (btn.dataset.label) btn.textContent = btn.dataset.label; }
  }
  async function copyText(txt, title) {
    try { await navigator.clipboard.writeText(txt); toast("Copied."); }
    catch (e) { await modal(title || "Copy", `<textarea readonly style="min-height:240px">${esc(txt)}</textarea>`, [{ label: "Close", primary: true, value: true }]); }
  }

  /* -------------------------------------------------------------- theme */
  function applyTheme(t) {
    if (t) document.documentElement.dataset.theme = t; else delete document.documentElement.dataset.theme;
    store.set("shiftready.theme", t || "");
  }
  applyTheme(store.get("shiftready.theme", ""));

  /* ------------------------------------------------------------ session */
  async function boot() {
    if (API.caps.install && "serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
      navigator.serviceWorker.register("sw.js").catch(() => {});
    }
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); S.installEvt = e; });
    window.addEventListener("online", () => { S.offline = false; updateNet(); refreshQuiet(); });
    window.addEventListener("offline", updateNet);
    if (API.onQueueChange) API.onQueueChange((sent) => { updateNet(); if (sent) refreshQuiet(); });
    setInterval(() => { if (S.screen === "main" && (S.tab === "team" || S.tab === "actions" || S.tab === "check")) refreshQuiet(); }, 120000);
    try {
      S.info = await API.session();
    } catch (e) {
      app.innerHTML = `<div class="loading" style="flex-direction:column;gap:12px;padding:24px;text-align:center"><b>ShiftReady cannot reach its server.</b><span>${esc(e.message)}</span><button class="btn" onclick="location.reload()">Try again</button></div>`;
      return;
    }
    if (S.info.user) await afterLogin(S.info.user); else await showLogin("");
  }

  async function showLogin(msg) {
    S.screen = "login"; S.user = null; S.data = null; S.users = null; S.backups = null;
    if (!S.info) { try { S.info = await API.session(); } catch (e) { /* show what we have */ } }
    app.innerHTML = `<div class="screen"><div class="view" style="justify-content:center;background:var(--surface)">
      <div class="row">${LOGO(true)}<div class="brand" style="font-size:30px;color:var(--ink)">Shift<span style="color:var(--accent)">Ready</span></div></div>
      <div><h1>Sign in</h1><p class="muted small">${esc(S.info ? S.info.site : "")} · ${esc(S.info ? S.info.team : "")}</p></div>
      <form id="loginForm" style="display:flex;flex-direction:column;gap:14px" autocomplete="on">
        <div class="field"><label for="login">User ID</label><input type="text" id="login" autocomplete="username" autocapitalize="none" spellcheck="false" maxlength="32" value="${esc(store.get("shiftready.login", ""))}" required></div>
        <div class="field"><label for="pin">PIN</label><input type="password" id="pin" inputmode="numeric" pattern="[0-9]*" maxlength="12" autocomplete="current-password" required></div>
        <div class="err" id="loginErr" role="alert">${esc(msg || "")}</div>
        <button class="btn primary block" type="submit" id="loginBtn">Sign in</button>
      </form>
      ${API.loginNote ? `<div class="banner info"><span>${esc(API.loginNote)}</span></div>` : '<p class="tiny">Forgotten your PIN? Ask the compliance team to set a temporary one.</p>'}
      <p class="tiny">ShiftReady is a screening aid for a conversation, not a medical device.</p>
    </div></div>`;
    $("#loginForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const login = $("#login").value.trim(), pin = $("#pin").value.trim(), btn = $("#loginBtn");
      if (!login) { $("#loginErr").textContent = "Enter your user ID."; return; }
      if (!pin) { $("#loginErr").textContent = "Enter your PIN."; return; }
      busy(btn, true, "Signing in…");
      try {
        const r = await API.login(login, pin);
        store.set("shiftready.login", r.user.login || login);
        await afterLogin(r.user);
      } catch (err) {
        busy(btn, false); $("#pin").value = ""; $("#loginErr").textContent = err.message; $("#pin").focus();
      }
    });
    ($("#login").value ? $("#pin") : $("#login")).focus();
  }

  async function afterLogin(user) {
    S.user = user;
    if (user.mustChange) { showSetPin(); return; }
    app.innerHTML = '<div class="loading">Loading…</div>';
    const ok = await reload(true);
    if (!ok) return;
    S.tab = ROLE_TABS[user.role][0][0];
    S.overviewDay = S.data.today; S.shiftView = S.data.shift || "day";
    renderMain();
  }

  function showSetPin() {
    S.screen = "setpin";
    app.innerHTML = `<div class="screen"><div class="view" style="justify-content:center;background:var(--surface)">
      <div class="row">${LOGO(true)}<h1>Choose your PIN</h1></div>
      <p class="muted">${esc(S.user.name)}: set your own PIN before you continue. Use 4 to 12 digits and do not share it.</p>
      <form id="pinForm" style="display:flex;flex-direction:column;gap:12px" autocomplete="off">
        <div class="field"><label for="np1">New PIN</label><input type="password" id="np1" inputmode="numeric" maxlength="12" autocomplete="new-password"></div>
        <div class="field"><label for="np2">Repeat the new PIN</label><input type="password" id="np2" inputmode="numeric" maxlength="12" autocomplete="new-password"></div>
        <div class="err" id="pinErr" role="alert"></div>
        <button class="btn primary block" type="submit">Save PIN and continue</button>
        <button class="btn block" type="button" id="pinCancel">Sign out</button>
      </form></div></div>`;
    $("#pinCancel").onclick = signOut;
    $("#pinForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const a = $("#np1").value.trim(), b = $("#np2").value.trim();
      if (!/^\d{4,12}$/.test(a)) { $("#pinErr").textContent = "A PIN must be 4 to 12 digits."; return; }
      if (a !== b) { $("#pinErr").textContent = "The two PINs do not match."; return; }
      try { await API.changePin({ pin: a }); } catch (err) { $("#pinErr").textContent = err.message; return; }
      S.user.mustChange = false;
      toast("PIN saved.");
      await afterLogin(S.user);
    });
    $("#np1").focus();
  }

  async function signOut() {
    if (S.flow && S.flow.cam) SRCamera.stop($("#camVideo"));
    try { await API.logout(); } catch (e) { /* signed out locally anyway */ }
    S.flow = null; S.audit = null;
    await showLogin("");
  }

  /** Load data from the backend. Returns false if the user must sign in again. */
  async function reload(first) {
    try {
      const d = await API.load(S.user.role === "compliance" ? 95 : 32);
      const pend = API.pending ? API.pending() : [];
      d.checks = d.checks.concat(pend.filter((p) => !d.checks.some((c) => c.clientId && c.clientId === p.clientId)));
      S.data = d; S.offline = false;
    } catch (e) {
      if (e.status === 401) { await showLogin("Your session ended. Sign in again."); return false; }
      if (e.offline && S.data && !first) {
        S.offline = true;
        const pend = API.pending ? API.pending() : [];
        S.data.checks = S.data.checks.filter((c) => !c.pending).concat(pend);
      } else {
        app.innerHTML = `<div class="loading" style="flex-direction:column;gap:12px;padding:24px;text-align:center"><b>Could not load ShiftReady data.</b><span>${esc(e.message)}</span><button class="btn" id="retry">Try again</button></div>`;
        $("#retry").onclick = () => afterLogin(S.user);
        return false;
      }
    }
    S.A = C.makeAnalytics(Object.assign({ now: Date.now() }, S.data));
    return true;
  }

  /** Reload in the background and redraw the open screen, without disturbing a check in progress. */
  async function refreshQuiet() {
    if (!S.user || !S.data || (S.screen !== "main" && S.screen !== "detail")) return;
    const active = document.activeElement;
    if (active && /INPUT|TEXTAREA|SELECT/.test(active.tagName) && $("#app").contains(active)) return;   // don't redraw under someone typing
    if (!(await reload())) return;
    if (S.screen === "main") renderTab(); else if (S.screen === "detail") renderDetail();
  }
  function updateNet() {
    const el = $("#netState"); if (!el) return;
    const q = API.pending ? API.pending().length : 0, off = !navigator.onLine || S.offline;
    el.className = "net" + (off ? " off" : "");
    el.innerHTML = `<i></i>${off ? "Offline" : "Online"}${q ? ` · ${q} waiting to upload` : ""}`;
  }

  /* --------------------------------------------------------------- main */
  function renderMain() {
    S.screen = "main";
    const tabs = ROLE_TABS[S.user.role], s = settings();
    app.innerHTML = `<div class="screen">
      <div class="topbar">${LOGO()}<div class="brand">Shift<span>Ready</span></div>
        <button class="iconbtn helpbtn" data-act="help" aria-label="Help">?</button>
        <div class="userchip"><div><div class="small" style="font-weight:600">${esc(S.user.name)}</div><div class="tiny">${roleName(S.user.role)}</div></div><div class="initials">${esc(initials(S.user.name))}</div></div></div>
      <div class="sitebar"><span>${esc(s.site)} · ${C.fmtDay(S.data.today, { weekday: "short" })} · ${shiftName(S.data.shift)}</span><span id="netState" class="net"></span></div>
      <div class="view" id="view"></div>
      <nav class="tabs" aria-label="Sections">${tabs.map(([k, l]) => `<button data-act="tab" data-tab="${k}" ${k === S.tab ? 'aria-current="page"' : ""}><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k]}</svg>${l}</button>`).join("")}</nav>
    </div>`;
    updateNet();
    renderTab();
  }

  function renderTab() {
    if (S.screen !== "main") return;
    const v = $("#view"); if (!v) return;
    $$(".tabs button").forEach((b) => (b.dataset.tab === S.tab ? b.setAttribute("aria-current", "page") : b.removeAttribute("aria-current")));
    const top = v.scrollTop, same = v.dataset.tab === S.tab;
    v.innerHTML = VIEWS[S.tab]();
    v.dataset.tab = S.tab;
    v.scrollTop = same ? top : 0;
    if (AFTER[S.tab]) AFTER[S.tab](v);
    updateNet();
  }

  /* ------------------------------------------------------------- charts */
  function lineChart(points, opts) {
    // points: [{label, v}] with v possibly null
    const s = settings(), W = 372, H = 140, L = 30, R = 12, T = 12, B = 22, lo = opts.lo || 30, hi = 100;
    const n = points.length, x = (i) => L + (W - L - R) * (n === 1 ? 0.5 : i / (n - 1)), y = (v) => T + (H - T - B) * (1 - (Math.max(lo, Math.min(hi, v)) - lo) / (hi - lo));
    const pts = points.map((p, i) => ({ p, i })).filter((o) => isNum(o.p.v));
    let g = "";
    [s.caution, s.ready].forEach((v, k) => { g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="${k ? "var(--good)" : "var(--crit)"}" stroke-dasharray="4 4" stroke-width="1"/><text x="${L - 4}" y="${y(v) + 4}" text-anchor="end">${v}</text>`; });
    g += `<line x1="${L}" x2="${W - R}" y1="${y(lo)}" y2="${y(lo)}" stroke="var(--ink-3)"/><text x="${L - 4}" y="${y(lo) + 4}" text-anchor="end">${lo}</text>`;
    g += `<text x="${x(0)}" y="${H - 4}">${esc(points[0].label)}</text><text x="${x(n - 1)}" y="${H - 4}" text-anchor="end">${esc(points[n - 1].label)}</text>`;
    if (pts.length) {
      const d = pts.map((o, k) => (k ? "L" : "M") + x(o.i).toFixed(1) + " " + y(o.p.v).toFixed(1)).join(" ");
      if (pts.length > 1) g += `<path d="${d} L${x(pts[pts.length - 1].i)} ${y(lo)} L${x(pts[0].i)} ${y(lo)} Z" fill="var(--accent)" opacity=".1"/>`;
      g += `<path d="${d}" fill="none" stroke="var(--accent)" stroke-width="2.4" stroke-linejoin="round"/>`;
      pts.forEach((o) => { g += `<circle cx="${x(o.i)}" cy="${y(o.p.v)}" r="3.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="1.5"><title>${esc(o.p.label)}: ${o.p.v}</title></circle>`; });
      const z = pts[pts.length - 1];
      g += `<text x="${x(z.i) - 6}" y="${y(z.p.v) - 8}" text-anchor="end" style="fill:var(--ink);font-weight:600">${z.p.v}</text>`;
    }
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="${esc(opts.aria)}">${g}</svg>
      <details><summary>View as table</summary><table><tr><th>Day</th><th class="n">${esc(opts.col || "Score")}</th></tr>${points.slice().reverse().map((p) => `<tr><td>${esc(p.label)}</td><td class="n num">${isNum(p.v) ? p.v : "–"}</td></tr>`).join("")}</table></details>`;
  }
  function hbars(rows, max) {
    return rows.map((r) => `<div class="hbar"><span>${esc(r.label)}</span><div class="track" title="${esc(r.label)}: ${isNum(r.v) ? r.v : "no data"}"><div style="width:${isNum(r.v) ? Math.max(0, Math.min(100, r.v / (max || 100) * 100)) : 0}%;${r.color ? "background:" + r.color : ""}"></div></div><b class="num right">${isNum(r.v) ? r.v : "–"}</b></div>`).join("");
  }
  function statusColumns(series) {
    const cols = series.map((s) => `<div class="col" title="${esc(C.fmtDay(s.day))}: ${s.good} ready, ${s.warn} caution, ${s.crit} check in, ${s.none} not taken">${["good", "warn", "crit", "none"].map((k) => s[k] ? `<div style="flex:${s[k]};background:${COL[k]}"></div>` : "").join("")}</div>`).join("");
    return `<div class="cols" role="img" aria-label="Status mix by day">${cols}</div><div class="axis"><span>${esc(C.fmtDay(series[0].day))}</span><span>${esc(C.fmtDay(series[series.length - 1].day))}</span></div>
      <div class="legend">${pill("good")}${pill("warn")}${pill("crit")}${pill("none")}</div>
      <details><summary>View as table</summary><div class="tablewrap"><table><tr><th>Day</th><th class="n">Ready</th><th class="n">Caution</th><th class="n">Check in</th><th class="n">Not taken</th></tr>${series.slice().reverse().map((s) => `<tr><td>${esc(C.fmtDay(s.day))}</td><td class="n">${s.good}</td><td class="n">${s.warn}</td><td class="n">${s.crit}</td><td class="n">${s.none}</td></tr>`).join("")}</table></div></details>`;
  }
  function scatter(rel) {
    if (rel.pts.length < 3) return '<p class="small muted">Not enough days with checks yet.</p>';
    const W = 372, H = 170, L = 34, R = 12, T = 10, B = 34;
    const xs = rel.pts.map((p) => p.x), ys = rel.pts.map((p) => p.y);
    const x0 = Math.floor(Math.min(...xs) - 1), x1 = Math.ceil(Math.max(...xs) + 1), y0 = Math.floor((Math.min(...ys) - 3) / 5) * 5, y1 = Math.ceil((Math.max(...ys) + 3) / 5) * 5;
    const X = (v) => L + (W - L - R) * (v - x0) / (x1 - x0), Y = (v) => T + (H - T - B) * (1 - (v - y0) / (y1 - y0));
    let g = "";
    for (let v = y0; v <= y1; v += 5) g += `<line x1="${L}" x2="${W - R}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)"/><text x="${L - 4}" y="${Y(v) + 4}" text-anchor="end">${v}</text>`;
    const step = Math.max(1, Math.round((x1 - x0) / 5));
    for (let v = x0; v <= x1; v += step) g += `<text x="${X(v)}" y="${H - B + 14}" text-anchor="middle">${v}</text>`;
    g += `<text x="${(L + W - R) / 2}" y="${H - 3}" text-anchor="middle">Mean heat index at check time (C)</text>`;
    if (isNum(rel.slope)) g += `<line x1="${X(x0)}" y1="${Y(rel.intercept + rel.slope * x0)}" x2="${X(x1)}" y2="${Y(rel.intercept + rel.slope * x1)}" stroke="var(--ink-2)" stroke-dasharray="5 4" stroke-width="1.5"/>`;
    rel.pts.forEach((p) => { g += `<circle cx="${X(p.x)}" cy="${Y(p.y)}" r="4.5" fill="var(--accent)" stroke="var(--surface)" stroke-width="1.5"><title>${esc(C.fmtDay(p.day))}: heat ${p.x.toFixed(1)} C, readiness ${p.y}</title></circle>`; });
    return `<svg class="chart" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="Team readiness against heat index">${g}</svg>
      <p class="small muted">${isNum(rel.slope) ? `Each dot is one day. Trend ${rel.slope.toFixed(2)} points per C, correlation ${rel.r.toFixed(2)}, ${rel.pts.length} days. A pattern to watch, not proof of cause.` : ""}</p>`;
  }
  function heatBars(hourly) {
    const his = hourly.map((r) => C.heatIndexC(r[1], r[2])), lo = 20, top = Math.max(55, Math.ceil(Math.max(...his)) + 3);
    const pct = (v) => (Math.max(lo, Math.min(top, v)) - lo) / (top - lo) * 100;
    return `<div class="cols" role="img" aria-label="Heat index by hour">${his.map((v, i) => { const b = C.heatBand(v); return `<div class="col" title="${String(hourly[i][0]).padStart(2, "0")}:00, heat index ${Math.round(v)} C, ${b.label}"><div style="height:${pct(v)}%;background:${COL[b.key]};border-radius:4px 4px 0 0"></div></div>`; }).join("")}<div class="threshold" style="bottom:${pct(39.4)}%"></div></div>
      <div class="axis"><span>${String(hourly[0][0]).padStart(2, "0")}:00</span><span>${String(hourly[hourly.length - 1][0]).padStart(2, "0")}:00</span></div>
      <p class="tiny">Dashed line: the Danger band starts at 39 C. Hover or long-press a bar for the hour.</p>`;
  }
  function areaMeters(c, lang) {
    const s = settings();
    return C.AREA_KEYS.map((k) => {
      const v = c[k], name = lang ? TX.t(lang, "areas." + k) : C.AREA_NAMES[k];
      if (!isNum(v)) return `<div class="domain"><div><b>${esc(name)}</b></div><span class="tiny">${esc(lang ? TX.t(lang, "notMeasured") : "Not measured")}</span><div class="meter"><div style="width:0"></div></div></div>`;
      const b = C.band(v, s);
      return `<div class="domain"><div><b>${esc(name)}</b></div><b class="num">${v}</b><div class="meter"><div style="width:${v}%;background:${COL[b]}"></div></div></div>`;
    }).join("");
  }
  const shiftChips = (cur, act, withAll) => `<div class="chipset" role="group" aria-label="Shift">${(withAll ? [["", "Both shifts"]] : []).concat([["day", "Day shift"], ["night", "Night shift"]]).map(([v, l]) => `<button data-act="${act}" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join("")}</div>`;

  /* -------------------------------------------------------------- views */
  const VIEWS = {}, AFTER = {};
  const ORDER = { crit: 0, warn: 1, none: 2, good: 3 };

  VIEWS.team = () => {
    const day = S.data.today, sh = S.shiftView, st = S.A.dayStats(day, sh);
    const rows = S.A.roster(day, sh).sort((a, b) => ORDER[a.status] - ORDER[b.status] || a.tech.name.localeCompare(b.tech.name, "en", { numeric: true }));
    const pct = st.n ? Math.round(100 * st.good / st.n) : 0;
    const open = S.A.openFollowUps(day, sh).length, due = S.A.rechecks(day, sh);
    return `${shiftChips(sh, "shiftView")}
      <div class="hero">${ring(pct, "var(--nav-accent)", 92, pct + "%")}
      <div style="display:flex;flex-direction:column;gap:10px"><div><p class="label">${esc(settings().team)} · ${shiftName(sh)}</p><h2>Ready for work</h2></div>
      <div class="stat"><div><b class="num">${st.good}</b><span class="tiny">Ready</span></div><div><b class="num">${st.warn}</b><span class="tiny">Caution</span></div><div><b class="num">${st.crit}</b><span class="tiny">Check in</span></div><div><b class="num">${st.none}</b><span class="tiny">Not taken</span></div></div></div></div>
      ${peakLine() ? `<button class="banner ${C.heatPeak(settings().hourly).hi >= 39 ? "warn" : "info"}" data-act="tab" data-tab="heat" style="border:0;text-align:left;cursor:pointer"><span>${esc(peakLine())}&nbsp;Open Heat.</span></button>` : ""}
      ${due.length ? `<button class="banner info" data-act="tab" data-tab="actions" style="border:0;text-align:left;cursor:pointer"><b>${due.length} recheck${due.length > 1 ? "s" : ""} to do.</b>&nbsp;${esc(recheckLabel(due[0].recheck))} for ${esc(due[0].tech.name)}.</button>` : ""}
      ${open ? `<button class="banner warn" data-act="tab" data-tab="actions" style="border:0;text-align:left;cursor:pointer"><b>${open} flagged ${open > 1 ? "technicians need" : "technician needs"} an action.</b>&nbsp;Open Actions.</button>` : ""}
      ${st.none ? `<button class="btn primary block" data-act="tab" data-tab="check">Check the next technician (${st.none} to go)</button>` : ""}
      <div class="card"><div class="row between"><h3>Roster</h3><span class="tiny">${rows.length} on the ${shiftName(sh).toLowerCase()}</span></div><div class="list">
      ${rows.map((r) => `<button class="item" data-act="openTech" data-id="${esc(r.tech.id)}"><span><b>${esc(r.tech.name)}</b><span class="tiny" style="display:block">${esc(r.tech.badge || "No badge")}${r.check ? " · " + fmtTime(r.check.time) + (r.check.pending ? " · waiting to upload" : "") : ""}${r.recheck ? " · " + esc(recheckLabel(r.recheck)) : ""}</span></span><span class="row">${isNum(r.total) && !redacted() ? `<b class="num">${r.total}</b>` : ""}${pill(r.status)}</span></button>`).join("") || `<p class="small muted">No technicians on the ${shiftName(sh).toLowerCase()}. Compliance adds them under People.</p>`}
      </div></div>`;
  };

  VIEWS.check = () => {
    const day = S.data.today, sh = S.shiftView;
    const techs = S.data.techs.filter((t) => t.active && (t.shift || "day") === sh);
    const pend = techs.filter((t) => !S.A.latest(t.id, day)), due = S.A.rechecks(day, sh);
    const failed = API.failed ? API.failed() : [], queued = API.pending ? API.pending().length : 0;
    return `<div><p class="label">Pre-shift check</p><h1>Run a check</h1></div>${shiftChips(sh, "shiftView")}
      ${queued ? `<div class="banner info"><span><b>${queued} check${queued > 1 ? "s" : ""} saved on this phone.</b> They upload automatically when the connection returns.</span></div>` : ""}
      ${failed.length ? `<div class="banner crit"><span><b>${failed.length} saved check${failed.length > 1 ? "s were" : " was"} refused by the server.</b> ${esc(failed[failed.length - 1].error || "")} <button class="btn sm" data-act="clearFailed">Dismiss</button></span></div>` : ""}
      ${due.length ? `<div class="card"><h3>Rechecks</h3><div class="list">${due.map((r) => `<button class="item" data-act="startCheck" data-id="${esc(r.tech.id)}" data-recheck="${esc(r.recheck.checkId)}"><span><b>${esc(r.tech.name)}</b><span class="tiny" style="display:block">${esc(recheckLabel(r.recheck))} · ${esc(r.recheck.action)}</span></span><span class="btn sm${r.recheck.due <= Date.now() ? " primary" : ""}">Recheck</span></button>`).join("")}</div></div>` : ""}
      <div class="card"><div class="field"><label for="chkTech">Technician</label><select id="chkTech">${techs.map((t) => `<option value="${esc(t.id)}" ${t.id === (pend[0] || {}).id ? "selected" : ""}>${esc(t.name)}${t.badge ? " · " + esc(t.badge) : ""}${S.A.latest(t.id, day) ? " (checked)" : ""}</option>`).join("")}</select></div>
        <button class="btn primary block" data-act="startCheck" ${techs.length ? "" : "disabled"}>Start check</button>
        <p class="small muted">About a minute and a half: a ${settings().scanSeconds}-second face scan, a reaction test, hydration and heat questions, then the result. The technician can switch the screens to Arabic.</p></div>
      <div class="card"><h3>Still to check</h3><div class="list">${pend.map((t) => `<button class="item" data-act="startCheck" data-id="${esc(t.id)}"><span><b>${esc(t.name)}</b><span class="tiny" style="display:block">${esc(t.badge || "")}${t.consent && t.consent.status === "declined" ? " · declined the camera" : !t.consent ? " · consent not recorded" : ""}</span></span><span class="btn sm">Check</span></button>`).join("") || `<p class="small muted">Everyone on the ${shiftName(sh).toLowerCase()} has been checked.</p>`}</div></div>`;
  };

  VIEWS.heat = () => {
    const s = settings();
    const w = S.data.weather, auto = !!(w && w.auto);
    return `<div class="hero" id="heatHero"></div>
      <div class="card"><div class="row between"><span class="small">${esc(weatherLine())}</span>${auto ? '<button class="btn sm" data-act="refreshWeather">Update now</button>' : ""}</div>
        ${peakLine() ? `<p class="small" style="font-weight:600">${esc(peakLine())}</p>` : ""}
        ${auto ? '<p class="tiny">Weather data by <a href="https://open-meteo.com/" target="_blank" rel="noopener">Open-Meteo.com</a> (CC BY 4.0). Forecasts can be wrong: use a site thermometer when in doubt.</p>' : ""}</div>
      <div class="card"><h3>Conditions now</h3><div class="two">
        <div class="field"><label for="hT">Air temperature (C)</label><input type="number" id="hT" min="10" max="60" step="0.5" value="${s.siteTemp}"></div>
        <div class="field"><label for="hR">Humidity (%)</label><input type="number" id="hR" min="1" max="100" step="1" value="${s.siteRH}"></div></div>
        <button class="btn block" data-act="saveConditions">Use these for today's checks</button>
        ${auto ? '<p class="tiny">Typed values are replaced at the next automatic update (every 30 minutes). Compliance can turn automatic weather off in Settings.</p>' : ""}</div>
      <div class="card"><h3>Work and rest plan</h3><p id="heatPlan"></p><p class="tiny">Set by compliance from the plant heat stress procedure.</p></div>
      <div class="card"><h3>Next hours, heat index (C)</h3><div id="heatBars">${heatBars(s.hourly)}</div>
        <details><summary>Edit the hourly forecast</summary><div class="tablewrap"><table id="hourly"><tr><th>Hour</th><th>Air (C)</th><th>Humidity (%)</th><th class="n">Heat index</th></tr>
        ${s.hourly.map((r, i) => `<tr><td>${String(r[0]).padStart(2, "0")}:00</td><td><input type="number" data-h="${i}" data-c="1" value="${r[1]}" min="10" max="60" step="0.5" aria-label="Air temperature at ${r[0]}:00"></td><td><input type="number" data-h="${i}" data-c="2" value="${r[2]}" min="1" max="100" aria-label="Humidity at ${r[0]}:00"></td><td class="n num">${Math.round(C.heatIndexC(r[1], r[2]))}</td></tr>`).join("")}
        </table></div><button class="btn block" data-act="saveOutlook" style="margin-top:8px">Save forecast</button></details></div>`;
  };
  AFTER.heat = () => {
    const upd = () => {
      const s = settings(), t = +$("#hT").value, r = +$("#hR").value;
      if (!(t >= 10 && t <= 60 && r >= 1 && r <= 100)) return;
      const hi = C.heatIndexC(t, r), b = C.heatBand(hi, s.heatPlans);
      $("#heatHero").innerHTML = `<div><span class="big num">${Math.round(hi)}</span><span class="tiny"> C</span></div><div style="display:flex;flex-direction:column;gap:6px"><p class="label">Heat index now</p><h2>${esc(b.label)}</h2><span class="tiny">${t} C air temperature, ${r}% humidity</span></div>`;
      $("#heatPlan").textContent = b.plan;
    };
    $("#hT").addEventListener("input", upd); $("#hR").addEventListener("input", upd); upd();
  };

  VIEWS.actions = () => {
    const day = S.data.today, sh = S.shiftView, open = S.A.openFollowUps(day, sh), due = S.A.rechecks(day, sh);
    const from = C.addDays(day, -S.logDays);
    const acts = S.data.actions.filter((a) => a.day >= from).sort((a, b) => b.time - a.time);
    return `<div><p class="label">Follow-up</p><h1>Actions</h1></div>${shiftChips(sh, "shiftView")}
      <div class="card"><div class="row between"><h3>Rechecks</h3><span class="tiny">${due.length} to do</span></div><div class="list">
      ${due.map((r) => `<button class="item" data-act="startCheck" data-id="${esc(r.tech.id)}" data-recheck="${esc(r.recheck.checkId)}"><span><b>${esc(r.tech.name)}</b><span class="tiny" style="display:block">${esc(recheckLabel(r.recheck))}</span></span><span class="btn sm${r.recheck.due <= Date.now() ? " primary" : ""}">Recheck</span></button>`).join("") || '<p class="small muted">No rechecks waiting.</p>'}</div></div>
      <div class="card"><div class="row between"><h3>Flagged, no action yet</h3><span class="tiny">${open.length} open</span></div><div class="list">
      ${open.map((r) => `<button class="item" data-act="openTech" data-id="${esc(r.tech.id)}"><span><b>${esc(r.tech.name)}</b><span class="tiny" style="display:block">${fmtTime(r.check.time)}</span></span>${pill(r.status)}</button>`).join("") || '<p class="small muted">Every flagged technician has an action.</p>'}</div></div>
      <div class="card"><div class="row between"><h3>Action log</h3><div class="chipset">${[[0, "Today"], [6, "7 days"], [29, "30 days"]].map(([v, l]) => `<button data-act="logDays" data-v="${v}" aria-pressed="${S.logDays === v}">${l}</button>`).join("")}</div></div>
      <div class="list">${acts.map((a) => `<div class="item"><span><b>${esc((techById(a.techId) || {}).name || "Unknown")}</b><span class="tiny" style="display:block">${esc(a.action)}${a.note ? " · " + esc(a.note) : ""} · ${esc(a.by)}</span></span><span class="tiny num">${esc(C.fmtDay(a.day))} ${fmtTime(a.time)}</span></div>`).join("") || '<p class="small muted">Nothing logged in this period.</p>'}</div></div>`;
  };

  VIEWS.overview = () => {
    const day = S.overviewDay, sh = S.ovShift, st = S.A.dayStats(day, sh);
    const prev = S.A.series(C.dayRange(C.addDays(day, -1), 7)).map((x) => x.avg).filter(isNum);
    const prevAvg = prev.length ? Math.round(prev.reduce((a, b) => a + b, 0) / prev.length) : null;
    const dlt = isNum(st.avg) && isNum(prevAvg) ? st.avg - prevAvg : null;
    const days = C.dayRange(day, 14);
    const acts = S.data.actions.filter((a) => a.day === day).sort((a, b) => a.time - b.time);
    const due = S.A.rechecks(day, sh);
    return `<div class="row between"><div><p class="label">Overview</p><h1>${esc(C.fmtDay(day, { weekday: "short", year: "numeric" }))}</h1></div>
        <input type="date" id="ovDate" value="${day}" min="${S.data.from}" max="${S.data.today}" aria-label="Day"></div>
      ${shiftChips(sh, "ovShift", true)}
      <div class="hero">${ring(isNum(st.avg) ? st.avg : 0, "var(--nav-accent)", 92, isNum(st.avg) ? st.avg : "–")}
        <div style="display:flex;flex-direction:column;gap:6px"><p class="label">Team average${sh ? " · " + shiftName(sh) : ""}</p><h2>${dlt === null ? "No comparison yet" : dlt === 0 ? "Level with the last 7 days" : `${Math.abs(dlt)} points ${dlt < 0 ? "below" : "above"} the last 7 days`}</h2><span class="tiny">${isNum(prevAvg) ? "Previous 7 days averaged " + prevAvg : ""}</span></div></div>
      <div class="tiles"><div class="tile"><b class="num">${st.taken}/${st.n}</b><span class="tiny">Checked</span></div><div class="tile"><b class="num">${st.good}</b><span class="tiny">Ready</span></div><div class="tile"><b class="num">${st.warn}</b><span class="tiny">Caution</span></div><div class="tile"><b class="num">${st.crit}</b><span class="tiny">Check in</span></div></div>
      ${due.length ? `<div class="banner info"><span><b>${due.length} recheck${due.length > 1 ? "s" : ""} waiting.</b> ${due.filter((r) => r.recheck.due <= Date.now()).length} overdue.</span></div>` : ""}
      <div class="card"><h3>Team average, 14 days</h3>${lineChart(days.map((d) => ({ label: C.fmtDay(d), v: S.A.dayStats(d).avg })), { aria: "Team average readiness over 14 days" })}</div>
      <div class="card"><h3>Key findings</h3><ul class="recs small">${S.A.findings(day).map((f) => `<li>${esc(f)}</li>`).join("")}</ul></div>
      <div class="card"><h3>Reports</h3><div class="two">
        <button class="btn" data-act="report" data-kind="team" data-n="7">Weekly team report</button>
        <button class="btn" data-act="report" data-kind="team" data-n="30">Monthly team report</button></div>
        <button class="btn block" data-act="copyReport">Copy the daily report text</button>
        <p class="tiny">Reports end on the day shown above. Technician reports are on each technician's record.</p></div>
      <div class="card"><h3>Actions logged</h3><div class="list">${acts.map((a) => `<div class="item"><span><b>${esc((techById(a.techId) || {}).name || "Unknown")}</b><span class="tiny" style="display:block">${esc(a.action)}${a.note ? " · " + esc(a.note) : ""} · ${esc(a.by)}</span></span><span class="tiny num">${fmtTime(a.time)}</span></div>`).join("") || '<p class="small muted">None that day.</p>'}</div></div>`;
  };
  AFTER.overview = () => { $("#ovDate").addEventListener("change", (e) => { const v = e.target.value; if (v && v >= S.data.from && v <= S.data.today) { S.overviewDay = v; renderTab(); } }); };

  VIEWS.analysis = () => {
    const s = settings(), days = C.dayRange(S.data.today, S.anDays), ser = S.A.series(days);
    const a = S.A.areaAverages(days), w = S.A.weakAreas(S.data.today, s), rel = S.A.heatRelation(days);
    const comp = S.A.technicianComparison(days);
    return `<div><p class="label">Analysis</p><h1>What drives readiness</h1></div>
      <div class="chipset">${[7, 14, 30].map((n) => `<button data-act="anDays" data-v="${n}" aria-pressed="${S.anDays === n}">Last ${n} days</button>`).join("")}</div>
      <div class="card"><h3>Average score by area</h3>${hbars(C.AREA_KEYS.map((k) => ({ label: C.AREA_NAMES[k], v: a[k], color: isNum(a[k]) ? COL[C.band(a[k], s)] : "" })))}
        <p class="tiny">Each technician's latest check each day, ${S.anDays} days. Bars in amber or red are below Ready. Checks without the face scan are left out of Body signals.</p></div>
      <div class="card"><h3>Status mix by day</h3>${statusColumns(ser)}</div>
      <div class="card"><h3>Readiness against heat index</h3>${scatter(rel)}</div>
      <div class="card"><h3>Weak areas behind today's flags</h3>${w.n ? hbars(C.PERSONAL.map((k) => ({ label: C.AREA_NAMES[k], v: w.counts[k] })), w.n) + `<p class="tiny">Of today's ${w.n} Caution and Check in results, how many scored below ${s.ready} in each area.</p>` : '<p class="small muted">No flagged results today.</p>'}</div>
      <div class="card"><h3>Technician comparison</h3><div class="tablewrap"><table><tr><th>Technician</th><th class="n">Average</th><th class="n">Ready</th><th class="n">Checks</th><th class="n">Flagged</th></tr>
        ${comp.map((r) => `<tr><td><button class="iconbtn" style="padding:0;color:var(--accent)" data-act="openTech" data-id="${esc(r.tech.id)}">${esc(r.tech.name)}</button></td><td class="n num">${isNum(r.avg) ? r.avg : "–"}</td><td class="n num">${isNum(r.readyPct) ? r.readyPct + "%" : "–"}</td><td class="n num">${r.checks}/${r.days}</td><td class="n num">${r.flagged}</td></tr>`).join("")}</table></div>
        <p class="tiny">Lowest average first. Flagged = Caution or Check in days.</p></div>`;
  };

  /* --------------------------------------------------- people and users */
  VIEWS.people = () => {
    const mode = API.caps.users ? S.peopleMode : "techs";
    const chips = API.caps.users ? `<div class="chipset" role="group" aria-label="Show"><button data-act="peopleMode" data-v="techs" aria-pressed="${mode === "techs"}">Technicians</button><button data-act="peopleMode" data-v="users" aria-pressed="${mode === "users"}">ShiftReady users</button></div>` : "";
    if (mode === "users") return `<div><p class="label">People</p><h1>ShiftReady users</h1></div>${chips}${usersView()}`;
    const q = S.peopleQ.toLowerCase(), days = C.dayRange(S.data.today, 14);
    const all = S.data.techs.filter((t) => !q || (t.name + " " + (t.badge || "")).toLowerCase().includes(q));
    const noConsent = S.data.techs.filter((t) => t.active && !t.consent).length;
    return `<div><p class="label">People</p><h1>Technicians</h1></div>${chips}
      <input type="search" id="pq" placeholder="Search by name or badge" value="${esc(S.peopleQ)}" aria-label="Search technicians">
      ${noConsent ? `<div class="banner info"><span><b>${noConsent} active technician${noConsent > 1 ? "s have" : " has"} no camera consent recorded.</b> The supervisor asks at their next check.</span></div>` : ""}
      <div class="card"><div class="row between"><h3>Roster</h3><span class="tiny">${all.length} of ${S.data.techs.length}</span></div><div class="list">
      ${all.map((t) => { const n = days.filter((d) => S.A.latest(t.id, d)).length; return `<button class="item" data-act="openTech" data-id="${esc(t.id)}"><span><b>${esc(t.name)}</b><span class="tiny" style="display:block">${esc(t.badge || "No badge")} · ${shiftName(t.shift)} · ${t.active ? `${n} of 14 days checked` : "Inactive"}${t.consent && t.consent.status === "declined" ? " · declined the camera" : !t.consent ? " · no consent recorded" : ""}</span></span>${t.active ? `<span class="num small">${Math.round(100 * n / 14)}%</span>` : '<span class="pill none"><i>–</i>Inactive</span>'}</button>`; }).join("") || '<p class="small muted">No one matches.</p>'}</div></div>
      <form class="card" id="addTech" autocomplete="off"><h3>Add a technician</h3>
        <div class="two"><div class="field"><label for="tn">Name</label><input type="text" id="tn" maxlength="60" required></div><div class="field"><label for="tb">Badge number</label><input type="text" id="tb" maxlength="20"></div></div>
        <div class="field"><label for="ts">Shift</label><select id="ts"><option value="day">Day shift</option><option value="night">Night shift</option></select></div>
        <div class="err" id="addErr"></div><button class="btn primary block" type="submit">Add technician</button></form>
      <div class="card"><h3>Import the roster from a spreadsheet</h3>
        <p class="small muted">Save the sheet as CSV with the columns <b>name, badge, shift</b> (shift is day or night; the header row is optional). Names or badges already on the roster are skipped.</p>
        <label class="btn block" for="csvFile" tabindex="0">Choose a CSV file</label><input type="file" id="csvFile" accept=".csv,text/csv" class="vh" aria-label="Choose a CSV file">
        <div id="importPreview">${importPreview()}</div></div>
      ${!S.data.techs.length && !S.data.checks.length ? '<div class="card"><h3>Training data</h3><p class="small muted">Load 12 example technicians with 14 days of generated history to try ShiftReady. Only possible while the database is empty; never use it on a live system.</p><button class="btn block" data-act="exampleData">Load example data</button></div>' : ""}`;
  };
  function importPreview() {
    const rows = S.importRows; if (!rows) return "";
    const names = new Set(S.data.techs.map((t) => t.name.toLowerCase())), badges = new Set(S.data.techs.map((t) => (t.badge || "").toLowerCase()).filter(Boolean));
    const seen = new Set();
    const tagged = rows.map((r) => {
      let note = "";
      if (!r.name) note = "No name"; else if (names.has(r.name.toLowerCase()) || seen.has(r.name.toLowerCase())) note = "Already on the roster";
      else if (r.badge && badges.has(r.badge.toLowerCase())) note = "Badge in use";
      seen.add((r.name || "").toLowerCase());
      return Object.assign({ note }, r);
    });
    const ok = tagged.filter((r) => !r.note).length;
    return `<div class="tablewrap" style="margin-top:10px"><table><tr><th>Name</th><th>Badge</th><th>Shift</th><th></th></tr>${tagged.slice(0, 100).map((r) => `<tr><td>${esc(r.name || "–")}</td><td>${esc(r.badge)}</td><td>${r.shift === "night" ? "Night" : "Day"}</td><td class="tiny">${esc(r.note || "New")}</td></tr>`).join("")}</table></div>
      ${tagged.length > 100 ? `<p class="tiny">Showing 100 of ${tagged.length} rows.</p>` : ""}
      <div class="row"><button class="btn block" data-act="importCancel">Cancel</button><button class="btn primary block" data-act="importGo" ${ok ? "" : "disabled"}>Add ${ok} technician${ok === 1 ? "" : "s"}</button></div>`;
  }
  AFTER.people = () => {
    if (S.peopleMode === "users" && API.caps.users) { if (!S.users) loadUsers(); return; }
    $("#pq").addEventListener("input", (e) => { S.peopleQ = e.target.value; const pos = e.target.selectionStart; renderTab(); const el = $("#pq"); el.focus(); el.setSelectionRange(pos, pos); });
    $("#addTech").addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await API.addTech($("#tn").value, $("#tb").value, $("#ts").value); } catch (err) { $("#addErr").textContent = err.message; return; }
      toast("Technician added."); await reload(); renderTab();
    });
    $("#csvFile").addEventListener("change", (e) => {
      const f = e.target.files[0]; e.target.value = ""; if (!f) return;
      if (f.size > 1e6) { alertBox("File too large", "Use a CSV file under 1 MB."); return; }
      const rd = new FileReader();
      rd.onload = () => { S.importRows = C.rosterFromCsv(rd.result).slice(0, 500); if (!S.importRows.length) { S.importRows = null; alertBox("Nothing to import", "No rows were found in that file."); } $("#importPreview").innerHTML = importPreview(); };
      rd.readAsText(f);
    });
  };
  function usersView() {
    if (!S.users) return '<div class="card"><p class="small muted">Loading…</p></div>';
    const list = (role) => S.users.filter((u) => u.role === role).map((u) => `<button class="item" data-act="openUser" data-id="${esc(u.id)}"><span><b>${esc(u.name)}</b><span class="tiny" style="display:block">${esc(u.login)}${u.id === S.user.id ? " · you" : ""}${u.mustChange ? " · must set a PIN" : ""}</span></span>${u.active ? '<span class="pill good"><i>✓</i>Active</span>' : '<span class="pill none"><i>–</i>Inactive</span>'}</button>`).join("") || '<p class="small muted">None.</p>';
    return `<div class="card"><h3>Contractor supervisors</h3><p class="tiny">Run checks and log actions.</p><div class="list">${list("supervisor")}</div></div>
      <div class="card"><h3>Compliance</h3><p class="tiny">Review results, manage people and settings.</p><div class="list">${list("compliance")}</div></div>
      <form class="card" id="addUser" autocomplete="off"><h3>Add a user</h3>
        <div class="field"><label for="un">Full name</label><input type="text" id="un" maxlength="60" required></div>
        <div class="two"><div class="field"><label for="ul">User ID</label><input type="text" id="ul" maxlength="32" autocapitalize="none" spellcheck="false" placeholder="e.g. ahmed.ali" required></div>
        <div class="field"><label for="ur">Role</label><select id="ur"><option value="supervisor">Contractor supervisor</option><option value="compliance">Compliance</option></select></div></div>
        <div class="field"><label for="up">Temporary PIN</label><input type="password" id="up" inputmode="numeric" maxlength="12" autocomplete="new-password"></div>
        <p class="tiny">Give the person their user ID and temporary PIN in person. They choose their own PIN at first sign-in.</p>
        <div class="err" id="uErr"></div><button class="btn primary block" type="submit">Add user</button></form>`;
  }
  async function loadUsers() {
    try { S.users = (await API.users()).users; } catch (e) { if (e.status === 401) { await showLogin("Your session ended. Sign in again."); return; } S.users = []; toast(e.message); }
    if (S.screen === "main" && S.tab === "people") { renderTab(); bindAddUser(); }
  }
  function bindAddUser() {
    const f = $("#addUser"); if (!f) return;
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const pin = $("#up").value.trim();
      if (!/^\d{4,12}$/.test(pin)) { $("#uErr").textContent = "The temporary PIN must be 4 to 12 digits."; return; }
      try { await API.addUser({ name: $("#un").value, login: $("#ul").value, role: $("#ur").value, pin }); } catch (x) { $("#uErr").textContent = x.message; return; }
      toast("User added."); S.users = null; loadUsers();
    });
  }
  async function openUser(id) {
    const u = (S.users || []).find((x) => x.id === id); if (!u) return;
    const self = u.id === S.user.id;
    const body = `<p class="small">${esc(u.login)} · ${roleName(u.role)} · ${u.active ? "Active" : "Inactive"}${u.mustChange ? " · must set a PIN" : ""}</p>
      <div class="field"><label for="mName">Full name</label><input type="text" id="mName" maxlength="60" value="${esc(u.name)}"></div>
      ${self ? '<p class="tiny">Change your own PIN under Profile.</p>' : `<div class="field"><label for="mPin">New temporary PIN (leave empty to keep)</label><input type="password" id="mPin" inputmode="numeric" maxlength="12" autocomplete="new-password"></div>`}
      ${self ? "" : `<label class="toggle" for="mActive">Account active<input type="checkbox" id="mActive" ${u.active ? "checked" : ""}></label>`}
      <div class="err" id="mErr"></div>`;
    const save = async () => {
      const name = $("#mName").value.trim(), pin = self ? "" : $("#mPin").value.trim(), active = self ? u.active : $("#mActive").checked;
      if (pin && !/^\d{4,12}$/.test(pin)) { $("#mErr").textContent = "The temporary PIN must be 4 to 12 digits."; return false; }
      try {
        if (name !== u.name || active !== u.active) await API.patchUser(u.id, Object.assign({}, name !== u.name ? { name } : {}, active !== u.active ? { active } : {}));
        if (pin) await API.resetUserPin(u.id, pin);
      } catch (x) { $("#mErr").textContent = x.message; return false; }
      return true;
    };
    const r = await modal(u.name, body, [{ label: "Close", value: false }, { label: "Save", primary: true, value: true, check: save }]);
    if (r) { toast("User saved." + (self ? "" : " Any PIN reset signs them out everywhere.")); S.users = null; loadUsers(); }
  }

  /* ------------------------------------------------------------ settings */
  VIEWS.settings = () => {
    const s = settings(), f = S.data.features || { alerts: {} }, al = f.alerts || {};
    const num = (id, label, v, min, max, step) => `<div class="field"><label for="${id}">${label}</label><input type="number" id="${id}" value="${v}" min="${min}" max="${max}" step="${step || 1}"></div>`;
    return `<div><p class="label">Compliance</p><h1>Settings</h1></div>
      <form class="card" id="setForm" autocomplete="off"><h3>Scoring</h3>
        <div class="two">${num("sReady", "Ready at or above", s.ready, 50, 95)}${num("sCaution", "Caution at or above", s.caution, 20, 90)}</div>
        <p class="small" style="font-weight:600">Weights (must add up to 100)</p>
        ${C.AREA_KEYS.map((k) => `<div class="kv"><span><label for="w_${k}">${C.AREA_NAMES[k]}</label></span><input type="number" id="w_${k}" value="${s.weights[k]}" min="0" max="100"></div>`).join("")}
        <p class="tiny" id="wSum"></p>
        <h3>Check options</h3>
        <label class="toggle" for="sDetail">Show scores and area detail to contractor supervisors<input type="checkbox" id="sDetail" ${s.supervisorSeesDetail ? "checked" : ""}></label>
        <label class="toggle" for="sAlert">Show the supervisor a warning on a Check in result<input type="checkbox" id="sAlert" ${s.alertOnCheckIn ? "checked" : ""}></label>
        <div class="two"><div class="field"><label for="sKeep">Keep checks and actions for</label><select id="sKeep">${[[30, "30 days"], [90, "90 days"], [365, "1 year"], [1095, "3 years"]].map(([v, l]) => `<option value="${v}" ${s.retentionDays === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>${num("sScan", "Scan length (seconds)", s.scanSeconds, 10, 60, 5)}</div>
        <div class="field"><label for="sPulse">Default way to take the pulse</label><select id="sPulse">${[["finger", "Finger on the phone camera (recommended)"], ["oximeter", "Pulse oximeter, typed in"], ["face", "Face scan (experimental)"]].map(([v, l]) => `<option value="${v}" ${s.pulseMethod === v ? "selected" : ""}>${l}</option>`).join("")}</select></div>
        <p class="tiny">The supervisor can switch method during a check. A 10-second face scan measures pulse only; breathing, eye closure and blink rate need 20 seconds or more.</p>
        <h3>Site and shifts</h3>
        <div class="two"><div class="field"><label for="sSite">Site</label><input type="text" id="sSite" maxlength="80" value="${esc(s.site)}"></div><div class="field"><label for="sTeam">Team</label><input type="text" id="sTeam" maxlength="80" value="${esc(s.team)}"></div></div>
        <div class="two"><div class="field"><label for="sDay">Day shift starts</label><input type="time" id="sDay" value="${esc(s.shiftStarts.day)}"></div><div class="field"><label for="sNight">Night shift starts</label><input type="time" id="sNight" value="${esc(s.shiftStarts.night)}"></div></div>
        <div class="field"><label for="sTz">Time zone</label><input type="text" id="sTz" value="${esc(s.timezone)}"></div>
        <p class="tiny">A night-shift check after midnight counts towards the day the shift started.</p>
        <h3>Weather</h3>
        ${S.data.weather ? `<label class="toggle" for="sWx">Get the weather and heat forecast automatically (Open-Meteo, every 30 minutes)<input type="checkbox" id="sWx" ${s.weatherAuto ? "checked" : ""}></label>
        <div class="two"><div class="field"><label for="sLat">Site latitude</label><input type="number" id="sLat" step="0.0001" min="-90" max="90" value="${s.siteLat}"></div><div class="field"><label for="sLon">Site longitude</label><input type="number" id="sLon" step="0.0001" min="-180" max="180" value="${s.siteLon}"></div></div>
        <p class="tiny">${esc(weatherLine())} Berri Gas Plant is about 26.96, 49.595. The free Open-Meteo service is for non-commercial use; for production, IT can set WEATHER_API_KEY for its commercial service. The server needs internet access to api.open-meteo.com.</p>` : '<p class="tiny">Automatic weather is not available here; supervisors enter the conditions on the Heat tab.</p>'}
        <h3>Camera consent notice</h3><p class="tiny">Shown to each technician before their first camera scan. Have it approved by data privacy and legal.</p>
        <div class="field"><label for="cEn">English</label><textarea id="cEn" maxlength="1500">${esc(s.consentText)}</textarea></div>
        <div class="field"><label for="cAr">Arabic</label><textarea id="cAr" maxlength="1500" dir="rtl" lang="ar">${esc(s.consentTextAr)}</textarea></div>
        ${API.caps.alerts ? `<h3>Alerts</h3>
        <p class="small">${al.email ? "E-mail is set up on the server." : "E-mail is not set up on the server (IT sets SMTP_HOST and SMTP_FROM)."} ${al.webhook ? "A Teams or chat webhook is set up." : ""}</p>
        <label class="toggle" for="sEmail">Send an alert on every Check in result<input type="checkbox" id="sEmail" ${s.emailOnCheckIn ? "checked" : ""}></label>
        <div class="field"><label for="sEmails">Alert e-mail addresses, one a line (up to 10)</label><textarea id="sEmails" style="min-height:70px" autocapitalize="none" spellcheck="false">${esc(s.alertEmails.join("\n"))}</textarea></div>
        <p class="tiny">Alerts name the technician, time, supervisor and action. They carry no scores or health readings.</p>` : ""}
        <h3>Work and rest plan for each heat band</h3><p class="tiny">Replace these with the plant heat stress procedure.</p>
        ${C.HEAT_BANDS.map((b, i) => `<div class="field"><label for="plan${i}">${esc(b)}</label><textarea id="plan${i}" maxlength="400">${esc(s.heatPlans[i])}</textarea></div>`).join("")}
        <div class="err" id="setErr" role="alert"></div>
        <button class="btn primary block" type="submit">Save settings</button>
        <p class="tiny">New checks use these settings. Saved checks keep the status they were given.</p></form>
      ${API.caps.alerts && (al.email || al.webhook) ? '<div class="card"><h3>Test the alerts</h3><p class="small muted">Sends a test message to the saved addresses and the webhook.</p><button class="btn block" data-act="testAlert">Send a test alert</button></div>' : ""}
      ${API.caps.backups && f.backups ? `<div class="card"><div class="row between"><h3>Backups</h3><button class="btn sm" data-act="backupNow">Back up now</button></div><div id="backupBox"><p class="small muted">Loading…</p></div></div>` : ""}
      <div class="card"><h3>Data</h3>
        <div class="two">${["checks", "actions", "technicians", "audit"].concat(API.caps.users ? ["users"] : []).map((t) => `<button class="btn sm" data-act="exportCsv" data-v="${t}">${API.caps.download ? "Download" : "Copy"} ${t} CSV</button>`).join("")}</div>
        <button class="btn block" data-act="purge">Delete records older than ${s.retentionDays} days</button>
        ${API.resetDemo ? '<button class="btn block" data-act="resetDemo">Reset the demo (delete everything)</button>' : ""}
        <p class="tiny">Records past the retention period are also deleted automatically.</p></div>
      ${API.caps.sessions ? '<div class="card"><h3>Security</h3><p class="small muted">Signs everyone out on every phone and computer, except you. Use it if a phone is lost or a PIN may be known.</p><button class="btn block" data-act="endAll">Sign out all other devices</button></div>' : ""}
      <div class="card"><div class="row between"><h3>Audit log</h3><button class="btn sm" data-act="loadAudit">Refresh</button></div><div class="list" id="auditList"><p class="small muted">Loading…</p></div></div>`;
  };
  AFTER.settings = () => {
    const sum = () => { const t = C.AREA_KEYS.reduce((a, k) => a + (+$("#w_" + k).value || 0), 0); const el = $("#wSum"); el.textContent = `Total ${t}${t === 100 ? "" : ". Adjust to 100 before saving."}`; el.style.color = t === 100 ? "var(--good-text)" : "var(--crit-text)"; };
    C.AREA_KEYS.forEach((k) => $("#w_" + k).addEventListener("input", sum)); sum();
    $("#setForm").addEventListener("submit", async (e) => {
      e.preventDefault();
      const next = Object.assign({}, settings(), {
        ready: +$("#sReady").value, caution: +$("#sCaution").value, weights: Object.fromEntries(C.AREA_KEYS.map((k) => [k, +$("#w_" + k).value])),
        supervisorSeesDetail: $("#sDetail").checked, alertOnCheckIn: $("#sAlert").checked, retentionDays: +$("#sKeep").value,
        scanSeconds: +$("#sScan").value, pulseMethod: $("#sPulse").value, site: $("#sSite").value.trim(), team: $("#sTeam").value.trim(), timezone: $("#sTz").value.trim(),
        shiftStarts: { day: $("#sDay").value, night: $("#sNight").value }, consentText: $("#cEn").value.trim(), consentTextAr: $("#cAr").value.trim(),
        heatPlans: [0, 1, 2, 3, 4].map((i) => $("#plan" + i).value.trim()),
      });
      if ($("#sWx")) { next.weatherAuto = $("#sWx").checked; next.siteLat = +$("#sLat").value; next.siteLon = +$("#sLon").value; }
      if ($("#sEmails")) { next.alertEmails = $("#sEmails").value.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean); next.emailOnCheckIn = $("#sEmail").checked; }
      const err = C.settingsError(next);
      if (err) { $("#setErr").textContent = err; return; }
      try { await API.saveSettings(next); } catch (x) { $("#setErr").textContent = x.message; return; }
      toast("Settings saved."); await reload(); renderMain();
    });
    loadAudit();
    if ($("#backupBox")) loadBackups();
  };
  async function loadAudit() {
    const el = $("#auditList"); if (!el) return;
    let r;
    try { r = await API.audit(150); } catch (e) { el.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    if (!$("#auditList")) return;
    $("#auditList").innerHTML = r.audit.map((a) => `<div class="item"><span><b>${esc(a.event)}</b><span class="tiny" style="display:block">${esc(a.user)}${a.detail ? " · " + esc(a.detail) : ""}</span></span><span class="tiny num">${esc(fmtWhen(a.time))}</span></div>`).join("") || '<p class="small muted">No entries.</p>';
  }
  async function loadBackups() {
    let b;
    try { b = await API.backups(); } catch (e) { const el = $("#backupBox"); if (el) el.innerHTML = `<p class="err">${esc(e.message)}</p>`; return; }
    const el = $("#backupBox"); if (!el) return;
    el.innerHTML = `<p class="small">${b.last ? "Last backup " + esc(fmtWhen(b.last)) : "No backup yet"}. A backup is made every night after ${String(b.hour).padStart(2, "0")}:00; the newest ${b.keep} are kept on the server.</p>
      <div class="list">${b.backups.slice(0, 5).map((x) => `<div class="item"><span class="small num">${esc(x.name)}</span><span class="tiny num">${Math.max(1, Math.round(x.size / 1024))} KB</span></div>`).join("")}</div>
      <p class="tiny">IT should copy the backups folder to the plant backup storage.</p>`;
  }

  /* ------------------------------------------------------------- profile */
  VIEWS.profile = () => {
    const cur = document.documentElement.dataset.theme || "";
    return `<div><p class="label">Account</p><h1>Profile</h1></div>
      <div class="card"><div class="row"><div class="initials lg">${esc(initials(S.user.name))}</div><div><h3>${esc(S.user.name)}</h3><div class="tiny">${esc(S.user.login || "")} · ${roleName(S.user.role)}</div><div class="tiny">${esc(settings().site)} · ${esc(settings().team)}</div></div></div></div>
      ${API.kind === "claude" ? '<div class="card"><h3>PIN</h3><p class="small muted">The demo PINs are fixed so everyone can try it. In the company version each person sets their own PIN at first sign-in.</p></div>' : `<form class="card" id="myPin" autocomplete="off"><h3>Change my PIN</h3>
        <div class="field"><label for="cp0">Current PIN</label><input type="password" id="cp0" inputmode="numeric" maxlength="12" autocomplete="current-password"></div>
        <div class="two"><div class="field"><label for="cp1">New PIN</label><input type="password" id="cp1" inputmode="numeric" maxlength="12" autocomplete="new-password"></div><div class="field"><label for="cp2">Repeat</label><input type="password" id="cp2" inputmode="numeric" maxlength="12" autocomplete="new-password"></div></div>
        <div class="err" id="cpErr"></div><button class="btn block" type="submit">Change PIN</button></form>`}
      ${API.caps.sessions ? '<div class="card"><h3>My devices</h3><p class="small muted">Signs you out on every other phone or computer.</p><button class="btn block" data-act="endOthers">Sign out my other devices</button></div>' : ""}
      <div class="card"><h3>Appearance</h3><div class="chipset">${[["", "Match device"], ["light", "Light"], ["dark", "Dark"]].map(([v, l]) => `<button data-act="theme" data-v="${v}" aria-pressed="${cur === v}">${l}</button>`).join("")}</div></div>
      ${S.installEvt ? '<div class="card"><h3>Install on this phone</h3><p class="small muted">Adds ShiftReady to the home screen so it opens like an app.</p><button class="btn block" data-act="install">Install ShiftReady</button></div>' : ""}
      <button class="btn block" data-act="help">Help and user guide</button>
      <div class="card"><h3>About</h3><p class="small muted">ShiftReady ${esc((S.info && S.info.version) || "")}. The camera scan runs on this phone; video is never uploaded or stored. Its readings are unvalidated estimates, and ShiftReady is a screening aid, not a medical device.${API.kind === "claude" ? " This hosted copy holds demonstration data only." : ""}</p></div>
      <button class="btn block" data-act="signOut">Sign out</button>`;
  };
  AFTER.profile = () => {
    if ($("#myPin")) $("#myPin").addEventListener("submit", async (e) => {
      e.preventDefault();
      const c = $("#cp0").value.trim(), a = $("#cp1").value.trim(), b = $("#cp2").value.trim();
      if (!/^\d{4,12}$/.test(a)) { $("#cpErr").textContent = "A PIN must be 4 to 12 digits."; return; }
      if (a !== b) { $("#cpErr").textContent = "The two new PINs do not match."; return; }
      try { await API.changePin({ current: c, pin: a }); } catch (x) { $("#cpErr").textContent = x.message; return; }
      ["#cp0", "#cp1", "#cp2"].forEach((s) => { $(s).value = ""; }); $("#cpErr").textContent = ""; toast("PIN changed. Your other devices were signed out.");
    });
  };

  /* ------------------------------------------------------ record screen */
  function openTech(id, from) {
    S.detailId = id; S.detailFrom = from || S.tab; S.screen = "detail";
    renderDetail();
  }
  function renderDetail() {
    const t = techById(S.detailId); if (!t) { backToMain(); return; }
    const s = settings(), day = S.data.today, c = S.A.latest(t.id, day), sup = S.user.role === "supervisor";
    const days = C.dayRange(day, 14), red = redacted() || (c && c.redacted);
    const acts = S.data.actions.filter((a) => a.techId === t.id).sort((a, b) => b.time - a.time).slice(0, 20);
    const base = C.baselineFor(t, s), rc = S.A.recheckFor(c);
    let head;
    if (!c) head = `<div class="row" style="gap:12px">${pill("none")}<span class="small muted">No check recorded today</span></div>`;
    else head = `<div class="row" style="gap:16px">${!red ? ring(c.total, COL[c.status], 92, c.total) : ""}<div style="display:flex;flex-direction:column;gap:6px">${pill(c.status)}<span class="small muted">${c.recheckOf ? "Recheck" : "Checked"} ${fmtTime(c.time)} by ${esc(c.by || "")}${c.pending ? " · waiting to upload" : ""}</span>${c.note ? `<span class="small"><b>Note:</b> ${esc(c.note)}</span>` : ""}${c.src === "none" ? `<span class="small">No pulse reading: ${esc(c.scanReason || "")}</span>` : ""}</div></div>`;
    const detail = !c ? "" : red ? `<div class="card"><h3>Areas needing attention</h3><p>${esc((c.weakAreas || []).join(", ") || "None")}</p><p class="tiny">Scores are hidden by compliance settings.</p></div>`
      : `<div class="card"><h3>Today's areas</h3>${areaMeters(c)}${c.src === "camera" ? `<p class="tiny">Pulse ${c.pulse} bpm${isNum(c.resp) ? `, breathing ${c.resp} /min` : ""} from the face scan (${esc(c.quality)} signal). Unvalidated estimates.</p>`
        : c.src === "finger" ? `<p class="tiny">Pulse ${c.pulse} bpm from the finger scan (${esc(c.quality)} signal).</p>`
        : c.src === "oximeter" ? `<p class="tiny">Pulse ${c.pulse} bpm${isNum(c.spo2) ? `, oxygen ${c.spo2}%` : ""} from a pulse oximeter.</p>`
        : c.src === "sim" ? '<p class="tiny">Body signals came from a simulated scan.</p>' : c.src === "none" ? '<p class="tiny">Checked without a pulse reading; the score uses the other four areas.</p>' : ""}</div>`;
    const trend = red ? `<div class="dotrow" aria-label="Status by day">${S.A.techSeries(t.id, days).map((p) => `<span title="${esc(C.fmtDay(p.day))}: ${C.STATUS[p.status]}" style="background:${COL[p.status]}"></span>`).join("")}</div><p class="tiny">Status by day, oldest first.</p>`
      : lineChart(S.A.techSeries(t.id, days).map((p) => ({ label: C.fmtDay(p.day), v: p.v })), { aria: `Readiness of ${t.name} over 14 days` });
    app.innerHTML = `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="back">Back</button><b style="flex:1">${esc(t.name)}</b></div>
      <div class="view">
        <div class="card"><div class="row between"><div><h2>${esc(t.name)}</h2><span class="tiny">Badge ${esc(t.badge || "none")} · ${shiftName(t.shift)}${t.active ? "" : " · Inactive"}</span></div></div>${head}</div>
        ${rc ? `<div class="banner ${rc.due <= Date.now() ? "warn" : "info"}"><span><b>${esc(recheckLabel(rc))}.</b> ${esc(rc.action)}.</span></div>` : ""}
        ${sup && t.active ? `<button class="btn primary block" data-act="startCheck" data-id="${esc(t.id)}"${rc ? ` data-recheck="${esc(rc.checkId)}"` : ""}>${rc ? "Run the recheck" : c ? "Check again" : "Run a check"}</button>` : ""}
        ${detail}
        <div class="card"><h3>Last 14 days</h3>${trend}</div>
        ${sup && c && !c.pending ? `<form class="card" id="actForm"><h3>Log an action for today's result</h3><select id="actSel" aria-label="Action">${C.ACTIONS.map((a) => `<option>${esc(a)}</option>`).join("")}</select><input type="text" id="actNote" maxlength="200" placeholder="Note (optional)" aria-label="Note"><button class="btn primary block" type="submit">Save action</button></form>` : ""}
        <div class="card"><h3>Action history</h3><div class="list">${acts.map((a) => `<div class="item"><span><b>${esc(a.action)}</b><span class="tiny" style="display:block">${esc(a.note || "No note")} · ${esc(a.by)}</span></span><span class="tiny num">${esc(C.fmtDay(a.day))} ${fmtTime(a.time)}</span></div>`).join("") || '<p class="small muted">No actions recorded.</p>'}</div></div>
        <div class="card"><h3>Camera consent</h3><p class="small">${esc(consentLabel(t))}${t.consent ? ` · ${esc(fmtWhen(t.consent.time))} by ${esc(t.consent.by)}` : ""}</p>
          <button class="btn sm" data-act="consent">${t.consent ? "Record a new answer" : "Record consent"}</button></div>
        <div class="card"><h3>Baseline</h3><p class="small">${isNum(t.basePulse) ? `Resting pulse ${t.basePulse} bpm` : `Pulse reference ${base.pulse} bpm (no saved baseline)`}${isNum(t.baseRT) ? `, reaction ${t.baseRT} ms` : `, reaction reference ${base.rt} ms`}.</p>
          ${!sup && (isNum(t.basePulse) || isNum(t.baseRT)) ? '<button class="btn sm" data-act="clearBaseline">Clear baseline</button>' : ""}</div>
        ${!sup ? `<button class="btn block" data-act="report" data-kind="tech" data-n="30">Technician report, last 30 days</button>
          <form class="card" id="techEdit" autocomplete="off"><h3>Details</h3>
          <div class="two"><div class="field"><label for="eN">Name</label><input type="text" id="eN" maxlength="60" value="${esc(t.name)}"></div><div class="field"><label for="eB">Badge</label><input type="text" id="eB" maxlength="20" value="${esc(t.badge || "")}"></div></div>
          <div class="field"><label for="eS">Shift</label><select id="eS"><option value="day" ${(t.shift || "day") === "day" ? "selected" : ""}>Day shift</option><option value="night" ${t.shift === "night" ? "selected" : ""}>Night shift</option></select></div>
          <div class="err" id="eErr"></div><button class="btn block" type="submit">Save details</button></form>
          <button class="btn block" data-act="toggleActive">${t.active ? "Deactivate" : "Reactivate"} ${esc(t.name)}</button>` : ""}
      </div></div>`;
    const f = $("#actForm");
    if (f) f.addEventListener("submit", async (e) => {
      e.preventDefault();
      await guard(async () => { await API.addAction(c.id, $("#actSel").value, $("#actNote").value); toast("Action saved."); await reload(); renderDetail(); });
    });
    const te = $("#techEdit");
    if (te) te.addEventListener("submit", async (e) => {
      e.preventDefault();
      try { await API.patchTech(t.id, { name: $("#eN").value, badge: $("#eB").value, shift: $("#eS").value }); } catch (x) { $("#eErr").textContent = x.message; return; }
      toast("Details saved."); await reload(); renderDetail();
    });
  }
  function backToMain() { S.screen = "main"; S.tab = S.detailFrom || S.tab; renderMain(); }

  async function askConsent(t, lang) {
    lang = lang || S.lang;
    const s = settings(), txt = lang === "ar" ? s.consentTextAr : s.consentText;
    const r = await modal(TX.t(lang, "consentTitle") + " · " + t.name, `<div dir="${TX.t(lang, "dir")}" lang="${lang}"><p>${esc(txt)}</p><p class="tiny">${esc(TX.t(lang, "consentNote"))}</p></div>`,
      [{ label: "Cancel", value: null }, { label: TX.t(lang, "consentDecline"), value: "declined" }, { label: TX.t(lang, "consentAgree"), primary: true, value: "given" }]);
    if (!r) return null;
    try { const x = await API.setConsent(t.id, r); Object.assign(t, x.tech); toast(r === "given" ? "Consent recorded." : "Recorded: declined the camera."); return r; }
    catch (e) { await alertBox("Consent not recorded", e.message + (e.offline ? " Consent needs a connection. The check can go ahead without the face scan." : "")); return null; }
  }

  /* -------------------------------------------------------------- reports */
  function openReport(kind, n, techId) {
    S.report = { kind, n, techId: techId || null, end: kind === "tech" ? S.data.today : (S.overviewDay || S.data.today), from: S.screen === "detail" ? "detail" : "main", fromTab: S.tab };
    S.screen = "report"; renderReport();
  }
  function reportHtml() {
    const R = S.report, s = settings(), P = S.A.period(R.end, R.n, R.techId), t = R.techId ? techById(R.techId) : null;
    const pct = P.possible ? Math.round(100 * P.checked / P.possible) : 0;
    const title = t ? `Technician report: ${t.name}` : `${R.n === 7 ? "Weekly" : "Monthly"} team report`;
    const period = `${C.fmtDay(P.from, { year: "numeric" })} to ${C.fmtDay(P.to, { year: "numeric" })}`;
    const tiles = [[`${P.checked}/${P.possible}`, `Checks done (${pct}%)`], [isNum(P.avg) ? P.avg : "–", "Average readiness"], [P.status.good, "Ready"], [P.status.warn, "Caution"],
      [P.status.crit, "Check in"], [P.rechecks, "Rechecks"], [P.noScan, "Without a pulse reading"], [P.actions, "Actions logged"]];
    let body = `<div class="rep-head"><div class="row">${LOGO()}<div><h1>${esc(title)}</h1><p class="small muted">${esc(s.site)} · ${esc(s.team)} · ${esc(period)}</p></div></div></div>
      <div class="tiles rep-tiles">${tiles.map(([v, l]) => `<div class="tile"><b class="num">${esc(v)}</b><span class="tiny">${esc(l)}</span></div>`).join("")}</div>
      <div class="card"><h3>Average readiness by day</h3>${lineChart(P.series.map((x) => ({ label: C.fmtDay(x.day), v: x.v })), { aria: "Average readiness by day" })}</div>
      <div class="card"><h3>Average score by area</h3>${hbars(C.AREA_KEYS.map((k) => ({ label: C.AREA_NAMES[k], v: P.areas[k], color: isNum(P.areas[k]) ? COL[C.band(P.areas[k], s)] : "" })))}</div>`;
    if (!t) {
      const comp = S.A.technicianComparison(P.days).filter((r) => r.flagged > 0).slice(0, 10);
      body += `<div class="card"><h3>Status mix by day</h3>${statusColumns(S.A.series(P.days))}</div>
        <div class="card"><h3>Technicians to watch</h3>${comp.length ? `<div class="tablewrap"><table><tr><th>Technician</th><th class="n">Average</th><th class="n">Flagged days</th><th class="n">Checked</th></tr>${comp.map((r) => `<tr><td>${esc(r.tech.name)}</td><td class="n num">${isNum(r.avg) ? r.avg : "–"}</td><td class="n num">${r.flagged}</td><td class="n num">${r.checks}/${r.days}</td></tr>`).join("")}</table></div><p class="tiny">Lowest average first. Flagged = Caution or Check in days.</p>` : '<p class="small muted">No one was flagged in this period.</p>'}</div>`;
    } else {
      const rows = P.days.slice().reverse().map((d) => ({ d, c: S.A.latest(t.id, d), a: S.data.actions.filter((x) => x.techId === t.id && x.day === d) }));
      body += `<div class="card"><h3>Day by day</h3><div class="tablewrap"><table><tr><th>Day</th><th>Status</th><th class="n">Score</th><th class="n">Pulse</th><th>Actions</th></tr>${rows.map((r) => `<tr><td>${esc(C.fmtDay(r.d))}</td><td>${r.c ? esc(C.STATUS[r.c.status]) + (r.c.recheckOf ? " (recheck)" : "") : "–"}</td><td class="n num">${r.c && isNum(r.c.total) ? r.c.total : "–"}</td><td class="n num">${r.c && isNum(r.c.pulse) ? r.c.pulse : r.c && r.c.src === "none" ? "no scan" : "–"}</td><td class="tiny">${esc(r.a.map((x) => x.action).join("; "))}</td></tr>`).join("")}</table></div></div>
        <div class="card"><h3>Record</h3><p class="small">Badge ${esc(t.badge || "none")} · ${shiftName(t.shift)} · ${esc(consentLabel(t))}.</p></div>`;
    }
    const acts = Object.entries(P.byAction).sort((a, b) => b[1] - a[1]);
    body += `<div class="card"><h3>Actions logged</h3>${acts.length ? `<div class="tablewrap"><table><tr><th>Action</th><th class="n">Times</th></tr>${acts.map(([k, v]) => `<tr><td>${esc(k)}</td><td class="n num">${v}</td></tr>`).join("")}</table></div>` : '<p class="small muted">None.</p>'}</div>
      <p class="tiny">Generated ${esc(fmtWhen(Date.now()))} by ${esc(S.user.name)}. Each technician's latest check each day is counted. Scores are a screening aid for a conversation, not a medical assessment.</p>`;
    return { title, period, body, P, t };
  }
  function renderReport() {
    const r = reportHtml();
    app.innerHTML = `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="reportBack">Back</button><b style="flex:1">Report</b>
        ${API.caps.print ? '<button class="iconbtn" data-act="printReport">Print or PDF</button>' : ""}</div>
      <div class="view report">${r.body}
        <div class="two">${API.caps.print ? '<button class="btn primary" data-act="printReport">Print or save as PDF</button>' : ""}<button class="btn" data-act="copyPeriod">Copy summary text</button></div></div></div>`;
  }
  function periodText() {
    const r = reportHtml(), P = r.P, s = settings();
    const L = [`ShiftReady ${r.title}`, `${s.site}, ${s.team}`, r.period, "", `Checks done: ${P.checked} of ${P.possible}`, `Average readiness: ${isNum(P.avg) ? P.avg : "n/a"}`,
      `Ready ${P.status.good}, Caution ${P.status.warn}, Check in ${P.status.crit}`, `Rechecks: ${P.rechecks}. Without a pulse reading: ${P.noScan}. Actions logged: ${P.actions}.`, "", "Average score by area:"];
    C.AREA_KEYS.forEach((k) => L.push(`- ${C.AREA_NAMES[k]}: ${isNum(P.areas[k]) ? P.areas[k] : "n/a"}`));
    if (Object.keys(P.byAction).length) { L.push("", "Actions:"); Object.entries(P.byAction).forEach(([k, v]) => L.push(`- ${k}: ${v}`)); }
    L.push("", "Scores are a screening aid for a conversation, not a medical assessment.");
    return L.join("\n");
  }
  function printReport() {
    $("#printArea").innerHTML = `<div class="report">${reportHtml().body}</div>`;
    window.print();
  }

  /* ------------------------------------------------------------------ help */
  const helpSections = () => [
    ["Running a check (supervisor)", `<ol><li>Open <b>Check</b>, pick the technician and tap <b>Start check</b>. Rechecks that are due are listed at the top.</li><li><b>Pulse</b>: choose <b>Finger</b> (fingertip over the back camera and flash, ${settings().scanSeconds} seconds), <b>Oximeter</b> (type the reading) or <b>Face</b> (experimental; the first time, read the camera consent notice with the technician and record their answer). If no pulse can be taken, tap <b>Continue without a pulse reading</b> and choose why.</li><li>Hand the phone over for the <b>reaction test</b> (five taps), then go through the <b>hydration and heat</b> questions together.</li><li>Read the <b>result</b>, choose the action and tap <b>Save check</b>. A Check in result means the technician does not start until you have spoken with them.</li></ol><p>The technician can tap <b>عربي</b> at the top of the check to switch the screens to Arabic.</p>`],
    ["Rechecks", "<p>The actions <b>Hydrate and recheck in 30 minutes</b> and <b>Rest break in a cooled shelter, then recheck</b> set a recheck time. It shows on the Team, Check and Actions tabs and turns into <b>overdue</b> when the time passes. Tap <b>Recheck</b> to run it; the new result replaces the earlier one for the day.</p>"],
    ["Shifts", "<p>Each technician belongs to the day or night shift. The Team, Check and Actions tabs show one shift at a time; switch with the buttons at the top. A night-shift check after midnight counts towards the day the shift started.</p>"],
    ["No signal on site", "<p>A check saved without a connection is kept on the phone and uploads by itself when the signal returns; the bar at the top shows how many are waiting. Do not sign out while checks are waiting.</p>"],
    ["Taking the pulse", "<ul><li><b>Finger on camera</b> (most reliable on a phone): rest the fingertip lightly over the back camera and the flash, without pressing, and keep hand and phone still on a surface for 10 seconds. The flash turns on by itself on most Android phones; on an iPhone, use good light behind the finger.</li><li><b>Pulse oximeter</b>: clip it on a finger, wait for a steady number (about 20 seconds) and type the pulse and the oxygen level (SpO2). An oxygen level below 92% gives a Check in result.</li><li><b>Face scan</b> is experimental and depends heavily on light; use it only when the other two are not possible.</li><li>If no pulse can be taken, choose <b>Continue without a pulse reading</b> and give the reason.</li></ul>"],
    ["Camera tips", "<ul><li>Face lit from the front by daylight or a bright lamp; avoid strong shade or a bright window behind.</li><li>Remove sunglasses; a hard hat is fine if the face is clear.</li><li>Keep head and phone still and do not talk during the scan.</li><li>If the scan is refused, try again in better light. After two tries, continue without the face scan.</li></ul>"],
    ["Compliance tasks", "<ul><li><b>People</b>: add technicians one by one or import a CSV, set their shift, deactivate leavers; add ShiftReady users and reset their PINs.</li><li><b>Settings</b>: thresholds and weights, scan length, shifts, the consent notice in English and Arabic, alert addresses, the heat work and rest plan, retention.</li><li><b>Overview</b>: daily figures, findings, and weekly or monthly team reports. Each technician record has a 30-day report.</li><li>Exports and the audit log are at the bottom of Settings.</li></ul>"],
    ["Privacy", "<p>Video never leaves the phone and is never stored. Only the resulting numbers and answers are saved, for the retention period set by compliance. Alerts carry no scores or readings. Compliance can hide scores from supervisors, who then see only the status and the areas needing attention.</p>"],
    ["Sign-in and PINs", "<p>Sign in with your user ID and PIN. Five wrong PINs lock the user ID for a minute. Forgotten PIN: ask compliance for a temporary one; you choose a new PIN at sign-in. Lost phone: compliance can sign out all devices from Settings.</p>"],
    ["What the scores mean", "<p>Five areas are scored out of 100: alertness (reaction test, sleep), body signals (pulse from the camera against the technician's baseline), hydration, heat exposure and stress. The weighted total gives <b>Ready</b>, <b>Caution</b> or <b>Check in</b>. Two very low areas, or dizziness, always give Check in. ShiftReady is a screening aid for a conversation, not a medical device; its camera readings are unvalidated estimates.</p>"],
  ];
  function openHelp() {
    S.helpFrom = { screen: S.screen, tab: S.tab };
    S.screen = "help";
    const order = S.user && S.user.role === "compliance" ? [6, 0, 4, 1, 2, 3, 5, 7, 8, 9] : [0, 4, 1, 2, 3, 5, 7, 8, 9, 6];
    app.innerHTML = `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="helpBack">Back</button><b style="flex:1">Help and user guide</b></div>
      <div class="view help">${(() => { const H = helpSections(); return order.map((i, k) => `<details class="card" ${k === 0 ? "open" : ""}><summary><b>${esc(H[i][0])}</b></summary>${H[i][1]}</details>`).join(""); })()}
      <p class="tiny">ShiftReady ${esc((S.info && S.info.version) || "")}. For access or PIN problems, contact the compliance team.</p></div></div>`;
  }

  /* ---------------------------------------------------------- the check */
  const scriptLoads = {};
  function loadScript(src) {
    if (!scriptLoads[src]) {
      scriptLoads[src] = new Promise((ok, no) => {
        const s = document.createElement("script"); s.src = src; s.onload = ok;
        s.onerror = () => { delete scriptLoads[src]; s.remove(); no(new Error("could not load " + src)); };
        document.head.appendChild(s);
      });
    }
    return scriptLoads[src];
  }
  function loadScripts(list) { return list.reduce((p, src) => p.then(() => loadScript(src)), Promise.resolve()); }
  const L = (key, vars) => TX.t(S.flow ? S.flow.lang : S.lang, key, vars);

  function startCheck(id, recheckOf) {
    const techId = id || ($("#chkTech") && $("#chkTech").value);
    if (!techId) return;
    const t = techById(techId);
    S.flow = { techId, step: 1, method: null, recheckOf: recheckOf || null, scan: null, pvt: null, answers: null, preview: null, clientId: uid(), lang: S.lang };
    S.screen = "flow"; renderStep();
    loadScripts(["face-api.js", "models.js"]).catch(() => {});      // warm up while the supervisor reads the screen
  }
  function flowShell(inner) {
    const t = techById(S.flow.techId), n = S.flow.step, lang = S.flow.lang;
    return `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="cancelFlow">${esc(L("cancel"))}</button><div class="bar"><div style="width:${n * 25}%"></div></div><span class="tiny num">${n ? esc(L("stepOf", { n })) : ""}</span>
        <button class="iconbtn langbtn" data-act="lang" lang="${lang === "ar" ? "en" : "ar"}">${esc(L("toggle"))}</button></div>
      <div class="view" id="flowView" dir="${L("dir")}" lang="${lang}"><div><p class="label">${esc(L("checking", { name: t ? t.name : "" }))}${S.flow.recheckOf ? " · Recheck" : ""}</p></div>${inner}</div></div>`;
  }
  function renderStep() {
    const f = S.flow, s = settings(), t = techById(f.techId);
    if (f.step === 0) {
      app.innerHTML = flowShell(`<h2>${esc(L("consentTitle"))}</h2><div class="card"><p>${esc(f.lang === "ar" ? s.consentTextAr : s.consentText)}</p><p class="tiny">${esc(L("consentNote"))}</p></div>
        <button class="btn primary block" data-act="flowConsent" data-v="given">${esc(L("consentAgree"))}</button>
        <button class="btn block" data-act="flowConsent" data-v="declined">${esc(L("consentDecline"))}</button>`);
    } else if (f.step === 1) {
      const declined = t.consent && t.consent.status === "declined";
      const live = API.caps.liveCamera && SRCamera.canLive, secs = s.scanSeconds;
      if (!f.method) f.method = s.pulseMethod === "face" && declined ? "finger" : (s.pulseMethod || "finger");
      const m = f.method;
      const tabs = `<div class="seg methods" role="tablist" aria-label="${esc(L("pulseHow"))}">${[["finger", L("mFinger")], ["oximeter", L("mOxi")], ["face", L("mFace")]].map(([k, l]) => `<button role="tab" data-act="method" data-v="${k}" aria-selected="${m === k}">${esc(l)}</button>`).join("")}</div>`;
      let body = "";
      if (m === "finger") {
        body = `<div class="scanbox finger" id="scanbox"><div class="fingerart" id="scanGuide" aria-hidden="true"><svg viewBox="0 0 120 120"><rect x="34" y="8" width="52" height="104" rx="12"/><circle cx="52" cy="30" r="10"/><circle cx="72" cy="28" r="4"/><path d="M44 118V64c0-6 4-10 9-10s9 4 9 10v-8c0-5 4-8 8-8s8 3 8 8v62"/></svg></div>
            <video id="camVideo" playsinline muted hidden></video><span class="src" id="scanSrc">${esc(L("camOff"))}</span><div class="scanprog"><div id="scanProg"></div></div></div>
          <p class="small" id="camStatus" aria-live="polite">${esc(L("fingerHelp", { s: secs }))}</p>
          ${live ? `<button class="btn primary block" data-act="scanFinger">${esc(L("startFinger"))}</button>`
            : `<label class="btn primary block" for="camFile" tabindex="0">${esc(L("recordFinger"))}</label><input type="file" id="camFile" accept="video/*" capture="environment" class="vh" aria-label="${esc(L("recordFinger"))}"><p class="tiny">${esc(L("fingerClipHelp", { s: secs }))}</p>`}
          <div class="readings" id="readings"></div>`;
      } else if (m === "oximeter") {
        const sc = f.scan && f.scan.src === "oximeter" ? f.scan : {};
        body = `<div class="card"><p class="small">${esc(L("oxiHelp"))}</p><div class="two">
            <div class="field"><label for="oxP">${esc(L("oxiPulse"))}</label><input type="number" id="oxP" inputmode="numeric" min="30" max="220" value="${isNum(sc.pulse) ? sc.pulse : ""}"></div>
            <div class="field"><label for="oxS">${esc(L("oxiSpo2"))}</label><input type="number" id="oxS" inputmode="numeric" min="70" max="100" value="${isNum(sc.spo2) ? sc.spo2 : ""}"></div></div>
            <div class="err" id="oxErr"></div><button class="btn primary block" data-act="useOximeter">${esc(L("oxiUse"))}</button></div>
          <div class="readings" id="readings"></div>`;
      } else if (!t.consent) {
        body = `<div class="card"><h3>${esc(L("consentTitle"))}</h3><p>${esc(f.lang === "ar" ? s.consentTextAr : s.consentText)}</p><p class="tiny">${esc(L("consentNote"))}</p></div>
          <button class="btn primary block" data-act="flowConsent" data-v="given">${esc(L("consentAgree"))}</button>
          <button class="btn block" data-act="flowConsent" data-v="declined">${esc(L("consentDecline"))}</button>`;
      } else if (declined) {
        body = `<div class="banner info"><span>${esc(L("declinedFace"))}</span></div>`;
      } else {
        body = `<p class="tiny">${esc(L("faceExperimental"))}</p>
          <div class="scanbox" id="scanbox"><svg id="scanGuide" viewBox="0 0 120 150" aria-hidden="true"><ellipse cx="60" cy="72" rx="40" ry="54"/><path d="M8 20V8h12M100 8h12v12M112 130v12h-12M20 142H8v-12"/></svg>
            <video id="camVideo" playsinline muted hidden></video><canvas id="camOverlay" hidden></canvas><span class="src" id="scanSrc">${esc(L("camOff"))}</span><div class="scanline"></div><div class="scanprog"><div id="scanProg"></div></div></div>
          <p class="small" id="camStatus" aria-live="polite">${esc(L("scanHelp", { s: secs }))}</p>
          <div class="row">${live ? `<button class="btn primary block" data-act="scanLive">${esc(L("startScan"))}</button>` : ""}<label class="btn${live ? "" : " primary"} block" for="camFile" tabindex="0">${esc(L("recordClip"))}</label></div>
          <input type="file" id="camFile" accept="video/*" capture="user" class="vh" aria-label="${esc(L("recordClip"))}">
          ${!live ? `<p class="tiny">${esc(L(API.kind === "claude" ? "clipHelpDemo" : "clipHelpHttp", { s: secs }))}</p>` : ""}
          <div class="readings" id="readings"></div>
          ${API.kind === "claude" ? `<details><summary>${esc(L("useSim"))}</summary><div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
            <div class="seg" role="radiogroup" aria-label="Demo profile">${["rested", "tired", "heat"].map((v, i) => `<input type="radio" name="profile" id="pf-${v}" value="${v}" ${i === 0 ? "checked" : ""}><label for="pf-${v}">${esc(L("profiles")[v])}</label>`).join("")}</div>
            <button class="btn block" data-act="scanSim">${esc(L("simGo"))}</button></div></details>` : ""}
          <p class="tiny">${esc(L("videoNote"))}</p>`;
      }
      app.innerHTML = flowShell(`<h2>${esc(L("pulseTitle"))}</h2>${tabs}${body}
        <details id="noScanBox"${f.scan && f.scan.src === "none" ? " open" : ""}><summary>${esc(L("noScan"))}</summary><div style="display:flex;flex-direction:column;gap:10px;margin-top:10px">
          <div class="field"><label for="nsReason">${esc(L("noScanReason"))}</label><select id="nsReason">${C.NO_SCAN_REASONS.map((r) => `<option value="${esc(r)}" ${f.scan && f.scan.reason === r ? "selected" : ""}>${esc(L("reasons")[r])}</option>`).join("")}</select></div>
          <button class="btn block" data-act="noScan">${esc(L("noScanGo"))}</button></div></details>
        <button class="btn primary block" data-act="toStep" data-v="2" id="scanNext" ${f.scan && f.scan.src !== "none" ? "" : "disabled"}>${esc(L("nextReaction"))}</button>`);
      renderReadings();
      const cf = $("#camFile");
      if (cf) cf.addEventListener("change", (e) => { const file = e.target.files[0]; e.target.value = ""; if (!file) return; if (f.method === "finger") runFinger("file", file); else runScan("file", file); });
    } else if (f.step === 2) {
      f.rx = { rts: [], falseStarts: 0, phase: "idle", t0: 0, timer: null };
      app.innerHTML = flowShell(`<h2>${esc(L("reactionTitle"))}</h2><p class="muted small">${esc(L("reactionHelp"))}</p>
        <div class="row between"><div class="dots" id="rxDots">${"<span></span>".repeat(5)}</div><span class="small num" id="rxLast"></span></div>
        <button class="pad" id="pad">${esc(L("tapBegin"))}</button><div class="card" id="rxSum" hidden></div>
        <button class="btn primary block" data-act="toStep" data-v="3" id="rxNext" disabled>${esc(L("nextQuestions"))}</button>`);
      const pad = $("#pad");
      pad.addEventListener("pointerdown", (e) => { e.preventDefault(); padTap(); });
      pad.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter") { e.preventDefault(); padTap(); } });
    } else if (f.step === 3) {
      const a = f.answers || {};
      const URINE = ["#f7f3c4", "#f3ea9a", "#ecdc6c", "#e3c94a", "#d9b233", "#c99a25", "#b07d1c", "#8a5f14"];
      app.innerHTML = flowShell(`<h2>${esc(L("qTitle"))}</h2>
        <div class="field"><span class="l">${esc(L("urine"))}</span><div class="swatches" role="radiogroup" aria-label="${esc(L("urineAria"))}" dir="ltr">${URINE.map((c, i) => `<input type="radio" name="urine" id="ur${i + 1}" value="${i + 1}" ${(a.urine || 2) === i + 1 ? "checked" : ""}><label for="ur${i + 1}" style="background:${c};${i > 5 ? "color:#fff" : ""}">${i + 1}</label>`).join("")}</div><span class="tiny">${esc(L("urineHelp"))}</span></div>
        <div class="two"><div class="field"><label for="fluids">${esc(L("water"))}</label><select id="fluids">${L("waterOpts").map((l, i) => `<option value="${i}" ${(a.fluids === undefined ? 2 : a.fluids) === i ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
          <div class="field"><label for="sleep" id="sleepL">${esc(L("sleep", { h: a.sleep || 7 }))}</label><input type="range" id="sleep" min="0" max="12" step="0.5" value="${a.sleep || 7}"></div></div>
        <div class="field"><span class="l">${esc(L("stress"))} <span class="tiny">${esc(L("stressHelp"))}</span></span><div class="scale5" role="radiogroup" aria-label="${esc(L("stress"))}" dir="ltr">${[1, 2, 3, 4, 5].map((i) => `<input type="radio" name="stress" id="st${i}" value="${i}" ${(a.stress || 2) === i ? "checked" : ""}><label for="st${i}">${i}</label>`).join("")}</div></div>
        <div class="field"><span class="l">${esc(L("symptoms"))}</span><div class="checks">${["thirst", "headache", "dizzy", "cramp"].map((k) => `<label><input type="checkbox" id="sy-${k}" ${a[k] ? "checked" : ""}>${esc(L("sym")[k])}</label>`).join("")}</div></div>
        <div class="card"><div class="row between"><h3>${esc(L("conditions"))}</h3><span id="hiPill"></span></div><div class="two">
          <div class="field"><label for="temp">${esc(L("temp"))}</label><input type="number" id="temp" value="${a.temp || s.siteTemp}" min="10" max="60" step="0.5"></div>
          <div class="field"><label for="rh">${esc(L("rh"))}</label><input type="number" id="rh" value="${a.rh || s.siteRH}" min="1" max="100"></div>
          <div class="field"><label for="work">${esc(L("work"))}</label><select id="work">${L("workOpts").map((l, i) => `<option value="${i}" ${(a.work === undefined ? 1 : a.work) === i ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div>
          <div class="field"><label for="ppe">${esc(L("ppe"))}</label><select id="ppe">${L("ppeOpts").map((l, i) => `<option value="${i}" ${(a.ppe === undefined ? 1 : a.ppe) === i ? "selected" : ""}>${esc(l)}</option>`).join("")}</select></div></div>
          <p class="small" id="hiVal"></p></div>
        <div class="err" id="qErr"></div>
        <button class="btn primary block" data-act="toResult">${esc(L("seeResult"))}</button>`);
      const upd = () => { const tt = +$("#temp").value, r = +$("#rh").value; if (tt >= 10 && tt <= 60 && r >= 1 && r <= 100) { const hi = C.heatIndexC(tt, r), b = C.heatBand(hi, s.heatPlans); $("#hiVal").textContent = L("heatIndex", { v: Math.round(hi) }); $("#hiPill").innerHTML = pill(b.key, f.lang === "ar" ? Math.round(hi) + "°" : b.label); } };
      ["temp", "rh"].forEach((id) => $("#" + id).addEventListener("input", upd)); upd();
      $("#sleep").addEventListener("input", () => { $("#sleepL").textContent = L("sleep", { h: $("#sleep").value }); });
    } else if (f.step === 4) {
      renderResult();
    }
  }

  function renderReadings() {
    const el = $("#readings"); if (!el) return;
    const sc = S.flow.scan, t = techById(S.flow.techId), base = C.baselineFor(t, settings()), word = L(t && isNum(t.basePulse) ? "baseline" : "reference");
    if (!sc) { el.innerHTML = ""; return; }
    const cell = (label, v, unit, note) => `<div class="reading ${isNum(v) ? "" : "wait"}"><span class="tiny">${esc(label)}</span><b class="num">${isNum(v) ? v : "–"} <span class="small muted" style="font-family:var(--body);font-weight:400">${isNum(v) ? unit : ""}</span></b><span class="tiny">${esc(note)}</span></div>`;
    if (sc.src === "none") { el.innerHTML = `<div class="reading" style="grid-column:1/-1"><span class="tiny">${esc(L("signal"))}</span><b style="font-size:16px">${esc(L("notScanned"))}</b><span class="tiny">${esc(L("reasons")[sc.reason] || "")}</span></div>`; return; }
    if (sc.src === "oximeter") { el.innerHTML = cell(L("pulse"), sc.pulse, "bpm", `${word} ${base.pulse}`) + cell(L("oxygen"), sc.spo2, "%", isNum(sc.spo2) ? (sc.spo2 >= 95 ? L("oxNormal") : L("oxLow")) : L("notMeasured")); return; }
    if (sc.src === "finger") { el.innerHTML = cell(L("pulse"), sc.pulse, "bpm", `${word} ${base.pulse}`) + `<div class="reading"><span class="tiny">${esc(L("signal"))}</span><b style="font-size:16px">${esc(sc.quality)}</b><span class="tiny">${esc(L("fingerMeasured"))}</span></div>`; return; }
    const cam = sc.src === "camera";
    const R = [["pulse", L("pulse"), "bpm", `${word} ${base.pulse}`], ["resp", L("breathing"), "/min", `${word} ${base.resp}`], ["perclos", L("eyes"), "%", L("approx")], ["blink", L("blink"), "/min", L("approx")]];
    el.innerHTML = R.map(([k, l, u, note]) => cell(l, sc[k], u, isNum(sc[k]) ? note : (k === "pulse" ? L("notMeasured") : L("needsLonger")))).join("")
      + `<div class="reading" style="grid-column:1/-1"><span class="tiny">${esc(L("signal"))}</span><b style="font-size:16px">${esc(sc.quality)}${cam ? "" : esc(L("notAMeasure"))}</b><span class="tiny">${esc(cam ? L("noHrv") : L("simValues"))}</span></div>`;
  }

  async function runFinger(mode, file) {
    const f = S.flow, video = $("#camVideo"), status = (x) => { const el = $("#camStatus"); if (el) el.textContent = x; };
    f.scan = null; renderReadings(); $("#scanNext").disabled = true;
    $("#scanGuide").style.display = "none"; video.hidden = false; $("#scanbox").classList.add("scanning");
    $("#scanSrc").textContent = L(mode === "live" ? "live" : "clip");
    f.cam = true;
    const onProg = (frac, on, left, hint) => {
      const p = $("#scanProg"); if (p) p.style.width = frac * 100 + "%";
      status(hint === "nofinger" ? L("placeFinger") : hint === "longer" ? L("holdLonger", { n: left }) : L("fingerOn", { n: left }));
    };
    const judge = (samples) => C.analyseFinger(samples).pulse !== null;
    let res;
    try {
      res = mode === "live"
        ? await SRCamera.startFinger(video, settings().scanSeconds, onProg, { maxSecs: settings().scanSeconds + 10, judge, covered: C.fingerCovered, onTorch: (on) => { f.torch = on; if (!on) toast(L("noTorch"), 6000); } })
        : await SRCamera.startFingerFile(file, video, onProg, { covered: C.fingerCovered });
    } catch (e) { status(e.code === "nofinger" ? L("noFinger") : e.message); SRCamera.stop(video); f.cam = false; resetScanBox(); return; }
    SRCamera.stop(video); f.cam = false; resetScanBox();
    if (!res || S.flow !== f || f.step !== 1 || f.method !== "finger") return;
    const r = C.analyseFinger(res.samples);
    const detail = `${isNum(r.fps) ? Math.round(r.fps) : 0} fps · ${res.samples.length} samples · signal ${r.snr ? r.snr.toFixed(1) : "0"}${res.torch === false ? " · no torch" : ""}`;
    if (r.pulse === null) { status(L("scanBad", { why: (L("why") || {})[r.why] || r.why }) + " (" + detail + ")"); return; }
    f.scan = { src: "finger", pulse: r.pulse, resp: null, hrv: null, perclos: null, blink: null, quality: r.quality };
    $("#scanSrc").textContent = L("scanDone");
    status(L("fingerDone", { q: r.quality.toLowerCase() }));
    renderReadings(); $("#scanNext").disabled = false;
  }

  async function runScan(mode, file) {
    const f = S.flow, video = $("#camVideo"), canvas = $("#camOverlay"), status = (t) => { const el = $("#camStatus"); if (el) el.textContent = t; };
    f.scan = null; renderReadings(); $("#scanNext").disabled = true;
    status(L("loadingModel"));
    try { await loadScripts(["face-api.js", "models.js"]); } catch (e) { status(L("modelFailed")); return; }
    $("#scanGuide").style.display = "none"; video.hidden = false; canvas.hidden = false; $("#scanbox").classList.add("scanning");
    $("#scanSrc").textContent = L(mode === "live" ? "live" : "clip");
    f.cam = true;
    const onProg = (frac, face, left, hint) => {
      const p = $("#scanProg"); if (p) p.style.width = frac * 100 + "%";
      status(hint === "longer" ? L("holdLonger", { n: left }) : hint === "dark" ? L("tooDark") : face && hint === "far" ? L("moveCloser", { n: left }) : face ? L("faceFound", { n: left }) : L("lookFace"));
    };
    let res;
    try {
      // A weak reading at the set length keeps the scan going for up to 10 more seconds.
      const judge = (samples) => C.analyse(samples).pulse !== null;
      res = mode === "live" ? await SRCamera.startLive(video, canvas, settings().scanSeconds, onProg, { maxSecs: settings().scanSeconds + 10, judge })
        : await SRCamera.startFile(file, video, canvas, onProg);
    } catch (e) { status(e.code === "noface" ? L("noFace") : e.message); SRCamera.stop(video); f.cam = false; resetScanBox(); const ns = $("#noScanBox"); if (ns && e.code === "noface") ns.open = true; return; }
    SRCamera.stop(video); f.cam = false; resetScanBox();
    if (!res || S.flow !== f || f.step !== 1) return;
    const r = C.analyse(res.samples), eye = C.eyeMetrics(res.ears);
    const detail = `${isNum(r.fps) ? Math.round(r.fps) : 0} fps · ${res.samples.length} samples · signal ${r.snr ? r.snr.toFixed(1) : "0"}`;
    if (r.pulse === null) { status(L("scanBad", { why: (L("why") || {})[r.why] || r.why }) + " (" + detail + ")"); const ns = $("#noScanBox"); if (ns) ns.open = true; return; }
    f.scan = { src: "camera", pulse: r.pulse, resp: r.resp, hrv: null, perclos: eye.perclos, blink: eye.blink, quality: r.quality };
    $("#scanSrc").textContent = L("scanDone");
    status(L("scanComplete", { fps: Math.round(r.fps), q: r.quality.toLowerCase() }));
    renderReadings(); $("#scanNext").disabled = false;
  }
  function resetScanBox() {
    const v = $("#camVideo"), c = $("#camOverlay"); if (!v) return;
    v.hidden = true; if (c) c.hidden = true; $("#scanGuide").style.display = ""; $("#scanbox").classList.remove("scanning"); $("#scanProg").style.width = "0";
  }

  function padTap() {
    const x = S.flow.rx, pad = $("#pad");
    const arm = () => { x.phase = "wait"; pad.className = "pad"; pad.textContent = L("wait"); x.timer = setTimeout(() => { x.phase = "go"; pad.className = "pad go"; pad.textContent = L("tap"); x.t0 = performance.now(); }, 1500 + Math.random() * 2500); };
    const early = () => { x.falseStarts++; x.phase = "early"; pad.className = "pad early"; pad.textContent = L("early"); };
    if (x.phase === "idle" || x.phase === "early") { arm(); return; }
    if (x.phase === "wait") { clearTimeout(x.timer); early(); return; }
    if (x.phase === "go") {
      const rt = Math.round(performance.now() - x.t0);
      if (rt < 100) { early(); return; }
      x.rts.push(rt);
      $$("#rxDots span").forEach((s, i) => s.classList.toggle("done", i < x.rts.length));
      $("#rxLast").textContent = rt + " ms";
      if (x.rts.length < 5) { arm(); return; }
      x.phase = "done"; pad.className = "pad"; pad.textContent = L("done"); pad.disabled = true;
      const m = Math.round(x.rts.reduce((a, b) => a + b, 0) / 5), lapses = x.rts.filter((v) => v > 500).length;
      S.flow.pvt = { mean: m, lapses, falseStarts: x.falseStarts };
      const t = techById(S.flow.techId), base = C.baselineFor(t, settings()), d = m - base.rt;
      const sum = $("#rxSum"); sum.hidden = false;
      sum.innerHTML = `<div class="row between"><h3>${esc(L("rxAvg", { m }))}</h3><span class="src">${esc(L("measured"))}</span></div><p class="small muted">${esc(L("rxDetail", { d: d > 0 ? L("slower", { n: d }) : L("faster", { n: -d }), b: base.rt, w: L(isNum((t || {}).baseRT) ? "baseline" : "reference"), l: lapses, f: x.falseStarts }))}</p>`;
      $("#rxNext").disabled = false;
    }
  }

  function readAnswers() {
    const q = (s) => document.querySelector(s);
    return { urine: +q("input[name=urine]:checked").value, fluids: +$("#fluids").value, sleep: +$("#sleep").value, stress: +q("input[name=stress]:checked").value,
      thirst: $("#sy-thirst").checked, headache: $("#sy-headache").checked, dizzy: $("#sy-dizzy").checked, cramp: $("#sy-cramp").checked,
      temp: +$("#temp").value, rh: +$("#rh").value, work: +$("#work").value, ppe: +$("#ppe").value };
  }

  function renderResult() {
    const f = S.flow, s = settings(), t = techById(f.techId), lang = f.lang;
    const c = C.computeCheck({ scan: f.scan, pvt: f.pvt, answers: f.answers }, t, s);
    f.preview = c;
    const red = redacted();
    const weak = C.PERSONAL.filter((k) => isNum(c[k]) && c[k] < s.ready).map((k) => L("areas")[k]);
    const recs = C.recText(c.recKeys, lang);
    const srcNote = c.src === "camera" ? L("camNote") : c.src === "finger" ? L("fingerNote", { p: c.pulse })
      : c.src === "oximeter" ? L("oxiNote", { p: c.pulse }) + (isNum(c.spo2) ? " " + L("oxiNoteSpo2", { o: c.spo2 }) : "") : c.src === "none" ? L("noScanNote") : L("simNote");
    const sugg = C.suggestedAction(c.status, c, f.answers);
    app.innerHTML = flowShell(`<div class="card"><div class="row" style="gap:16px">${red ? "" : ring(c.total, COL[c.status], 112, c.total)}<div style="display:flex;flex-direction:column;gap:8px"><p class="label">${esc(t.name)}</p>${pill(c.status, L("status")[c.status])}<p class="small muted">${esc(L("resultLine")[c.status])}</p></div></div></div>
      ${red ? `<div class="card"><h3>${esc(L("attention"))}</h3><p>${esc(weak.join(lang === "ar" ? "، " : ", ") || L("none"))}</p></div>` : `<div class="card">${areaMeters(c, lang)}<p class="tiny">${esc(srcNote)}</p></div>`}
      <div class="card"><h3>${esc(L("whatNow"))}</h3><ul class="recs small">${recs.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div>
      <div class="row"><button class="btn block" data-act="openChat">${esc(L("chat"))}</button><button class="btn block" data-act="openBreath">${esc(L("breath"))}</button></div>
      <p class="tiny">${esc(L("disclaimer"))}</p>
      <div class="card supbox" dir="ltr" lang="en"><p class="label">For the supervisor</p><h3>Action to log</h3><select id="resAct" aria-label="Action">${C.ACTIONS.map((a) => `<option ${a === sugg ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>
        <input type="text" id="resNote" maxlength="200" placeholder="Note (optional)" aria-label="Note">
        ${c.src !== "none" ? `<label class="toggle" for="resBase"><span>Save as this technician's resting baseline<span class="tiny" style="display:block">Only after a calm, rested check${c.src === "sim" ? "; with a simulated scan only the reaction time is saved" : ""}.</span></span><input type="checkbox" id="resBase"></label>` : ""}
        <div class="err" id="saveErr"></div>
        <button class="btn primary block" data-act="saveCheck" id="saveBtn">Save check</button></div>`);
  }

  async function saveCheck(btn) {
    const f = S.flow, s = settings(), act = $("#resAct").value, note = $("#resNote").value;
    const status = f.preview.status, now = Date.now(), sh = C.shiftOf(now, s);
    const payload = { clientId: f.clientId, clientTime: now, techId: f.techId, scan: f.scan, pvt: f.pvt, answers: f.answers, recheckOf: f.recheckOf,
      action: status !== "good" || act !== "No action needed" ? { action: act, note } : null, saveBaseline: !!($("#resBase") && $("#resBase").checked) };
    const provisional = Object.assign({ id: "pending-" + f.clientId, clientId: f.clientId, techId: f.techId, time: now, day: sh.day, shift: sh.shift, recheckOf: f.recheckOf, by: S.user.name, pending: true }, f.preview);
    busy(btn, true, "Saving…");
    let r;
    try { r = await API.saveCheck(payload, provisional); }
    catch (e) {
      busy(btn, false);
      if (e.status === 401) { await showLogin("Your session ended. Sign in again; the check was not saved."); return; }
      $("#saveErr").textContent = e.message; return;
    }
    const techId = f.techId;
    S.flow = null;
    if (r.queued) toast("No connection. The check is saved on this phone and will upload automatically.", 6000);
    else toast(f.recheckOf ? "Recheck saved." : "Check saved.");
    await reload();
    S.screen = "main"; S.tab = "team"; renderMain();
    if (status === "crit" && s.alertOnCheckIn) {
      await alertBox("Check in result", `${(techById(techId) || {}).name || "This technician"} has a Check in result. Hold them from starting work until you have spoken with them, and follow the logged action.`);
    }
    openTech(techId, "team");
  }

  /* ------------------------------------------------- chat and breathing */
  function openChat() {
    const f = S.flow, c = f.preview, a = f.answers;
    const k = a.dizzy ? "dizzy" : isNum(c.alert) && c.alert < 60 ? "alert" : isNum(c.hyd) && c.hyd < 60 ? "hyd" : a.stress >= 4 ? "stress" : "fine";
    app.innerHTML = `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="backToResult">${esc(L("back"))}</button><div style="flex:1"><b>${esc(L("chatTitle"))}</b><div class="tiny">${esc(L("chatSub"))}</div></div></div>
      <div class="view" dir="${L("dir")}" lang="${f.lang}"><div class="chat" id="chatLog" aria-live="polite"></div><div class="chipset" id="chatChips">${L("chips").map((t) => `<button data-act="chatChip">${esc(t)}</button>`).join("")}</div></div>
      <form class="composer" id="chatForm" dir="${L("dir")}"><input type="text" id="chatIn" placeholder="${esc(L("typeMsg"))}" autocomplete="off" aria-label="${esc(L("typeMsg"))}"><button class="btn primary" type="submit">${esc(L("send"))}</button></form></div>`;
    addMsg("ai", L("chatFirst")[k]);
    $("#chatForm").addEventListener("submit", (e) => { e.preventDefault(); const v = $("#chatIn").value; $("#chatIn").value = ""; chatSend(v); });
  }
  function addMsg(who, text) { const el = document.createElement("div"); el.className = "msg " + who; el.textContent = text; $("#chatLog").appendChild(el); el.scrollIntoView({ block: "end" }); return el; }
  function chatSend(text) {
    if (!text.trim()) return;
    addMsg("me", text); const chips = $("#chatChips"); if (chips) chips.innerHTML = "";
    addMsg("ai", L("chatReply")[TX.chatKey(text)]);
  }
  function openBreath() {
    app.innerHTML = `<div class="screen"><div class="subbar"><button class="iconbtn" data-act="backToResult">${esc(L("back"))}</button><b style="flex:1">${esc(L("breathTitle"))}</b></div>
      <div class="view" style="align-items:center;text-align:center" dir="${L("dir")}" lang="${S.flow.lang}"><div class="breath" id="breath"><div></div></div><h2 id="bCue">${esc(L("breathReady"))}</h2><p class="muted small" id="bCount">${esc(L("breathHelp"))}</p><button class="btn primary" id="bStart">${esc(L("start"))}</button></div></div>`;
    $("#bStart").onclick = () => {
      $("#bStart").hidden = true; let n = 0;
      const cycle = () => {
        if (!$("#breath")) return;
        if (n >= 6) { $("#breath").className = "breath"; $("#bCue").textContent = L("done"); $("#bCount").textContent = L("breathDone"); $("#bStart").hidden = false; return; }
        n++; $("#breath").className = "breath in"; $("#bCue").textContent = L("breatheIn"); $("#bCount").textContent = L("round", { n });
        setTimeout(() => { if (!$("#breath")) return; $("#breath").className = "breath out"; $("#bCue").textContent = L("breatheOut"); setTimeout(cycle, 6000); }, 4000);
      };
      cycle();
    };
  }

  /* ------------------------------------------------------------ actions */
  const ACT = {
    tab: (el) => { S.tab = el.dataset.tab; if (S.screen !== "main") renderMain(); else renderTab(); },
    shiftView: (el) => { S.shiftView = el.dataset.v; renderTab(); },
    ovShift: (el) => { S.ovShift = el.dataset.v; renderTab(); },
    peopleMode: (el) => { S.peopleMode = el.dataset.v; renderTab(); if (S.peopleMode === "users") { if (S.users) bindAddUser(); else loadUsers(); } },
    openUser: (el) => openUser(el.dataset.id),
    openTech: (el) => openTech(el.dataset.id),
    back: backToMain,
    help: openHelp,
    helpBack: () => { const h = S.helpFrom || {}; if (h.screen === "detail") renderDetailScreen(); else { S.screen = "main"; if (h.tab) S.tab = h.tab; renderMain(); } },
    startCheck: (el) => startCheck(el.dataset.id, el.dataset.recheck),
    lang: () => {
      const f = S.flow; f.lang = f.lang === "ar" ? "en" : "ar"; S.lang = f.lang; store.set("shiftready.lang", f.lang);
      if (f.step === 3) { try { f.answers = readAnswers(); } catch (e) { /* keep earlier answers */ } }
      if (f.step === 1 && f.cam) return;            // don't interrupt a scan
      if (f.step === 2 && f.pvt) { renderStep(); return; }
      renderStep();
    },
    flowConsent: async (el) => {
      const f = S.flow, t = techById(f.techId), v = el.dataset.v;
      busy(el, true);
      try { const x = await API.setConsent(t.id, v); Object.assign(t, x.tech); }
      catch (e) {
        busy(el, false);
        if (e.status === 401) { await showLogin("Your session ended. Sign in again."); return; }
        if (await confirmBox("Consent not recorded", e.message + " Use the finger scan or a pulse oximeter instead?", "Use the finger scan")) { f.method = "finger"; f.step = 1; renderStep(); }
        return;
      }
      if (v === "declined") f.method = "finger";
      f.step = 1; renderStep();
    },
    consent: async () => { const t = techById(S.detailId); if (await askConsent(t, "en")) { await reload(); renderDetail(); } },
    cancelFlow: async () => {
      if (await confirmBox("Cancel this check?", "Nothing will be saved.", "Discard check")) {
        if (S.flow && S.flow.rx) clearTimeout(S.flow.rx.timer);
        SRCamera.stop($("#camVideo")); S.flow = null; S.screen = "main"; renderMain();
      }
    },
    scanLive: () => runScan("live"),
    scanFinger: () => runFinger("live"),
    method: (el) => {
      const f = S.flow; if (f.cam) { SRCamera.stop($("#camVideo")); f.cam = false; }
      if (f.method !== el.dataset.v) { f.method = el.dataset.v; if (f.scan && f.scan.src !== "none") f.scan = null; }
      renderStep();
    },
    useOximeter: () => {
      const p = $("#oxP").value.trim(), o = $("#oxS").value.trim(), pulse = +p, spo2 = o === "" ? null : +o;
      if (!(Number.isFinite(pulse) && pulse >= 30 && pulse <= 220)) { $("#oxErr").textContent = L("oxiBadPulse"); return; }
      if (spo2 !== null && !(Number.isFinite(spo2) && spo2 >= 70 && spo2 <= 100)) { $("#oxErr").textContent = L("oxiBadSpo2"); return; }
      S.flow.scan = { src: "oximeter", pulse: Math.round(pulse), spo2: spo2 === null ? null : Math.round(spo2), resp: null, hrv: null, perclos: null, blink: null, quality: "Pulse oximeter" };
      $("#oxErr").textContent = ""; renderReadings(); $("#scanNext").disabled = false;
    },
    scanSim: () => { const p = document.querySelector("input[name=profile]:checked").value; S.flow.scan = C.simulated(p); renderReadings(); $("#camStatus").textContent = L("simulated"); $("#scanNext").disabled = false; },
    noScan: () => {
      if (S.flow.cam) { SRCamera.stop($("#camVideo")); S.flow.cam = false; resetScanBox(); }
      S.flow.scan = { src: "none", reason: $("#nsReason").value }; S.flow.step = 2; renderStep();   // straight on to the reaction test
    },
    toStep: (el) => { S.flow.step = +el.dataset.v; renderStep(); },
    toResult: () => {
      const a = readAnswers();
      const err = C.checkInputError({ scan: S.flow.scan, pvt: S.flow.pvt, answers: a });
      if (err) { $("#qErr").textContent = err; return; }
      S.flow.answers = a; S.flow.step = 4; renderStep();
    },
    saveCheck: (el) => saveCheck(el),
    openChat: openChat, openBreath: openBreath,
    backToResult: () => { S.flow.step = 4; renderStep(); },
    chatChip: (el) => chatSend(el.textContent),
    logDays: (el) => { S.logDays = +el.dataset.v; renderTab(); },
    anDays: (el) => { S.anDays = +el.dataset.v; renderTab(); },
    refreshWeather: (el) => guard(async () => {
      busy(el, true, "Updating…");
      try { const r = await API.refreshWeather(); await reload(); toast(r.weather && r.weather.error ? "Weather update failed: " + r.weather.error : "Weather updated."); renderTab(); }
      finally { busy(el, false); }
    }),
    saveConditions: () => guard(async () => {
      const t = +$("#hT").value, r = +$("#hR").value;
      await API.saveHeat({ siteTemp: t, siteRH: r }); await reload(); toast("New checks will start with these conditions."); renderTab();
    }),
    saveOutlook: () => guard(async () => {
      const h = settings().hourly.map((r) => r.slice());
      $$("#hourly input").forEach((i) => { h[+i.dataset.h][+i.dataset.c] = +i.value; });
      await API.saveHeat({ hourly: h }); await reload(); toast("Forecast saved."); renderTab();
    }),
    copyReport: () => copyText(S.A.reportText(S.overviewDay, settings()), "Copy the report"),
    report: (el) => openReport(el.dataset.kind, +el.dataset.n, el.dataset.kind === "tech" ? S.detailId : null),
    reportBack: () => { const R = S.report; S.report = null; if (R && R.from === "detail") { S.screen = "detail"; renderDetail(); } else { S.screen = "main"; S.tab = (R && R.fromTab) || S.tab; renderMain(); } },
    printReport: printReport,
    copyPeriod: () => copyText(periodText(), "Copy the summary"),
    exportCsv: (el) => guard(async () => { const r = await API.exportCsv(el.dataset.v); if (r && r.text) await copyText(r.text, "Copy the CSV"); }),
    purge: async () => {
      if (!(await confirmBox("Delete old records?", `Checks and actions older than ${settings().retentionDays} days will be deleted. This cannot be undone.`, "Delete"))) return;
      await guard(async () => { const r = await API.purge(); toast(`${r.removed} records deleted.`); await reload(); renderTab(); });
    },
    exampleData: async () => {
      if (!(await confirmBox("Load example data?", "Adds 12 example technicians and 14 days of generated history. For training only.", "Load example data"))) return;
      await guard(async () => { await API.exampleData(); await reload(); toast("Example data loaded."); renderTab(); });
    },
    importCancel: () => { S.importRows = null; $("#importPreview").innerHTML = ""; },
    importGo: (el) => guard(async () => {
      busy(el, true, "Importing…");
      const r = await API.importTechs(S.importRows);
      S.importRows = null; await reload(); renderTab();
      await alertBox("Import finished", `${r.added} technician${r.added === 1 ? "" : "s"} added.${r.skipped.length ? ` ${r.skipped.length} skipped: ${r.skipped.slice(0, 5).map((x) => `row ${x.row} (${x.error})`).join("; ")}${r.skipped.length > 5 ? "…" : ""}` : ""}`);
    }),
    loadAudit: loadAudit,
    testAlert: (el) => guard(async () => {
      busy(el, true, "Sending…");
      try { const r = await API.testAlert(); await alertBox("Test alert", r.results.map((x) => `${x.channel === "email" ? "E-mail" : "Webhook"}: ${x.ok ? "sent" : "failed, " + x.error}`).join(". ") + "."); }
      finally { busy(el, false); }
    }),
    backupNow: (el) => guard(async () => { busy(el, true, "Backing up…"); try { const r = await API.backupNow(); toast("Backup made: " + r.name); loadBackups(); loadAudit(); } finally { busy(el, false); } }),
    endAll: async () => {
      if (!(await confirmBox("Sign out all other devices?", "Everyone else will have to sign in again, including supervisors in the middle of a shift. Checks waiting on their phones upload after they sign back in.", "Sign everyone out"))) return;
      await guard(async () => { const r = await API.endAllSessions(); toast(`${r.ended} session${r.ended === 1 ? "" : "s"} ended.`); loadAudit(); });
    },
    endOthers: () => guard(async () => { const r = await API.endOtherSessions(); toast(r.ended ? `Signed out on ${r.ended} other device${r.ended === 1 ? "" : "s"}.` : "You were not signed in anywhere else."); }),
    resetDemo: async () => {
      if (!(await confirmBox("Reset the demo?", "Deletes every technician, check, action and setting in this shared demo, for everyone who uses it.", "Delete everything"))) return;
      await guard(async () => { await API.resetDemo(); await reload(); toast("Demo reset. Load example data under People."); S.tab = "people"; renderMain(); });
    },
    toggleActive: async () => {
      const t = techById(S.detailId);
      if (t.active && !(await confirmBox(`Deactivate ${t.name}?`, "They leave the roster and the figures. Their history is kept and they can be reactivated.", "Deactivate"))) return;
      await guard(async () => { await API.patchTech(t.id, { active: !t.active }); await reload(); renderDetail(); });
    },
    clearBaseline: () => guard(async () => { await API.patchTech(S.detailId, { clearBaseline: true }); await reload(); toast("Baseline cleared."); renderDetail(); }),
    theme: (el) => { applyTheme(el.dataset.v); renderTab(); },
    install: async () => { if (S.installEvt) { S.installEvt.prompt(); await S.installEvt.userChoice.catch(() => {}); S.installEvt = null; renderTab(); } },
    clearFailed: () => { if (API.clearFailed) API.clearFailed(); renderTab(); },
    signOut: signOut,
  };
  function renderDetailScreen() { S.screen = "detail"; renderDetail(); }
  document.addEventListener("click", (e) => {
    const el = e.target.closest("[data-act]");
    if (!el || el.disabled || el.closest("#modal")) return;
    const fn = ACT[el.dataset.act];
    if (fn) { e.preventDefault(); fn(el); }
  });
  document.addEventListener("keydown", (e) => {
    const el = e.target;
    if ((e.key === "Enter" || e.key === " ") && el.matches && el.matches("label.btn[for]")) { e.preventDefault(); const t = document.getElementById(el.getAttribute("for")); if (t) t.click(); }
  });

  window.SRApp = { boot, state: S };
  if (API.ready) API.ready.then(boot); else boot();
})();
