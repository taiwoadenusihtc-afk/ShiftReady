"use strict";
/* Alerts: e-mail (SMTP) and an optional webhook (Microsoft Teams workflow, Slack or similar).
   Both are set up by IT with environment variables; compliance chooses the e-mail recipients in Settings.
   Messages carry no scores or health readings: only who, when, the status and the action logged. */

function createAlerts(env, log) {
  const email = Boolean(env.SMTP_HOST && env.SMTP_FROM);
  const webhookUrl = env.ALERT_WEBHOOK_URL || "";
  let transport = null;
  if (email) {
    const nodemailer = require("nodemailer");              // loaded only when e-mail is set up
    const port = parseInt(env.SMTP_PORT || "587", 10);
    transport = nodemailer.createTransport({
      host: env.SMTP_HOST, port,
      secure: env.SMTP_SECURE ? env.SMTP_SECURE === "true" : port === 465,
      auth: env.SMTP_USER ? { user: env.SMTP_USER, pass: env.SMTP_PASS || "" } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000,
      tls: env.SMTP_TLS_REJECT_UNAUTHORIZED === "false" ? { rejectUnauthorized: false } : undefined,
    });
  }

  /** Send one alert. Resolves to a list of {channel, ok, error}; never throws. */
  async function send({ subject, text, to }) {
    const results = [];
    if (email && to && to.length) {
      try {
        await transport.sendMail({ from: env.SMTP_FROM, to: to.join(", "), subject, text });
        results.push({ channel: "email", ok: true });
      } catch (e) { results.push({ channel: "email", ok: false, error: String(e.message || e).slice(0, 200) }); }
    }
    if (webhookUrl) {
      try {
        const ac = new AbortController(), t = setTimeout(() => ac.abort(), 15000);
        const r = await fetch(webhookUrl, { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ title: subject, text: subject + "\n\n" + text }), signal: ac.signal });
        clearTimeout(t);
        results.push(r.ok ? { channel: "webhook", ok: true } : { channel: "webhook", ok: false, error: "HTTP " + r.status });
      } catch (e) { results.push({ channel: "webhook", ok: false, error: String(e.message || e).slice(0, 200) }); }
    }
    results.filter((r) => !r.ok).forEach((r) => log && log(`alert by ${r.channel} failed: ${r.error}`));
    return results;
  }
  return { configured: { email, webhook: Boolean(webhookUrl) }, send, publicUrl: env.PUBLIC_URL || "" };
}

/** Text of a Check in alert. Deliberately minimal: no scores or readings. */
function checkInMessage({ tech, check, action, settings, by, publicUrl, fmtTime, shiftName }) {
  const subject = `ShiftReady: Check in result for ${tech.name}`;
  const lines = [
    `${tech.name}${tech.badge ? " (" + tech.badge + ")" : ""} had a Check in result at ${fmtTime(check.time, settings.timezone)}, ${shiftName}.`,
    `Recorded by ${by} at ${settings.site}, ${settings.team}.`,
    action ? `Action logged: ${action.action}${action.note ? " (" + action.note + ")" : ""}.` : "No action has been logged yet.",
    "",
    "The technician should not start work until a supervisor has spoken with them.",
    publicUrl ? `Open ShiftReady: ${publicUrl}` : "",
    "",
    "This alert holds no scores or health readings. ShiftReady is a screening aid, not a medical assessment.",
  ];
  return { subject, text: lines.filter((l, i) => l || i < lines.length - 1).join("\n") };
}

module.exports = { createAlerts, checkInMessage };
