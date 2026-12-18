import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REQUIRED_PUBLISH_JOBS, TARGETS, buildManifest, checkPublishRun, renderImageEnv, verifyManifest } from "./publish-lib.mjs";
import { render, summarize } from "./trivy-summary.mjs";

const read = (path) => readFileSync(new URL(`../../${path}`, import.meta.url), "utf8").replace(/\r/g, "");
const SHA = "040d931abcde0123456789abcdef0123456789ab";
const digests = Object.fromEntries(TARGETS.map((t, i) => [t, `sha256:${String(i + 1).repeat(64)}`]));
const base = { owner: "luitstudio", repository: "luitstudio/porisrom", sha: SHA, ref: "refs/heads/feature/x", environment: "staging", semver: "", backendUrl: "https://api.porisrom.com", publicBackendUrl: "https://api.porisrom.com", runId: "42", runAttempt: "1", runUrl: "https://github.com/x", generatedAt: "2026-12-14T00:00:00Z", digests };
const good = () => JSON.parse(JSON.stringify(buildManifest(base)));

test("a manifest built by the workflow verifies", () => assert.deepEqual(verifyManifest(good()), []));

test("verification rejects every way a manifest can be incomplete or tampered with", () => {
  const mutate = (fn) => { const m = good(); fn(m); return verifyManifest(m); };
  assert.ok(mutate((m) => { m.status = "partial"; }).some((p) => p.includes("status")));
  assert.ok(mutate((m) => { m.images.pop(); }).some((p) => p.includes("images must be exactly")));
  assert.ok(mutate((m) => { m.images.push({ ...m.images[0] }); }).length > 0);
  assert.ok(mutate((m) => { m.images[0].tags.push("latest"); }).some((p) => p.includes("latest") || p.includes("tags")));
  assert.ok(mutate((m) => { m.images[0].reference = "ghcr.io/luitstudio/porisrom-backend:latest"; }).some((p) => p.includes("reference")));
  assert.ok(mutate((m) => { m.images[0].digest = "latest"; }).some((p) => p.includes("digest")));
  assert.ok(mutate((m) => { m.images[1].name = "ghcr.io/attacker/porisrom-frontend"; }).some((p) => p.includes("name")));
  assert.ok(mutate((m) => { m.images[2].tags = [`sha-${SHA}`]; }).some((p) => p.includes("tags")));
  assert.ok(mutate((m) => { m.source.sha = "040d931"; }).some((p) => p.includes("source.sha")));
  assert.ok(mutate((m) => { m.build.backendUrl = "https://api.example.test"; }).some((p) => p.includes("placeholder")));
  assert.ok(mutate((m) => { m.build.environment = "dev"; }).some((p) => p.includes("environment")));
  assert.ok(mutate((m) => { delete m.workflow.runId; }).some((p) => p.includes("runId")));
  assert.deepEqual(verifyManifest(null), ["manifest is not an object"]);
  assert.ok(verifyManifest({}).length > 3);
});

test("a deployment env file can only be rendered from a verified manifest", () => {
  const broken = good(); broken.images[0].digest = "sha256:short";
  assert.throws(() => renderImageEnv(broken), /invalid or incomplete/);
  assert.match(renderImageEnv(good()), /PORISROM_BACKEND_IMAGE=ghcr\.io\/luitstudio\/porisrom-backend@sha256:/);
});

const okRun = { path: ".github/workflows/publish-images.yml", event: "workflow_dispatch", status: "completed", conclusion: "success", head_sha: SHA, head_repository: { full_name: "luitstudio/porisrom" }, html_url: "https://github.com/luitstudio/porisrom/actions/runs/42" };
const jobsOf = (overrides = {}) => ({ jobs: REQUIRED_PUBLISH_JOBS.map((name) => ({ name, conclusion: overrides[name] ?? "success" })) });
const check = (run, jobs) => checkPublishRun({ manifest: good(), fetchJson: async (path) => (path.includes("/jobs") ? jobs : run) });

test("the publishing-run check requires a completed, successful, correctly-scoped run with every job green", async () => {
  assert.equal(REQUIRED_PUBLISH_JOBS.length, 17);
  assert.equal((await check(okRun, jobsOf())).ok, true);
  assert.equal((await check({ ...okRun, conclusion: "failure" }, jobsOf())).ok, false);
  assert.equal((await check({ ...okRun, status: "in_progress", conclusion: null }, jobsOf())).ok, false);
  assert.equal((await check({ ...okRun, head_sha: "f".repeat(40) }, jobsOf())).ok, false);
  assert.equal((await check({ ...okRun, path: ".github/workflows/verify.yml" }, jobsOf())).ok, false);
  assert.equal((await check({ ...okRun, event: "push" }, jobsOf())).ok, false);
  assert.equal((await check({ ...okRun, head_repository: { full_name: "attacker/porisrom" } }, jobsOf())).ok, false);
  assert.equal((await check(okRun, jobsOf({ "Scan (admin)": "skipped" }))).ok, false);
  assert.equal((await check(okRun, jobsOf({ "Manifest and immutable tags": "failure" }))).ok, false);
  const missing = jobsOf(); missing.jobs = missing.jobs.filter((j) => j.name !== "Scan (backend)");
  assert.match((await check(okRun, missing)).problems.join(), /Scan \(backend\) \(missing\)/);
});

const report = (vulns = [], extra = {}) => ({ SchemaVersion: 2, ArtifactName: "ghcr.io/x@sha256:1", Results: [{ Target: "debian", Class: "os-pkgs", Vulnerabilities: vulns }], ...extra });
const vuln = (severity, fixed = "") => ({ VulnerabilityID: `CVE-${severity}`, PkgName: "libfoo", InstalledVersion: "1.0", FixedVersion: fixed, Severity: severity });

test("Trivy summary counts critical and high findings and ignores lower severities", () => {
  const s = summarize(report([vuln("CRITICAL", "1.1"), vuln("HIGH"), vuln("MEDIUM"), vuln("LOW")]));
  assert.deepEqual([s.critical, s.high, s.criticalFixable, s.highFixable], [1, 1, 1, 0]);
  assert.match(render("backend", "ghcr.io/x@sha256:1", s), /report-only/);
  assert.equal(summarize({ SchemaVersion: 2, ArtifactName: "a" }).findings.length, 0);
});

test("a malformed Trivy report is a scanner failure, never an empty result", () => {
  for (const bad of [null, {}, [], "x", { SchemaVersion: "2", ArtifactName: "a" }, { ArtifactName: "a" }]) assert.throws(() => summarize(bad));
});

test("Trivy CLI: findings exit 0 (report-only) but a missing or garbage report exits 1", () => {
  const dir = mkdtempSync(join(tmpdir(), "trivy-test-"));
  try {
    const run = (content) => {
      const file = join(dir, "r.json"); if (content !== undefined) writeFileSync(file, content);
      return spawnSync(process.execPath, [new URL("./trivy-summary.mjs", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"), "--report", file, "--target", "t"], { encoding: "utf8" });
    };
    const withFindings = run(JSON.stringify(report([vuln("CRITICAL"), vuln("HIGH")])));
    assert.equal(withFindings.status, 0);
    assert.match(withFindings.stdout, /::warning title=Vulnerabilities in t \(report-only\)::1 critical, 1 high/);
    assert.equal(run(JSON.stringify(report([]))).status, 0);
    const garbage = run("not json");
    assert.equal(garbage.status, 1);
    assert.match(garbage.stderr, /Scanner execution failure/);
    rmSync(join(dir, "r.json"));
    assert.equal(run(undefined).status, 1);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("environment-specific build arguments can only reach the frontend and admin build stages", () => {
  const dockerfile = read("Dockerfile");
  let stage = "";
  const declaring = new Map();
  for (const line of dockerfile.split("\n")) {
    const from = line.match(/^FROM\s+\S+\s+AS\s+(\S+)/i);
    if (from) stage = from[1];
    const arg = line.match(/^ARG\s+([A-Z_]+)/);
    if (arg && ["BACKEND_URL", "NEXT_PUBLIC_BACKEND_URL"].includes(arg[1])) declaring.set(`${stage}:${arg[1]}`, true);
  }
  assert.deepEqual([...declaring.keys()].sort(), ["admin-build:BACKEND_URL", "frontend-build:BACKEND_URL", "frontend-build:NEXT_PUBLIC_BACKEND_URL"]);
  // Neither the shared `dependencies` stage nor any other target's stage declares them, so they cannot change those layers.
  assert.ok(!/^ENV .*BACKEND_URL/m.test(dockerfile.split(/^FROM .* AS frontend-build/m)[0]));
});

test("publishing workflow invariants: pinned scanner, report-only findings, scan and manifest gating, no latest", () => {
  const w = read(".github/workflows/publish-images.yml");
  assert.match(w, /TRIVY_VERSION: "0\.77\.0"/);
  assert.match(w, /TRIVY_SHA256: [0-9a-f]{64}/);
  assert.match(w, /sha256sum --check --strict/);
  assert.match(w, /--exit-code 0/);
  assert.match(w, /--severity CRITICAL,HIGH/);
  assert.doesNotMatch(w, /--ignore-unfixed|--skip-dirs|\.trivyignore|--ignorefile/, "findings must not be suppressed");
  assert.match(w, /needs: \[publish, scan\]/);
  assert.match(w, /needs: \[gate, publish, scan, tag\]/);
  assert.match(w, /push-by-digest=true/);
  assert.doesNotMatch(w, /tags: .*latest|:latest/);
  assert.match(w, /verify-manifest --manifest release\/release-manifest\.json/);
  assert.ok(w.indexOf("verify-manifest --manifest") < w.indexOf("imagetools create"), "manifest must be validated before any tag is written");
  assert.ok(w.indexOf("Preflight: read-only") < w.indexOf("imagetools create"), "collision preflight must precede tag creation");
});
