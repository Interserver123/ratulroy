# Leads backend & admin dashboard

A private lead-management backend for ratulroy.com that **cannot affect SEO**: it adds no public pages, no indexable URLs, no extra JavaScript on public pages beyond the existing form script, and no change to how public pages are rendered or cached.

## 1. Architecture

```
Public site (static, unchanged)          Cloudflare Pages Functions (only /api/*)        Cloudflare D1 (SQLite)
──────────────────────────────           ───────────────────────────────────────        ───────────────────────
forms (audit/contact/strategy-call) ──►  POST /api/leads         (public, rate-limited) ─► leads, lead_events
                                         POST /api/admin/login   (sets session cookie) ─► admin_users, admin_sessions, login_attempts
/admin  (static shell, noindex) ───────► GET/PATCH /api/admin/*  (session required)    ─► leads, lead_notes, lead_events
```

- **Rendering:** public pages stay prerendered static HTML. `public/_routes.json` limits Functions to `/api/*`, so every other request is served straight from the CDN exactly as before (no added latency, no Function invocations).
- **Database:** Cloudflare D1, binding `DB`. Schema in `migrations/`, applied with Wrangler.
- **Dashboard:** `/admin` is a static Astro page with its own minimal layout (no public header/footer, no fonts preload, no motion script). All data loads client-side after login, so the HTML contains no lead data.
- **No new runtime dependencies.** Functions use Web Crypto and D1 directly. Wrangler and Workers types are dev-only.

## 2. SEO isolation (how "won't affect SEO" is guaranteed)

| Risk | Control |
|---|---|
| `/admin` gets indexed | `<meta name="robots" content="noindex, nofollow, noarchive">` **and** `X-Robots-Tag: noindex, nofollow, noarchive` header on `/admin` and `/admin/*` (`public/_headers`). Not disallowed in robots.txt on purpose, so crawlers can see the noindex. |
| `/api/*` responses indexed | `X-Robots-Tag: noindex` + `Cache-Control: no-store` on every API response; `Disallow: /api/` in robots.txt (JSON endpoints, nothing to index). |
| Admin appears in sitemap / llms.txt | Both are generated from content collections only; `npm run seo:check` fails the build check if `/admin` appears in either, or if any public page links to it. |
| Public pages get slower | No changes to public page markup or bundles except: forms post to `/api/leads` (same file, `src/scripts/forms.ts`), and ~10 lines in the existing motion script store UTM parameters in `sessionStorage`. |
| Function errors break pages | Functions only run on `/api/*`. If the API is down, forms show an error with the email address; pages are unaffected. |
| Duplicate/thin URLs | `/admin` is one URL. No pagination or query URLs are linked anywhere. |

## 3. Database schema (D1 / SQLite)

### `leads`
| Column | Type | Notes |
|---|---|---|
| id | TEXT PK | UUID v4 |
| created_at, updated_at | TEXT | ISO 8601 UTC |
| form | TEXT | `audit` · `contact` · `strategy-call` |
| status | TEXT | `new` · `contacted` · `qualified` · `proposal` · `won` · `lost` · `spam` (CHECK) |
| priority | TEXT | `low` · `normal` · `high` |
| name, email, phone, business, website, service_area, goal, preferred_time, message | TEXT | from the form; length-limited server-side |
| page_path, referrer | TEXT | where the form was submitted |
| utm_source, utm_medium, utm_campaign, utm_term, utm_content | TEXT | first-touch UTM from the session |
| country, city | TEXT | from Cloudflare `request.cf` (approximate) |
| ip_hash | TEXT | SHA-256(IP + secret salt). Raw IPs are never stored. |
| user_agent | TEXT | truncated |
| value_estimate | INTEGER | deal value in USD cents (admin-entered) |
| next_follow_up | TEXT | date (admin-entered) |
| lost_reason | TEXT | |
| tags | TEXT | JSON array |
| spam_score | INTEGER | 0–100 from honeypot / timing / content checks |

Indexes: `(status, created_at)`, `(email)`, `(created_at)`, `(next_follow_up)`.

### `lead_notes`
`id`, `lead_id` → leads (ON DELETE CASCADE), `created_at`, `author`, `body`.

### `lead_events` (activity timeline / audit log)
`id`, `lead_id` → leads (CASCADE), `created_at`, `actor`, `type` (`created`, `status`, `update`, `note`), `data` (JSON).

### `admin_users`
`id`, `email` (UNIQUE), `name`, `password_hash` (`pbkdf2-sha256$iterations$salt$hash`), `role` (`owner`/`editor`), `created_at`, `last_login_at`.

### `admin_sessions`
`id`, `user_id` → admin_users (CASCADE), `token_hash` (SHA-256 of the cookie token, UNIQUE), `created_at`, `expires_at`, `ip_hash`, `user_agent`.

### `login_attempts`
`id`, `ip_hash`, `email`, `created_at`, `success`. Used for rate limiting (5 failures / 15 min / IP). Failed resets count toward the same limit; reset-link requests are tagged `forgot` (5 / 15 min / IP).

### `password_resets`
`id`, `user_id` → admin_users (CASCADE), `token_hash` (SHA-256 of the emailed token, UNIQUE), `created_at`, `expires_at` (30 min), `used_at`, `ip_hash`. One use per link; at most 3 links per account per hour.

## 4. API

| Method & path | Auth | Purpose |
|---|---|---|
| `POST /api/leads` | public | Validate, honeypot, rate-limit (5 / 10 min / IP), store, optional webhook notify |
| `POST /api/admin/login` | — | Email + password → `__Host-rr_session` cookie (HttpOnly, Secure, SameSite=Strict, 7 days) |
| `GET /api/admin/forgot` | — | Which reset options are configured: `{ email, recovery }` |
| `POST /api/admin/forgot` | — | `{ email }` → emails a 30-minute one-time link to `/admin#reset=<token>`. Always answers 200, so it never reveals whether an account exists |
| `POST /api/admin/reset` | — | `{ token, password }` (from the email) or `{ email, key, password }` (with `SETUP_KEY`). Sets the password, signs out every session for that account, signs this browser in |
| `POST /api/admin/logout` | session | Deletes session |
| `GET /api/admin/me` | session | Current user |
| `GET /api/admin/stats` | session | Totals, by status, by form, by source, last 30 days per day, top pages, follow-ups due |
| `GET /api/admin/leads` | session | Filter `status`, `form`, `q` (name/email/business/website), `sort`, `page` |
| `GET /api/admin/leads/:id` | session | Lead + notes + timeline |
| `PATCH /api/admin/leads/:id` | session | status, priority, value_estimate, next_follow_up, lost_reason, tags |
| `POST /api/admin/leads/:id/notes` | session | Add note |
| `DELETE /api/admin/leads/:id` | owner | Hard delete (privacy requests) |
| `GET /api/admin/export` | session | CSV export (respects filters) |

Security: same-origin `Origin` check on every non-GET request, JSON-only bodies with size limits, constant-time comparisons, PBKDF2 (100k iterations), hashed session tokens, no lead data in HTML.

## 5. Dashboard (`/admin`)

- Login screen.
- KPI row: total leads, new this week, open pipeline, won, conversion rate, follow-ups due.
- 30-day leads chart (inline SVG) and breakdowns by form and source.
- Leads table: search, status/form filters, sortable, paginated, CSV export.
- Lead drawer: all fields, attribution (page, referrer, UTM, country), status pipeline buttons, priority, value, follow-up date, tags, notes, activity timeline, delete.

## 6. Setup (Cloudflare, one time, no command line)

Until these steps are done the site works exactly as before: `/api/leads` answers 503 and every form falls back to opening the visitor's email app, so no enquiry is lost. The database tables are created automatically on first use, and the first account is created in the browser.

1. **Create the database:** dash.cloudflare.com → *Storage & Databases* → *D1 SQL Database* → *Create* → name `ratulroy-leads` → *Create*.
2. **Connect it to the site:** *Workers & Pages* → the `ratulroy` project → *Settings* → *Bindings* → *Add* → *D1 database* → variable name `DB`, database `ratulroy-leads` → *Save*.
3. **Add two secrets:** same *Settings* page → *Variables and Secrets* → *Add* (type *Secret*):
   - `IP_SALT` = any long random text (you never need it again).
   - `SETUP_KEY` = a private word or phrase only you know (needed once, in step 5).
4. **Redeploy:** *Deployments* → latest deployment → *…* → *Retry deployment*. The project must be deploying the branch that contains this code.
5. **Create your login:** open `https://ratulroy.com/admin` → "Create your account" → enter the `SETUP_KEY`, your name, email and a password (12+ characters). This page locks itself permanently once an account exists.
6. Keep the `SETUP_KEY` secret: it is also the fallback way to reset a forgotten password (see below). Optional: Optional: `NOTIFY_WEBHOOK_URL` secret for Slack/Discord/Google Chat pings on new leads. Optional extra lock: Cloudflare Zero Trust → Access on `ratulroy.com/admin*`.

### Forgot password

The sign-in screen has a **Forgot password?** link with two ways back in:

- **Email link (recommended):** create a free account at resend.com, verify `ratulroy.com` under *Domains* (it gives you DNS records to add in Cloudflare DNS), create an API key, then add two secrets in the Pages project: `RESEND_API_KEY` = the key, `MAIL_FROM` = `Ratul Roy <admin@ratulroy.com>`. Redeploy. Optional: `SITE_URL` = `https://ratulroy.com` so links always point at the main domain.
- **Setup key:** works whenever `SETUP_KEY` is set. Enter your login email, the setup key and a new password. Cloudflare can't show a saved secret again, so if you've lost it, save a new value for `SETUP_KEY` and redeploy first.

With neither configured, the screen says so; the command-line fallback is `scripts/admin-user.mjs` (rerun it with the same email to set a new hash).

Command-line alternative (developers): `npx wrangler d1 create ratulroy-leads`, put the id in `wrangler.backend.toml`, `npm run backend:migrate:remote`, then create users with `scripts/admin-user.mjs` + `wrangler d1 execute`.

> Why `wrangler.backend.toml` and not `wrangler.toml`: a root `wrangler.toml` makes Cloudflare Pages take all settings from the file on every Git deploy (overriding the dashboard). Keeping bindings in the dashboard is safer for this project.

## 7. Local development & tests

```bash
npm run build
npm run backend:migrate:local
node scripts/admin-user.mjs test@ratulroy.com 'local-test-password-123' "Test Admin" > /tmp/a.sql
npx wrangler d1 execute ratulroy-leads --local -c wrangler.backend.toml --file /tmp/a.sql
npm run backend:dev            # http://127.0.0.1:8788 (site + /api + local D1)
npm run backend:test           # 27 end-to-end API checks (creates and deletes its own test data)
npm run messenger:mock & npm run messenger:dev   # mock Meta/OpenRouter/Resend + local server
npm run reset:test             # 19 forgot-password checks (run at most every 15 min: real rate limits)
npm test                       # build + SEO check (fails if /admin leaks into sitemap/llms/links or loses noindex)
```

## 8. Operations

- **Backups:** D1 Time Travel keeps 30 days of point-in-time history (`npx wrangler d1 time-travel info ratulroy-leads`). Export to a file any time with `npx wrangler d1 export ratulroy-leads --remote --output leads-backup.sql -c wrangler.backend.toml`, or use the dashboard's CSV export.
- **Privacy:** raw IP addresses are never stored (salted hash only, used for rate limiting). Delete a person's data from the lead drawer ("Delete lead permanently"), which also removes notes and history.
- **New admin / password reset:** rerun `scripts/admin-user.mjs` with the same email; it updates the hash.
- **Schema changes:** add `migrations/0002_*.sql`, then `npm run backend:migrate:remote`.

## Messenger assistant

The Facebook Messenger AI assistant uses the same database and admin login. Setup: [MESSENGER.md](MESSENGER.md).

## Strategy-call bookings

The page `/book-strategy-call` shows the call packages and a live calendar.

- **Packages, prices, call lengths, working days and hours** are all in `backend/lib/booking.ts`. Edit that one file and redeploy.
- **Booking a slot:** the visitor picks a package, a date and a time (shown in their own time zone, with Bangladesh time underneath) and sends their details. Nothing is charged on the page.
- **What gets saved:** each booking appears in **admin → Leads** as a "Strategy call" lead. The lead message holds the package, the date and time in Bangladesh time, the visitor's time zone and the call platform. A notification is sent if `NOTIFY_WEBHOOK_URL` is set.
- **Holding and freeing slots:** a booked slot, plus 15 minutes either side, is hidden from everyone else. Mark the lead **Lost** or **Spam** to free it again.
- **Your follow-up:** confirm the time with the customer, and send the payment link yourself for paid calls.
- **Testing:** `npm run booking:test` (with a local server running) checks availability rules, double-booking protection and validation.

## Audit requests

Free audit requests (the "Website or Maps link + email" forms) have their own **Audits** tab in admin. Each request shows:

- the website or Google Maps link, the email and phone, and the page it came from;
- a countdown to the 48-hour reply the site promises, turning red when overdue;
- a stage: **To do → In progress → Sent**;
- a box to paste the report link (Google Doc, Loom, PDF);
- buttons to email the results with a ready-made message, or to reply on WhatsApp.

Marking an audit **Sent** also moves the lead from New to Contacted. The tab badge shows how many audits are still open; it turns red when any are overdue. To test: `npm run audits:test`.

## Private questionnaire (`/moner-kotha`)

An unlisted, noindex form (`public/moner-kotha.html`). Entries are saved to the `reflections` table through `POST /api/reflections`, and the visitor can withdraw their own entry (`DELETE`, using a random key only their browser holds). Entries are read, exported as PDF (browser print) and deleted at `/admin/moner-kotha`, by the **owner** account only. Questions and the PDF layout live in `public/mk/`.
