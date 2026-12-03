// POST /api/admin/reset
//   { token, password }          from the emailed link
//   { email, key, password }     with the SETUP_KEY secret, when email isn't set up
// Sets the new password, signs out every other session, and signs this browser in.
import type { Ctx } from "../../../backend/lib/types";
import { fail, json, nowIso, readJson, str } from "../../../backend/lib/http";
import { hashPassword, safeEqual, sha256 } from "../../../backend/lib/crypto";
import { createSession, sessionCookie } from "../../../backend/lib/auth";
import { WINDOW_MIN, ipHashOf, logAttempt, recentAttempts } from "../../../backend/lib/recovery";

type User = { id: string; email: string; name: string; role: string };

export const onRequestPost = async ({ request, env }: Ctx) => {
  const body = await readJson<Record<string, unknown>>(request, 2048);
  const password = typeof body?.password === "string" ? body.password : "";
  if (password.length < 12 || password.length > 200) return fail(422, "Use a password of 12 to 200 characters");

  const ipHash = await ipHashOf(request, env);
  if ((await recentAttempts(env, ipHash, { failedOnly: true })) >= 5) return fail(429, `Too many attempts. Try again in ${WINDOW_MIN} minutes.`);

  let user: User | null = null;
  let resetId: string | null = null;
  const token = typeof body?.token === "string" ? body.token.trim() : "";

  if (token) {
    const row = /^[0-9a-f]{64}$/.test(token)
      ? await env.DB.prepare(
          `SELECT r.id AS rid, u.id, u.email, u.name, u.role FROM password_resets r JOIN admin_users u ON u.id = r.user_id
           WHERE r.token_hash = ? AND r.used_at IS NULL AND r.expires_at > ?`,
        )
          .bind(await sha256(token), nowIso())
          .first<User & { rid: string }>()
      : null;
    if (!row) {
      await logAttempt(env, ipHash, "reset", false);
      return fail(410, "This reset link has expired or was already used. Ask for a new one.");
    }
    user = row;
    resetId = row.rid;
  } else {
    if (!env.SETUP_KEY) return fail(503, "Add the SETUP_KEY secret in Cloudflare to reset with a key");
    const email = str(body?.email, 254)?.toLowerCase() ?? "";
    const key = typeof body?.key === "string" ? body.key.trim() : "";
    user = email ? await env.DB.prepare("SELECT id, email, name, role FROM admin_users WHERE email = ?").bind(email).first<User>() : null;
    if (!safeEqual(key, env.SETUP_KEY.trim()) || !user) {
      await logAttempt(env, ipHash, "reset-key", false);
      return fail(401, "The email or setup key is not correct");
    }
  }

  const now = nowIso();
  const stmts = [
    env.DB.prepare("UPDATE admin_users SET password_hash = ?, last_login_at = ? WHERE id = ?").bind(await hashPassword(password), now, user.id),
    env.DB.prepare("DELETE FROM admin_sessions WHERE user_id = ?").bind(user.id),
    env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE user_id = ? AND used_at IS NULL").bind(now, user.id),
  ];
  // Claim the link first so two simultaneous requests can't both use it.
  if (resetId) {
    const claim = await env.DB.prepare("UPDATE password_resets SET used_at = ? WHERE id = ? AND used_at IS NULL").bind(now, resetId).run();
    if (!claim.meta.changes) return fail(410, "This reset link was already used. Ask for a new one.");
  }
  await env.DB.batch(stmts);
  await logAttempt(env, ipHash, token ? "reset" : "reset-key", true);
  const session = await createSession(env, user.id, ipHash, request.headers.get("User-Agent") ?? "");
  return json({ ok: true, user: { email: user.email, name: user.name, role: user.role } }, 200, { "Set-Cookie": sessionCookie(session) });
};
