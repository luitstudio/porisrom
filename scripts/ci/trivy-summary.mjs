// Summarises a Trivy JSON report for one image. REPORT-ONLY: vulnerability findings never change the exit code.
// A missing, empty or malformed report means the scanner did NOT run correctly and exits 1, so a scanner
// execution failure can never be mistaken for "no findings" (or for "findings").
//
//   node scripts/ci/trivy-summary.mjs --report <trivy.json> --target <name> [--reference <image@digest>]
import { appendFileSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const SEVERITIES = ["CRITICAL", "HIGH"];

export function summarize(report) {
  if (!report || typeof report !== "object" || typeof report.SchemaVersion !== "number" || typeof report.ArtifactName !== "string") {
    throw new Error("not a Trivy report (missing SchemaVersion/ArtifactName)");
  }
  const findings = [];
  for (const result of report.Results ?? []) {
    for (const v of result.Vulnerabilities ?? []) {
      if (SEVERITIES.includes(v.Severity)) findings.push({ id: v.VulnerabilityID, pkg: v.PkgName, installed: v.InstalledVersion, fixed: v.FixedVersion || "", severity: v.Severity, target: result.Target, cls: result.Class || "" });
    }
  }
  const count = (severity, pred = () => true) => findings.filter((f) => f.severity === severity && pred(f)).length;
  return {
    findings,
    critical: count("CRITICAL"), high: count("HIGH"),
    criticalFixable: count("CRITICAL", (f) => f.fixed), highFixable: count("HIGH", (f) => f.fixed),
    os: findings.filter((f) => f.cls === "os-pkgs").length, app: findings.filter((f) => f.cls === "lang-pkgs").length,
  };
}

export function render(target, reference, s) {
  const rows = [...s.findings].sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity) || a.pkg.localeCompare(b.pkg)).slice(0, 25)
    .map((f) => `| ${f.severity} | ${f.id} | \`${f.pkg}\` | \`${f.installed}\` | ${f.fixed ? `\`${f.fixed}\`` : "none"} | ${f.cls || "-"} |`);
  return [
    `### Vulnerability scan \`${target}\` (report-only)`, "",
    reference ? `Scanned: \`${reference}\`` : "", "",
    "The scanner ran successfully. Findings below do **not** fail this job in the current phase.", "",
    "| Severity | Total | With a fix available | OS packages | Application packages |", "|---|---|---|---|---|",
    `| CRITICAL | ${s.critical} | ${s.criticalFixable} | - | - |`, `| HIGH | ${s.high} | ${s.highFixable} | - | - |`,
    `| **Both** | ${s.critical + s.high} | ${s.criticalFixable + s.highFixable} | ${s.os} | ${s.app} |`, "",
    s.findings.length ? ["<details><summary>Findings (first 25, critical first)</summary>", "", "| Severity | ID | Package | Installed | Fixed in | Class |", "|---|---|---|---|---|---|", ...rows, "", "</details>"].join("\n") : "_No critical or high findings._", "",
  ].join("\n");
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  const option = (name) => { const i = args.indexOf(name); return i === -1 ? undefined : args[i + 1]; };
  const file = option("--report"), target = option("--target") ?? "image";
  let summary;
  try { summary = summarize(JSON.parse(readFileSync(file, "utf8"))); }
  catch (error) {
    console.error(`::error title=Scanner execution failure (${target})::Trivy did not produce a usable report: ${error.message}. This is a scanner failure, not a vulnerability finding.`);
    process.exit(1);
  }
  const md = render(target, option("--reference"), summary);
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
  console.log(md);
  if (summary.critical + summary.high > 0) console.log(`::warning title=Vulnerabilities in ${target} (report-only)::${summary.critical} critical, ${summary.high} high (${summary.criticalFixable + summary.highFixable} with a fix available). Not failing the job in this phase.`);
}
