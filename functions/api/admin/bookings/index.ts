// GET /api/admin/bookings?view=upcoming|past|cancelled|all&q= : strategy-call bookings with
// the lead's contact details, newest-relevant first, plus counts for the KPI tiles.
import type { Ctx } from "../../../../backend/lib/types";
import { json } from "../../../../backend/lib/http";
import { AVAILABILITY, getPackage, PLATFORMS } from "../../../../backend/lib/booking";

export const onRequestGet = async ({ env, request }: Ctx) => {
  const u = new URL(request.url);
  const view = u.searchParams.get("view") ?? "upcoming";
  const q = (u.searchParams.get("q") ?? "").trim().slice(0, 100);
  const now = new Date().toISOString();
  const where = ["l.status != 'spam'"];
  const args: unknown[] = [];
  if (view === "upcoming") {
    where.push("b.status != 'cancelled' AND b.end_at > ?");
    args.push(now);
  } else if (view === "past") {
    where.push("b.status != 'cancelled' AND b.end_at <= ?");
    args.push(now);
  } else if (view === "cancelled") where.push("b.status = 'cancelled'");
  if (q) {
    where.push("(l.email LIKE ? OR l.name LIKE ? OR l.business LIKE ? OR l.phone LIKE ?)");
    args.push(...Array(4).fill(`%${q}%`));
  }

  // Today in Bangladesh time, as a UTC range.
  const off = AVAILABILITY.utcOffsetMinutes * 60_000;
  const local = new Date(Date.now() + off);
  const dayStart = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - off;
  const [todayFrom, todayTo] = [new Date(dayStart).toISOString(), new Date(dayStart + 86_400_000).toISOString()];

  const [rows, counts] = await env.DB.batch([
    env.DB.prepare(
      `SELECT b.id, b.lead_id, b.package, b.start_at, b.end_at, b.timezone, b.platform, b.status, b.created_at,
              l.name, l.email, l.phone, l.business, l.website, l.message, l.status AS lead_status
         FROM bookings b JOIN leads l ON l.id = b.lead_id
        WHERE ${where.join(" AND ")}
        ORDER BY b.start_at ${view === "upcoming" ? "ASC" : "DESC"}
        LIMIT 300`,
    ).bind(...args),
    env.DB.prepare(
      `SELECT
         SUM(CASE WHEN b.status = 'requested' AND b.end_at > ?1 THEN 1 ELSE 0 END) AS requested,
         SUM(CASE WHEN b.status = 'confirmed' AND b.end_at > ?1 THEN 1 ELSE 0 END) AS confirmed,
         SUM(CASE WHEN b.status != 'cancelled' AND b.start_at >= ?2 AND b.start_at < ?3 THEN 1 ELSE 0 END) AS today,
         SUM(CASE WHEN b.status != 'cancelled' AND b.end_at <= ?1 THEN 1 ELSE 0 END) AS past
         FROM bookings b JOIN leads l ON l.id = b.lead_id WHERE l.status != 'spam'`,
    ).bind(now, todayFrom, todayTo),
  ]);
  const c = (counts.results[0] ?? {}) as Record<string, number | null>;
  const bookings = (rows.results as Record<string, string | null>[]).map((r) => {
    const pkg = getPackage(r.package);
    return {
      ...r,
      package_name: pkg?.name ?? r.package,
      price: pkg?.price ?? "",
      minutes: pkg?.minutes ?? null,
      platform_label: PLATFORMS.find((p) => p.id === r.platform)?.label ?? r.platform,
    };
  });
  return json({
    ok: true,
    counts: { requested: c.requested ?? 0, confirmed: c.confirmed ?? 0, today: c.today ?? 0, past: c.past ?? 0 },
    bookings,
  });
};
