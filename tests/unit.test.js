"use strict";
/** Unit tests for the pure modules: auth primitives, CSV, analytics, validation. */
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { hashPassword, verifyPassword, createSessionToken, hashToken, parseCookies } = require("../src/auth");
const { parseCsv, toCsv } = require("../src/csv");
const { computeStats, applicationsPerWeek, weekStart } = require("../src/analytics");
const { validateApplication } = require("../src/validation");

test("password hashing: scrypt + salt, verify accepts/rejects correctly", () => {
  const stored = hashPassword("CorrectHorse123");
  assert.match(stored, /^scrypt\$[0-9a-f]+\$[0-9a-f]+$/);
  assert.ok(!stored.includes("CorrectHorse123"));
  assert.equal(verifyPassword("CorrectHorse123", stored), true);
  assert.equal(verifyPassword("WrongHorse123", stored), false);
  assert.notEqual(hashPassword("CorrectHorse123"), stored); // fresh salt each time
  assert.equal(verifyPassword("x", "garbage"), false);
});

test("session tokens are random and only their hash is stored", () => {
  const a = createSessionToken();
  const b = createSessionToken();
  assert.notEqual(a, b);
  assert.ok(a.length >= 40);
  assert.match(hashToken(a), /^[0-9a-f]{64}$/);
  assert.notEqual(hashToken(a), a);
});

test("cookie parsing handles multiple cookies and encoding", () => {
  assert.deepEqual(parseCookies("session=abc%3D; theme=dark"), { session: "abc=", theme: "dark" });
  assert.deepEqual(parseCookies(""), {});
  assert.deepEqual(parseCookies(undefined), {});
});

test("CSV parser handles quotes, embedded commas/newlines and CRLF", () => {
  const rows = parseCsv('a,b\r\n"1, one","say ""hi"""\r\n"multi\nline",plain\n');
  assert.deepEqual(rows, [["a", "b"], ["1, one", 'say "hi"'], ["multi\nline", "plain"]]);
  assert.throws(() => parseCsv('"unterminated'), /unterminated/);
});

test("CSV writer round-trips through the parser", () => {
  const csv = toCsv(
    [{ company: 'A, "B"', notes: "x\ny" }],
    [{ label: "company", value: (r) => r.company }, { label: "notes", value: (r) => r.notes }]
  );
  assert.deepEqual(parseCsv(csv), [["company", "notes"], ['A, "B"', "x\ny"]]);
});

test("analytics: empty input yields zeroes, not NaN", () => {
  const stats = computeStats([], "2026-12-18");
  assert.equal(stats.total, 0);
  assert.equal(stats.responseRate, 0);
  assert.ok(stats.funnel.every((f) => f.count === 0 && f.conversionFromApplied === 0));
  assert.equal(stats.applicationsPerWeek.length, 8);
});

test("analytics: rejected-after-interview still counts in the funnel", () => {
  const apps = [
    { status: "Rejected", stageReached: "Interview", appliedDate: "2026-12-01", tags: ["sql"], workMode: "Remote" },
    { status: "Applied", stageReached: "Applied", appliedDate: "2026-12-02", tags: ["sql"], workMode: "Remote" },
  ];
  const stats = computeStats(apps, "2026-12-18");
  assert.deepEqual(stats.funnel.map((f) => f.count), [2, 1, 1, 0]);
  assert.equal(stats.interviewRate, 50);
  assert.deepEqual(stats.topTags, [{ tag: "sql", count: 2 }]);
});

test("weekly buckets align to Mondays", () => {
  assert.equal(weekStart("2026-12-18"), "2026-12-14"); // Friday -> Monday
  assert.equal(weekStart("2026-12-14"), "2026-12-14");
  const buckets = applicationsPerWeek(
    [{ appliedDate: "2026-12-16" }, { appliedDate: "2026-12-17" }, { appliedDate: "2020-01-01" }],
    8, "2026-12-18"
  );
  assert.equal(buckets[buckets.length - 1].count, 2);
  assert.equal(buckets.reduce((n, b) => n + b.count, 0), 2); // out-of-window ignored
});

test("validation drops unknown/forged fields", () => {
  const out = validateApplication({
    company: "Acme", role: "Analyst", userId: "forged", id: "forged", isAdmin: true,
  });
  assert.equal(out.userId, undefined);
  assert.equal(out.id, undefined);
  assert.equal(out.isAdmin, undefined);
  assert.equal(out.status, "Applied");
  assert.equal(out.workMode, "Remote");
});
