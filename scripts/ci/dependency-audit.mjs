// Dependency security gate for CI.
//
//   node scripts/ci/dependency-audit.mjs [--fail-on critical|high]
//
// * Production dependencies (`pnpm audit --prod`) are the GATE: the script exits 1 when the
//   production tree contains an advisory at or above the --fail-on severity (default: critical).
//   Remaining lower-severity production findings are reported but do not fail the run.
// * Development-tooling dependencies (`pnpm audit --dev`) are reported separately and never gate.
// * The gate fails CLOSED: if the audit endpoint is unreachable or returns something this script
//   cannot parse, the run fails (exit 2) rather than reporting a clean result.
import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const SEVERITIES = ["critical", "high", "moderate", "low", "info"];
const args = process.argv.slice(2);
const failOnIndex = args.indexOf("--fail-on");
const failOn = failOnIndex === -1 ? "critical" : args[failOnIndex + 1];
if (!["critical", "high"].includes(failOn)) {
  console.error("--fail-on must be 'critical' or 'high'");
  process.exit(2);
}

const windows = process.platform === "win32";
function audit(scope) {
  const result = spawnSync(windows ? "pnpm.cmd" : "pnpm", ["audit", `--${scope}`, "--json"], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: windows,
  });
  let report;
  try { report = JSON.parse(result.stdout); } catch { report = null; }
  // `pnpm audit` exits 1 when it finds vulnerabilities, so the exit code alone is not a failure signal.
  // A usable report always carries per-severity totals.
  const totals = report?.metadata?.vulnerabilities;
  if (!totals || typeof totals !== "object" || !report.advisories) {
    console.error(`pnpm audit --${scope} did not return a usable report (exit ${result.status}).`);
    console.error(String(result.stderr || result.stdout || "").slice(0, 2000));
    process.exit(2);
  }
  const advisories = Object.values(report.advisories).map((a) => ({
    severity: a.severity, module: a.module_name, title: a.title, url: a.url,
    vulnerable: a.vulnerable_versions, patched: a.patched_versions,
    paths: [...new Set((a.findings ?? []).flatMap((f) => f.paths ?? []))].length,
  }));
  const counts = Object.fromEntries(SEVERITIES.map((s) => [s, Number(totals[s] ?? 0)]));
  // Cross-check the totals against the advisory list so a malformed `metadata` cannot hide findings.
  for (const s of SEVERITIES) {
    const listed = advisories.filter((a) => a.severity === s).length;
    if (listed > counts[s]) counts[s] = listed;
  }
  return { scope, report, advisories, counts };
}

const prod = audit("prod");
const dev = audit("dev");

mkdirSync("tmp/audit", { recursive: true });
writeFileSync(join("tmp/audit", "prod.json"), JSON.stringify(prod.report, null, 2));
writeFileSync(join("tmp/audit", "dev.json"), JSON.stringify(dev.report, null, 2));

const rank = (s) => SEVERITIES.indexOf(s);
const gateSeverities = SEVERITIES.slice(0, rank(failOn) + 1);
const blocking = prod.advisories.filter((a) => gateSeverities.includes(a.severity));

const row = (label, c) => `| ${label} | ${SEVERITIES.map((s) => c[s]).join(" | ")} |`;
const list = (advisories) => advisories.length === 0 ? "_None._\n" :
  ["| Severity | Package | Advisory | Vulnerable | Patched | Paths |", "|---|---|---|---|---|---|",
    ...[...advisories].sort((a, b) => rank(a.severity) - rank(b.severity) || a.module.localeCompare(b.module))
      .map((a) => `| ${a.severity} | \`${a.module}\` | [${a.title.replaceAll("|", "\\|")}](${a.url}) | \`${a.vulnerable}\` | \`${a.patched}\` | ${a.paths} |`)].join("\n") + "\n";

const md = [
  "## Dependency security",
  "",
  `Gate: **production dependencies, fail on ${failOn}${failOn === "high" ? " or above" : ""}**. Development tooling is reported separately and does not gate.`,
  "",
  `| Scope | ${SEVERITIES.join(" | ")} |`,
  `|---|${SEVERITIES.map(() => "---").join("|")}|`,
  row("Production (gate)", prod.counts),
  row("Development tooling (report only)", dev.counts),
  "",
  blocking.length === 0
    ? `**Gate result: PASS** — no production advisory at ${failOn}${failOn === "high" ? " or above" : ""} severity.`
    : `**Gate result: FAIL** — ${blocking.length} production advisor${blocking.length === 1 ? "y" : "ies"} at ${failOn}${failOn === "high" ? " or above" : ""} severity.`,
  "",
  "<details><summary>Production findings (all severities)</summary>", "", list(prod.advisories), "</details>",
  "",
  "<details><summary>Development-tooling findings (report only)</summary>", "", list(dev.advisories), "</details>",
  "",
].join("\n");

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
console.log(md);
if (blocking.length > 0) {
  for (const a of blocking) console.error(`::error title=Production dependency ${a.severity}::${a.module}: ${a.title} (${a.url})`);
  process.exit(1);
}
