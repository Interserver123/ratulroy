// GET / DELETE /api/admin/reflections: private questionnaire entries. Owner account only.
import type { Ctx } from "../../../../backend/lib/types";
import { fail, json, readJson } from "../../../../backend/lib/http";

export const onRequestGet = async ({ env, data }: Ctx) => {
  if (data.user!.role !== "owner") return fail(403, "Owner only");
  const { results } = await env.DB.prepare("SELECT id, created_at, updated_at, name, answers FROM reflections ORDER BY updated_at DESC LIMIT 50").all<{ answers: string }>();
  return json({ ok: true, entries: results.map((r) => ({ ...r, answers: JSON.parse(r.answers) })) });
};

export const onRequestDelete = async ({ request, env, data }: Ctx) => {
  if (data.user!.role !== "owner") return fail(403, "Owner only");
  const body = await readJson(request, 1000);
  if (!body || typeof body.id !== "string") return fail(400, "Invalid request");
  const res = await env.DB.prepare("DELETE FROM reflections WHERE id = ?").bind(body.id).run();
  return res.meta.changes ? json({ ok: true }) : fail(404, "Not found");
};
