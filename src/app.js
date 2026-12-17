"use strict";
/**
 * HTTP layer: routing, auth guard, JSON error envelope, security headers,
 * request logging, body-size limits and static file serving.
 * Zero dependencies — node:http only. `createApp()` returns a server that is
 * not yet listening, so tests can bind an ephemeral port with a temp store.
 */
const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const { Store } = require("./store");
const auth = require("./auth");
const { ApiError, badRequest, validateCredentials, validateApplication } = require("./validation");
const { computeStats, followUps, impliedStage } = require("./analytics");
const { toCsv, parseCsv } = require("./csv");
const { STATUSES, FUNNEL_STAGES, WORK_MODES } = require("./constants");

const PUBLIC_DIR = path.join(__dirname, "..", "public");
const MAX_BODY_BYTES = 1024 * 1024; // 1 MiB — plenty for JSON + CSV imports
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
};

const CSV_COLUMNS = [
  { label: "company", value: (a) => a.company },
  { label: "role", value: (a) => a.role },
  { label: "location", value: (a) => a.location },
  { label: "workMode", value: (a) => a.workMode },
  { label: "salary", value: (a) => a.salary },
  { label: "source", value: (a) => a.source },
  { label: "appliedDate", value: (a) => a.appliedDate },
  { label: "status", value: (a) => a.status },
  { label: "tags", value: (a) => (a.tags || []).join(";") },
  { label: "followUpDate", value: (a) => a.followUpDate },
  { label: "jobUrl", value: (a) => a.jobUrl },
  { label: "notes", value: (a) => a.notes },
];
const CSV_HEADER_ALIASES = {
  company: "company", role: "role", title: "role", position: "role",
  location: "location", workmode: "workMode", "work mode": "workMode", mode: "workMode",
  salary: "salary", source: "source", applieddate: "appliedDate", "applied date": "appliedDate",
  dateapplied: "appliedDate", status: "status", tags: "tags",
  followupdate: "followUpDate", "follow-up date": "followUpDate", "follow up date": "followUpDate",
  joburl: "jobUrl", url: "jobUrl", link: "jobUrl", notes: "notes", note: "notes",
};

function securityHeaders(res) {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'"
  );
}

function sendJson(res, status, body, extraHeaders = {}) {
  const payload = JSON.stringify(body);
  res.writeHead(status, { "Content-Type": "application/json; charset=utf-8", ...extraHeaders });
  res.end(payload);
}
function sendError(res, err) {
  const status = err instanceof ApiError ? err.status : 500;
  const body = {
    error: {
      code: err instanceof ApiError ? err.code : "INTERNAL_ERROR",
      message: status === 500 ? "Internal server error" : err.message,
      ...(err.details ? { details: err.details } : {}),
    },
  };
  if (status === 500) console.error(err);
  sendJson(res, status, body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooLarge = false;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY_BYTES) { tooLarge = true; chunks.length = 0; return; } // discard, keep draining
      if (!tooLarge) chunks.push(chunk);
    });
    req.on("end", () => {
      if (tooLarge) reject(new ApiError(413, "PAYLOAD_TOO_LARGE", `Request body exceeds ${MAX_BODY_BYTES} bytes`));
      else resolve(Buffer.concat(chunks).toString("utf8"));
    });
    req.on("error", reject);
  });
}
async function readJson(req) {
  const raw = await readBody(req);
  if (!raw.trim()) return {};
  try { return JSON.parse(raw); }
  catch { throw badRequest("Request body is not valid JSON"); }
}

const publicUser = (u) => ({ id: u.id, name: u.name, email: u.email, createdAt: u.createdAt });
const publicApplication = (a) => {
  const { userId, ...rest } = a; // never leak ownership internals to clients
  return rest;
};

/** Advance stageReached when a status moves further down the funnel. */
function applyStatus(app) {
  const implied = impliedStage(app.status);
  const current = FUNNEL_STAGES.indexOf(app.stageReached || "");
  if (implied > current) app.stageReached = FUNNEL_STAGES[implied];
  return app;
}

function createApp(options = {}) {
  const dataFile = options.dataFile
    || process.env.DATA_FILE
    || path.join(__dirname, "..", "data", "data.json");
  const store = new Store(dataFile);
  const sessionTtlSeconds = (Number(process.env.SESSION_TTL_DAYS) || 7) * 24 * 60 * 60;
  const secureCookies = process.env.COOKIE_SECURE === "1" || process.env.NODE_ENV === "production";
  const quiet = options.quiet ?? process.env.NODE_ENV === "test";

  // Simple per-IP login throttle (in-memory; resets on restart).
  const loginAttempts = new Map();
  function throttleLogin(ip) {
    const now = Date.now();
    const entry = loginAttempts.get(ip) || { count: 0, windowStart: now };
    if (now - entry.windowStart > 15 * 60 * 1000) { entry.count = 0; entry.windowStart = now; }
    entry.count++;
    loginAttempts.set(ip, entry);
    if (entry.count > 20) throw new ApiError(429, "RATE_LIMITED", "Too many login attempts; try again later");
  }

  function currentUser(req) {
    const token = auth.parseCookies(req.headers.cookie).session;
    if (!token) return null;
    const session = store.findSession(auth.hashToken(token));
    if (!session) return null;
    return store.findUserById(session.userId);
  }
  function requireUser(req) {
    const user = currentUser(req);
    if (!user) throw new ApiError(401, "UNAUTHENTICATED", "You must be signed in");
    return user;
  }
  function startSession(res, user) {
    const token = auth.createSessionToken();
    store.addSession({
      tokenHash: auth.hashToken(token),
      userId: user.id,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + sessionTtlSeconds * 1000).toISOString(),
    });
    res.setHeader("Set-Cookie", auth.sessionCookie(token, sessionTtlSeconds, secureCookies));
  }

  // -- route handlers ----------------------------------------------------
  async function handleAuth(req, res, action) {
    if (action === "register") {
      const { name, email, password } = validateCredentials(await readJson(req), { requireName: true });
      if (store.findUserByEmail(email)) {
        throw new ApiError(409, "EMAIL_TAKEN", "An account with this email already exists");
      }
      const user = store.addUser({
        id: crypto.randomUUID(), name, email,
        passwordHash: auth.hashPassword(password),
        createdAt: new Date().toISOString(),
      });
      startSession(res, user);
      return sendJson(res, 201, { user: publicUser(user) });
    }
    if (action === "login") {
      throttleLogin(req.socket.remoteAddress || "unknown");
      const { email, password } = validateCredentials(await readJson(req), { requireName: false });
      const user = store.findUserByEmail(email);
      // Verify against a dummy hash for unknown emails to blunt user-enumeration timing.
      const ok = auth.verifyPassword(password, user ? user.passwordHash : auth.hashPassword("dummy-password-1"));
      if (!user || !ok) throw new ApiError(401, "INVALID_CREDENTIALS", "Invalid email or password");
      startSession(res, user);
      return sendJson(res, 200, { user: publicUser(user) });
    }
    if (action === "logout") {
      const token = auth.parseCookies(req.headers.cookie).session;
      if (token) store.removeSession(auth.hashToken(token));
      res.setHeader("Set-Cookie", auth.clearSessionCookie(secureCookies));
      return sendJson(res, 200, { ok: true });
    }
    if (action === "me") {
      return sendJson(res, 200, { user: publicUser(requireUser(req)) });
    }
    throw new ApiError(404, "NOT_FOUND", "Route not found");
  }

  function listApplications(req, url) {
    const user = requireUser(req);
    const q = (url.searchParams.get("q") || "").trim().toLowerCase();
    const status = url.searchParams.get("status") || "";
    const tag = (url.searchParams.get("tag") || "").trim().toLowerCase();
    const workMode = url.searchParams.get("workMode") || "";
    const sort = url.searchParams.get("sort") || "appliedDate";
    const order = url.searchParams.get("order") === "asc" ? 1 : -1;
    const page = Math.max(1, parseInt(url.searchParams.get("page"), 10) || 1);
    const pageSize = Math.min(100, Math.max(1, parseInt(url.searchParams.get("pageSize"), 10) || 20));

    if (status && !STATUSES.includes(status)) throw badRequest(`status filter must be one of: ${STATUSES.join(", ")}`);
    if (workMode && !WORK_MODES.includes(workMode)) throw badRequest(`workMode filter must be one of: ${WORK_MODES.join(", ")}`);
    const sortKeys = { appliedDate: "appliedDate", company: "company", role: "role", status: "status", followUpDate: "followUpDate", createdAt: "createdAt", updatedAt: "updatedAt" };
    if (!sortKeys[sort]) throw badRequest(`sort must be one of: ${Object.keys(sortKeys).join(", ")}`);

    let items = store.applicationsFor(user.id);
    if (status) items = items.filter((a) => a.status === status);
    if (workMode) items = items.filter((a) => a.workMode === workMode);
    if (tag) items = items.filter((a) => (a.tags || []).includes(tag));
    if (q) {
      items = items.filter((a) =>
        [a.company, a.role, a.location, a.source, a.notes, ...(a.tags || [])]
          .join(" ").toLowerCase().includes(q));
    }
    const key = sortKeys[sort];
    items = [...items].sort((a, b) => String(a[key] || "").localeCompare(String(b[key] || "")) * order);

    const total = items.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const pageItems = items.slice((page - 1) * pageSize, page * pageSize);
    return {
      data: pageItems.map(publicApplication),
      pagination: { page, pageSize, total, totalPages, hasNext: page < totalPages, hasPrev: page > 1 },
    };
  }

  async function createApplication(req, res) {
    const user = requireUser(req);
    const fields = validateApplication(await readJson(req));
    const now = new Date().toISOString();
    const app = applyStatus({
      id: crypto.randomUUID(), userId: user.id, stageReached: "",
      ...fields, createdAt: now, updatedAt: now,
    });
    store.addApplication(app);
    return sendJson(res, 201, { data: publicApplication(app) });
  }

  async function updateApplication(req, res, id) {
    const user = requireUser(req);
    const existing = store.findApplication(user.id, id);
    if (!existing) throw new ApiError(404, "NOT_FOUND", "Application not found");
    const body = await readJson(req);
    const { id: _id, userId: _u, stageReached: _s, createdAt: _c, ...editable } = existing;
    const fields = validateApplication(body, { partial: req.method === "PATCH", existing: editable });
    Object.assign(existing, fields);
    applyStatus(existing);
    store.updateApplication(existing);
    return sendJson(res, 200, { data: publicApplication(existing) });
  }

  function exportCsv(req, res) {
    const user = requireUser(req);
    const items = [...store.applicationsFor(user.id)]
      .sort((a, b) => (b.appliedDate || "").localeCompare(a.appliedDate || ""));
    const csv = toCsv(items, CSV_COLUMNS);
    res.writeHead(200, {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="job-applications.csv"',
    });
    res.end(csv);
  }

  async function importCsv(req, res) {
    const user = requireUser(req);
    const contentType = req.headers["content-type"] || "";
    let text;
    if (contentType.includes("application/json")) {
      const body = await readJson(req);
      text = typeof body.csv === "string" ? body.csv : "";
      if (!text) throw badRequest('JSON import body must contain a "csv" string');
    } else {
      text = await readBody(req);
    }
    let rows;
    try { rows = parseCsv(text); }
    catch (err) { throw badRequest(`Could not parse CSV: ${err.message}`); }
    if (rows.length < 1) throw badRequest("CSV is empty");

    const headers = rows[0].map((h) => CSV_HEADER_ALIASES[h.trim().toLowerCase()] || null);
    if (!headers.includes("company") || !headers.includes("role")) {
      throw badRequest("CSV header must include at least 'company' and 'role' columns");
    }
    if (rows.length - 1 > 1000) throw badRequest("CSV import is limited to 1000 rows per file");

    const imported = [];
    const errors = [];
    const now = new Date().toISOString();
    rows.slice(1).forEach((cells, i) => {
      const rowNumber = i + 2; // 1-based, including the header row
      const raw = {};
      headers.forEach((field, col) => { if (field) raw[field] = (cells[col] ?? "").trim(); });
      try {
        const fields = validateApplication(raw);
        imported.push(applyStatus({
          id: crypto.randomUUID(), userId: user.id, stageReached: "",
          ...fields, createdAt: now, updatedAt: now,
        }));
      } catch (err) {
        errors.push({ row: rowNumber, message: err.message, details: err.details || null });
      }
    });
    if (imported.length) store.addApplications(imported);
    return sendJson(res, 200, { imported: imported.length, failed: errors.length, errors });
  }

  const routes = [
    { method: "GET", pattern: /^\/api\/health$/, handler: (req, res) => sendJson(res, 200, { status: "ok", uptimeSeconds: Math.round(process.uptime()) }) },
    { method: "POST", pattern: /^\/api\/auth\/(register|login|logout)$/, handler: (req, res, m) => handleAuth(req, res, m[1]) },
    { method: "GET", pattern: /^\/api\/auth\/me$/, handler: (req, res) => handleAuth(req, res, "me") },
    { method: "GET", pattern: /^\/api\/applications$/, handler: (req, res, m, url) => sendJson(res, 200, listApplications(req, url)) },
    { method: "POST", pattern: /^\/api\/applications$/, handler: createApplication },
    {
      method: "GET", pattern: /^\/api\/applications\/([^/]+)$/,
      handler: (req, res, m) => {
        const app = store.findApplication(requireUser(req).id, decodeURIComponent(m[1]));
        if (!app) throw new ApiError(404, "NOT_FOUND", "Application not found");
        return sendJson(res, 200, { data: publicApplication(app) });
      },
    },
    { method: "PUT", pattern: /^\/api\/applications\/([^/]+)$/, handler: (req, res, m) => updateApplication(req, res, decodeURIComponent(m[1])) },
    { method: "PATCH", pattern: /^\/api\/applications\/([^/]+)$/, handler: (req, res, m) => updateApplication(req, res, decodeURIComponent(m[1])) },
    {
      method: "DELETE", pattern: /^\/api\/applications\/([^/]+)$/,
      handler: (req, res, m) => {
        const removed = store.removeApplication(requireUser(req).id, decodeURIComponent(m[1]));
        if (!removed) throw new ApiError(404, "NOT_FOUND", "Application not found");
        return sendJson(res, 200, { data: publicApplication(removed) });
      },
    },
    {
      method: "GET", pattern: /^\/api\/(stats|analytics)$/,
      handler: (req, res) => {
        const stats = computeStats(store.applicationsFor(requireUser(req).id));
        stats.followUps.items = stats.followUps.items.map(publicApplication);
        return sendJson(res, 200, { data: stats });
      },
    },
    {
      method: "GET", pattern: /^\/api\/(follow-ups|reminders)$/,
      handler: (req, res, m, url) => {
        const withinDays = Math.min(60, Math.max(0, parseInt(url.searchParams.get("withinDays"), 10) || 7));
        const items = followUps(store.applicationsFor(requireUser(req).id), { withinDays });
        return sendJson(res, 200, { data: items.map(publicApplication) });
      },
    },
    { method: "GET", pattern: /^\/api\/export\.csv$/, handler: exportCsv },
    { method: "POST", pattern: /^\/api\/import$/, handler: importCsv },
  ];

  function serveStatic(req, res, url) {
    const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const filePath = path.resolve(PUBLIC_DIR, requested);
    if (!filePath.startsWith(PUBLIC_DIR + path.sep) && filePath !== path.join(PUBLIC_DIR, "index.html")) {
      throw new ApiError(404, "NOT_FOUND", "Not found");
    }
    fs.readFile(filePath, (err, content) => {
      if (err) return sendError(res, new ApiError(404, "NOT_FOUND", "Not found"));
      res.writeHead(200, {
        "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
        "Cache-Control": filePath.endsWith("index.html") ? "no-cache" : "public, max-age=3600",
      });
      res.end(req.method === "HEAD" ? undefined : content);
    });
  }

  const server = http.createServer(async (req, res) => {
    const started = Date.now();
    securityHeaders(res);
    res.on("finish", () => {
      if (!quiet) console.log(`${req.method} ${req.url} ${res.statusCode} ${Date.now() - started}ms`);
    });
    try {
      const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
      if (url.pathname.startsWith("/api/")) {
        const pathMatches = routes.filter((r) => r.pattern.test(url.pathname));
        const route = pathMatches.find((r) => r.method === req.method);
        if (!route) {
          if (pathMatches.length) {
            res.setHeader("Allow", [...new Set(pathMatches.map((r) => r.method))].join(", "));
            throw new ApiError(405, "METHOD_NOT_ALLOWED", `${req.method} is not allowed on ${url.pathname}`);
          }
          throw new ApiError(404, "NOT_FOUND", "Route not found");
        }
        await route.handler(req, res, url.pathname.match(route.pattern), url);
        return;
      }
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.setHeader("Allow", "GET, HEAD");
        throw new ApiError(405, "METHOD_NOT_ALLOWED", `${req.method} is not allowed here`);
      }
      serveStatic(req, res, url);
    } catch (err) {
      if (!res.headersSent) sendError(res, err);
      else res.end();
    }
  });

  server.store = store;
  return server;
}

module.exports = { createApp, CSV_COLUMNS };
