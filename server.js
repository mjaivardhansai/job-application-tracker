#!/usr/bin/env node
"use strict";
/**
 * Job Application Tracker — entry point.
 * Run: `node server.js` (or `npm start`). Zero npm dependencies.
 * Config via environment: PORT, HOST, DATA_FILE, SESSION_TTL_DAYS, COOKIE_SECURE.
 */
const { createApp } = require("./src/app");

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || "0.0.0.0";

const server = createApp();
server.listen(PORT, HOST, () => {
  console.log(`Job Application Tracker listening on http://localhost:${PORT}`);
  console.log("Demo account (seed data): demo@example.com / Demo@1234");
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    console.log(`\n${signal} received — shutting down gracefully…`);
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(1), 5000).unref();
  });
}
