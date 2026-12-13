/* ShiftReady data adapter for the ShiftReady server (HTTP API), with an offline queue for checks. */
window.SRApi = (function () {
  "use strict";
  const QKEY = "shiftready.queue.v1";
  let onChange = () => {};

  class ApiError extends Error {
    constructor(msg, status, offline) { super(msg); this.status = status; this.offline = !!offline; }
  }

  async function call(method, url, body) {
    let r;
    try {
      r = await fetch(url, { method, credentials: "same-origin", cache: "no-store",
        headers: Object.assign({ "X-ShiftReady": "1" }, body !== undefined ? { "Content-Type": "application/json" } : {}),
        body: body === undefined ? undefined : JSON.stringify(body) });
    } catch (e) {
      throw new ApiError("No connection to the ShiftReady server.", 0, true);
    }
    let data = null;
    try { data = await r.json(); } catch (e) { data = null; }
    if (!r.ok) throw new ApiError((data && data.error) || `The server answered ${r.status}.`, r.status, r.status >= 502);
    return data;
  }

  function queue() { try { return JSON.parse(localStorage.getItem(QKEY) || "[]"); } catch (e) { return []; } }
  function setQueue(q) { try { localStorage.setItem(QKEY, JSON.stringify(q)); } catch (e) { /* storage full or blocked */ } onChange(); }

  let flushing = false;
  async function flush() {
    if (flushing) return { sent: 0 };
    flushing = true;
    let sent = 0;
    try {
      let q = queue();
      while (q.length) {
        const item = q[0];
        try {
          await call("POST", "/api/checks", item.payload);
          sent++;
        } catch (e) {
          if (e.offline) break;
          if (e.status === 401) break;                    // sign in again, then retry
          item.error = e.message;                          // the server refused it: keep it visible, stop retrying
          q = queue(); q.shift(); setQueue(q);
          const failed = JSON.parse(localStorage.getItem(QKEY + ".failed") || "[]");
          failed.push(item); localStorage.setItem(QKEY + ".failed", JSON.stringify(failed.slice(-20)));
          continue;
        }
        q = queue(); q.shift(); setQueue(q);
      }
    } finally { flushing = false; }
    return { sent };
  }
  window.addEventListener("online", () => flush().then((r) => { if (r.sent) onChange(true); }));
  setInterval(() => { if (queue().length) flush().then((r) => { if (r.sent) onChange(true); }); }, 30000);

  return {
    kind: "server",
    caps: { liveCamera: true, download: true, print: true, ai: false, install: true, users: true, alerts: true, backups: true, sessions: true },
    ApiError,
    onQueueChange(fn) { onChange = fn; },
    session: () => call("GET", "/api/session"),
    login: (login, pin) => call("POST", "/api/login", { login, pin }),
    logout: () => call("POST", "/api/logout", {}),
    changePin: (b) => call("POST", "/api/pin", b),
    endOtherSessions: () => call("POST", "/api/sessions/end-others", {}),
    endAllSessions: () => call("POST", "/api/sessions/end-all", {}),
    users: () => call("GET", "/api/users"),
    addUser: (u) => call("POST", "/api/users", u),
    patchUser: (id, patch) => call("PATCH", "/api/users/" + encodeURIComponent(id), patch),
    resetUserPin: (id, pin) => call("POST", "/api/users/" + encodeURIComponent(id) + "/pin", { pin }),
    setConsent: (techId, status) => call("POST", "/api/technicians/" + encodeURIComponent(techId) + "/consent", { status }),
    importTechs: (rows) => call("POST", "/api/technicians/import", { rows }),
    testAlert: () => call("POST", "/api/alerts/test", {}),
    backups: () => call("GET", "/api/backups"),
    backupNow: () => call("POST", "/api/backups", {}),
    refreshWeather: () => call("POST", "/api/weather/refresh", {}),
    load: (days) => call("GET", "/api/data?days=" + days),
    saveSettings: (s) => call("PUT", "/api/settings", s),
    saveHeat: (h) => call("PUT", "/api/heat", h),
    addTech: (name, badge, shift) => call("POST", "/api/technicians", { name, badge, shift }),
    patchTech: (id, patch) => call("PATCH", "/api/technicians/" + encodeURIComponent(id), patch),
    async saveCheck(payload, provisional) {
      try {
        return await call("POST", "/api/checks", payload);
      } catch (e) {
        if (!e.offline) throw e;
        const q = queue(); q.push({ payload, provisional, at: Date.now() }); setQueue(q);
        return { queued: true, check: provisional };
      }
    },
    addAction: (checkId, action, note) => call("POST", "/api/actions", { checkId, action, note }),
    audit: (limit) => call("GET", "/api/audit?limit=" + limit),
    exportCsv(type) { const a = document.createElement("a"); a.href = "/api/export/" + type + ".csv"; a.rel = "noopener"; document.body.appendChild(a); a.click(); a.remove(); return Promise.resolve({ downloaded: true }); },
    exampleData: () => call("POST", "/api/example-data", {}),
    purge: () => call("POST", "/api/purge", {}),
    pending: () => queue().map((i) => Object.assign({}, i.provisional, { pending: true })),
    failed: () => { try { return JSON.parse(localStorage.getItem(QKEY + ".failed") || "[]"); } catch (e) { return []; } },
    clearFailed: () => localStorage.removeItem(QKEY + ".failed"),
    flush,
  };
})();
