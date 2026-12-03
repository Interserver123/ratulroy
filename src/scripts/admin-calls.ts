// Calls tab of the lead desk: strategy-call bookings made on /book-strategy-call.
type Api = <T = any>(path: string, opts?: RequestInit) => Promise<T>;
type Helpers = { api: Api; toast: (m: string) => void; esc: (v: unknown) => string; when: (iso: unknown) => string; openLead: (id: string) => Promise<void> };
type Booking = {
  id: string;
  lead_id: string;
  package_name: string;
  price: string;
  minutes: number | null;
  start_at: string;
  end_at: string;
  timezone: string | null;
  platform_label: string | null;
  status: "requested" | "confirmed" | "cancelled";
  created_at: string;
  name: string | null;
  email: string;
  phone: string | null;
  business: string | null;
  website: string | null;
  message: string | null;
};

const $ = <T extends HTMLElement = HTMLElement>(s: string) => document.querySelector<T>(s)!;
const STATUS: Record<Booking["status"], string> = { requested: "Requested", confirmed: "Confirmed", cancelled: "Cancelled" };
const BD = "Asia/Dhaka";

const fmt = (iso: string, tz: string, opts: Intl.DateTimeFormatOptions) => {
  try {
    return new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...opts }).format(new Date(iso));
  } catch {
    return "";
  }
};
const day = (iso: string) => fmt(iso, BD, { weekday: "short", day: "numeric", month: "short" });
const time = (iso: string, tz = BD) => fmt(iso, tz, { hour: "numeric", minute: "2-digit", hour12: true });
const gcalStamp = (iso: string) => iso.replace(/[-:]/g, "").replace(/\.\d+/, "");

export function mountCalls({ api, toast, esc, when, openLead }: Helpers) {
  let view = "upcoming";
  let q = "";
  let rows: Booking[] = [];

  const waLink = (p: string | null) => {
    const d = (p ?? "").replace(/[^\d]/g, "");
    return d.length >= 8 ? `https://wa.me/${d}` : null;
  };

  function startsChip(b: Booking) {
    if (b.status === "cancelled") return `<span class="au-due au-due--done">Cancelled</span>`;
    const h = (Date.parse(b.start_at) - Date.now()) / 3600_000;
    if (Date.parse(b.end_at) < Date.now()) return `<span class="au-due au-due--done">Done ${esc(when(b.end_at))}</span>`;
    if (h <= 0) return `<span class="au-due au-due--late">Happening now</span>`;
    if (h < 24) return `<span class="au-due au-due--soon">In ${h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : `${Math.floor(h)} h`}</span>`;
    return `<span class="au-due">In ${Math.floor(h / 24)} d</span>`;
  }

  function emailLink(b: Booking) {
    const first = (b.name ?? "").split(" ")[0];
    const subject = `Your ${b.package_name} with Ratul Roy is confirmed`;
    const body = [
      `Hi${first ? " " + first : ""},`,
      "",
      `Thanks for booking a ${b.package_name}. You're confirmed for ${day(b.start_at)}, ${time(b.start_at)} Bangladesh time${b.timezone ? ` (${time(b.start_at, b.timezone)} your time)` : ""} on ${b.platform_label ?? "a video call"}.`,
      "",
      "I'll send the call link shortly before we start.",
      "",
      "Ratul Roy",
      "Local SEO Expert in Bangladesh",
    ].join("\n");
    return `mailto:${encodeURIComponent(b.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  }

  function gcalLink(b: Booking) {
    const p = new URLSearchParams({
      action: "TEMPLATE",
      text: `${b.package_name}: ${b.name ?? b.email}`,
      dates: `${gcalStamp(b.start_at)}/${gcalStamp(b.end_at)}`,
      details: [`${b.email}${b.phone ? ` · ${b.phone}` : ""}`, `On: ${b.platform_label ?? ""}`, b.message ?? ""].join("\n"),
      add: b.email,
    });
    return `https://calendar.google.com/calendar/render?${p}`;
  }

  function render() {
    const list = $("[data-calls-list]");
    if (!rows.length) {
      list.innerHTML = `<li class="ov-empty">${view === "upcoming" ? "No upcoming calls." : "Nothing here."}</li>`;
      return;
    }
    list.innerHTML = rows
      .map((b) => {
        const wa = waLink(b.phone);
        const visitor = b.timezone && b.timezone !== BD ? ` · ${esc(time(b.start_at, b.timezone))} their time (${esc(b.timezone)})` : "";
        return `<li class="au-item au-item--${b.status === "cancelled" ? "sent" : b.status}" data-id="${esc(b.id)}" data-lead="${esc(b.lead_id)}">
          <div class="au-main">
            <span class="au-ico cl-date" aria-hidden="true"><b>${esc(fmt(b.start_at, BD, { day: "numeric" }))}</b><small>${esc(fmt(b.start_at, BD, { month: "short" }))}</small></span>
            <div class="au-who">
              <b class="au-site">${esc(b.name || b.email)}${b.business ? ` · ${esc(b.business)}` : ""}</b>
              <small>${esc(day(b.start_at))}, ${esc(time(b.start_at))}–${esc(time(b.end_at))} BD time${visitor}</small>
              <small class="au-meta">${esc(b.package_name)}${b.price ? ` (${esc(b.price)})` : ""} · ${esc(b.platform_label ?? "")} · ${esc(b.email)}${b.phone ? ` · ${esc(b.phone)}` : ""}</small>
            </div>
            ${startsChip(b)}
          </div>
          <div class="au-ctrl">
            <div class="au-seg cl-seg" role="group" aria-label="Booking status">
              ${(["requested", "confirmed", "cancelled"] as const).map((s) => `<button type="button" data-status="${s}" aria-pressed="${b.status === s}">${STATUS[s]}</button>`).join("")}
            </div>
            <div class="au-acts">
              <a class="adm-btn adm-btn--pill" href="${emailLink(b)}">Email</a>
              ${wa ? `<a class="adm-btn adm-btn--pill" href="${esc(wa)}" target="_blank" rel="noopener">WhatsApp</a>` : ""}
              <a class="adm-btn adm-btn--pill" href="${esc(gcalLink(b))}" target="_blank" rel="noopener">Add to Calendar</a>
              <button class="adm-link" type="button" data-open>Details</button>
            </div>
          </div>
        </li>`;
      })
      .join("");
  }

  function setBadge(requested: number, today: number) {
    const el = $("[data-badge-calls]");
    el.textContent = requested ? String(requested) : today ? String(today) : "";
    el.classList.toggle("is-calm", !requested);
  }

  async function load() {
    const r = await api(`/api/admin/bookings?view=${view}${q ? `&q=${encodeURIComponent(q)}` : ""}`);
    rows = r.bookings;
    const c = r.counts;
    $("[data-cl-requested]").textContent = String(c.requested);
    $("[data-cl-confirmed]").textContent = String(c.confirmed);
    $("[data-cl-today]").textContent = String(c.today);
    $("[data-cl-past]").textContent = String(c.past);
    $("[data-cl-requested]").closest(".au-kpi")!.classList.toggle("is-bad", c.requested > 0);
    setBadge(c.requested, c.today);
    render();
  }

  async function patch(id: string, status: string) {
    if (status === "cancelled" && !confirm("Cancel this call? The time slot becomes free again on the booking page.")) return;
    try {
      await api(`/api/admin/bookings/${id}`, { method: "PATCH", body: JSON.stringify({ status }) });
      toast(`Marked ${STATUS[status as Booking["status"]].toLowerCase()}`);
      await load();
    } catch (x) {
      toast((x as Error).message);
    }
  }

  $("[data-calls-list]").addEventListener("click", (e) => {
    const t = e.target as HTMLElement;
    const item = t.closest<HTMLElement>("[data-id]");
    if (!item) return;
    const st = t.closest<HTMLElement>("[data-status]");
    if (st && st.getAttribute("aria-pressed") !== "true") return void patch(item.dataset.id!, st.dataset.status!);
    if (t.closest("[data-open]")) void openLead(item.dataset.lead!);
  });
  $("[data-cl-filter]").addEventListener("click", (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>("[data-f]");
    if (!b) return;
    view = b.dataset.f!;
    document.querySelectorAll("[data-cl-filter] [data-f]").forEach((x) => x.setAttribute("aria-selected", String(x === b)));
    load().catch((x) => toast((x as Error).message));
  });
  let t = 0;
  $<HTMLInputElement>("[data-cl-q]").addEventListener("input", (e) => {
    clearTimeout(t);
    t = window.setTimeout(() => {
      q = (e.target as HTMLInputElement).value.trim();
      load().catch(() => undefined);
    }, 250);
  });

  return {
    load,
    async badge() {
      try {
        const r = await api("/api/admin/bookings?view=upcoming");
        setBadge(r.counts.requested, r.counts.today);
      } catch {
        /* optional */
      }
    },
  };
}
