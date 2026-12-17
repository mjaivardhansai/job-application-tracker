"use strict";
/** Input validation + normalisation. Every failure raises ApiError(400, …)
 *  with per-field details so clients can highlight the offending inputs. */
const { STATUSES, WORK_MODES } = require("./constants");

class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}
const badRequest = (message, details) => new ApiError(400, "VALIDATION_ERROR", message, details);

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidDateString(s) {
  if (!DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}
const todayIso = () => new Date().toISOString().slice(0, 10);

function validateCredentials(body, { requireName }) {
  const errors = {};
  const name = typeof body.name === "string" ? body.name.trim() : "";
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const password = typeof body.password === "string" ? body.password : "";
  if (requireName && (name.length < 2 || name.length > 80)) errors.name = "name must be 2–80 characters";
  if (!EMAIL_RE.test(email) || email.length > 254) errors.email = "a valid email address is required";
  if (requireName) {
    if (password.length < 8 || password.length > 128) errors.password = "password must be 8–128 characters";
    else if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) errors.password = "password must contain a letter and a number";
  } else if (!password) errors.password = "password is required";
  if (Object.keys(errors).length) throw badRequest("Invalid credentials", errors);
  return { name, email, password };
}

function normaliseTags(input, errors) {
  if (input === undefined || input === null || input === "") return [];
  const raw = Array.isArray(input) ? input : String(input).split(/[;,]/);
  const tags = [...new Set(raw.map((t) => String(t).trim().toLowerCase()).filter(Boolean))];
  if (tags.length > 10) errors.tags = "at most 10 tags are allowed";
  if (tags.some((t) => t.length > 30)) errors.tags = "each tag must be at most 30 characters";
  return tags;
}

/**
 * Validate/normalise an application payload.
 * `partial: true` (PATCH) only validates fields that are present and merges
 * onto `existing`. Returns a clean object containing only known fields —
 * unknown fields (e.g. a forged userId) are dropped, never stored.
 */
function validateApplication(body, { partial = false, existing = {} } = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw badRequest("Request body must be a JSON object");
  }
  const errors = {};
  const out = { ...existing };
  const has = (k) => Object.prototype.hasOwnProperty.call(body, k) && body[k] !== undefined;

  const strField = (key, { required = false, max = 200, fallback = "" } = {}) => {
    if (!has(key)) { if (!partial && !(key in out)) out[key] = fallback; return; }
    const value = body[key] === null ? "" : String(body[key]).trim();
    if (required && !value) errors[key] = `${key} is required`;
    else if (value.length > max) errors[key] = `${key} must be at most ${max} characters`;
    else out[key] = value;
  };

  strField("company", { required: true, max: 120 });
  strField("role", { required: true, max: 120 });
  strField("location", { max: 120 });
  strField("salary", { max: 80 });
  strField("source", { max: 80 });
  strField("notes", { max: 5000 });

  if (has("workMode")) {
    const wm = String(body.workMode).trim();
    const match = WORK_MODES.find((m) => m.toLowerCase() === wm.toLowerCase());
    if (!match) errors.workMode = `workMode must be one of: ${WORK_MODES.join(", ")}`;
    else out.workMode = match;
  } else if (!partial && !out.workMode) out.workMode = "Remote";

  if (has("status")) {
    const st = String(body.status).trim();
    const match = STATUSES.find((s) => s.toLowerCase() === st.toLowerCase());
    if (!match) errors.status = `status must be one of: ${STATUSES.join(", ")}`;
    else out.status = match;
  } else if (!partial && !out.status) out.status = "Applied";

  for (const key of ["appliedDate", "followUpDate"]) {
    if (has(key)) {
      const v = body[key] === null ? "" : String(body[key]).trim();
      if (v && !isValidDateString(v)) errors[key] = `${key} must be a valid YYYY-MM-DD date`;
      else out[key] = v;
    } else if (!partial && !(key in out)) out[key] = key === "appliedDate" ? todayIso() : "";
  }

  if (has("jobUrl")) {
    const v = body.jobUrl === null ? "" : String(body.jobUrl).trim();
    if (v) {
      let ok = false;
      try { const u = new URL(v); ok = u.protocol === "http:" || u.protocol === "https:"; } catch { ok = false; }
      if (!ok || v.length > 2048) errors.jobUrl = "jobUrl must be a valid http(s) URL";
    }
    if (!errors.jobUrl) out.jobUrl = v;
  } else if (!partial && !("jobUrl" in out)) out.jobUrl = "";

  if (has("tags")) out.tags = normaliseTags(body.tags, errors);
  else if (!partial && !out.tags) out.tags = [];

  if (!partial) {
    if (!out.company) errors.company = "company is required";
    if (!out.role) errors.role = "role is required";
  }
  if (Object.keys(errors).length) throw badRequest("Validation failed", errors);
  return out;
}

module.exports = { ApiError, badRequest, validateCredentials, validateApplication, isValidDateString, todayIso };
