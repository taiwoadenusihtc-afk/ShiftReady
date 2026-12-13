"use strict";
/* Automatic weather for the heat tab and the check: current temperature and humidity at the site, and the
   next 13 hours, from Open-Meteo (open-meteo.com, data under CC BY 4.0). Free for non-commercial use; with
   WEATHER_API_KEY the commercial customer API is used. Runs on the server, so phones need no extra access. */
const core = require("../public/core.js");

function forecastUrl(lat, lon, tz, apiKey) {
  const host = apiKey ? "https://customer-api.open-meteo.com" : "https://api.open-meteo.com";
  const q = new URLSearchParams({ latitude: String(lat), longitude: String(lon), timezone: tz, forecast_days: "2",
    current: "temperature_2m,relative_humidity_2m", hourly: "temperature_2m,relative_humidity_2m" });
  if (apiKey) q.set("apikey", apiKey);
  return `${host}/v1/forecast?${q}`;
}

/** Turn an Open-Meteo answer into { siteTemp, siteRH, hourly: [[hour, temp, rh] x 13] } from the current hour on. */
function parseForecast(j, nowMs, tz) {
  const c = j && j.current, h = j && j.hourly;
  if (!c || !h || !Array.isArray(h.time) || !Array.isArray(h.temperature_2m) || !Array.isArray(h.relative_humidity_2m)) throw new Error("unexpected weather answer");
  const t = Number(c.temperature_2m), rh = Number(c.relative_humidity_2m);
  if (!Number.isFinite(t) || !Number.isFinite(rh)) throw new Error("no current weather in the answer");
  // the current local hour, as Open-Meteo writes its times ("2026-12-11T21:00")
  const p = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" }).formatToParts(new Date(nowMs));
  const g = (k) => p.find((x) => x.type === k).value;
  const key = `${g("year")}-${g("month")}-${g("day")}T${g("hour")}:00`;
  let i = h.time.indexOf(key); if (i < 0) i = 0;
  const hourly = [];
  for (let k = i; k < h.time.length && hourly.length < 13; k++) {
    const ht = Number(h.temperature_2m[k]), hr = Number(h.relative_humidity_2m[k]);
    if (!Number.isFinite(ht) || !Number.isFinite(hr)) continue;
    hourly.push([parseInt(h.time[k].slice(11, 13), 10), clampT(ht), clampRH(hr)]);
  }
  if (hourly.length < 6) throw new Error("too few forecast hours");
  return { siteTemp: clampT(t), siteRH: clampRH(rh), hourly };
}
const clampT = (v) => Math.round(Math.max(10, Math.min(60, v)) * 2) / 2;      // the heat tab takes 10 to 60 C in half degrees
const clampRH = (v) => Math.round(Math.max(1, Math.min(100, v)));

/** The 30-minute weather job. fetchFn is injectable for tests. */
function createWeather(store, { apiKey = "", fetchFn = (u, o) => fetch(u, o), log = () => {}, now = () => Date.now() } = {}) {
  let busy = null;
  async function status() {
    const raw = await store.meta("weather");
    let w = {}; try { w = raw ? JSON.parse(raw) : {}; } catch (e) { w = {}; }
    const s = await store.settings();
    return { auto: !!s.weatherAuto, updated: w.updated || null, error: w.error || "", source: "Open-Meteo", lat: s.siteLat, lon: s.siteLon };
  }
  /** Fetch and save now. Resolves to the new status; never throws. */
  function refresh(force) {
    if (busy) return busy;
    busy = (async () => {
      const s = await store.settings();
      if (!s.weatherAuto && !force) return status();
      const prev = await status();
      try {
        const ac = new AbortController(), timer = setTimeout(() => ac.abort(), 15000);
        let r;
        try { r = await fetchFn(forecastUrl(s.siteLat, s.siteLon, s.timezone, apiKey), { signal: ac.signal, headers: { Accept: "application/json" } }); }
        finally { clearTimeout(timer); }
        if (!r.ok) throw new Error("weather service answered " + r.status);
        const w = parseForecast(await r.json(), now(), s.timezone);
        const cur = await store.settings();                       // read again: settings may have changed meanwhile
        const next = Object.assign({}, cur, w);
        if (core.heatError(next)) throw new Error(core.heatError(next));
        await store.saveSettings(next);
        await store.setMeta("weather", JSON.stringify({ updated: now(), error: "" }));
        if (prev.error || !prev.updated) await store.audit("system", "Weather updated", `${w.siteTemp} C, ${w.siteRH}% from Open-Meteo`);
      } catch (e) {
        const msg = e.name === "AbortError" ? "the weather service did not answer" : String(e.message || e).slice(0, 150);
        await store.setMeta("weather", JSON.stringify({ updated: prev.updated, error: msg }));
        if (!prev.error) { await store.audit("system", "Weather update failed", msg); log("weather update failed: " + msg); }
      }
      return status();
    })().finally(() => { busy = null; });
    return busy;
  }
  return { refresh, status };
}

module.exports = { createWeather, parseForecast, forecastUrl };
