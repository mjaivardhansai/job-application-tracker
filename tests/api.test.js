"use strict";
/** Integration tests: real HTTP server on an ephemeral port + temp data file. */
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { createApp } = require("../src/app");

let server, base, tmpDir;

before(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "job-tracker-test-"));
  server = createApp({ dataFile: path.join(tmpDir, "data.json"), quiet: true });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

/** Tiny client with a cookie jar per "browser". */
function client() {
  let cookie = "";
  return {
    get cookie() { return cookie; },
    async req(method, url, body, headers = {}) {
      const res = await fetch(base + url, {
        method,
        headers: {
          ...(body !== undefined && typeof body !== "string" ? { "Content-Type": "application/json" } : {}),
          ...(cookie ? { Cookie: cookie } : {}),
          ...headers,
        },
        body: body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body),
      });
      const setCookie = res.headers.get("set-cookie");
      if (setCookie) cookie = setCookie.split(";")[0];
      const text = await res.text();
      let json = null;
      try { json = JSON.parse(text); } catch { /* CSV / HTML */ }
      return { status: res.status, headers: res.headers, json, text };
    },
  };
}
const register = (c, email, name = "Test User") =>
  c.req("POST", "/api/auth/register", { name, email, password: "Password123" });

test("health endpoint is public", async () => {
  const res = await client().req("GET", "/api/health");
  assert.equal(res.status, 200);
  assert.equal(res.json.status, "ok");
});

test("unauthenticated requests get 401 with the error envelope", async () => {
  const c = client();
  for (const url of ["/api/applications", "/api/stats", "/api/auth/me", "/api/export.csv", "/api/follow-ups"]) {
    const res = await c.req("GET", url);
    assert.equal(res.status, 401, url);
    assert.equal(res.json.error.code, "UNAUTHENTICATED");
  }
});

test("seeded demo account can log in and sees labelled seed data", async () => {
  const c = client();
  const login = await c.req("POST", "/api/auth/login", { email: "demo@example.com", password: "Demo@1234" });
  assert.equal(login.status, 200);
  assert.equal(login.json.user.email, "demo@example.com");
  assert.match(login.headers.get("set-cookie"), /HttpOnly/);
  const list = await c.req("GET", "/api/applications?pageSize=100");
  assert.ok(list.json.pagination.total >= 10);
  assert.ok(list.json.data.every((a) => /demo seed/i.test(a.notes)));
});

test("register creates a session; duplicate email is 409", async () => {
  const c = client();
  const res = await register(c, "alice@example.com", "Alice");
  assert.equal(res.status, 201);
  assert.equal(res.json.user.name, "Alice");
  assert.equal((await c.req("GET", "/api/auth/me")).json.user.email, "alice@example.com");
  const dup = await register(client(), "alice@example.com", "Alice 2");
  assert.equal(dup.status, 409);
  assert.equal(dup.json.error.code, "EMAIL_TAKEN");
});

test("register validation: bad email / weak password are 400 with details", async () => {
  const c = client();
  const badEmail = await c.req("POST", "/api/auth/register", { name: "X Y", email: "nope", password: "Password123" });
  assert.equal(badEmail.status, 400);
  assert.ok(badEmail.json.error.details.email);
  const weak = await c.req("POST", "/api/auth/register", { name: "X Y", email: "x@example.com", password: "short" });
  assert.equal(weak.status, 400);
  assert.ok(weak.json.error.details.password);
});

test("login with wrong password (and unknown email) is 401", async () => {
  const wrong = await client().req("POST", "/api/auth/login", { email: "demo@example.com", password: "WrongPass123" });
  assert.equal(wrong.status, 401);
  assert.equal(wrong.json.error.code, "INVALID_CREDENTIALS");
  const unknown = await client().req("POST", "/api/auth/login", { email: "ghost@example.com", password: "Password123" });
  assert.equal(unknown.status, 401);
});

test("logout invalidates the session", async () => {
  const c = client();
  await register(c, "logout@example.com");
  assert.equal((await c.req("GET", "/api/auth/me")).status, 200);
  assert.equal((await c.req("POST", "/api/auth/logout")).status, 200);
  // Even replaying the old cookie must fail — the session is gone server-side.
  const replay = await fetch(`${base}/api/auth/me`, { headers: { Cookie: c.cookie } });
  assert.equal(replay.status, 401);
});

test("CRUD lifecycle with defaults and stage tracking", async () => {
  const c = client();
  await register(c, "crud@example.com");
  const created = await c.req("POST", "/api/applications", {
    company: "Acme Analytics", role: "Data Analyst", location: "Remote — India",
    workMode: "Remote", salary: "₹6–9 LPA", source: "LinkedIn",
    appliedDate: "2026-12-01", status: "Applied", tags: ["SQL", "python", "sql"],
    notes: "Referred by a friend", followUpDate: "2026-12-10", jobUrl: "https://example.com/jobs/1",
  });
  assert.equal(created.status, 201);
  const app = created.json.data;
  assert.deepEqual(app.tags, ["sql", "python"]); // normalised + de-duplicated
  assert.equal(app.stageReached, "Applied");
  assert.equal(app.userId, undefined); // ownership never leaked

  const fetched = await c.req("GET", `/api/applications/${app.id}`);
  assert.equal(fetched.json.data.company, "Acme Analytics");

  const moved = await c.req("PATCH", `/api/applications/${app.id}`, { status: "Interview" });
  assert.equal(moved.json.data.status, "Interview");
  assert.equal(moved.json.data.stageReached, "Interview");

  // Moving backwards / to a terminal state must not erase funnel progress.
  const rejected = await c.req("PATCH", `/api/applications/${app.id}`, { status: "Rejected" });
  assert.equal(rejected.json.data.stageReached, "Interview");

  const replaced = await c.req("PUT", `/api/applications/${app.id}`, {
    company: "Acme Analytics", role: "Senior Data Analyst", status: "Offer",
  });
  assert.equal(replaced.json.data.role, "Senior Data Analyst");
  assert.equal(replaced.json.data.stageReached, "Offer");

  assert.equal((await c.req("DELETE", `/api/applications/${app.id}`)).status, 200);
  assert.equal((await c.req("GET", `/api/applications/${app.id}`)).status, 404);
});

test("validation: missing company/role, bad status/date/url are 400", async () => {
  const c = client();
  await register(c, "valid@example.com");
  const cases = [
    { role: "Analyst" },
    { company: "Acme" },
    { company: "Acme", role: "Analyst", status: "Hired-ish" },
    { company: "Acme", role: "Analyst", workMode: "Moon" },
    { company: "Acme", role: "Analyst", appliedDate: "01/12/2026" },
    { company: "Acme", role: "Analyst", appliedDate: "2026-02-30" },
    { company: "Acme", role: "Analyst", jobUrl: "javascript:alert(1)" },
    { company: "Acme", role: "Analyst", tags: Array.from({ length: 11 }, (_, i) => `t${i}`) },
  ];
  for (const body of cases) {
    const res = await c.req("POST", "/api/applications", body);
    assert.equal(res.status, 400, JSON.stringify(body));
    assert.equal(res.json.error.code, "VALIDATION_ERROR");
  }
  const malformed = await c.req("POST", "/api/applications", "{not json", { "Content-Type": "application/json" });
  assert.equal(malformed.status, 400);
});

test("per-user isolation: user B cannot see, edit or delete user A's data", async () => {
  const a = client(); await register(a, "owner@example.com");
  const b = client(); await register(b, "intruder@example.com");
  const created = await a.req("POST", "/api/applications", { company: "Secret Co", role: "Analyst" });
  const id = created.json.data.id;

  assert.equal((await b.req("GET", "/api/applications")).json.pagination.total, 0);
  assert.equal((await b.req("GET", `/api/applications/${id}`)).status, 404);
  assert.equal((await b.req("PATCH", `/api/applications/${id}`, { status: "Offer" })).status, 404);
  assert.equal((await b.req("DELETE", `/api/applications/${id}`)).status, 404);
  assert.equal((await b.req("GET", "/api/stats")).json.data.total, 0);
  const csv = await b.req("GET", "/api/export.csv");
  assert.ok(!csv.text.includes("Secret Co"));
  // A's record is untouched.
  assert.equal((await a.req("GET", `/api/applications/${id}`)).json.data.status, "Applied");
});

test("search, status/tag/work-mode filters, sorting and pagination", async () => {
  const c = client();
  await register(c, "filter@example.com");
  const seed = [
    { company: "Alpha", role: "Data Analyst", status: "Applied", workMode: "Remote", appliedDate: "2026-11-01", tags: ["sql"] },
    { company: "Beta", role: "BI Analyst", status: "Interview", workMode: "Hybrid", appliedDate: "2026-11-05", tags: ["power-bi"] },
    { company: "Alphabet", role: "Data Quality Analyst", status: "Applied", workMode: "Remote", appliedDate: "2026-11-03", tags: ["sql", "python"] },
    { company: "Gamma", role: "Reporting Analyst", status: "Offer", workMode: "Onsite", appliedDate: "2026-11-10", tags: [] },
  ];
  for (const body of seed) assert.equal((await c.req("POST", "/api/applications", body)).status, 201);

  const search = await c.req("GET", "/api/applications?q=alpha");
  assert.equal(search.json.pagination.total, 2);
  const byStatus = await c.req("GET", "/api/applications?status=Applied");
  assert.equal(byStatus.json.pagination.total, 2);
  const byTag = await c.req("GET", "/api/applications?tag=sql");
  assert.equal(byTag.json.pagination.total, 2);
  const byMode = await c.req("GET", "/api/applications?workMode=Remote&status=Applied");
  assert.equal(byMode.json.pagination.total, 2);
  const sorted = await c.req("GET", "/api/applications?sort=company&order=asc");
  assert.deepEqual(sorted.json.data.map((x) => x.company), ["Alpha", "Alphabet", "Beta", "Gamma"]);
  const page1 = await c.req("GET", "/api/applications?page=1&pageSize=3&sort=appliedDate&order=asc");
  assert.equal(page1.json.data.length, 3);
  assert.equal(page1.json.pagination.totalPages, 2);
  assert.equal(page1.json.pagination.hasNext, true);
  const page2 = await c.req("GET", "/api/applications?page=2&pageSize=3&sort=appliedDate&order=asc");
  assert.equal(page2.json.data.length, 1);
  assert.equal((await c.req("GET", "/api/applications?status=Nope")).status, 400);
  assert.equal((await c.req("GET", "/api/applications?sort=passwordHash")).status, 400);
});

test("stats: funnel, rates and distribution are correct", async () => {
  const c = client();
  await register(c, "stats@example.com");
  const mk = (status, appliedDate) =>
    c.req("POST", "/api/applications", { company: `Co-${status}-${appliedDate}`, role: "Analyst", status, appliedDate, workMode: "Remote" });
  await mk("Applied", "2026-12-01");
  await mk("Applied", "2026-12-02");
  await mk("Screening", "2026-12-03");
  await mk("Interview", "2026-12-04");
  await mk("Offer", "2026-12-05");
  await mk("Saved", "2026-12-06"); // not yet applied — excluded from funnel base

  const { data } = (await c.req("GET", "/api/stats")).json;
  assert.equal(data.total, 6);
  assert.deepEqual(data.funnel.map((f) => [f.stage, f.count]), [
    ["Applied", 5], ["Screening", 3], ["Interview", 2], ["Offer", 1],
  ]);
  assert.equal(data.responseRate, 60);   // 3/5
  assert.equal(data.interviewRate, 40);  // 2/5
  assert.equal(data.offerRate, 20);      // 1/5
  assert.equal(data.funnel[1].conversionFromPrevious, 60);
  assert.equal(data.byStatus.Saved, 1);
  assert.equal(data.remote, 6);
  assert.equal(data.applicationsPerWeek.length, 8);
});

test("follow-ups: overdue / due-today / due-soon, terminal excluded", async () => {
  const c = client();
  await register(c, "follow@example.com");
  const iso = (offset) => { const d = new Date(); d.setUTCDate(d.getUTCDate() + offset); return d.toISOString().slice(0, 10); };
  const mk = (company, followUpDate, status = "Applied") =>
    c.req("POST", "/api/applications", { company, role: "Analyst", followUpDate, status });
  await mk("Overdue Co", iso(-3));
  await mk("Today Co", iso(0));
  await mk("Soon Co", iso(4));
  await mk("Later Co", iso(30));
  await mk("Rejected Co", iso(-1), "Rejected");

  const { data } = (await c.req("GET", "/api/follow-ups")).json;
  assert.deepEqual(data.map((a) => [a.company, a.followUpState]), [
    ["Overdue Co", "overdue"], ["Today Co", "due-today"], ["Soon Co", "due-soon"],
  ]);
  const stats = (await c.req("GET", "/api/stats")).json.data;
  assert.deepEqual(
    [stats.followUps.overdue, stats.followUps.dueToday, stats.followUps.dueSoon], [1, 1, 1]);
  assert.ok(stats.followUps.items.every((a) => a.userId === undefined));
});

test("CSV export escapes special characters and sets download headers", async () => {
  const c = client();
  await register(c, "export@example.com");
  await c.req("POST", "/api/applications", {
    company: 'Comma, "Quoted" Co', role: "Analyst", status: "Applied",
    tags: ["sql", "python"], notes: "line one\nline two",
  });
  const res = await c.req("GET", "/api/export.csv");
  assert.equal(res.status, 200);
  assert.match(res.headers.get("content-type"), /text\/csv/);
  assert.match(res.headers.get("content-disposition"), /attachment/);
  assert.match(res.text, /^company,role,location,workMode/);
  assert.ok(res.text.includes('"Comma, ""Quoted"" Co"'));
  assert.ok(res.text.includes("sql;python"));
});

test("CSV import: valid rows imported, bad rows reported, round-trip works", async () => {
  const c = client();
  await register(c, "import@example.com");
  const csv = [
    "company,role,location,workMode,status,appliedDate,tags,notes",
    'Delta Analytics,Data Analyst,"Remote, India",Remote,Interview,2026-12-01,sql;python,"Quoted, note"',
    "Epsilon,BI Analyst,Pune,Hybrid,Applied,2026-12-02,excel,",
    ",Missing Company,Remote,Remote,Applied,2026-12-03,,",
    "Zeta,Analyst,Remote,Remote,NotAStatus,2026-12-04,,",
  ].join("\n");
  const res = await c.req("POST", "/api/import", csv, { "Content-Type": "text/csv" });
  assert.equal(res.status, 200);
  assert.equal(res.json.imported, 2);
  assert.equal(res.json.failed, 2);
  assert.deepEqual(res.json.errors.map((e) => e.row), [4, 5]);

  const list = await c.req("GET", "/api/applications?q=delta");
  assert.equal(list.json.data[0].location, "Remote, India");
  assert.equal(list.json.data[0].stageReached, "Interview");
  assert.deepEqual(list.json.data[0].tags, ["sql", "python"]);

  // Round-trip: export then re-import into a fresh account.
  const exported = (await c.req("GET", "/api/export.csv")).text;
  const other = client(); await register(other, "roundtrip@example.com");
  const reimport = await other.req("POST", "/api/import", { csv: exported });
  assert.equal(reimport.json.imported, 2);
  assert.equal(reimport.json.failed, 0);
});

test("CSV import rejects a header without company/role", async () => {
  const c = client();
  await register(c, "badcsv@example.com");
  const res = await c.req("POST", "/api/import", "foo,bar\n1,2", { "Content-Type": "text/csv" });
  assert.equal(res.status, 400);
});

test("unknown routes 404, wrong methods 405 with Allow header", async () => {
  const c = client();
  await register(c, "methods@example.com");
  assert.equal((await c.req("GET", "/api/nope")).status, 404);
  const res = await c.req("DELETE", "/api/applications");
  assert.equal(res.status, 405);
  assert.match(res.headers.get("allow"), /GET/);
  assert.match(res.headers.get("allow"), /POST/);
});

test("security headers are present and static UI is served", async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(await res.text(), /Job Application Tracker/);
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("x-frame-options"), "DENY");
  assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
  const traversal = await fetch(`${base}/../src/app.js`);
  assert.notEqual(traversal.status, 200);
});

test("oversized body is rejected with 413", async () => {
  const c = client();
  await register(c, "big@example.com");
  const huge = JSON.stringify({ company: "x".repeat(1024 * 1024 + 10), role: "Analyst" });
  const res = await c.req("POST", "/api/applications", huge, { "Content-Type": "application/json" });
  assert.equal(res.status, 413);
});
