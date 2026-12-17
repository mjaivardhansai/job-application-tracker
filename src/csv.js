"use strict";
/** Minimal, correct CSV reader/writer (RFC 4180 style quoting). */

function escapeCell(value) {
  const s = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function toCsv(rows, columns) {
  const lines = [columns.map((c) => escapeCell(c.label)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => escapeCell(c.value(row))).join(","));
  return lines.join("\r\n") + "\r\n";
}

/**
 * Parse CSV text into an array of string arrays.
 * Handles quoted cells, escaped quotes (""), commas and newlines inside quotes,
 * and both LF / CRLF line endings. Throws on an unterminated quoted cell.
 */
function parseCsv(text) {
  if (typeof text !== "string") throw new Error("CSV input must be text");
  const src = text.replace(/^\uFEFF/, ""); // strip BOM (Excel exports)
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < src.length; i++) {
    const ch = src[i];
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { cell += '"'; i++; }
        else inQuotes = false;
      } else cell += ch;
    } else if (ch === '"') {
      if (cell === "") inQuotes = true;
      else cell += ch;
    } else if (ch === ",") {
      row.push(cell); cell = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && src[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      rows.push(row); row = [];
    } else cell += ch;
  }
  if (inQuotes) throw new Error("unterminated quoted cell in CSV");
  if (cell !== "" || row.length > 0) { row.push(cell); rows.push(row); }
  // Drop fully-empty trailing rows.
  return rows.filter((r) => r.some((c) => c.trim() !== ""));
}

module.exports = { escapeCell, toCsv, parseCsv };
