// Dependency security gate for CI.
//
//   node scripts/ci/dependency-audit.mjs [--fail-on critical|high]
//
// Two audits are run and three views are reported:
// * FULL audit (`pnpm audit`): every dependency in the lockfile, production and development together.
//   Reported for completeness; it does not gate.
// * PRODUCTION audit (`pnpm audit --prod`): the GATE. The script exits 1 when the production tree
//   contains an advisory at or above the --fail-on severity (default: critical). Remaining
//   lower-severity production findings are reported but do not fail the run.
// * DEVELOPMENT-ONLY view: advisories present in the full audit and absent from the production audit.
//   (`pnpm audit --dev` is deliberately not used: it also lists packages shared with production, so its
//   totals overlap with the production gate and would mislabel production findings as development.)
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
  const flag = scope === "full" ? [] : [`--${scope}`];
  const result = spawnSync(windows ? "pnpm.cmd" : "pnpm", ["audit", ...flag, "--json"], {
    encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: windows,
  });
  let report;
  try { report = JSON.parse(result.stdout); } catch { report = null; }
  // `pnpm audit` exits 1 when it finds vulnerabilities, so the exit code alone is not a failure signal.
  // A usable report always carries per-severity totals.
  const totals = report?.metadata?.vulnerabilities;
  if (!totals || typeof totals !== "object" || !report.advisories) {
    console.error(`pnpm audit (${scope}) did not return a usable report (exit ${result.status}).`);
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

const full = audit("full");
const prod = audit("prod");
const prodKeys = new Set(prod.advisories.map((a) => `${a.module}|${a.url}`));
const devOnlyAdvisories = full.advisories.filter((a) => !prodKeys.has(`${a.module}|${a.url}`));
const dev = { advisories: devOnlyAdvisories, counts: Object.fromEntries(SEVERITIES.map((s) => [s, devOnlyAdvisories.filter((a) => a.severity === s).length])) };

mkdirSync("tmp/audit", { recursive: true });
writeFileSync(join("tmp/audit", "full.json"), JSON.stringify(full.report, null, 2));
writeFileSync(join("tmp/audit", "prod.json"), JSON.stringify(prod.report, null, 2));
writeFileSync(join("tmp/audit", "dev-only-advisories.json"), JSON.stringify(dev.advisories, null, 2));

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
  `Gate: **production-only audit, fail on ${failOn}${failOn === "high" ? " or above" : ""}**. The full audit and the development-only view are reported for visibility and do not gate.`,
  "",
  `| Scope | ${SEVERITIES.join(" | ")} |`,
  `|---|${SEVERITIES.map(() => "---").join("|")}|`,
  row("Full dependency audit (production + development, report only)", full.counts),
  row("Production audit (**gate**)", prod.counts),
  row("Development-only (in full audit, not in production; report only)", dev.counts),
  "",
  blocking.length === 0
    ? `**Gate result: PASS** — no production advisory at ${failOn}${failOn === "high" ? " or above" : ""} severity.`
    : `**Gate result: FAIL** — ${blocking.length} production advisor${blocking.length === 1 ? "y" : "ies"} at ${failOn}${failOn === "high" ? " or above" : ""} severity.`,
  "",
  "<details><summary>Production findings (gate scope, all severities)</summary>", "", list(prod.advisories), "</details>",
  "",
  "<details><summary>Development-only findings (report only)</summary>", "", list(dev.advisories), "</details>",
  "",
  "<details><summary>Full audit findings (production + development, report only)</summary>", "", list(full.advisories), "</details>",
  "",
].join("\n");

if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
console.log(md);
if (blocking.length > 0) {
  for (const a of blocking) console.error(`::error title=Production dependency ${a.severity}::${a.module}: ${a.title} (${a.url})`);
  process.exit(1);
}
