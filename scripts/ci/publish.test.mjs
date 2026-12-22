import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { IMAGES, REQUIRED_CI_JOBS, TARGETS, buildArgsFor, buildManifest, envVarName, imageName, originProblem, renderImageEnv, tagsFor, validateInputs, verifyCiGate } from "./publish-lib.mjs";

const SHA = "040d931abcde0123456789abcdef0123456789ab";
const good = {
  eventName: "workflow_dispatch", ref: "refs/heads/feature/porisrom-v4", githubSha: SHA, isFork: false,
  sourceSha: SHA, confirm: `publish ${SHA.slice(0, 12)}`, environment: "staging", semver: "",
  backendUrl: "https://api.porisrom.com", publicBackendUrl: "https://api.porisrom.com",
};
const digests = Object.fromEntries(TARGETS.map((t, i) => [t, `sha256:${String(i + 1).repeat(64)}`]));
const manifestInput = { owner: "LuitStudio", repository: "luitstudio/porisrom", sha: SHA, ref: good.ref, environment: "staging", semver: "", backendUrl: good.backendUrl, publicBackendUrl: good.publicBackendUrl, runId: "1", runAttempt: "1", runUrl: "https://github.com/x", generatedAt: "2026-12-14T00:00:00.000Z", digests };

test("the seven expected images are defined with lowercase GHCR names", () => {
  assert.deepEqual(TARGETS, ["backend", "frontend", "admin", "migrate", "admission", "verifier", "finalizer"]);
  assert.equal(imageName("LuitStudio", "backend"), "ghcr.io/luitstudio/porisrom-backend");
});

test("a correct dispatch is accepted", () => assert.deepEqual(validateInputs(good), []));

test("rejects forks, other events, tags and pull-request refs", () => {
  assert.ok(validateInputs({ ...good, isFork: true }).some((p) => p.includes("fork")));
  assert.ok(validateInputs({ ...good, eventName: "pull_request" }).length > 0);
  assert.ok(validateInputs({ ...good, ref: "refs/tags/v4.0.0" }).some((p) => p.includes("branch ref")));
  assert.ok(validateInputs({ ...good, ref: "refs/pull/9/merge" }).length > 0);
});

test("source_sha must be a full SHA equal to the branch tip, with the exact confirmation phrase", () => {
  assert.ok(validateInputs({ ...good, sourceSha: "040d931" }).length > 0);
  assert.ok(validateInputs({ ...good, sourceSha: SHA.toUpperCase() }).length > 0);
  assert.ok(validateInputs({ ...good, githubSha: "f".repeat(40) }).some((p) => p.includes("tip")));
  assert.ok(validateInputs({ ...good, confirm: "yes" }).some((p) => p.includes("confirm")));
});

test("semantic version tags are only allowed from main or release branches", () => {
  assert.ok(validateInputs({ ...good, semver: "4.0.1" }).some((p) => p.includes("main or release")));
  assert.deepEqual(validateInputs({ ...good, semver: "4.0.1", ref: "refs/heads/main" }), []);
  assert.deepEqual(validateInputs({ ...good, semver: "4.1.0-rc.1", ref: "refs/heads/release/4.1" }), []);
  assert.ok(validateInputs({ ...good, semver: "v4.0.1", ref: "refs/heads/main" }).length > 0);
  assert.ok(validateInputs({ ...good, semver: "latest", ref: "refs/heads/main" }).length > 0);
});

test("build origins must be real public HTTPS origins, never CI placeholders or credentials", () => {
  for (const bad of ["https://api.example.test", "http://api.porisrom.com", "https://localhost", "https://127.0.0.1", "https://api", "https://user:pw@api.porisrom.com", "https://api.porisrom.com/v1", "https://api.porisrom.com/?k=v", "https://api.example.com", "not a url", "", undefined]) {
    assert.ok(originProblem(bad, "x"), `should reject ${bad}`);
  }
  assert.equal(originProblem("https://api.porisrom.com", "x"), null);
  assert.equal(originProblem("https://api.porisrom.com/", "x"), null);
  assert.ok(validateInputs({ ...good, backendUrl: "https://api.example.test" }).length > 0);
});

test("tags are immutable-style, never latest, and environment-specific images never collide across environments", () => {
  assert.deepEqual(tagsFor("backend", { sha: SHA, environment: "staging" }), [`sha-${SHA}`]);
  assert.deepEqual(tagsFor("frontend", { sha: SHA, environment: "staging" }), [`sha-${SHA}-staging`]);
  assert.notDeepEqual(tagsFor("frontend", { sha: SHA, environment: "staging" }), tagsFor("frontend", { sha: SHA, environment: "production" }));
  assert.deepEqual(tagsFor("admin", { sha: SHA, environment: "production", semver: "4.0.1" }), [`sha-${SHA}-production`, "4.0.1-production"]);
  for (const target of TARGETS) for (const environment of ["staging", "production"]) {
    assert.ok(!tagsFor(target, { sha: SHA, environment, semver: "4.0.1" }).some((t) => t.includes("latest")));
  }
  assert.throws(() => tagsFor("nope", { sha: SHA, environment: "staging" }));
});

test("only environment-specific images receive build arguments, and never credentials", () => {
  const o = { backendUrl: "https://api.porisrom.com", publicBackendUrl: "https://api.porisrom.com" };
  assert.deepEqual(Object.keys(buildArgsFor("frontend", o)).sort(), ["BACKEND_URL", "NEXT_PUBLIC_BACKEND_URL"]);
  assert.deepEqual(Object.keys(buildArgsFor("admin", o)), ["BACKEND_URL"]);
  for (const target of TARGETS.filter((t) => !["frontend", "admin"].includes(t))) assert.deepEqual(buildArgsFor(target, o), {});
  assert.deepEqual(IMAGES.filter((i) => i.envSpecific).map((i) => i.target), ["frontend", "admin"]);
});

test("a complete release manifest lists all seven images by digest", () => {
  const manifest = buildManifest(manifestInput);
  assert.equal(manifest.status, "complete");
  assert.equal(manifest.images.length, 7);
  assert.equal(manifest.source.sha, SHA);
  for (const image of manifest.images) assert.match(image.reference, /^ghcr\.io\/luitstudio\/porisrom-[a-z]+@sha256:[0-9a-f]{64}$/);
});

test("an incomplete or malformed release can never produce a manifest", () => {
  const { backend, ...missingOne } = digests;
  assert.throws(() => buildManifest({ ...manifestInput, digests: missingOne }), /incomplete/);
  assert.throws(() => buildManifest({ ...manifestInput, digests: { ...digests, extra: digests.backend } }), /unexpected/);
  assert.throws(() => buildManifest({ ...manifestInput, digests: { ...digests, backend: "sha256:short" } }), /invalid digest/);
  assert.throws(() => buildManifest({ ...manifestInput, digests: { ...digests, backend: "latest" } }), /invalid digest/);
  assert.throws(() => buildManifest({ ...manifestInput, sha: "040d931" }), /full source SHA/);
  assert.throws(() => buildManifest({ ...manifestInput, digests: {} }), /incomplete/);
});

test("the Compose env file contains only immutable digest references, one per image", () => {
  const text = renderImageEnv(buildManifest(manifestInput));
  const assignments = text.split("\n").filter((l) => /^[A-Z_]+=/.test(l));
  assert.equal(assignments.length, 7);
  for (const line of assignments) assert.match(line, /^PORISROM_[A-Z]+_IMAGE=ghcr\.io\/[a-z0-9-]+\/porisrom-[a-z]+@sha256:[0-9a-f]{64}$/);
  assert.ok(!/latest|:sha-/.test(assignments.join("\n")));
  assert.throws(() => renderImageEnv({ status: "partial", images: [] }), /incomplete/);
});

const run = (id, extra = {}) => ({ id, head_sha: SHA, status: "completed", conclusion: "success", event: "push", html_url: `https://github.com/luitstudio/porisrom/actions/runs/${id}`, head_repository: { full_name: "luitstudio/porisrom" }, ...extra });
const jobs = (overrides = {}) => ({ jobs: REQUIRED_CI_JOBS.map((name) => ({ name, conclusion: overrides[name] ?? "success" })) });
const gate = (runs, jobsByRun) => verifyCiGate({
  repository: "luitstudio/porisrom", sha: SHA,
  fetchJson: async (path) => path.includes("/workflows/verify.yml/runs") ? { workflow_runs: runs } : jobsByRun[Number(path.match(/runs\/(\d+)\/jobs/)[1])],
});

test("CI gate passes only when every required job succeeded for the exact commit", async () => {
  assert.equal(REQUIRED_CI_JOBS.length, 15);
  assert.ok(REQUIRED_CI_JOBS.includes("Deployment lifecycle integration"), "publishing requires the deployment lifecycle integration test");
  const result = await gate([run(7)], { 7: jobs() });
  assert.equal(result.ok, true);
  assert.equal(result.runId, 7);
});

test("CI gate fails for a skipped, failed or missing required job", async () => {
  assert.equal((await gate([run(7)], { 7: jobs({ "CI result": "skipped" }) })).ok, false);
  assert.equal((await gate([run(7)], { 7: jobs({ "Image build (verifier)": "failure" }) })).ok, false);
  const missing = jobs(); missing.jobs = missing.jobs.filter((j) => j.name !== "Storage maintenance integration");
  const result = await gate([run(7)], { 7: missing });
  assert.equal(result.ok, false);
  assert.match(result.problems[0], /Storage maintenance integration \(missing\)/);
});

test("CI gate rejects failed runs, forks and runs for another commit", async () => {
  assert.equal((await gate([run(7, { conclusion: "failure" })], { 7: jobs() })).ok, false);
  assert.equal((await gate([run(7, { head_repository: { full_name: "attacker/porisrom" } })], { 7: jobs() })).ok, false);
  assert.equal((await gate([run(7, { head_sha: "f".repeat(40) })], { 7: jobs() })).ok, false);
  assert.equal((await gate([run(7, { status: "in_progress", conclusion: null })], { 7: jobs() })).ok, false);
  assert.equal((await gate([], {})).ok, false);
});

test("CI gate uses an older fully successful run when the latest one is not", async () => {
  const result = await gate([run(9), run(7)], { 9: jobs({ "CI result": "failure" }), 7: jobs() });
  assert.equal(result.ok, true);
  assert.equal(result.runId, 7);
});

test("the image Compose override covers every build-based service and pins images by digest variable only", () => {
  const base = readFileSync(new URL("../../deploy/compose.production.yml", import.meta.url), "utf8").replace(/\r/g, "");
  const override = readFileSync(new URL("../../deploy/compose.production.images.yml", import.meta.url), "utf8").replace(/\r/g, "");
  const built = [...base.matchAll(/^  ([a-z-]+):\n(?:(?!^  [a-z-]+:\n)[\s\S])*?^    build:/gm)].map((m) => m[1]).sort();
  assert.ok(built.length >= 8, `expected the eight build-based services, found ${built.join(", ")}`);
  const overridden = [...override.matchAll(/^  ([a-z-]+):\n    image: \$\{(PORISROM_[A-Z]+_IMAGE):\?[^}]+\}\n    build: !reset null\n    pull_policy: missing$/gm)];
  assert.deepEqual(overridden.map((m) => m[1]).sort(), built, "override must reset build for exactly the build-based services");
  const variables = new Set(overridden.map((m) => m[2]));
  for (const target of TARGETS) assert.ok(variables.has(envVarName(target)), `override must reference ${envVarName(target)}`);
  assert.ok(!/latest|:\s*ghcr\.io/.test(override), "override must not hard-code tags or registries");
  assert.ok(!/^\s+(ports|volumes|secrets|environment|cap_drop|networks):/m.test(override.replace(/^\s*#.*$/gm, "")), "override must not touch networks, volumes, secrets, ports, environment or hardening");
});
