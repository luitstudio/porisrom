// Fails unless a captured Vitest log proves that the intended integration suite really executed:
//   * the named spec file reported a passing line with at least the minimum number of tests,
//   * overall passed tests >= minimum and every test that was collected passed,
//   * zero failed, skipped or todo tests and zero failed or skipped test files.
// Integration suites use `describe.skipIf(...)`, so a mis-wired environment would otherwise turn them
// into a silent green no-op. A minimum (not an exact count) lets new tests be added without editing CI,
// while any skipped test still fails the run.
//
//   node scripts/ci/assert-vitest-summary.mjs --log <file> --label "<name>" --min <count> --suite <spec path>
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const option = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");

export function parseSummary(text) {
  const plain = stripAnsi(text);
  const section = (title) => {
    const match = plain.match(new RegExp(`^\\s*${title}\\s+(.+?)\\s+\\((\\d+)\\)\\s*$`, "m"));
    if (!match) return null;
    const counts = { failed: 0, passed: 0, skipped: 0, todo: 0 };
    for (const [, n, kind] of match[1].matchAll(/(\d+)\s+(failed|passed|skipped|todo)/g)) counts[kind] = Number(n);
    return { ...counts, total: Number(match[2]) };
  };
  return { files: section("Test Files"), tests: section("Tests") };
}

/** Test count reported for a fully passing spec file line such as `✓ test/x.spec.ts (29 tests) 120ms`. */
export function suiteTestCount(text, suite) {
  const escaped = suite.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const line = new RegExp(`^\\s*[✓✔√]\\s+(?:\\S*/)?${escaped}\\s+\\((\\d+) tests?\\)`, "m");
  const match = stripAnsi(text).match(line);
  return match ? Number(match[1]) : null;
}

export function evaluate(text, { min, suite }) {
  const problems = [];
  const { files, tests } = parseSummary(text);
  if (!tests) return ["no Vitest 'Tests' summary line found in the log"];
  if (!files) problems.push("no Vitest 'Test Files' summary line found in the log");
  if (tests.passed < min) problems.push(`expected at least ${min} passed tests, found ${tests.passed}`);
  if (tests.total !== tests.passed) problems.push(`${tests.total} tests collected but only ${tests.passed} passed`);
  for (const kind of ["failed", "skipped", "todo"]) if (tests[kind] !== 0) problems.push(`${tests[kind]} test(s) ${kind}`);
  if (files) {
    for (const kind of ["failed", "skipped"]) if (files[kind] !== 0) problems.push(`${files[kind]} test file(s) ${kind}`);
    if (files.passed < 1) problems.push("no test file passed");
  }
  const executed = suiteTestCount(text, suite);
  if (executed === null) problems.push(`intended suite '${suite}' has no passing line in the log (not executed, partly skipped or failed)`);
  else if (executed < min) problems.push(`intended suite '${suite}' ran ${executed} tests, expected at least ${min}`);
  return problems;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const log = option("--log"), label = option("--label"), suite = option("--suite"), min = Number(option("--min"));
  if (!log || !label || !suite || !Number.isInteger(min) || min < 1) {
    console.error('Usage: assert-vitest-summary.mjs --log <file> --label "<name>" --min <count> --suite <spec path>');
    process.exit(2);
  }
  let text = "";
  try { text = readFileSync(log, "utf8"); } catch { /* reported below as a missing summary */ }
  const problems = evaluate(text, { min, suite });
  const t = parseSummary(text).tests;
  const md = [
    `## ${label}`, "",
    "| Suite | Minimum | Passed | Failed | Skipped | Todo | Result |", "|---|---|---|---|---|---|---|",
    `| \`${suite}\` | ${min} | ${t?.passed ?? "?"} | ${t?.failed ?? "?"} | ${t?.skipped ?? "?"} | ${t?.todo ?? "?"} | ${problems.length === 0 ? "PASS" : "**FAIL**"} |`,
    "", ...problems.map((p) => `- ${p}`), "",
  ].join("\n");
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  console.log(md);
  if (problems.length > 0) {
    for (const p of problems) console.error(`::error title=${label}::${p}`);
    // Diagnostics: the tail of the captured log (Vitest output only; the harness never prints credentials).
    const tail = stripAnsi(text).split(/\r?\n/).filter((l) => l.trim()).slice(-25).join("\n").slice(-1800);
    console.error(`::error title=${label} (last log lines)::${tail.replaceAll("%", "%25").replaceAll("\r", "%0D").replaceAll("\n", "%0A")}`);
    process.exit(1);
  }
}
