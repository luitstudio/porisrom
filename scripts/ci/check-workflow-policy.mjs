// Static policy guard for .github/workflows/*.yml (text-based, no YAML dependency, no network).
//   node scripts/ci/check-workflow-policy.mjs
//
// Enforces: every external action pinned to a full commit SHA (with a version comment), explicit
// top-level `permissions`, top-level `concurrency`, a `timeout-minutes` on every job, and no
// `pull_request_target` / `write-all` / `secrets: inherit` / any `write` permission other than job-level
// `packages: write` in publish-images.yml, which must be manual-dispatch only and use a protected environment. Does not touch the network.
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
    const write = line.match(/^(\s+)([a-z-]+):\s*write\s*(#.*)?$/);
    if (write) {
      // Write permissions exist only in jobs of the publishing workflow: `packages` (push/tag) and, for the keyless
      // signed provenance attestation, `id-token` and `attestations`. Nothing else, and never at workflow level.
      const allowed = file === "publish-images.yml" && ["packages", "id-token", "attestations"].includes(write[2]) && write[1].length >= 6;
      if (!allowed) fail(`line ${index + 1}: write permission is not allowed here: ${line.trim()}`);
    }
    if (/permissions:\s*write-all/.test(line) || /secrets:\s*inherit/.test(line)) fail(`line ${index + 1}: forbidden broad permission/secret inheritance`);
  });

  // Secrets may only be mapped into `env:` entries, never interpolated into shell text or arguments.
  lines.forEach((line, index) => {
    if (/\$\{\{\s*secrets\./.test(line) && !/^\s+[A-Z][A-Z0-9_]*:\s*\$\{\{\s*secrets\.[A-Z0-9_]+\s*\}\}\s*$/.test(line)) fail(`line ${index + 1}: secrets may only be assigned to an env variable: ${line.trim()}`);
  });
  if (file === "deploy.yml") {
    if (/StrictHostKeyChecking=(no|accept-new|off)/i.test(text)) fail("SSH host key checking must stay enabled and pinned");
    if (/UserKnownHostsFile=\/dev\/null/.test(text)) fail("SSH must use the pinned known_hosts file, not /dev/null");
    if (!/StrictHostKeyChecking=yes/.test(text)) fail("SSH must set StrictHostKeyChecking=yes");
    if (/cancel-in-progress:\s*true/.test(text)) fail("a started deployment must never be cancelled by a newer one");
    if (!/^    environment:[ \t]+\$\{\{ inputs\.environment \}\}[ \t]*$/m.test(text)) fail("the deploy job must run in the environment named by inputs.environment");
    if (/docker\/login-action|packages:\s*(read|write)|ghcr\.io/.test(text)) fail("the deploy workflow must hold no registry credential; the VPS pulls with its own read-only credential");
  }
  if (["publish-images.yml", "deploy.yml", "staging-signoff.yml", "public-smoke.yml"].includes(file)) {
    // Trust boundary: publishing and deployment are manual-dispatch only; no push, PR, schedule or workflow_run triggers.
    const onBlock = text.match(/^on:\n((?:[ \t]+.*\n|\n)*)/m)?.[1] ?? "";
    const triggers = [...onBlock.matchAll(/^  ([a-z_]+):/gm)].map((m) => m[1]);
    if (triggers.length !== 1 || triggers[0] !== "workflow_dispatch") fail(`${file} may only be triggered by workflow_dispatch, found: ${triggers.join(", ") || "none"}`);
    if (/^\s*tags:/m.test(onBlock)) fail(`${file} must not trigger on tag pushes`);
    // public-smoke.yml only sends anonymous GET requests: it needs no secret and therefore no protected environment.
    if (file === "public-smoke.yml") { if (/secrets\.|^\s*environment:/m.test(text)) fail("the public smoke test must hold no secret and no environment"); }
    else if (!/^    environment:[ \t]+(\$\{\{ inputs\.environment \}\}|[A-Za-z0-9._-]+)[ \t]*(#.*)?$/m.test(text)) fail("a job must run in a protected environment (job-level `environment:`)");
  }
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
