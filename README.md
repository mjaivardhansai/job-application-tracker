# Job Application Tracker

[![CI](https://github.com/mjaivardhansai/job-application-tracker/actions/workflows/ci.yml/badge.svg)](https://github.com/mjaivardhansai/job-application-tracker/actions/workflows/ci.yml)
![Node](https://img.shields.io/badge/node-18%2B-green)
![Dependencies](https://img.shields.io/badge/dependencies-none%20(stdlib%20only)-green)
![License](https://img.shields.io/badge/license-MIT-lightgrey)

A full-stack web application for running a job search like a sales pipeline:
track every application on a **Kanban board** or in a searchable **table**,
measure your **conversion funnel** (Applied → Screening → Interview → Offer),
never miss a **follow-up**, and **import/export CSV** — with real user accounts
and per-user data isolation.

Built with **Node.js standard library only — zero npm dependencies**. No
`npm install`, no build step, no external fonts or CDNs. Clone it and run it.

> **Portfolio project** by **M Jai Vardhan Sai** (December 2026), demonstrating
> full-stack development: authentication & session security, REST API design,
> data modelling, analytics, CSV processing, a polished vanilla-JS frontend,
> automated testing, Docker and CI.

![Preview description](https://img.shields.io/badge/preview-see%20below-4f46e5)
<!-- Screenshot placeholder: add docs/screenshot.png and reference it here. -->

**What it looks like:** a dark indigo sidebar (Dashboard / Kanban board /
Applications) beside a light workspace. The dashboard opens with stat cards
(total, response rate, interview rate, offers, overdue follow-ups, remote
roles), a funnel bar chart, an applications-per-week SVG chart, a status
distribution and a follow-up reminders panel. The board shows colour-coded
columns (Saved → Applied → Screening → Interview → Offer → Rejected) with
draggable cards carrying tags and follow-up flags. The table view adds
filters, sorting and pagination. An auth screen with a one-click demo login
fronts the app; everything is responsive down to mobile.

---

## Demo account

On first run the app seeds a demo user with 15 clearly labelled sample
applications (notes marked *"Demo seed data"*) so the dashboard, funnel and
reminders are alive immediately:

| Email | Password |
|---|---|
| `demo@example.com` | `Demo@1234` |

Seed data belongs to the demo account only — register your own account and you
start with a clean, empty pipeline. (Change/remove the demo account before any
real deployment; see [Security notes](#security-notes).)

## Features

**Accounts & security**
- Register / login / logout; passwords hashed with **scrypt + per-user salt**,
  verified with `crypto.timingSafeEqual`
- Opaque session tokens in **HttpOnly, SameSite=Lax cookies**; only the
  SHA-256 hash of each token is stored, sessions expire and are revoked on logout
- **Per-user data isolation** enforced on every endpoint (another user's
  record returns `404`, never leaks); login throttling; dummy-hash verification
  to blunt user-enumeration timing

**Tracking**
- Full CRUD: company, role, location, work mode (Remote/Hybrid/Onsite),
  salary, source, applied date, status, tags, notes, follow-up date, job URL
- Status pipeline: Saved → Applied → Screening → Interview → Offer
  (+ Rejected / Withdrawn), with furthest-stage tracking so funnel maths stays
  correct even after a rejection
- **Kanban board** with HTML5 drag-and-drop **and** accessible per-card
  status menus
- **Table view** with search, status / work-mode / tag filters, sorting and
  server-side pagination
- **Follow-up reminders**: overdue / due-today / due-soon highlighting in the
  UI, a reminders panel, and a dedicated API endpoint

**Analytics dashboard**
- Conversion funnel with per-stage conversion percentages
- Response rate, interview rate, offer rate
- Applications-per-week chart (hand-rolled inline SVG, last 8 weeks)
- Status distribution, work-mode counts, top tags

**Data portability**
- **CSV export** (proper quoting/escaping, download headers)
- **CSV import** with header aliases (`title`, `work mode`, `url`, …),
  per-row validation and an error report (`{ imported, failed, errors[] }`);
  valid rows import even when others fail

**Engineering quality**
- Consistent JSON error envelope `{ error: { code, message, details? } }`,
  field-level validation errors, correct status codes (400/401/404/405/409/413/429)
- Security headers (CSP, `X-Content-Type-Options`, `X-Frame-Options`,
  `Referrer-Policy`, `Permissions-Policy`), 1 MiB body limit, request logging,
  path-traversal-safe static file serving, XSS-safe rendering (all user data escaped)
- Atomic JSON persistence (temp file + fsync + rename); a corrupt data file is
  backed up, never silently destroyed
- 28 automated tests, Dockerfile + Compose, GitHub Actions CI (Node 20/22/24)

## Tech stack

| Layer | Choice | Why |
|---|---|---|
| Runtime | Node.js ≥ 20 (developed on 24) | Standard library covers HTTP, crypto, fs, tests |
| Backend | `node:http` modular app (`src/`) | Zero dependencies = instant run, tiny attack surface |
| Auth | `node:crypto` scrypt + hashed session tokens | No auth library needed; primitives done properly |
| Storage | JSON file store, atomic writes | Right-sized for a single-user-scale dataset; interface isolated for a future SQLite/Postgres swap |
| Frontend | HTML + modern CSS + vanilla JS (`public/`) | No framework/build; drag-and-drop, SVG charts, toasts, modals by hand |
| Tests | `node:test` + `node:assert` | Built-in runner; real HTTP integration tests |
| Ops | Docker, Compose, GitHub Actions | One-command deploy, CI on every push |

## Quick start

```bash
cd job-application-tracker
node server.js          # or: npm start
# open http://localhost:3000  →  sign in with the demo account above
```

Configuration via environment variables (see [`.env.example`](.env.example)):

```bash
PORT=8080 DATA_FILE=./data/data.json SESSION_TTL_DAYS=7 node server.js
```

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3000` | Listen port |
| `HOST` | `0.0.0.0` | Listen host |
| `DATA_FILE` | `./data/data.json` | JSON store location (seeded on first run, gitignored) |
| `SESSION_TTL_DAYS` | `7` | Session cookie lifetime |
| `COOKIE_SECURE` | `0` (`1` in production) | Add `Secure` flag to session cookies (HTTPS) |
| `NODE_ENV` | — | `production` enables secure cookies; `test` silences logs |

### Docker

```bash
docker compose up --build     # http://localhost:3000, data in a named volume
# or: docker build -t job-tracker . && docker run -p 3000:3000 -v job-data:/app/data job-tracker
```

### Tests

```bash
npm test        # 28 tests: unit (auth/CSV/analytics/validation) + HTTP integration
npm run check   # syntax-check server + frontend
```

Tests start the real server on an ephemeral port against a temporary data
file, so they never touch your data.

## Architecture

```
┌──────────────────────────── Browser ────────────────────────────┐
│ public/index.html · styles.css · app.js (vanilla JS SPA)        │
│  auth screen │ dashboard (funnel/SVG) │ kanban │ table │ modal  │
└──────────────────────────────┬──────────────────────────────────┘
                               │ fetch, JSON, session cookie
┌──────────────────────────────▼──────────────────────────────────┐
│ server.js ──► src/app.js        routing, auth guard, errors,    │
│                                 security headers, logging,      │
│                                 static files, CSV endpoints     │
│               src/auth.js       scrypt passwords, hashed        │
│                                 session tokens, cookies         │
│               src/validation.js input validation/normalisation  │
│               src/analytics.js  funnel, rates, weekly buckets,  │
│                                 follow-up logic (pure, tested)  │
│               src/csv.js        RFC-4180-style parse/write      │
│               src/store.js      JSON store, atomic writes, seed │
│               src/constants.js  statuses, funnel stages         │
└──────────────────────────────┬──────────────────────────────────┘
                               ▼
                    data/data.json (gitignored)
              { users[], sessions[], applications[] }
```

Request flow: cookie → session lookup (by token hash) → user → every query
scoped by `userId` → validation → store mutation → atomic persist → JSON
response. Analytics are pure functions over the user's applications, which is
what makes the funnel maths directly unit-testable.

## API documentation

Base URL: `http://localhost:3000`. All `/api/*` endpoints except health and
auth require the session cookie. Errors use
`{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": { "company": "company is required" } } }`.

| Method | Path | Auth | Description |
|---|---|---|---|
| GET | `/api/health` | — | Liveness probe (`{ status: "ok" }`) |
| POST | `/api/auth/register` | — | Create account `{ name, email, password }` → `201` + session cookie; `409` if email taken |
| POST | `/api/auth/login` | — | Sign in `{ email, password }`; `401` on bad credentials, `429` when throttled |
| POST | `/api/auth/logout` | cookie | Revoke session + clear cookie |
| GET | `/api/auth/me` | ✓ | Current user |
| GET | `/api/applications` | ✓ | List own applications. Query: `q`, `status`, `tag`, `workMode`, `sort` (`appliedDate`/`company`/`role`/`status`/`followUpDate`/`createdAt`/`updatedAt`), `order` (`asc`/`desc`), `page`, `pageSize` (≤100). Returns `{ data, pagination }` |
| POST | `/api/applications` | ✓ | Create application (company + role required) → `201` |
| GET | `/api/applications/:id` | ✓ | Get one (own only, else `404`) |
| PUT | `/api/applications/:id` | ✓ | Replace editable fields |
| PATCH | `/api/applications/:id` | ✓ | Partial update (e.g. `{ "status": "Interview" }` from the board) |
| DELETE | `/api/applications/:id` | ✓ | Delete → returns the removed record |
| GET | `/api/stats` (alias `/api/analytics`) | ✓ | Totals, `byStatus`, `byWorkMode`, funnel + conversions, response/interview/offer rates, `applicationsPerWeek` (8), `topTags`, follow-up summary |
| GET | `/api/follow-ups` (alias `/api/reminders`) | ✓ | Overdue/due items soonest-first; `?withinDays=` (default 7, max 60) |
| GET | `/api/export.csv` | ✓ | Download all own applications as CSV |
| POST | `/api/import` | ✓ | Import CSV (`text/csv` body, or JSON `{ "csv": "…" }`); header must include `company` + `role`; returns `{ imported, failed, errors: [{ row, message, details }] }` |

**Application object**

```json
{
  "id": "uuid", "company": "Northwind Analytics", "role": "Data Analyst",
  "location": "Remote — India", "workMode": "Remote", "salary": "₹6–9 LPA",
  "source": "LinkedIn", "appliedDate": "2026-12-01", "status": "Interview",
  "stageReached": "Interview", "tags": ["sql", "python"],
  "notes": "Round 2 scheduled", "followUpDate": "2026-12-20",
  "jobUrl": "https://…", "createdAt": "…", "updatedAt": "…"
}
```

**CSV format** — export header (import accepts these plus aliases like
`title`, `work mode`, `applied date`, `url`):

```csv
company,role,location,workMode,salary,source,appliedDate,status,tags,followUpDate,jobUrl,notes
Northwind Analytics,Data Analyst,Remote — India,Remote,₹6–9 LPA,LinkedIn,2026-12-01,Interview,sql;python,2026-12-20,,Round 2 scheduled
```

## Project structure

```
job-application-tracker/
├── server.js                  # entry point (PORT/HOST, graceful shutdown)
├── src/
│   ├── app.js                 # HTTP routing, auth guard, API handlers
│   ├── auth.js                # scrypt passwords, session tokens, cookies
│   ├── store.js               # atomic JSON store + demo seed
│   ├── analytics.js           # funnel / rates / weekly / follow-ups
│   ├── csv.js                 # CSV parser + writer
│   ├── validation.js          # input validation + ApiError
│   └── constants.js           # statuses, funnel stages, work modes
├── public/
│   ├── index.html             # auth screen + app shell + modal
│   ├── styles.css             # design system (responsive, no CDN)
│   └── app.js                 # SPA: dashboard, kanban DnD, table, toasts
├── tests/
│   ├── api.test.js            # HTTP integration (auth, isolation, CRUD…)
│   └── unit.test.js           # auth primitives, CSV, analytics, validation
├── data/                      # runtime store (gitignored, seeded on boot)
├── .github/workflows/ci.yml   # CI: Node 20/22/24
├── Dockerfile · docker-compose.yml · .env.example
├── CHANGELOG.md · CONTRIBUTING.md · LICENSE
└── package.json               # start / test / check scripts, zero deps
```

## Security notes

- Passwords are never stored or logged in plain text (scrypt + salt);
  session tokens are stored only as SHA-256 hashes.
- Cookies are `HttpOnly` + `SameSite=Lax`; enable `COOKIE_SECURE=1` (or
  `NODE_ENV=production`) behind HTTPS. There is no CSRF token — `SameSite=Lax`
  plus JSON content-type requirements cover the current same-site API; add
  tokens before embedding cross-site.
- All input is validated and normalised server-side; unknown/forged fields
  (e.g. a client-supplied `userId`) are dropped. The frontend escapes all
  user data before rendering; a strict CSP (`default-src 'self'`) is served.
- The **demo account is for local evaluation** — delete it (or the whole data
  file and disable seeding) before exposing the app publicly.
- The JSON store file contains password hashes: it is gitignored and written
  with `0600` permissions; keep it that way in deployments (Docker volume).
- Login throttling is in-memory per IP (20 attempts / 15 min) — use a reverse
  proxy / WAF for internet-facing rate limiting.

## Future improvements

- Password reset via email + email verification; OAuth (Google/GitHub) sign-in
- Swap the JSON store for SQLite (`node:sqlite`) or Postgres behind the same
  `Store` interface; add migrations
- Interview scheduling with calendar (.ics) export and email reminders
- Résumé/cover-letter attachment storage per application; job-board URL
  scraping to pre-fill company/role
- Charts over longer ranges, source-effectiveness analytics (which board
  converts best), goal tracking (applications/week target)
- PWA/offline support, dark-mode toggle, keyboard shortcuts on the board
- End-to-end browser tests (Playwright) in CI alongside the API suite

## Contributing

Contributions are welcome — see [CONTRIBUTING.md](CONTRIBUTING.md) for how to
run the app and tests locally, the zero-dependency and data-isolation ground
rules, and good first contributions.

## License

[MIT](LICENSE) © 2026 M Jai Vardhan Sai
