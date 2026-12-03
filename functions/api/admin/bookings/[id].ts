// PATCH /api/admin/bookings/:id {status} : confirm or cancel a strategy-call booking.
// Confirming moves a still-new lead to "contacted". Cancelling frees the slot.
import type { Ctx } from "../../../../backend/lib/types";
import { fail, json, nowIso, readJson, uuid } from "../../../../backend/lib/http";

const STATUSES = ["requested", "confirmed", "cancelled"] as const;

export const onRequestPatch = async ({ env, request, params, data }: Ctx<"id">) => {
  if (!/^[0-9a-f-]{36}$/.test(params.id)) return fail(404, "Not found");
  const body = await readJson<{ status?: string }>(request, 1024);
  if (!body || !STATUSES.includes(body.status as never)) return fail(422, "Invalid status");
  const b = await env.DB.prepare("SELECT b.id, b.lead_id, b.status, l.status AS lead_status FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE b.id = ?")
    .bind(params.id)
    .first<{ id: string; lead_id: string; status: string; lead_status: string }>();
  if (!b) return fail(404, "Booking not found");
  if (b.status === body.status) return json({ ok: true, status: b.status });

  const now = nowIso();
  const who = data.user?.email ?? "admin";
  const stmts = [
    env.DB.prepare("UPDATE bookings SET status = ? WHERE id = ?").bind(body.status, b.id),
    env.DB.prepare("INSERT INTO lead_events (id, lead_id, created_at, actor, type, data) VALUES (?, ?, ?, ?, 'update', ?)").bind(uuid(), b.lead_id, now, who, JSON.stringify({ booking: body.status })),
  ];
  if (body.status === "confirmed" && b.lead_status === "new") {
    stmts.push(env.DB.prepare("UPDATE leads SET status = 'contacted', updated_at = ? WHERE id = ?").bind(now, b.lead_id));
    stmts.push(env.DB.prepare("INSERT INTO lead_events (id, lead_id, created_at, actor, type, data) VALUES (?, ?, ?, ?, 'status', ?)").bind(uuid(), b.lead_id, now, who, JSON.stringify({ from: "new", to: "contacted" })));
  }
  await env.DB.batch(stmts);
  return json({ ok: true, status: body.status });
};
