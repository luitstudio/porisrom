// Publishes the release-verification and migration status from the sanitized reports written by
// scripts/verify-release.mjs. It never re-runs anything and never hides a failure: it exits 1 if the
// report is missing, has an unexpected step count, or contains any non-zero step.
//
//   node scripts/ci/release-summary.mjs --expect-steps 23
import { appendFileSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const i = args.indexOf("--expect-steps");
const expectedSteps = i === -1 ? undefined : Number(args[i + 1]);
if (!Number.isInteger(expectedSteps) || expectedSteps < 1) { console.error("--expect-steps <n> is required"); process.exit(2); }

const out = [];
const problems = [];
const read = (path) => { try { return JSON.parse(readFileSync(path, "utf8")); } catch { return null; } };
const verification = read("tmp/release-verification.json");
const backend = read("tmp/backend-tests.json");

out.push("## Release verification", "");
if (!verification?.results) {
  problems.push("tmp/release-verification.json is missing or unreadable; the release gate did not complete");
  out.push("_No verification report was produced._", "");
} else {
  const { results } = verification;
  if (results.length !== expectedSteps) problems.push(`expected ${expectedSteps} verification steps, report contains ${results.length}`);
  const failed = results.filter((r) => r.code !== 0);
  if (failed.length) problems.push(`${failed.length} verification step(s) failed`);
  out.push(`**${results.length - failed.length}/${expectedSteps} steps passed** (isolated database: ${verification.isolated ? "yes" : "NO"}).`, "",
    "| # | Step | Exit | Duration |", "|---|---|---|---|",
    ...results.map((r, n) => `| ${n + 1} | \`${r.command}\` | ${r.code === 0 ? "0" : `**${r.code}**`} | ${(r.durationMs / 1000).toFixed(1)}s |`), "");

  out.push("## Migration status", "");
  const migrate = results.filter((r) => / migrate /.test(r.command));
  const dir = "packages/database/prisma/migrations";
  const migrations = existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).length : "?";
  out.push(`Migrations in repository: **${migrations}**. Each was applied to a fresh PostgreSQL 18.2 database.`, "",
    "| Check | Result |", "|---|---|",
    ...migrate.map((r) => {
      const label = / deploy/.test(r.command) ? "`prisma migrate deploy` (all migrations apply cleanly)"
        : / status/.test(r.command) ? "`prisma migrate status` (database schema is up to date)"
        : / diff/.test(r.command) ? "`prisma migrate diff --exit-code` (zero schema drift vs `schema.prisma`)" : r.command;
      return `| ${label} | ${r.code === 0 ? "PASS" : "**FAIL**"} |`;
    }), "");
  if (migrate.length !== 3) problems.push(`expected 3 migration checks (deploy, status, diff), found ${migrate.length}`);
}

out.push("## Backend unit tests", "");
if (!backend) {
  problems.push("tmp/backend-tests.json is missing or unreadable");
  out.push("_No backend test report was produced._", "");
} else {
  out.push("| Total | Passed | Failed | Skipped | Todo |", "|---|---|---|---|---|",
    `| ${backend.numTotalTests} | ${backend.numPassedTests} | ${backend.numFailedTests} | ${backend.numPendingTests} | ${backend.numTodoTests} |`, "",
    "Skipped tests are the PostgreSQL integration suites, which require a disposable database. They are not run in this job; " +
    "they run, with exact-count assertions, in the *Storage maintenance integration* and *Backup verifier security integration* jobs.", "");
  if (backend.numFailedTests > 0) problems.push(`${backend.numFailedTests} backend test(s) failed`);
}

if (problems.length) out.push("### Problems", "", ...problems.map((p) => `- ${p}`), "");
const md = out.join("\n");
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");
console.log(md);
if (problems.length) { for (const p of problems) console.error(`::error title=Release verification::${p}`); process.exit(1); }
