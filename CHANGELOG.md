# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added
- `CONTRIBUTING.md` — local setup and test instructions, zero-dependency,
  data-isolation and security ground rules, pull-request steps and good
  first contributions; linked from a new Contributing section in the README.

### Changed
- README CI badge is now the live GitHub Actions status badge (linked to workflow runs) instead of a static badge.

## [2.0.0] — 2026-12-18

Complete professional rebuild. Still zero npm dependencies (Node.js standard
library only).

### Added
- **Authentication** — register / login / logout, scrypt-hashed passwords with
  per-user salts, opaque session tokens (SHA-256 hashed at rest) in HttpOnly
  cookies, per-user data isolation on every endpoint, login throttling.
- **Seeded demo account** (`demo@example.com` / `Demo@1234`) with 15 clearly
  labelled sample applications, seeded on first run only.
- **Kanban board** — drag-and-drop columns by status plus accessible
  per-card status menus.
- **Applications table** — search, status / work-mode / tag filters, sorting,
  pagination, follow-up highlighting.
- **Rich application model** — company, role, location, work mode, salary,
  source, applied date, status, tags, notes, follow-up date, job URL.
- **Analytics dashboard** — conversion funnel (Applied → Screening →
  Interview → Offer) with stage-reached tracking, response / interview / offer
  rates, applications-per-week SVG chart, status distribution, top tags.
- **Follow-up reminders** — overdue / due-today / due-soon panel and API.
- **CSV export and import** — RFC-4180-style quoting, header aliases,
  per-row validation with an error report.
- **Hardening** — consistent JSON error envelope, input validation with field
  details, security headers (CSP, nosniff, frame denial), 1 MiB body limit,
  405 handling with `Allow`, request logging, path-traversal-safe static files.
- **Persistence** — atomic JSON writes (temp file + fsync + rename),
  corrupt-file backup instead of silent data loss.
- **Tooling** — expanded test suite (unit + HTTP integration), Dockerfile,
  docker-compose, GitHub Actions CI (Node 20/22/24), `.env.example`.

### Changed
- Modular architecture: `src/app.js` (HTTP), `src/store.js`, `src/auth.js`,
  `src/analytics.js`, `src/csv.js`, `src/validation.js`, `src/constants.js`.
- API responses wrapped as `{ data: … }` / `{ error: { code, message } }`.

## [1.0.0] — 2026-12

Initial version: single-file server, CRUD + search/filter + basic stats,
JSON persistence, smoke tests.
