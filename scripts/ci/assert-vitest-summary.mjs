// Fails unless a captured Vitest log proves EXACTLY the expected number of tests ran and passed,
// with nothing failed, skipped, todo or filtered out. Integration suites use `describe.skipIf(...)`,
// so a mis-wired environment would otherwise turn them into a silent green no-op.
//
//   node scripts/ci/assert-vitest-summary.mjs --log <file> --label "<name>" --expect <count>
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };

export function parseSummary(text) {
  const plain = text.replace(/\u001b\[[0-9;]*m/g, "");
  const section = (title) => {
    const match = plain.match(new RegExp(`^\\s*${title}\\s+(.+?)\\s+\\((\\d+)\\)\\s*$`, "m"));
    if (!match) return null;
    const counts = { failed: 0, passed: 0, skipped: 0, todo: 0 };
    for (const [, n, kind] of match[1].matchAll(/(\d+)\s+(failed|passed|skipped|todo)/g)) counts[kind] = Number(n);
    return { ...counts, total: Number(match[2]) };
  };
  return { files: section("Test Files"), tests: section("Tests") };
}

export function evaluate(summary, expected) {
  const problems = [];
  const { files, tests } = summary;
  if (!tests) return ["no Vitest 'Tests' summary line found in the log"];
  if (!files) problems.push("no Vitest 'Test Files' summary line found in the log");
  if (tests.passed !== expected) problems.push(`expected ${expected} passed tests, found ${tests.passed}`);
  if (tests.total !== expected) problems.push(`expected ${expected} total tests, found ${tests.total}`);
  for (const kind of ["failed", "skipped", "todo"]) if (tests[kind] !== 0) problems.push(`${tests[kind]} test(s) ${kind}`);
  if (files) for (const kind of ["failed", "skipped"]) if (files[kind] !== 0) problems.push(`${files[kind]} test file(s) ${kind}`);
  return problems;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const log = option("--log"), label = option("--label"), expected = Number(option("--expect"));
  if (!log || !label || !Number.isInteger(expected) || expected < 1) {
    console.error('Usage: assert-vitest-summary.mjs --log <file> --label "<name>" --expect <count>');
    process.exit(2);
  }
  let text = "";
  try { text = readFileSync(log, "utf8"); } catch { /* reported below as a missing summary */ }
  const summary = parseSummary(text);
  const problems = evaluate(summary, expected);
  const t = summary.tests;
  const md = [
    `## ${label}`, "",
    "| Expected | Passed | Failed | Skipped | Todo | Result |", "|---|---|---|---|---|---|",
    `| ${expected} | ${t?.passed ?? "?"} | ${t?.failed ?? "?"} | ${t?.skipped ?? "?"} | ${t?.todo ?? "?"} | ${problems.length === 0 ? "PASS" : "**FAIL**"} |`,
    "", ...problems.map((p) => `- ${p}`), "",
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  console.log(md);
  if (problems.length > 0) {
    for (const p of problems) console.error(`::error title=${label}::${p}`);
    process.exit(1);
  }
}
