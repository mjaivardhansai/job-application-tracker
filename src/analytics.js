"use strict";
/**
 * Pure analytics over a user's applications. Kept side-effect free so the
 * funnel maths is unit-testable without HTTP.
 *
 * Each application records `stageReached` — the furthest funnel stage it has
 * ever reached — so an application later Rejected after an interview still
 * counts correctly in the funnel (current status alone would lose that).
 */
const { STATUSES, FUNNEL_STAGES, TERMINAL_STATUSES } = require("./constants");
const { todayIso } = require("./validation");

const stageIndex = (s) => FUNNEL_STAGES.indexOf(s);

/** Furthest funnel stage implied by a status (Saved/terminal => -1 / keep prior). */
function impliedStage(status) {
  const i = stageIndex(status);
  return i; // Saved, Rejected, Withdrawn are not funnel stages => -1
}

function pct(numerator, denominator) {
  return denominator === 0 ? 0 : Math.round((numerator / denominator) * 1000) / 10;
}

function reachedAtLeast(app, stage) {
  const reached = Math.max(stageIndex(app.stageReached || ""), impliedStage(app.status));
  return reached >= stageIndex(stage);
}

/** Monday (UTC) of the week containing an ISO date, as YYYY-MM-DD. */
function weekStart(iso) {
  const d = new Date(`${iso}T00:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 … Sun=6
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

function applicationsPerWeek(apps, weeks = 8, today = todayIso()) {
  const buckets = [];
  const start = new Date(`${weekStart(today)}T00:00:00Z`);
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(start);
    d.setUTCDate(d.getUTCDate() - i * 7);
    buckets.push({ weekStart: d.toISOString().slice(0, 10), count: 0 });
  }
  const index = new Map(buckets.map((b, i) => [b.weekStart, i]));
  for (const app of apps) {
    if (!app.appliedDate) continue;
    const i = index.get(weekStart(app.appliedDate));
    if (i !== undefined) buckets[i].count++;
  }
  return buckets;
}

/** Follow-ups that are overdue or due within `withinDays`, soonest first. */
function followUps(apps, { today = todayIso(), withinDays = 7 } = {}) {
  const horizon = new Date(`${today}T00:00:00Z`);
  horizon.setUTCDate(horizon.getUTCDate() + withinDays);
  const horizonIso = horizon.toISOString().slice(0, 10);
  return apps
    .filter((a) => a.followUpDate && a.followUpDate <= horizonIso && !TERMINAL_STATUSES.includes(a.status))
    .map((a) => ({
      ...a,
      followUpState: a.followUpDate < today ? "overdue" : a.followUpDate === today ? "due-today" : "due-soon",
    }))
    .sort((a, b) => a.followUpDate.localeCompare(b.followUpDate));
}

function computeStats(apps, today = todayIso()) {
  const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
  const byWorkMode = {};
  const tagCounts = {};
  for (const a of apps) {
    if (byStatus[a.status] !== undefined) byStatus[a.status]++;
    if (a.workMode) byWorkMode[a.workMode] = (byWorkMode[a.workMode] || 0) + 1;
    for (const t of a.tags || []) tagCounts[t] = (tagCounts[t] || 0) + 1;
  }

  const funnel = FUNNEL_STAGES.map((stage) => ({
    stage,
    count: apps.filter((a) => reachedAtLeast(a, stage)).length,
  }));
  const applied = funnel[0].count;
  funnel.forEach((f, i) => {
    f.conversionFromPrevious = i === 0 ? 100 : pct(f.count, funnel[i - 1].count);
    f.conversionFromApplied = pct(f.count, applied);
  });

  const due = followUps(apps, { today });
  return {
    total: apps.length,
    byStatus,
    byWorkMode,
    remote: byWorkMode.Remote || 0,
    active: apps.filter((a) => !TERMINAL_STATUSES.includes(a.status) && a.status !== "Offer").length,
    funnel,
    // Response = reached Screening or beyond; interview/offer rates likewise,
    // all as a share of applications that reached at least "Applied".
    responseRate: pct(funnel[1].count, applied),
    interviewRate: pct(funnel[2].count, applied),
    offerRate: pct(funnel[3].count, applied),
    applicationsPerWeek: applicationsPerWeek(apps, 8, today),
    topTags: Object.entries(tagCounts)
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
      .slice(0, 10),
    followUps: {
      overdue: due.filter((a) => a.followUpState === "overdue").length,
      dueToday: due.filter((a) => a.followUpState === "due-today").length,
      dueSoon: due.filter((a) => a.followUpState === "due-soon").length,
      items: due.slice(0, 10),
    },
  };
}

module.exports = { computeStats, followUps, applicationsPerWeek, reachedAtLeast, impliedStage, weekStart };
