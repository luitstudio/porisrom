import assert from "node:assert/strict";
import { test } from "node:test";
import { evaluate as aggregate } from "./aggregate-result.mjs";
import { evaluate, parseSummary, suiteTestCount } from "./assert-vitest-summary.mjs";

const SUITE = "test/storage-maintenance-postgres.spec.ts";
const log = ({ line = ` ✓ ${SUITE} (29 tests) 120ms`, files = " Test Files  1 passed (1)", tests = "      Tests  29 passed (29)" } = {}) =>
  `\n RUN  v3.2.7\n\n${line}\n\n${files}\n${tests}\n   Duration  9.1s\n`;
const check = (text, min = 29) => evaluate(text, { min, suite: SUITE });

test("accepts a passing run that meets the minimum", () => {
  assert.deepEqual(check(log()), []);
});

test("accepts more tests than the minimum (new tests need no CI edit)", () => {
  assert.deepEqual(check(log({ line: ` ✓ ${SUITE} (31 tests) 120ms`, tests: "      Tests  31 passed (31)" })), []);
});

test("understands ANSI-coloured reporter output", () => {
  const coloured = `\u001b[32m✓\u001b[39m ${SUITE} \u001b[2m(\u001b[22m\u001b[2m29 tests\u001b[22m\u001b[2m)\u001b[22m\u001b[32m 10\u001b[2mms\u001b[22m\u001b[39m\n` +
    "\u001b[2m Test Files \u001b[22m \u001b[1m\u001b[32m1 passed\u001b[39m\u001b[22m\u001b[90m (1)\u001b[39m\n" +
    "\u001b[2m      Tests \u001b[22m \u001b[1m\u001b[32m29 passed\u001b[39m\u001b[22m\u001b[90m (29)\u001b[39m\n";
  assert.deepEqual(check(coloured), []);
});

test("rejects fewer tests than the minimum", () => {
  assert.ok(check(log({ line: ` ✓ ${SUITE} (28 tests) 1ms`, tests: "      Tests  28 passed (28)" })).length > 0);
});

test("rejects skipped tests so a mis-wired environment cannot pass silently", () => {
  const problems = check(log({ line: ` ✓ ${SUITE} (29 tests | 1 skipped) 1ms`, tests: "      Tests  29 passed | 1 skipped (30)" }));
  assert.ok(problems.some((p) => p.includes("skipped")));
});

test("rejects a fully skipped suite", () => {
  assert.ok(check(log({ line: ` ↓ ${SUITE} (29 tests | 29 skipped)`, files: " Test Files  1 skipped (1)", tests: "      Tests  29 skipped (29)" })).length >= 3);
});

test("rejects failures and todo tests", () => {
  assert.ok(check(log({ line: ` ❯ ${SUITE} (29 tests | 1 failed) 1ms`, files: " Test Files  1 failed (1)", tests: "      Tests  1 failed | 28 passed (29)" })).some((p) => p.includes("failed")));
  assert.ok(check(log({ tests: "      Tests  29 passed | 2 todo (31)" })).some((p) => p.includes("todo")));
});

test("rejects a green run in which the intended suite never executed", () => {
  const other = log({ line: " ✓ test/some-other.spec.ts (40 tests) 1ms", tests: "      Tests  40 passed (40)" });
  assert.ok(check(other).some((p) => p.includes("not executed")));
});

test("rejects a log with no Vitest summary", () => {
  assert.ok(check("harness crashed before tests").length > 0);
});

test("suite lookup accepts a path prefix and ignores unrelated files", () => {
  assert.equal(suiteTestCount(` ✓ apps/backend/${SUITE} (16 tests) 2ms`, SUITE), 16);
  assert.equal(suiteTestCount(" ✓ test/other.spec.ts (5 tests)", SUITE), null);
  assert.deepEqual(parseSummary(log()).tests, { failed: 0, passed: 29, skipped: 0, todo: 0, total: 29 });
});

test("aggregate gate passes only when every job succeeded", () => {
  const all = { plan: { result: "success" }, verify: { result: "success" }, images: { result: "success" } };
  assert.equal(aggregate(all).ok, true);
});

test("aggregate gate never treats a skipped job as success", () => {
  const result = aggregate({ plan: { result: "success" }, verify: { result: "success" }, images: { result: "skipped" } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.bad, ["images"]);
});

test("aggregate gate fails on failed, cancelled and missing results", () => {
  for (const state of ["failure", "cancelled", undefined]) {
    assert.equal(aggregate({ plan: { result: "success" }, verify: { result: state } }).ok, false);
  }
  assert.equal(aggregate({}).ok, false);
  assert.equal(aggregate(undefined).ok, false);
});

test("aggregate gate fails when the plan itself did not succeed", () => {
  assert.equal(aggregate({ plan: { result: "failure" }, verify: { result: "skipped" } }).ok, false);
});
