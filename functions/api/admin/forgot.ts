// GET  /api/admin/forgot -> { email: bool, recovery: bool }  which reset options are available
// POST /api/admin/forgot { email } -> always { ok: true } (never reveals whether the account exists)
// Emails a one-time link (valid 30 minutes) to /admin#reset=<token>.
import type { Ctx } from "../../../backend/lib/types";
import { fail, json, nowIso, readJson, str, uuid } from "../../../backend/lib/http";
import { randomToken, sha256 } from "../../../backend/lib/crypto";
import { mailConfigured, sendMail } from "../../../backend/lib/mail";
import { WINDOW_MIN, ipHashOf, logAttempt, recentAttempts } from "../../../backend/lib/recovery";

const TTL_MIN = 30;
const MAX_PER_IP = 5; // requests per IP per 15 minutes
const MAX_PER_USER = 3; // live links per account per hour

export const onRequestGet = async ({ env }: Ctx) => json({ ok: true, email: mailConfigured(env), recovery: Boolean(env.SETUP_KEY) });

export const onRequestPost = async ({ request, env, waitUntil }: Ctx) => {
  if (!mailConfigured(env)) return fail(503, "Email isn't set up yet. Use your setup key to reset the password instead.");
  const body = await readJson<{ email?: string }>(request, 1024);
  const email = str(body?.email, 254)?.toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(email)) return fail(422, "Enter a valid email address");

  const ipHash = await ipHashOf(request, env);
  if ((await recentAttempts(env, ipHash, { tag: "forgot" })) >= MAX_PER_IP) return fail(429, `Too many requests. Try again in ${WINDOW_MIN} minutes.`);
  await logAttempt(env, ipHash, "forgot", true);

  const user = await env.DB.prepare("SELECT id, name, email FROM admin_users WHERE email = ?").bind(email).first<{ id: string; name: string; email: string }>();
  if (user) {
    const hourAgo = new Date(Date.now() - 3600_000).toISOString();
    const live = await env.DB.prepare("SELECT COUNT(*) AS n FROM password_resets WHERE user_id = ? AND created_at > ?").bind(user.id, hourAgo).first<{ n: number }>();
    if ((live?.n ?? 0) < MAX_PER_USER) {
      const token = randomToken();
      await env.DB.prepare("INSERT INTO password_resets (id, user_id, token_hash, created_at, expires_at, ip_hash) VALUES (?, ?, ?, ?, ?, ?)")
        .bind(uuid(), user.id, await sha256(token), nowIso(), new Date(Date.now() + TTL_MIN * 60_000).toISOString(), ipHash)
        .run();
      const link = `${(env.SITE_URL ?? new URL(request.url).origin).replace(/\/$/, "")}/admin#reset=${token}`;
      const first = (user.name || "there").split(" ")[0];
      // Sent in the background so the response time doesn't reveal whether the account exists.
      waitUntil(
        sendMail(env, {
          to: user.email,
          subject: "Reset your Lead desk password",
          text: `Hi ${first},\n\nSomeone (hopefully you) asked to reset the password for the ratulroy.com Lead desk.\n\nSet a new password: ${link}\n\nThe link works once and expires in ${TTL_MIN} minutes. If you didn't ask for this, ignore this email; your password stays the same.`,
          html: `<p>Hi ${first.replace(/[<>&"]/g, "")},</p><p>Someone (hopefully you) asked to reset the password for the ratulroy.com Lead desk.</p><p><a href="${link}" style="display:inline-block;padding:12px 20px;background:#0f1a1c;color:#fff;border-radius:999px;text-decoration:none;font-weight:600">Set a new password</a></p><p style="color:#5b6b6e;font-size:14px">The link works once and expires in ${TTL_MIN} minutes. If you didn't ask for this, ignore this email; your password stays the same.</p>`,
        }),
      );
    }
  }
  await env.DB.prepare("DELETE FROM password_resets WHERE expires_at < ?").bind(new Date(Date.now() - 86400_000).toISOString()).run();
  return json({ ok: true });
};
