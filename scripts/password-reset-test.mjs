#!/usr/bin/env node
// End-to-end test of "Forgot password?" against `npm run messenger:dev` + `npm run messenger:mock`
// (the mock stands in for Resend and records each email).
//   BASE=http://127.0.0.1:8788 node scripts/password-reset-test.mjs
// Uses the local test admin (see docs/BACKEND.md section 7) and restores its password at the end.
// Limits are real: run it at most about once per 15 minutes (per-IP) and 3 times per hour (per-account links).
const BASE = process.env.BASE ?? "http://127.0.0.1:8788";
const MOCK = process.env.MOCK ?? "http://127.0.0.1:8795";
const EMAIL = process.env.ADMIN_EMAIL ?? "test@ratulroy.com";
const PASSWORD = process.env.ADMIN_PASSWORD ?? "local-test-password-123";
const SETUP_KEY = process.env.SETUP_KEY ?? "my-secret-setup-key";
const NEW_PW = "brand-new-password-456";
let passed = 0;
const fails = [];

async function call(path, { method = "GET", body, cookie } = {}) {
  const headers = { Origin: BASE };
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get("set-cookie");
  return { status: res.status, data: await res.json().catch(() => ({})), cookie: set ? set.split(";")[0] : null };
}
function check(name, cond, info = "") {
  if (cond) passed++;
  else fails.push(`${name} ${info}`);
  console.log(`${cond ? "✓" : "✗"} ${name}${cond ? "" : ` ${info}`}`);
}
const emails = async () => (await (await fetch(MOCK + "/__calls")).json()).filter((c) => c.path === "/emails");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

await fetch(MOCK + "/__reset");
let r = await call("/api/admin/forgot");
check("options: email link and setup key available", r.data.email === true && r.data.recovery === true, JSON.stringify(r.data));

const before = await call("/api/admin/login", { method: "POST", body: { email: EMAIL, password: PASSWORD } });
check("signed in before reset", before.status === 200 && before.cookie, JSON.stringify(before.data));

r = await call("/api/admin/forgot", { method: "POST", body: { email: "nobody@example.com" } });
await sleep(300);
check("unknown email: same 200 answer, no email sent", r.status === 200 && (await emails()).length === 0);
r = await call("/api/admin/forgot", { method: "POST", body: { email: "not-an-email" } });
check("invalid email rejected (422)", r.status === 422);

r = await call("/api/admin/forgot", { method: "POST", body: { email: EMAIL.toUpperCase() } });
await sleep(500);
const sent = (await emails()).at(-1);
const token = sent?.body?.text?.match(/#reset=([0-9a-f]{64})/)?.[1];
check("reset email sent to the account", r.status === 200 && sent?.body?.to?.[0] === EMAIL, JSON.stringify(sent?.body?.to));
check("email contains a one-time /admin#reset= link", Boolean(token) && sent.body.html.includes(`/admin#reset=${token}`));
check("email uses MAIL_FROM and the API key", sent?.body?.from === "Lead desk <admin@example.com>" && sent?.auth === "Bearer re-test-key");

r = await call("/api/admin/reset", { method: "POST", body: { token, password: "short" } });
check("short password rejected (422)", r.status === 422);
r = await call("/api/admin/reset", { method: "POST", body: { token: "f".repeat(64), password: NEW_PW } });
check("unknown token rejected (410)", r.status === 410);
r = await call("/api/admin/reset", { method: "POST", body: { token, password: NEW_PW } });
check("valid token sets the password and signs in", r.status === 200 && r.cookie?.startsWith("__Host-rr_session=") && r.data.user?.email === EMAIL, JSON.stringify(r.data));
const after = r.cookie;
r = await call("/api/admin/me", { cookie: after });
check("new session works", r.status === 200);
r = await call("/api/admin/me", { cookie: before.cookie });
check("older sessions are signed out", r.status === 401);
r = await call("/api/admin/reset", { method: "POST", body: { token, password: "another-password-789" } });
check("link works only once (410)", r.status === 410);
r = await call("/api/admin/login", { method: "POST", body: { email: EMAIL, password: NEW_PW } });
check("can sign in with the new password", r.status === 200);

r = await call("/api/admin/reset", { method: "POST", body: { email: EMAIL, key: "wrong-key", password: PASSWORD } });
check("wrong setup key rejected (401)", r.status === 401);
r = await call("/api/admin/reset", { method: "POST", body: { email: EMAIL, key: SETUP_KEY, password: PASSWORD } });
check("setup key resets the password (and restores the test login)", r.status === 200 && r.cookie, JSON.stringify(r.data));
r = await call("/api/admin/login", { method: "POST", body: { email: EMAIL, password: PASSWORD } });
check("original password works again", r.status === 200);
r = await call("/api/admin/stats", {});
check("recovery endpoints don't open the rest of the admin API (401)", r.status === 401);

let last;
for (let i = 0; i < 6; i++) last = await call("/api/admin/forgot", { method: "POST", body: { email: "nobody@example.com" } });
check("reset requests are rate limited per IP (429)", last.status === 429);

console.log(`\n${passed} passed, ${fails.length} failed`);
if (fails.length) process.exit(1);
