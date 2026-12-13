import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate, parseSummary } from "./assert-vitest-summary.mjs";

const log = (files, tests) => `\n RUN  v4\n\n${files}\n${tests}\n   Duration  9.1s\n`;

test("accepts exactly the expected number of passing tests", () => {
  const summary = parseSummary(log(" Test Files  1 passed (1)", "      Tests  29 passed (29)"));
  assert.deepEqual(evaluate(summary, 29), []);
});

test("understands ANSI-coloured reporter output", () => {
  const summary = parseSummary(log("\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[32m1 passed\u001b[39m\u001b[22m\u001b[90m (1)\u001b[39m", "\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m16 passed\u001b[39m\u001b[22m\u001b[90m (16)\u001b[39m"));
  assert.deepEqual(evaluate(summary, 16), []);
});

test("rejects skipped tests so a mis-wired environment cannot pass silently", () => {
  const summary = parseSummary(log(" Test Files  1 passed (1)", "      Tests  28 passed | 1 skipped (29)"));
  assert.ok(evaluate(summary, 29).some((p) => p.includes("skipped")));
});

test("rejects an entirely skipped suite", () => {
  const summary = parseSummary(log(" Test Files  1 skipped (1)", "      Tests  29 skipped (29)"));
  assert.ok(evaluate(summary, 29).length >= 2);
});

test("rejects failures", () => {
  const summary = parseSummary(log(" Test Files  1 failed (1)", "      Tests  1 failed | 28 passed (29)"));
  assert.ok(evaluate(summary, 29).some((p) => p.includes("failed")));
});

test("rejects a different test count in either direction", () => {
  assert.ok(evaluate(parseSummary(log(" Test Files  1 passed (1)", "      Tests  28 passed (28)")), 29).length > 0);
  assert.ok(evaluate(parseSummary(log(" Test Files  1 passed (1)", "      Tests  30 passed (30)")), 29).length > 0);
});

test("rejects a log with no Vitest summary", () => {
  assert.ok(evaluate(parseSummary("harness crashed before tests"), 29).length > 0);
});
