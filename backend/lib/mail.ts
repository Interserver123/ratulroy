// Transactional email through Resend (https://resend.com). Optional: without
// RESEND_API_KEY and MAIL_FROM the admin falls back to the setup-key reset.
import type { Env } from "./types";

export const mailConfigured = (env: Env) => Boolean(env.RESEND_API_KEY && env.MAIL_FROM);

export async function sendMail(env: Env, msg: { to: string; subject: string; text: string; html: string }): Promise<boolean> {
  if (!mailConfigured(env)) return false;
  const res = await fetch(`${env.MAIL_API_BASE ?? "https://api.resend.com"}/emails`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ from: env.MAIL_FROM, to: [msg.to], subject: msg.subject, text: msg.text, html: msg.html }),
  }).catch((e) => {
    console.error("mail: network error", e);
    return null;
  });
  if (!res?.ok) console.error("mail: send failed", res?.status, await res?.text().catch(() => ""));
  return Boolean(res?.ok);
}
