# Contributing

Thanks for your interest in the Job Application Tracker. This is a small,
zero-dependency project, so contributing is deliberately simple: clone it,
run it, and send a focused pull request.

## Ground rules

- **Zero npm dependencies.** The app uses the Node.js standard library only —
  no `npm install`, no build step, no external fonts or CDNs. Please keep it
  that way; a pull request that adds a dependency needs a very good reason.
- **Never commit real data.** `data/data.json` and `.env` are gitignored for a
  reason: the store contains password hashes and personal job-search data.
  Use the seeded demo account (`demo@example.com` / `Demo@1234`) and clearly
  labelled sample data in examples, tests and screenshots.
- **Per-user isolation is non-negotiable.** Every query must stay scoped by
  `userId`, and another user's record must return `404`, never leak. New
  endpoints need a test that proves this.
- **Security defaults stay on.** Passwords are scrypt-hashed with per-user
  salts, session tokens are stored only as SHA-256 hashes, cookies are
  `HttpOnly` + `SameSite=Lax`, and all user data is escaped before rendering.
  Don't weaken validation, security headers or the request body limit.

## Run it locally

You need Node.js 20 or newer. There is nothing to install:

```bash
git clone https://github.com/mjaivardhansai/job-application-tracker.git
cd job-application-tracker
node server.js          # or: npm start
# open http://localhost:3000 and sign in with the demo account
```

Configuration is via environment variables — see `.env.example` and the
table in the [README](README.md#quick-start). Docker also works:
`docker compose up --build`.

## Run the tests

```bash
npm test        # 28 tests: unit (auth/CSV/analytics/validation) + HTTP integration
npm run check   # syntax-check server + frontend
```

Tests start the real server on an ephemeral port against a temporary data
file, so they never touch your data. Both commands must pass before you open
a pull request — GitHub Actions CI runs the same checks on Node 20/22/24.

## Making a change

1. Fork the repo and create a branch from `main`
   (for example `fix/csv-import-alias` or `feat/follow-up-filter`).
2. Keep the change small and focused — one fix or one feature per pull
   request, with a clear title.
3. Match the existing style: modular files under `src/`, pure functions for
   analytics, the consistent JSON error envelope
   `{ error: { code, message, details? } }`, and field-level validation
   errors with correct status codes.
4. Add or update tests for any behaviour change, especially around auth,
   data isolation, CSV import/export and funnel maths.
5. Update the README and add a `CHANGELOG.md` entry under `[Unreleased]`
   if the change is user-visible.
6. Open the pull request and describe what changed, why, and how you tested
   it. Screenshots are welcome for UI changes — demo data only.

## Good first contributions

- A new CSV import header alias, with a test row that proves it.
- Accessibility improvements on the Kanban board or table view.
- Documentation fixes: typos, clearer examples, a missing API detail.
- Extra analytics (for example source-effectiveness) as a pure, tested
  function in `src/analytics.js`.

Ideas from the README's "Future improvements" list are welcome too — open an
issue first for larger work (storage swap, OAuth, PWA) so we can agree the
approach before you build it.

## Reporting bugs

Open a GitHub issue with: what you did, what you expected, what happened
instead, your Node.js version, and any error message from the browser console
or server log. Please don't paste real application data, passwords or session
cookies into an issue.
