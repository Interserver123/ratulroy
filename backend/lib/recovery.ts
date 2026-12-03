// Shared rate limiting for sign-in, setup and password recovery (login_attempts table).
import type { Env } from "./types";
import { clientIp, nowIso } from "./http";
import { sha256 } from "./crypto";

export const WINDOW_MIN = 15;

export const ipHashOf = async (request: Request, env: Env) => sha256(`${clientIp(request)}|${env.IP_SALT ?? "set-IP_SALT"}`);

/** Number of rows for this IP in the window; pass a tag to count only that kind of attempt. */
export async function recentAttempts(env: Env, ipHash: string, opts: { failedOnly?: boolean; tag?: string } = {}) {
  const since = new Date(Date.now() - WINDOW_MIN * 60_000).toISOString();
  let sql = "SELECT COUNT(*) AS n FROM login_attempts WHERE ip_hash = ? AND created_at > ?";
  const args: unknown[] = [ipHash, since];
  if (opts.failedOnly) sql += " AND success = 0";
  if (opts.tag) (sql += " AND email = ?"), args.push(opts.tag);
  return (await env.DB.prepare(sql).bind(...args).first<{ n: number }>())?.n ?? 0;
}

export const logAttempt = (env: Env, ipHash: string, tag: string, success: boolean) =>
  env.DB.prepare("INSERT INTO login_attempts (ip_hash, email, created_at, success) VALUES (?, ?, ?, ?)").bind(ipHash, tag, nowIso(), success ? 1 : 0).run();
