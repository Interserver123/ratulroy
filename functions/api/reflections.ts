// POST /api/reflections: save (or update) a questionnaire entry from /moner-kotha.
// DELETE /api/reflections: the visitor withdraws their own entry, using the key only their browser has.
import type { Ctx } from "../../backend/lib/types";
import { fail, json, nowIso, readJson, str } from "../../backend/lib/http";
import { ipHashOf } from "../../backend/lib/lead-store";

const validId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{32}$/.test(v);
const MAX_ANSWER = 5000;
const NEW_PER_HOUR = 10;

export const onRequestPost = async (ctx: Ctx) => {
  const body = await readJson(ctx.request, 600_000);
  if (!body || !validId(body.id)) return fail(400, "Invalid request");
  if (body.consent !== true) return fail(422, "Consent is required");
  if (!Array.isArray(body.answers) || !body.answers.length || body.answers.length > 100) return fail(422, "No answers");

  const answers: { n: number; q: string; c: string[]; a: string }[] = [];
  for (const x of body.answers as Record<string, unknown>[]) {
    const n = Number(x?.n);
    const q = str(x?.q, 600);
    if (!Number.isInteger(n) || n < 1 || n > 100 || !q) return fail(422, "Invalid answer");
    if (typeof x.a === "string" && x.a.length > MAX_ANSWER) return fail(422, "Answer too long");
    const c = (Array.isArray(x.c) ? x.c : []).slice(0, 12).map((v) => str(v, 80)).filter((v): v is string => !!v);
    const a = str(x.a, MAX_ANSWER) ?? "";
    if (a || c.length) answers.push({ n, q, c, a });
  }
  if (!answers.length) return fail(422, "No answers");

  const now = nowIso();
  const ipHash = await ipHashOf(ctx);
  const db = ctx.env.DB;
  const existing = await db.prepare("SELECT id FROM reflections WHERE id = ?").bind(body.id).first();
  if (!existing) {
    const since = new Date(Date.now() - 3600_000).toISOString();
    const recent = await db.prepare("SELECT COUNT(*) AS n FROM reflections WHERE ip_hash = ? AND created_at > ?").bind(ipHash, since).first<{ n: number }>();
    if ((recent?.n ?? 0) >= NEW_PER_HOUR) return fail(429, "Too many submissions. Please try again later.");
  }
  await db
    .prepare(
      `INSERT INTO reflections (id, created_at, updated_at, name, answers, ip_hash) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (id) DO UPDATE SET updated_at = excluded.updated_at, name = excluded.name, answers = excluded.answers`,
    )
    .bind(body.id, now, now, str(body.name, 80), JSON.stringify(answers), ipHash)
    .run();
  return json({ ok: true, count: answers.length }, existing ? 200 : 201);
};

export const onRequestDelete = async (ctx: Ctx) => {
  const body = await readJson(ctx.request, 1000);
  if (!body || !validId(body.id)) return fail(400, "Invalid request");
  await ctx.env.DB.prepare("DELETE FROM reflections WHERE id = ?").bind(body.id).run();
  return json({ ok: true });
};
