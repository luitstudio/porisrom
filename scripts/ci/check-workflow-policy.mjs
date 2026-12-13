// Static policy guard for .github/workflows/*.yml (text-based, no YAML dependency, no network).
//   node scripts/ci/check-workflow-policy.mjs
//
// Enforces: every external action pinned to a full commit SHA (with a version comment), explicit
// top-level `permissions`, top-level `concurrency`, a `timeout-minutes` on every job, and no
// `pull_request_target` / `write-all` / any `write` permission / `secrets: inherit`. Does not touch the network.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const dir = ".github/workflows";
const problems = [];
const files = readdirSync(dir).filter((f) => /\.ya?ml$/.test(f));
if (files.length === 0) problems.push(`no workflows found in ${dir}`);

for (const file of files) {
  const text = readFileSync(join(dir, file), "utf8");
  const lines = text.split(/\r?\n/);
  const fail = (message) => problems.push(`${file}: ${message}`);

  lines.forEach((line, index) => {
    const uses = line.match(/^\s*-?\s*uses:\s*(\S+)(.*)$/);
    if (uses) {
      const [, ref, rest] = uses;
      if (!ref.startsWith("./") && !/^[\w.-]+\/[\w./-]+@[0-9a-f]{40}$/.test(ref)) fail(`line ${index + 1}: action is not pinned to a full commit SHA: ${ref}`);
      else if (!ref.startsWith("./") && !/#\s*v\d/.test(rest)) fail(`line ${index + 1}: pinned action needs a '# vX.Y.Z' comment so Dependabot can update it: ${ref}`);
    }
    if (/pull_request_target/.test(line) && !/^\s*#/.test(line)) fail(`line ${index + 1}: pull_request_target is not allowed`);
    if (/^\s+[a-z-]+:\s*write\s*(#.*)?$/.test(line)) fail(`line ${index + 1}: write permission is not allowed (read-only workflow): ${line.trim()}`);
    if (/permissions:\s*write-all/.test(line) || /secrets:\s*inherit/.test(line)) fail(`line ${index + 1}: forbidden broad permission/secret inheritance`);
  });

  if (!/^permissions:/m.test(text)) fail("missing top-level `permissions:`");
  if (!/^concurrency:/m.test(text)) fail("missing top-level `concurrency:`");

  // Job blocks: two-space-indented keys directly under `jobs:`.
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start === -1) { fail("no `jobs:` section"); continue; }
  const jobs = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (/^\S/.test(lines[i]) && lines[i].trim() !== "") break;
    const match = lines[i].match(/^  ([A-Za-z0-9_-]+):\s*$/);
    if (match) jobs.push({ id: match[1], from: i, body: [] });
    else if (jobs.length) jobs.at(-1).body.push(lines[i]);
  }
  for (const job of jobs) {
    if (!job.body.some((l) => /^    timeout-minutes:\s*\d+/.test(l))) fail(`job '${job.id}' has no timeout-minutes`);
  }
  const ids = new Set(jobs.map((j) => j.id));
  for (const job of jobs) {
    const needs = job.body.find((l) => /^    needs:/.test(l));
    if (!needs) continue;
    for (const dep of needs.replace(/^    needs:/, "").match(/[A-Za-z0-9_-]+/g) ?? []) {
      if (!ids.has(dep)) fail(`job '${job.id}' needs unknown job '${dep}'`);
    }
  }
}

if (problems.length) { for (const p of problems) console.error(`policy violation: ${p}`); process.exit(1); }
console.log(`workflow policy OK (${files.length} workflow file(s))`);
