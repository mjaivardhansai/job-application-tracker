"use strict";
/* Job Application Tracker — vanilla JS SPA (no frameworks, no CDN).
   All user data is HTML-escaped before rendering (XSS-safe by construction). */

const STATUSES = ["Saved", "Applied", "Screening", "Interview", "Offer", "Rejected", "Withdrawn"];
const BOARD_COLUMNS = ["Saved", "Applied", "Screening", "Interview", "Offer", "Rejected"];
const VIEW_META = {
  dashboard: ["Dashboard", "Your pipeline at a glance"],
  board: ["Kanban board", "Drag cards to move applications through the pipeline"],
  table: ["Applications", "Search, filter, sort and manage every application"],
};

const state = {
  user: null,
  view: "dashboard",
  authMode: "login",
  applications: [],        // full list for board/dashboard tags (pageSize=100 pages merged)
  tablePage: 1,
  tableTotalPages: 1,
};

const $ = (id) => document.getElementById(id);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const todayIso = () => new Date().toISOString().slice(0, 10);
const fmtDate = (iso) => {
  if (!iso) return "—";
  const d = new Date(`${iso}T00:00:00`);
  return Number.isNaN(d) ? iso : d.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
};
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

function toast(message, kind = "") {
  const el = document.createElement("div");
  el.className = `toast ${kind}`;
  el.textContent = message;
  $("toasts").appendChild(el);
  setTimeout(() => el.remove(), 4200);
}

/** fetch wrapper: JSON in/out, consistent server error envelope, 401 => auth screen. */
async function api(path, options = {}) {
  const res = await fetch(path, {
    credentials: "same-origin",
    headers: options.body && typeof options.body === "string" && !options.raw
      ? { "Content-Type": "application/json" } : (options.headers || {}),
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Request failed (${res.status})`;
    const details = data?.error?.details;
    const err = new Error(details ? `${message}: ${Object.values(details).join("; ")}` : message);
    err.status = res.status;
    if (res.status === 401 && state.user) showAuth();
    throw err;
  }
  return data;
}
const apiJson = (path, method, body) => api(path, { method, body: JSON.stringify(body) });

/* ── Auth ─────────────────────────────────────────────────────────────── */
function setAuthMode(mode) {
  state.authMode = mode;
  $("tab-login").classList.toggle("active", mode === "login");
  $("tab-register").classList.toggle("active", mode === "register");
  $("tab-login").setAttribute("aria-selected", mode === "login");
  $("tab-register").setAttribute("aria-selected", mode === "register");
  $("field-name").hidden = mode === "login";
  $("auth-hint").hidden = mode === "login";
  $("auth-submit").textContent = mode === "login" ? "Sign in" : "Create account";
  $("auth-password").autocomplete = mode === "login" ? "current-password" : "new-password";
  $("auth-error").hidden = true;
}
function showAuth() {
  state.user = null;
  $("app-shell").hidden = true;
  $("auth-screen").hidden = false;
}
async function enterApp(user) {
  state.user = user;
  $("auth-screen").hidden = true;
  $("app-shell").hidden = false;
  $("user-name").textContent = user.name;
  $("user-email").textContent = user.email;
  $("user-avatar").textContent = (user.name || "?").trim().charAt(0).toUpperCase();
  await refresh();
}
async function submitAuth(email, password, name) {
  const btn = $("auth-submit");
  btn.disabled = true;
  $("auth-error").hidden = true;
  try {
    const path = state.authMode === "login" ? "/api/auth/login" : "/api/auth/register";
    const { user } = await apiJson(path, "POST", { name, email, password });
    toast(state.authMode === "login" ? `Welcome back, ${user.name}` : "Account created — welcome!", "success");
    await enterApp(user);
  } catch (err) {
    const box = $("auth-error");
    box.textContent = err.message;
    box.hidden = false;
  } finally { btn.disabled = false; }
}

/* ── Data loading ─────────────────────────────────────────────────────── */
async function fetchAllApplications() {
  const q = $("global-search").value.trim();
  const params = new URLSearchParams({ pageSize: "100", sort: "appliedDate", order: "desc" });
  if (q) params.set("q", q);
  const first = await api(`/api/applications?${params}`);
  let items = first.data;
  for (let page = 2; page <= first.pagination.totalPages; page++) {
    params.set("page", page);
    items = items.concat((await api(`/api/applications?${params}`)).data);
  }
  return items;
}

async function refresh() {
  $("loading").hidden = false;
  try {
    const [statsRes, apps] = await Promise.all([api("/api/stats"), fetchAllApplications()]);
    state.applications = apps;
    renderDashboard(statsRes.data);
    renderBoard();
    renderTagList();
    await renderTable();
  } catch (err) {
    if (err.status !== 401) toast(err.message, "error");
  } finally { $("loading").hidden = true; }
}

/* ── Dashboard ────────────────────────────────────────────────────────── */
function followState(app) {
  if (!app.followUpDate || ["Rejected", "Withdrawn"].includes(app.status)) return "";
  if (app.followUpDate < todayIso()) return "overdue";
  if (app.followUpDate === todayIso()) return "due-today";
  const soon = new Date(); soon.setDate(soon.getDate() + 7);
  return app.followUpDate <= soon.toISOString().slice(0, 10) ? "due-soon" : "";
}
const followLabel = { overdue: "Overdue", "due-today": "Due today", "due-soon": "Due soon" };

function renderDashboard(stats) {
  const cards = [
    { label: "Total applications", value: stats.total, note: `${stats.active} still active`, cls: "accent" },
    { label: "Response rate", value: `${stats.responseRate}%`, note: "Reached screening or beyond" },
    { label: "Interview rate", value: `${stats.interviewRate}%`, note: "Reached interview stage" },
    { label: "Offers", value: stats.byStatus.Offer || 0, note: `${stats.offerRate}% of applied roles` },
    { label: "Follow-ups overdue", value: stats.followUps.overdue,
      note: `${stats.followUps.dueToday} due today · ${stats.followUps.dueSoon} due soon`,
      cls: stats.followUps.overdue ? "alert" : "" },
    { label: "Remote roles", value: stats.remote, note: "Work mode = Remote" },
  ];
  $("stat-cards").innerHTML = cards.map((c) => `
    <div class="stat-card ${c.cls || ""}">
      <div class="stat-label">${esc(c.label)}</div>
      <div class="stat-value">${esc(c.value)}</div>
      <div class="stat-note">${esc(c.note)}</div>
    </div>`).join("");

  // Funnel
  const maxFunnel = Math.max(1, ...stats.funnel.map((f) => f.count));
  $("funnel").innerHTML = stats.total === 0
    ? `<p class="empty-note">No applications yet — add one to start your funnel.</p>`
    : stats.funnel.map((f) => `
      <div class="bar-row">
        <span class="bar-label">${esc(f.stage)}</span>
        <span class="bar-track"><span class="bar-fill" style="display:block;width:${(f.count / maxFunnel) * 100}%"></span></span>
        <span class="bar-meta">${f.count} · ${f.conversionFromApplied}%</span>
      </div>`).join("");

  // Weekly chart (inline SVG, no chart library)
  const weeks = stats.applicationsPerWeek;
  const maxCount = Math.max(1, ...weeks.map((w) => w.count));
  const W = 560, H = 190, padB = 26, padT = 18, bw = W / weeks.length;
  const bars = weeks.map((w, i) => {
    const h = ((H - padB - padT) * w.count) / maxCount;
    const x = i * bw + bw * 0.22, y = H - padB - h;
    const label = new Date(`${w.weekStart}T00:00:00`).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    return `<rect x="${x}" y="${y}" width="${bw * 0.56}" height="${Math.max(h, 2)}" rx="5" fill="#4f46e5" opacity="${0.45 + 0.55 * (w.count / maxCount)}">
              <title>Week of ${esc(label)}: ${w.count} application(s)</title></rect>
            <text x="${x + bw * 0.28}" y="${y - 5}" text-anchor="middle" font-weight="700">${w.count}</text>
            <text x="${x + bw * 0.28}" y="${H - 8}" text-anchor="middle">${esc(label)}</text>`;
  }).join("");
  $("weekly-chart").innerHTML =
    `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Bar chart of applications per week">${bars}</svg>`;

  // Status distribution
  const maxStatus = Math.max(1, ...Object.values(stats.byStatus));
  $("status-dist").innerHTML = STATUSES.map((s) => `
    <div class="bar-row">
      <span class="bar-label"><span class="badge badge-${s.toLowerCase()}">${s}</span></span>
      <span class="bar-track"><span class="bar-fill" style="display:block;width:${((stats.byStatus[s] || 0) / maxStatus) * 100}%"></span></span>
      <span class="bar-meta">${stats.byStatus[s] || 0}</span>
    </div>`).join("");

  // Reminders
  const items = stats.followUps.items;
  $("reminders").innerHTML = items.length === 0
    ? `<p class="empty-note">✓ Nothing due in the next 7 days. You're on top of it.</p>`
    : items.map((a) => `
      <div class="reminder">
        <div class="reminder-main">
          <strong>${esc(a.company)} — ${esc(a.role)}</strong>
          <small>Follow up ${esc(fmtDate(a.followUpDate))} · ${esc(a.status)}</small>
        </div>
        <span class="pill pill-${esc(a.followUpState)}">${esc(followLabel[a.followUpState] || a.followUpState)}</span>
        <button class="btn btn-ghost btn-sm" data-edit="${esc(a.id)}" type="button">Open</button>
      </div>`).join("");
}

/* ── Kanban board ─────────────────────────────────────────────────────── */
function cardHtml(app) {
  const fs = followState(app);
  return `
  <article class="kanban-card" draggable="true" data-id="${esc(app.id)}" aria-label="${esc(app.company)} ${esc(app.role)}">
    <strong>${esc(app.company)}</strong>
    <span class="role">${esc(app.role)}</span>
    <div class="kanban-meta">
      ${app.location ? `<span>⌖ ${esc(app.location)}</span>` : ""}
      ${app.salary ? `<span>${esc(app.salary)}</span>` : ""}
      <span>Applied ${esc(fmtDate(app.appliedDate))}</span>
      ${fs ? `<span class="follow-flag ${fs === "overdue" ? "overdue" : "due"}">⚑ ${esc(followLabel[fs])} ${esc(fmtDate(app.followUpDate))}</span>` : ""}
    </div>
    ${app.tags?.length ? `<div style="margin-top:8px">${app.tags.map((t) => `<span class="tag">${esc(t)}</span>`).join("")}</div>` : ""}
    <div class="kanban-foot">
      <select data-move="${esc(app.id)}" aria-label="Move ${esc(app.company)} to status">
        ${STATUSES.map((s) => `<option ${s === app.status ? "selected" : ""}>${s}</option>`).join("")}
      </select>
      <button class="btn btn-ghost btn-sm" data-edit="${esc(app.id)}" type="button">Edit</button>
    </div>
  </article>`;
}

function renderBoard() {
  $("board").innerHTML = BOARD_COLUMNS.map((status) => {
    const items = state.applications.filter((a) => a.status === status);
    return `
    <section class="column" data-status="${status}" aria-label="${status} column">
      <div class="column-head"><h3>${status}</h3><span class="column-count">${items.length}</span></div>
      ${items.length ? items.map(cardHtml).join("") : `<p class="column-empty">Drop cards here</p>`}
    </section>`;
  }).join("");

  document.querySelectorAll(".kanban-card").forEach((card) => {
    card.addEventListener("dragstart", (e) => {
      card.classList.add("dragging");
      e.dataTransfer.setData("text/plain", card.dataset.id);
      e.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => card.classList.remove("dragging"));
  });
  document.querySelectorAll(".column").forEach((col) => {
    col.addEventListener("dragover", (e) => { e.preventDefault(); col.classList.add("drag-over"); });
    col.addEventListener("dragleave", () => col.classList.remove("drag-over"));
    col.addEventListener("drop", async (e) => {
      e.preventDefault();
      col.classList.remove("drag-over");
      const id = e.dataTransfer.getData("text/plain");
      if (id) await moveApplication(id, col.dataset.status);
    });
  });
}

async function moveApplication(id, status) {
  const app = state.applications.find((a) => a.id === id);
  if (!app || app.status === status) return;
  try {
    await apiJson(`/api/applications/${id}`, "PATCH", { status });
    toast(`${app.company} moved to ${status}`, "success");
    await refresh();
  } catch (err) { toast(err.message, "error"); await refresh(); }
}

/* ── Table ────────────────────────────────────────────────────────────── */
function renderTagList() {
  const tags = [...new Set(state.applications.flatMap((a) => a.tags || []))].sort();
  $("tag-list").innerHTML = tags.map((t) => `<option value="${esc(t)}">`).join("");
}

async function renderTable() {
  const params = new URLSearchParams({
    page: state.tablePage, pageSize: "10",
    sort: $("sort-by").value, order: $("sort-order").value,
  });
  const q = $("global-search").value.trim();
  if (q) params.set("q", q);
  if ($("filter-status").value) params.set("status", $("filter-status").value);
  if ($("filter-mode").value) params.set("workMode", $("filter-mode").value);
  if ($("filter-tag").value.trim()) params.set("tag", $("filter-tag").value.trim().toLowerCase());

  const { data, pagination } = await api(`/api/applications?${params}`);
  state.tableTotalPages = pagination.totalPages;
  $("table-empty").hidden = data.length > 0;
  $("table-body").innerHTML = data.map((a) => {
    const fs = followState(a);
    return `<tr>
      <td class="cell-main"><strong>${esc(a.company)}</strong><small>${esc(a.role)}${a.source ? ` · via ${esc(a.source)}` : ""}</small></td>
      <td><span class="badge badge-${a.status.toLowerCase()}">${esc(a.status)}</span></td>
      <td>${esc(a.location || "—")}<br><span class="cell-muted">${esc(a.workMode)}</span></td>
      <td>${esc(a.salary || "—")}</td>
      <td>${esc(fmtDate(a.appliedDate))}</td>
      <td class="${fs === "overdue" ? "follow-overdue" : fs ? "follow-due" : ""}">
        ${a.followUpDate ? `${esc(fmtDate(a.followUpDate))}${fs ? `<br><small>${esc(followLabel[fs])}</small>` : ""}` : "—"}</td>
      <td>${(a.tags || []).map((t) => `<span class="tag">${esc(t)}</span>`).join("") || "—"}</td>
      <td><div class="row-actions">
        ${a.jobUrl ? `<a class="btn btn-ghost btn-sm" href="${esc(a.jobUrl)}" target="_blank" rel="noopener noreferrer">Job ↗</a>` : ""}
        <button class="btn btn-ghost btn-sm" data-edit="${esc(a.id)}" type="button">Edit</button>
      </div></td>
    </tr>`;
  }).join("");
  $("page-info").textContent = pagination.total === 0
    ? "No results"
    : `Page ${pagination.page} of ${pagination.totalPages} · ${pagination.total} application(s)`;
  $("page-prev").disabled = !pagination.hasPrev;
  $("page-next").disabled = !pagination.hasNext;
}

/* ── Modal form ───────────────────────────────────────────────────────── */
function openModal(app = null) {
  $("modal-title").textContent = app ? `Edit — ${app.company}` : "Add application";
  $("f-id").value = app?.id || "";
  $("f-company").value = app?.company || "";
  $("f-role").value = app?.role || "";
  $("f-location").value = app?.location || "";
  $("f-workMode").value = app?.workMode || "Remote";
  $("f-salary").value = app?.salary || "";
  $("f-source").value = app?.source || "";
  $("f-appliedDate").value = app?.appliedDate || todayIso();
  $("f-status").value = app?.status || "Applied";
  $("f-followUpDate").value = app?.followUpDate || "";
  $("f-jobUrl").value = app?.jobUrl || "";
  $("f-tags").value = (app?.tags || []).join(", ");
  $("f-notes").value = app?.notes || "";
  $("delete-btn").hidden = !app;
  $("form-error").hidden = true;
  $("modal-backdrop").hidden = false;
  $("f-company").focus();
}
const closeModal = () => { $("modal-backdrop").hidden = true; };

async function saveApplication(e) {
  e.preventDefault();
  const id = $("f-id").value;
  const payload = {
    company: $("f-company").value.trim(),
    role: $("f-role").value.trim(),
    location: $("f-location").value.trim(),
    workMode: $("f-workMode").value,
    salary: $("f-salary").value.trim(),
    source: $("f-source").value.trim(),
    appliedDate: $("f-appliedDate").value,
    status: $("f-status").value,
    followUpDate: $("f-followUpDate").value,
    jobUrl: $("f-jobUrl").value.trim(),
    tags: $("f-tags").value.split(",").map((t) => t.trim()).filter(Boolean),
    notes: $("f-notes").value.trim(),
  };
  const btn = $("save-btn");
  btn.disabled = true; btn.textContent = "Saving…";
  try {
    if (id) await apiJson(`/api/applications/${id}`, "PUT", payload);
    else await apiJson("/api/applications", "POST", payload);
    toast(id ? "Application updated" : "Application added", "success");
    closeModal();
    await refresh();
  } catch (err) {
    const box = $("form-error");
    box.textContent = err.message;
    box.hidden = false;
  } finally { btn.disabled = false; btn.textContent = "Save application"; }
}

/* ── CSV import ───────────────────────────────────────────────────────── */
async function importCsvFile(file) {
  try {
    const text = await file.text();
    const result = await api("/api/import", {
      method: "POST", raw: true, body: text,
      headers: { "Content-Type": "text/csv" },
    });
    if (result.failed) {
      const first = result.errors.slice(0, 3).map((e) => `row ${e.row}`).join(", ");
      toast(`Imported ${result.imported}; ${result.failed} row(s) skipped (${first}…)`, "error");
    } else {
      toast(`Imported ${result.imported} application(s)`, "success");
    }
    await refresh();
  } catch (err) { toast(err.message, "error"); }
}

/* ── Wiring ───────────────────────────────────────────────────────────── */
function switchView(view) {
  state.view = view;
  document.querySelectorAll(".nav-item").forEach((b) => b.classList.toggle("active", b.dataset.view === view));
  for (const v of Object.keys(VIEW_META)) $(`view-${v}`).hidden = v !== view;
  [$("view-title").textContent, $("view-subtitle").textContent] = VIEW_META[view];
}

function init() {
  $("filter-status").innerHTML = `<option value="">All statuses</option>` +
    STATUSES.map((s) => `<option>${s}</option>`).join("");
  $("f-status").innerHTML = STATUSES.map((s) => `<option>${s}</option>`).join("");

  $("tab-login").addEventListener("click", () => setAuthMode("login"));
  $("tab-register").addEventListener("click", () => setAuthMode("register"));
  $("auth-form").addEventListener("submit", (e) => {
    e.preventDefault();
    submitAuth($("auth-email").value.trim(), $("auth-password").value, $("auth-name").value.trim());
  });
  $("demo-login").addEventListener("click", () => {
    setAuthMode("login");
    $("auth-email").value = "demo@example.com";
    $("auth-password").value = "Demo@1234";
    submitAuth("demo@example.com", "Demo@1234", "");
  });
  $("logout-btn").addEventListener("click", async () => {
    await api("/api/auth/logout", { method: "POST" }).catch(() => {});
    showAuth();
    toast("Signed out");
  });

  document.querySelectorAll(".nav-item").forEach((b) =>
    b.addEventListener("click", () => switchView(b.dataset.view)));
  $("add-btn").addEventListener("click", () => openModal());
  $("import-btn").addEventListener("click", () => $("import-file").click());
  $("import-file").addEventListener("change", (e) => {
    if (e.target.files[0]) importCsvFile(e.target.files[0]);
    e.target.value = "";
  });

  const onSearch = debounce(() => { state.tablePage = 1; refresh(); }, 300);
  $("global-search").addEventListener("input", onSearch);
  for (const id of ["filter-status", "filter-mode", "sort-by", "sort-order"]) {
    $(id).addEventListener("change", () => { state.tablePage = 1; renderTable().catch((e) => toast(e.message, "error")); });
  }
  $("filter-tag").addEventListener("input", debounce(() => {
    state.tablePage = 1; renderTable().catch((e) => toast(e.message, "error"));
  }, 300));
  $("clear-filters").addEventListener("click", () => {
    $("global-search").value = ""; $("filter-status").value = ""; $("filter-mode").value = "";
    $("filter-tag").value = ""; $("sort-by").value = "appliedDate"; $("sort-order").value = "desc";
    state.tablePage = 1; refresh();
  });
  $("page-prev").addEventListener("click", () => { if (state.tablePage > 1) { state.tablePage--; renderTable(); } });
  $("page-next").addEventListener("click", () => { if (state.tablePage < state.tableTotalPages) { state.tablePage++; renderTable(); } });

  // Delegated actions (edit buttons, move selects, modal helpers)
  document.addEventListener("click", (e) => {
    const edit = e.target.closest("[data-edit]");
    if (edit) {
      const app = state.applications.find((a) => a.id === edit.dataset.edit);
      if (app) openModal(app);
      return;
    }
    if (e.target.closest('[data-action="add"]')) openModal();
    if (e.target.closest('[data-action="close-modal"]')) closeModal();
  });
  document.addEventListener("change", (e) => {
    const move = e.target.closest("[data-move]");
    if (move) moveApplication(move.dataset.move, move.value);
  });

  $("app-form").addEventListener("submit", saveApplication);
  $("modal-close").addEventListener("click", closeModal);
  $("modal-backdrop").addEventListener("click", (e) => { if (e.target === e.currentTarget) closeModal(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModal(); });
  $("delete-btn").addEventListener("click", async () => {
    const id = $("f-id").value;
    const app = state.applications.find((a) => a.id === id);
    if (!id || !confirm(`Delete the application for ${app?.company || "this company"}? This cannot be undone.`)) return;
    try {
      await api(`/api/applications/${id}`, { method: "DELETE" });
      toast("Application deleted", "success");
      closeModal();
      await refresh();
    } catch (err) { toast(err.message, "error"); }
  });

  // Restore session if the cookie is still valid.
  api("/api/auth/me")
    .then(({ user }) => enterApp(user))
    .catch(() => showAuth());
}

document.addEventListener("DOMContentLoaded", init);
