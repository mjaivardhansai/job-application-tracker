"use strict";
/**
 * JSON-file store with atomic writes (write temp file -> fsync -> rename),
 * so a crash mid-write can never corrupt the data file. The whole dataset is
 * small (one person's job search), so an in-memory copy + full-file persist
 * is simple, fast and dependency-free. The interface (load/save + collections)
 * is deliberately narrow so swapping in SQLite/Postgres later is contained.
 */
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { hashPassword } = require("./auth");
const { FUNNEL_STAGES } = require("./constants");

const DEMO_EMAIL = "demo@example.com";
const DEMO_PASSWORD = "Demo@1234"; // documented demo credential — seed data only

const isoDaysFromNow = (days) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
};

/** Clearly-labelled demo seed data, owned solely by the demo account. */
function seedData() {
  const now = new Date().toISOString();
  const demo = {
    id: crypto.randomUUID(),
    name: "Demo User",
    email: DEMO_EMAIL,
    passwordHash: hashPassword(DEMO_PASSWORD),
    createdAt: now,
  };
  // [company, role, location, workMode, salary, source, appliedOffset, status, stageReached, tags, followUpOffset|null, notes]
  const rows = [
    ["Northwind Analytics", "Data Analyst", "Remote — India", "Remote", "₹6–9 LPA", "LinkedIn", -42, "Offer", "Offer", ["sql", "python", "priority"], null, "Demo seed data. Offer received — comparing total compensation."],
    ["Contoso Retail Group", "Data Quality Analyst", "Remote — India", "Remote", "₹5–7 LPA", "Naukri", -35, "Interview", "Interview", ["sql", "data-quality"], 1, "Demo seed data. Round 2: SQL window functions + data validation case."],
    ["Fabrikam Health", "Junior Data Analyst", "Hyderabad", "Hybrid", "₹4–6 LPA", "Company site", -28, "Interview", "Interview", ["excel", "power-bi"], -1, "Demo seed data. Panel interview done; chase recruiter for feedback."],
    ["Adventure Works", "Business Analyst (Data)", "Remote — India", "Remote", "₹7–10 LPA", "Referral", -24, "Screening", "Screening", ["python", "stakeholders"], 0, "Demo seed data. Recruiter screen booked; prepare metrics story."],
    ["Tailspin Toys", "Data Analyst", "Bengaluru", "Hybrid", "₹5–8 LPA", "LinkedIn", -21, "Screening", "Screening", ["sql", "tableau"], 3, "Demo seed data. Take-home dashboard due this week."],
    ["Wide World Importers", "Reporting Analyst", "Remote — India", "Remote", "₹4–5 LPA", "Indeed", -18, "Applied", "Applied", ["excel", "sql"], 5, "Demo seed data."],
    ["Proseware Fintech", "Data Analyst", "Remote — India", "Remote", "₹8–12 LPA", "LinkedIn", -15, "Applied", "Applied", ["python", "fintech", "priority"], -2, "Demo seed data. No response yet — send a polite follow-up."],
    ["Litware Logistics", "Operations Data Analyst", "Chennai", "Onsite", "₹4–6 LPA", "Naukri", -12, "Applied", "Applied", ["sql"], 6, "Demo seed data."],
    ["Fourth Coffee", "Data Quality Analyst", "Remote — India", "Remote", "₹5–6 LPA", "Company site", -9, "Applied", "Applied", ["data-quality", "python"], 7, "Demo seed data. Emphasised validation checks in cover note."],
    ["Graphic Design Institute", "Junior BI Analyst", "Remote — India", "Remote", "₹4–5 LPA", "Indeed", -6, "Applied", "Applied", ["power-bi"], null, "Demo seed data."],
    ["Lucerne Publishing", "Data Analyst", "Pune", "Hybrid", "₹5–7 LPA", "Referral", -4, "Saved", "", ["sql", "python"], null, "Demo seed data. Tailor résumé before applying."],
    ["Humongous Insurance", "Claims Data Analyst", "Remote — India", "Remote", "₹6–8 LPA", "LinkedIn", -2, "Saved", "", ["excel"], null, "Demo seed data."],
    ["Coho Vineyard", "Data Analyst", "Remote — India", "Remote", "₹4–6 LPA", "Naukri", -31, "Rejected", "Interview", ["sql"], null, "Demo seed data. Reached final round; asked for feedback."],
    ["Margie's Travel", "Reporting Analyst", "Remote — India", "Remote", "₹3–5 LPA", "Indeed", -26, "Rejected", "Screening", ["excel"], null, "Demo seed data."],
    ["Wingtip Toys", "Data Entry Analyst", "Hyderabad", "Onsite", "₹3–4 LPA", "Naukri", -20, "Withdrawn", "Applied", [], null, "Demo seed data. Withdrew — role was onsite-only."],
  ];
  const applications = rows.map(([company, role, location, workMode, salary, source, applied, status, stage, tags, follow, notes]) => ({
    id: crypto.randomUUID(),
    userId: demo.id,
    company, role, location, workMode, salary, source,
    appliedDate: isoDaysFromNow(applied),
    status,
    stageReached: FUNNEL_STAGES.includes(stage) ? stage : "",
    tags, notes,
    followUpDate: follow === null ? "" : isoDaysFromNow(follow),
    jobUrl: "",
    createdAt: now,
    updatedAt: now,
  }));
  return { version: 2, users: [demo], sessions: [], applications };
}

class Store {
  constructor(dataFile) {
    this.dataFile = dataFile;
    this.data = this.#load();
  }

  #load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.dataFile, "utf8"));
      if (parsed && Array.isArray(parsed.users) && Array.isArray(parsed.applications)) {
        parsed.sessions = Array.isArray(parsed.sessions) ? parsed.sessions : [];
        return parsed;
      }
      throw new Error("unexpected data file shape");
    } catch (err) {
      if (err.code !== "ENOENT") {
        // Never silently destroy a corrupt file: move it aside, then reseed.
        const backup = `${this.dataFile}.corrupt-${Date.now()}`;
        try { fs.renameSync(this.dataFile, backup); console.error(`Data file unreadable (${err.message}); backed up to ${backup}`); }
        catch { console.error(`Data file unreadable (${err.message}); reseeding`); }
      }
      const seeded = seedData();
      this.data = seeded;
      this.save();
      return seeded;
    }
  }

  save() {
    fs.mkdirSync(path.dirname(this.dataFile), { recursive: true });
    const tmp = `${this.dataFile}.tmp-${process.pid}`;
    const fd = fs.openSync(tmp, "w", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(this.data, null, 2));
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.dataFile); // atomic on the same filesystem
  }

  // -- users -------------------------------------------------------------
  findUserByEmail(email) { return this.data.users.find((u) => u.email === email) || null; }
  findUserById(id) { return this.data.users.find((u) => u.id === id) || null; }
  addUser(user) { this.data.users.push(user); this.save(); return user; }

  // -- sessions ----------------------------------------------------------
  addSession(session) { this.data.sessions.push(session); this.save(); }
  findSession(tokenHash) {
    const s = this.data.sessions.find((x) => x.tokenHash === tokenHash);
    if (!s) return null;
    if (new Date(s.expiresAt).getTime() <= Date.now()) {
      this.data.sessions = this.data.sessions.filter((x) => x !== s);
      this.save();
      return null;
    }
    return s;
  }
  removeSession(tokenHash) {
    this.data.sessions = this.data.sessions.filter((x) => x.tokenHash !== tokenHash);
    this.save();
  }

  // -- applications (always scoped to an owner) ---------------------------
  applicationsFor(userId) { return this.data.applications.filter((a) => a.userId === userId); }
  findApplication(userId, id) {
    return this.data.applications.find((a) => a.id === id && a.userId === userId) || null;
  }
  addApplication(app) { this.data.applications.push(app); this.save(); return app; }
  addApplications(apps) { this.data.applications.push(...apps); this.save(); return apps; }
  updateApplication(app) { app.updatedAt = new Date().toISOString(); this.save(); return app; }
  removeApplication(userId, id) {
    const i = this.data.applications.findIndex((a) => a.id === id && a.userId === userId);
    if (i === -1) return null;
    const [removed] = this.data.applications.splice(i, 1);
    this.save();
    return removed;
  }
}

module.exports = { Store, seedData, DEMO_EMAIL, DEMO_PASSWORD };
