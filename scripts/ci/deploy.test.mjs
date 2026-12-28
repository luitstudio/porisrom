import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { REQUIRED_DEPLOY_JOBS, SHARED_TARGETS, SIGNOFF_JOB, buildEvidence, buildRequestHeader, checkSignoff, checkStagingEvidence, compareSharedDigests, sharedDigests, validateDeployInputs, validatePromotionInputs, verifyReleaseInputs } from "./deploy-lib.mjs";
import { TARGETS, buildManifest, renderImageEnv } from "./publish-lib.mjs";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r/g, "");
const path = (p) => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;

const SHA = "a".repeat(40), H = "b".repeat(64);
const dispatch = (o = {}) => ({ eventName: "workflow_dispatch", ref: "refs/heads/feature/x", githubSha: SHA, isFork: false, action: "deploy", environment: "staging", sourceSha: SHA, publishRunId: "123", manifestSha256: H, confirm: `deploy staging ${SHA.slice(0, 12)}`, ...o });
const prodDispatch = (o = {}) => dispatch({ ref: "refs/heads/main", environment: "production", stagingRunId: "55", signoffRunId: "66", confirm: `deploy production ${SHA.slice(0, 12)}`, ...o });

test("a correct staging dispatch is accepted and production adds its extra gates", () => {
  assert.deepEqual(validateDeployInputs(dispatch()), []);
  assert.deepEqual(validateDeployInputs(prodDispatch()), []);
  assert.ok(validateDeployInputs(prodDispatch({ stagingRunId: "" })).some((p) => p.includes("staging_run_id")));
  assert.ok(validateDeployInputs(prodDispatch({ signoffRunId: "" })).some((p) => p.includes("signoff_run_id")), "operator sign-off is mandatory for production");
  assert.ok(validateDeployInputs(prodDispatch({ ref: "refs/heads/feature/porisrom-v4" })).some((p) => p.includes("main or release")));
  assert.ok(validateDeployInputs(prodDispatch({ allowMigrations: true })).some((p) => p.includes("recovery_point_id")));
  assert.deepEqual(validateDeployInputs(prodDispatch({ allowMigrations: true, recoveryPointId: "20261201T021500Z-daily" })), []);
});

test("forks, other events, tags, wrong commits, bad hashes and wrong confirmations are rejected", () => {
  for (const [override, text] of [[{ isFork: true }, "fork"], [{ eventName: "push" }, "manual dispatch"], [{ ref: "refs/tags/v1" }, "branch ref"],
    [{ sourceSha: "b".repeat(40) }, "dispatched commit"], [{ sourceSha: "abc" }, "40-character"], [{ manifestSha256: "xyz" }, "64-character"],
    [{ publishRunId: "12; rm -rf" }, "publish_run_id"], [{ confirm: "yes" }, "confirm"], [{ environment: "qa" }, "environment must"], [{ action: "nuke" }, "action must"],
    [{ recoveryPointId: "../../etc" }, "recovery_point_id"]]) {
    assert.ok(validateDeployInputs(dispatch(override)).some((p) => p.includes(text)), text);
  }
});

test("rollback and staging start/stop need no manifest, and start/stop are staging-only", () => {
  assert.deepEqual(validateDeployInputs({ ...dispatch(), action: "rollback", confirm: "rollback staging", sourceSha: "" }), []);
  assert.ok(validateDeployInputs({ ...dispatch(), action: "rollback", confirm: "go" }).some((p) => p.includes("rollback staging")));
  assert.deepEqual(validateDeployInputs({ ...dispatch(), action: "staging-start" }), []);
  assert.ok(validateDeployInputs({ ...prodDispatch(), action: "staging-stop" }).some((p) => p.includes("only valid for the staging")));
});

const digests = Object.fromEntries(TARGETS.map((t, i) => [t, `sha256:${String(i + 1).repeat(64)}`]));
const manifestFor = (environment, d = digests) => JSON.parse(JSON.stringify(buildManifest({ owner: "luitstudio", repository: "luitstudio/porisrom", sha: SHA, ref: "refs/heads/main", environment, semver: "", backendUrl: "https://api.porisrom.com", publicBackendUrl: "https://api.porisrom.com", runId: "123", runAttempt: "1", runUrl: "https://github.com/x", generatedAt: "2026-12-14T00:00:00Z", digests: d })));

test("the manifest must match the commit, the environment and the publishing run id", () => {
  const input = { environment: "staging", sourceSha: SHA, publishRunId: "123" };
  assert.deepEqual(verifyReleaseInputs({ manifest: manifestFor("staging"), ...input }), []);
  assert.ok(verifyReleaseInputs({ manifest: manifestFor("production"), ...input }).some((p) => p.includes("published for 'production'")));
  assert.ok(verifyReleaseInputs({ manifest: manifestFor("staging"), ...input, publishRunId: "999" }).some((p) => p.includes("run 123")));
  assert.ok(verifyReleaseInputs({ manifest: manifestFor("staging"), ...input, sourceSha: "c".repeat(40) }).some((p) => p.includes("manifest is for")));
  const broken = manifestFor("staging"); broken.images.pop();
  assert.ok(verifyReleaseInputs({ manifest: broken, ...input }).length > 0);
});

const okRun = { path: ".github/workflows/deploy.yml", event: "workflow_dispatch", status: "completed", conclusion: "success", head_sha: SHA, head_repository: { full_name: "luitstudio/porisrom" }, html_url: "https://github.com/luitstudio/porisrom/actions/runs/55" };
const jobs = (names, bad = {}) => ({ jobs: names.map((name) => ({ name, conclusion: bad[name] ?? "success" })) });
const staging = (over = {}) => ({ ...buildEvidence({ environment: "staging", action: "deploy", status: "succeeded", manifest: manifestFor("staging"), manifestSha256: H, releaseId: "r", runId: "55", finishedAt: "t" }), ...over });
const stagingCheck = (evidence, run = okRun, j = jobs(REQUIRED_DEPLOY_JOBS), sourceSha = SHA) =>
  checkStagingEvidence({ fetchJson: async (p) => (p.includes("/jobs") ? j : run), repository: "luitstudio/porisrom", stagingRunId: "55", evidence, sourceSha });

test("staging evidence must be a successful deploy of the same commit with valid shared digests", async () => {
  const good = await stagingCheck(staging());
  assert.equal(good.ok, true);
  assert.deepEqual(Object.keys(good.sharedDigests).sort(), [...SHARED_TARGETS].sort());
  for (const [name, result] of [
    ["failed evidence", await stagingCheck(staging({ status: "failed" }))], ["other commit", await stagingCheck(staging({ sourceSha: "c".repeat(40) }))],
    ["wrong env", await stagingCheck(staging({ environment: "production" }))], ["other run id", await stagingCheck(staging({ deployRunId: "99" }))],
    ["run failed", await stagingCheck(staging(), { ...okRun, conclusion: "failure" })], ["other workflow", await stagingCheck(staging(), { ...okRun, path: ".github/workflows/verify.yml" })],
    ["run for other commit", await stagingCheck(staging(), { ...okRun, head_sha: "c".repeat(40) })], ["fork run", await stagingCheck(staging(), { ...okRun, head_repository: { full_name: "x/y" } })],
    ["job failed", await stagingCheck(staging(), okRun, jobs(REQUIRED_DEPLOY_JOBS, { Deploy: "failure" }))], ["missing evidence", await stagingCheck(null)],
    ["missing digest", await stagingCheck(staging({ sharedDigests: { backend: digests.backend } }))]]) assert.equal(result.ok, false, name);
});

test("production must reuse EXACTLY the staging-tested shared digests; env-specific images may differ", () => {
  const tested = sharedDigests(manifestFor("staging"));
  assert.deepEqual(compareSharedDigests({ tested, manifest: manifestFor("production") }), []);
  const rebuilt = manifestFor("production", { ...digests, backend: `sha256:${"9".repeat(64)}` });
  assert.equal(compareSharedDigests({ tested, manifest: rebuilt }).length, 1);
  for (const t of SHARED_TARGETS) {
    const m = manifestFor("production", { ...digests, [t]: `sha256:${"8".repeat(64)}` });
    assert.match(compareSharedDigests({ tested, manifest: m }).join(), new RegExp(`^${t}:`), t);
  }
  const envSpecific = manifestFor("production", { ...digests, frontend: `sha256:${"7".repeat(64)}`, admin: `sha256:${"6".repeat(64)}` });
  assert.deepEqual(compareSharedDigests({ tested, manifest: envSpecific }), [], "frontend and admin are environment-specific");
  assert.ok(compareSharedDigests({ tested: undefined, manifest: manifestFor("production") }).length === SHARED_TARGETS.length);
});

test("production publishing is a promotion and staging publishing carries no promotion inputs", () => {
  assert.deepEqual(validatePromotionInputs({ environment: "staging" }), []);
  assert.deepEqual(validatePromotionInputs({ environment: "production", stagingDeployRunId: "5", signoffRunId: "6" }), []);
  assert.ok(validatePromotionInputs({ environment: "production", signoffRunId: "6" }).length > 0);
  assert.ok(validatePromotionInputs({ environment: "production", stagingDeployRunId: "5" }).length > 0);
  assert.ok(validatePromotionInputs({ environment: "staging", stagingDeployRunId: "5" }).length > 0);
});

const signoffDoc = (over = {}) => ({ schemaVersion: 1, kind: "porisrom-staging-signoff", sourceSha: SHA, stagingRunId: "55", signoffRunId: "66", signedBy: "operator-one", checks: { googleOauth: true, adminAuthentication: true, realtimeAndUpload: true }, ...over });
const signoffRun = { ...okRun, path: ".github/workflows/staging-signoff.yml", html_url: "https://github.com/luitstudio/porisrom/actions/runs/66" };
const signoffCheck = (signoff, run = signoffRun, j = jobs([SIGNOFF_JOB])) =>
  checkSignoff({ fetchJson: async (p) => (p.includes("/jobs") ? j : run), repository: "luitstudio/porisrom", signoffRunId: "66", signoff, sourceSha: SHA, stagingRunId: "55" });

test("production needs an explicit operator sign-off of every manual staging check", async () => {
  assert.equal((await signoffCheck(signoffDoc())).ok, true);
  for (const check of ["googleOauth", "adminAuthentication", "realtimeAndUpload"]) {
    assert.equal((await signoffCheck(signoffDoc({ checks: { googleOauth: true, adminAuthentication: true, realtimeAndUpload: true, [check]: false } }))).ok, false, check);
    const missing = signoffDoc(); delete missing.checks[check];
    assert.equal((await signoffCheck(missing)).ok, false, `${check} missing`);
  }
  for (const [name, result] of [["other commit", await signoffCheck(signoffDoc({ sourceSha: "c".repeat(40) }))], ["other staging run", await signoffCheck(signoffDoc({ stagingRunId: "1" }))],
    ["other sign-off run", await signoffCheck(signoffDoc({ signoffRunId: "7" }))], ["no signer", await signoffCheck(signoffDoc({ signedBy: "" }))],
    ["injected signer", await signoffCheck(signoffDoc({ signedBy: "a; rm -rf /" }))], ["failed run", await signoffCheck(signoffDoc(), { ...signoffRun, conclusion: "failure" })],
    ["wrong workflow", await signoffCheck(signoffDoc(), { ...signoffRun, path: ".github/workflows/deploy.yml" })], ["job not green", await signoffCheck(signoffDoc(), signoffRun, jobs([SIGNOFF_JOB], { [SIGNOFF_JOB]: "failure" }))],
    ["malformed", await signoffCheck({ kind: "other" })]]) assert.equal(result.ok, false, name);
});

test("the server request line has one strict grammar and rejects injection", () => {
  const line = buildRequestHeader({ verb: "deploy", sourceSha: SHA, manifestSha256: H, bundleSha256: H, publishRunId: "7", migrations: true, recoveryPointId: "20261201T021500Z-daily", stagingRunId: "5" });
  assert.equal(line, `v1 deploy sha=${SHA} manifest=${H} bundle=${H} run=7 migrations=1 recovery=20261201T021500Z-daily staging=5`);
  assert.equal(buildRequestHeader({ verb: "rollback" }), "v1 rollback");
  assert.throws(() => buildRequestHeader({ verb: "deploy", sourceSha: `${SHA}; reboot`, manifestSha256: H, bundleSha256: H, publishRunId: "7" }));
  assert.throws(() => buildRequestHeader({ verb: "deploy", sourceSha: SHA, manifestSha256: H, bundleSha256: H, publishRunId: "7", recoveryPointId: "../x" }));
  assert.throws(() => buildRequestHeader({ verb: "bash" }));
});

const bash = (script, env = {}) => spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, ...env } });
const entry = path("deploy/server/porisrom-deploy-entrypoint");
const sourced = (body) => bash(`set +e; source '${entry}'; set +e; ${body}`);

test("server entrypoint: script parses and the JS and bash request grammars agree", { skip: !hasBash }, () => {
  assert.equal(bash(`bash -n '${entry}' && bash -n '${path("deploy/server/porisrom-smoke.sh")}'`).status, 0);
  const good = buildRequestHeader({ verb: "deploy", sourceSha: SHA, manifestSha256: H, bundleSha256: H, publishRunId: "7", migrations: true, recoveryPointId: "20261201T021500Z-daily", stagingRunId: "5" });
  const out = sourced(`parse_header '${good}' && echo "$VERB $R_SHA $R_RUN $R_MIGRATIONS $R_RECOVERY $R_STAGING"`);
  assert.equal(out.stdout.trim(), `deploy ${SHA} 7 1 20261201T021500Z-daily 5`);
  for (const verb of ["identify", "status", "smoke", "rollback", "staging-start", "staging-stop"]) assert.match(sourced(`parse_header 'v1 ${verb}' && echo "$VERB"`).stdout, new RegExp(verb));
  for (const bad of ["", "v2 identify", "v1 identify; id", "v1 deploy", "v1 bash", `${good} extra`, good.replace("staging=5", "staging=$(id)"), good.replace(" staging=5", " accept=1 staging=5"), good.replace(SHA, "../../etc/passwd"), "v1 rollback x"]) {
    assert.notEqual(sourced(`parse_header '${bad.replace(/'/g, "")}'; echo rc=$?`).stdout.trim(), "rc=0", bad);
  }
});

test("server entrypoint: bundle allowlist, image env and migration classification", { skip: !hasBash }, () => {
  const ok = "-rw-r--r-- 0/0 10 2000-01-01 00:00 ";
  const names = ["release-manifest.json", "release.images.env", "release.meta", "compose.production.yml", "compose.production.images.yml"];
  const listing = (extra = []) => [...names, ...extra].map((n) => `${ok}${n}`).join("\n");
  assert.equal(sourced(`printf '%s\\n' '${listing()}' | validate_bundle_listing; echo rc=$?`).stdout.trim().endsWith("rc=0"), true);
  for (const bad of [listing(["evil.sh"]), listing(["../x"]), `${listing()}\nlrwxrwxrwx 0/0 0 2000-01-01 00:00 release.meta -> /etc/shadow`, listing(["release.meta"]), names.slice(1).map((n) => `${ok}${n}`).join("\n")]) {
    assert.ok(!sourced(`printf '%s\\n' '${bad}' | validate_bundle_listing >/dev/null; echo rc=$?`).stdout.trim().endsWith("rc=0"), bad);
  }
  const dir = mkdtempSync(join(tmpdir(), "deploy-test-"));
  try {
    const m = manifestFor("staging"); const f = join(dir, "e.env"); writeFileSync(f, renderImageEnv(m));
    assert.equal(sourced(`validate_images_env '${f.replace(/\\/g, "/")}'; echo rc=$?`).stdout.trim().endsWith("rc=0"), true);
    for (const mutate of [(t) => t.replace("sha256:", "sha256:z"), (t) => t.replace(/ghcr\.io\/luitstudio/, "ghcr.io/attacker"), (t) => t.replace(/^PORISROM_ADMIN_IMAGE=.*$/m, ""), (t) => `${t}\nEXTRA=1\n`, (t) => t.replace("porisrom-admin@", "porisrom-backend@")]) {
      writeFileSync(f, mutate(renderImageEnv(m)));
      assert.ok(!sourced(`validate_images_env '${f.replace(/\\/g, "/")}' >/dev/null; echo rc=$?`).stdout.trim().endsWith("rc=0"));
    }
    const status = (text) => { writeFileSync(join(dir, "s.txt"), text); return sourced(`classify_migration_status '${join(dir, "s.txt").replace(/\\/g, "/")}'`).stdout.trim(); };
    assert.equal(status("Database schema is up to date!"), "up_to_date");
    assert.equal(status("Following migrations have not yet been applied:\n2026_x"), "pending");
    assert.equal(status("Migration `x` failed to apply cleanly (P3009)"), "failed");
    assert.equal(status("The migrations from the database are not found locally in prisma/migrations"), "db_ahead");
    assert.equal(status("something unexpected"), "unknown");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("server entrypoint: staging isolation reports shared secrets by name only", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "iso-test-"));
  try {
    const keys = "POSTGRES_PASSWORD POSTGRES_DB POSTGRES_USER JWT_ACCESS_SECRET JWT_REFRESH_SECRET AUTH_SECRET AUTH_GOOGLE_ID AUTH_GOOGLE_SECRET GOOGLE_CLIENT_ID CLOUDINARY_CLOUD_NAME CLOUDINARY_API_KEY CLOUDINARY_API_SECRET SOCKET_CHANNEL_PREFIX VERIFIER_WORKER_ID FINALIZER_WORKER_ID VERIFIER_PRINCIPAL_ID VERIFIER_CERTIFICATE_FINGERPRINT BACKUP_COORDINATOR_MTLS_PROXY_TOKEN DATABASE_URL MIGRATION_DATABASE_URL ADMISSION_DATABASE_URL VERIFIER_DISPATCH_DATABASE_URL FINALIZER_DATABASE_URL ADMISSION_TLS_KEY_FILE ADMISSION_TLS_CERT_FILE ADMISSION_TLS_CLIENT_CA_FILE VERIFIER_TLS_KEY_FILE VERIFIER_TLS_CERT_FILE VERIFIER_TLS_CA_FILE VERIFIER_SIGNING_KEY_FILE PORISROM_BACKUP_CANDIDATE_ROOT".split(" ");
    const prod = keys.map((k) => `${k}=prod-${k}`).join("\n") + "\nFRONTEND_ORIGIN=https://app.porisrom.com\n";
    const stag = (over = {}) => { const v = { ...Object.fromEntries(keys.map((k) => [k, `stg-${k}`])), PORISROM_BACKUP_CANDIDATE_ROOT: "/opt/porisrom/staging-backups/candidates", FRONTEND_ORIGIN: "https://staging.porisrom.com", ...over }; return Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => `${k}=${x}`).join("\n") + "\n"; };
    const p = join(dir, "p.env"), s = join(dir, "s.env"), sh = (f) => f.replace(/\\/g, "/");
    writeFileSync(p, prod);
    writeFileSync(s, stag());
    assert.equal(sourced(`check_isolation '${sh(p)}' '${sh(s)}'; echo rc=$?`).stdout.trim(), "rc=0");
    writeFileSync(s, stag({ JWT_ACCESS_SECRET: "prod-JWT_ACCESS_SECRET" }));
    const shared = sourced(`check_isolation '${sh(p)}' '${sh(s)}'; echo rc=$?`);
    assert.match(shared.stdout, /shares JWT_ACCESS_SECRET with production/);
    assert.doesNotMatch(shared.stdout, /prod-JWT_ACCESS_SECRET/);
    writeFileSync(s, stag({ CLOUDINARY_CLOUD_NAME: null }));
    assert.match(sourced(`check_isolation '${sh(p)}' '${sh(s)}'`).stdout, /does not set CLOUDINARY_CLOUD_NAME/);
    writeFileSync(s, stag({ BACKEND_PUBLIC_URL: "https://api.porisrom.com" }));
    assert.match(sourced(`check_isolation '${sh(p)}' '${sh(s)}'`).stdout, /production hostname/);
    writeFileSync(s, stag({ PORISROM_BACKUP_CANDIDATE_ROOT: "/opt/porisrom/backups/candidates" }));
    assert.match(sourced(`check_isolation '${sh(p)}' '${sh(s)}'`).stdout, /staging-backups/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

async function withMockServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try { return await run(`http://127.0.0.1:${server.address().port}`); } finally { server.close(); }
}
const smokeScript = path("deploy/server/porisrom-smoke.sh");
const goodHeaders = { "x-content-type-options": "nosniff", "x-frame-options": "DENY", "referrer-policy": "no-referrer", "permissions-policy": "camera=()" };
const runSmoke = (base) => new Promise((resolve) => {
  const child = spawnSync("bash", [smokeScript, "--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", base], { encoding: "utf8" });
  resolve(child);
});

test("smoke test passes on a healthy deployment and fails on every kind of regression", { skip: !hasBash }, async () => {
  function healthy(req, res) {
    const headers = { ...goodHeaders };
    if (req.url === "/health/ready") { res.writeHead(200, { ...headers, "content-type": "application/json" }); return res.end('{"status":"ready"}'); }
    if (req.url === "/api/health") { res.writeHead(200, { ...headers, "content-type": "application/json" }); return res.end('{"status":"ok"}'); }
    res.writeHead(200, headers); res.end("ok");
  }
  await withMockServer(healthy, async (base) => {
    // spawnSync blocks the event loop, so run it in a child process that the mock server can answer.
    const { spawn } = await import("node:child_process");
    const result = await new Promise((resolve) => { let out = ""; const c = spawn("bash", [smokeScript, "--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", base]); c.stdout.on("data", (d) => (out += d)); c.on("close", (code) => resolve({ code, out })); });
    assert.equal(result.code, 0, result.out);
    assert.match(result.out, /SMOKE \d+\/\d+ passed/);
  });
  const variants = {
    "not ready": (req, res) => { res.writeHead(req.url === "/health/ready" ? 503 : 200, goodHeaders); res.end('{"status":"not_ready"}'); },
    "missing nosniff": (req, res) => { const h = { ...goodHeaders }; delete h["x-content-type-options"]; res.writeHead(200, h); res.end('{"status":"ready"}'); },
    "x-powered-by leaked": (req, res) => { res.writeHead(200, { ...goodHeaders, "x-powered-by": "Express" }); res.end('{"status":"ready"}'); },
    "frontend health redirects": (req, res) => { if (req.url === "/api/health") { res.writeHead(307, { ...goodHeaders, location: "/dashboard" }); return res.end(); } healthy(req, res); },
    "frontend health 421": (req, res) => { if (req.url === "/api/health") { res.writeHead(421, goodHeaders); return res.end(); } healthy(req, res); },
    "frontend health wrong body": (req, res) => { if (req.url === "/api/health") { res.writeHead(200, goodHeaders); return res.end('{"status":"degraded"}'); } healthy(req, res); },
    "admin down": (req, res) => { res.writeHead(req.url === "/login" ? 500 : 200, goodHeaders); res.end('{"status":"ready"}'); },
  };
  const { spawn } = await import("node:child_process");
  for (const [name, handler] of Object.entries(variants)) {
    await withMockServer(handler, async (base) => {
      const result = await new Promise((resolve) => { let out = ""; const c = spawn("bash", [smokeScript, "--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", base]); c.stdout.on("data", (d) => (out += d)); c.on("close", (code) => resolve({ code, out })); });
      assert.equal(result.code, 1, `${name}: ${result.out}`);
      assert.match(result.out, /FAIL /);
    });
  }
  // The public www website is a separate check: a healthy marketplace must not hide a broken landing site.
  const { spawn: spawn2 } = await import("node:child_process");
  const smokeWith = (base, www) => new Promise((resolve) => { let out = ""; const c = spawn2("bash", [smokeScript, "--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", base, "--www-url", www]); c.stdout.on("data", (d) => (out += d)); c.on("close", (code) => resolve({ code, out })); });
  await withMockServer(healthy, async (base) => {
    await withMockServer((req, res) => { res.writeHead(200, goodHeaders); res.end("landing"); }, async (www) => { const r = await smokeWith(base, www); assert.equal(r.code, 0, r.out); assert.match(r.out, /PASS public website home \(www\)/); });
    for (const status of [503, 307, 421]) await withMockServer((req, res) => { res.writeHead(status, goodHeaders); res.end(); }, async (www) => { const r = await smokeWith(base, www); assert.equal(r.code, 1, `www ${status}: ${r.out}`); assert.match(r.out, /FAIL public website home \(www\)/); });
  });
  const smoke = read("deploy/server/porisrom-smoke.sh");
  assert.match(smoke, /production\) www_host=www\.porisrom\.com;/, "production covers the www site");
  assert.match(smoke, /-H "Host: \$\{www_host:-www\.porisrom\.com\}"/, "loopback requests carry the www Host");
  assert.match(smoke, /host_args=\(-H "Host: \$fe"\)/, "loopback requests carry the marketplace Host");
  assert.match(smoke, /root_status='307'; root_location="https:\/\/\$fe\/dashboard"/, "the marketplace root must be exactly the dashboard redirect in production");
  assert.equal(runSmoke === undefined, false);
});

test("public production smoke requires the admin site to be refused at the edge", { skip: !hasBash }, async () => {
  const { spawn } = await import("node:child_process");
  const run = (args) => new Promise((resolve) => { let out = ""; const c = spawn("bash", [smokeScript, ...args]); c.stdout.on("data", (d) => (out += d)); c.on("close", (code) => resolve({ code, out })); });
  const site = (req, res) => { res.writeHead(200, goodHeaders); res.end(req.url === "/health/ready" ? '{"status":"ready"}' : '{"status":"ok"}'); };
  const admin = (status, headers = {}, only) => (req, res) => { const hit = !only || req.url === only; res.writeHead(hit ? status : 403, hit ? headers : {}); res.end(); };
  const cases = [
    ["refused at the edge", admin(403), 0],
    ["admin is public", admin(200, goodHeaders), 1],
    ["only the sign-in page is public", admin(200, goodHeaders, "/login"), 1],
    ["redirects to sign-in", admin(307, { location: "/login" }), 1],
    ["not found", admin(404), 1],
    ["edge upstream failure", admin(502), 1],
    ["403 from the application behind the proxy", admin(403, { ...goodHeaders, via: "1.1 Caddy" }), 1],
  ];
  await withMockServer(site, async (base) => {
    for (const [name, handler, code] of cases) await withMockServer(handler, async (adminUrl) => {
      const r = await run(["--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", adminUrl, "--admin-access", "denied"]);
      assert.equal(r.code, code, `${name}: ${r.out}`);
      if (code) assert.match(r.out, /FAIL admin /, name); else assert.doesNotMatch(r.out, /FAIL/, name);
    });
    const r = await run(["--mode", "custom", "--frontend-url", base, "--backend-url", base, "--admin-url", "http://127.0.0.1:1", "--admin-access", "denied"]);
    assert.equal(r.code, 1, `unreachable is not a refusal: ${r.out}`);
  });
  // The policy cannot be switched off for a real environment, and only public production expects a refusal.
  assert.equal((await run(["--env", "production", "--mode", "public", "--admin-access", "denied"])).code, 2);
  assert.match(read("deploy/server/porisrom-smoke.sh"), /if \[\[ \$env_name == production && \$mode == public \]\]; then admin_access=denied; fi/);
  const w = read(".github/workflows/public-smoke.yml");
  assert.match(w, /run: deploy\/server\/porisrom-smoke\.sh --env production --mode public$/m);
  assert.doesNotMatch(w, /secrets\.|continue-on-error|\|\| true/);
});

test("deploy workflow invariants", () => {
  const w = read(".github/workflows/deploy.yml");
  assert.match(w, /^on:\n  workflow_dispatch:/m);
  assert.doesNotMatch(w, /^  (push|pull_request|schedule|workflow_run):/m);
  assert.match(w, /cancel-in-progress: false/);
  assert.match(w, /StrictHostKeyChecking=yes/);
  assert.doesNotMatch(w, /StrictHostKeyChecking=(no|accept-new)/);
  assert.match(w, /environment: \$\{\{ inputs\.environment \}\}/);
  assert.doesNotMatch(w, /(contents|packages|actions|id-token|deployments): write/);
  assert.doesNotMatch(w, /ghcr\.io|docker\/login-action/);
  assert.ok(w.indexOf("verify-release") < w.indexOf("check-staging") && w.indexOf("check-staging") < w.indexOf("Assemble the server bundle"), "verification must precede the bundle");
  assert.ok(w.indexOf("Verify the installed server entrypoint") < w.indexOf("Run the action on the server"), "server drift check must precede the deploy");
  assert.ok(w.indexOf("Re-verify the bundle hash") < w.indexOf("Run the action on the server"));
});

test("staging override isolates the stack and keeps it on demand", () => {
  const c = read("deploy/compose.vps-staging.yml").split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
  assert.match(c, /^name: porisrom-staging$/m);
  assert.doesNotMatch(c, /porisrom-production/);
  for (const port of ['"127.0.0.1:4400:4000"', '"127.0.0.1:3300:3000"', '"127.0.0.1:3301:3001"']) assert.ok(c.includes(port), port);
  assert.doesNotMatch(c, /127\.0\.0\.1:(3000|3001|3100|4000):/, "staging must never bind a production loopback port");
  assert.equal((c.match(/restart: "no"/g) ?? []).length, 7);
  const mib = [...c.matchAll(/mem_limit: (\d+)m/g)].reduce((sum, m) => sum + Number(m[1]), 0);
  assert.equal(mib, 2560);
});

test("staging frontend and admin reach the backend over the private network, not through the Caddy allowlist", () => {
  const services = Object.fromEntries(read("deploy/compose.vps-staging.yml").replace(/\r/g, "").split(/^services:$/m)[1].split(/^ {2}(?=[a-z]+:$)/m).slice(1).map((s) => [s.split(":", 1)[0], s]));
  for (const [name, body] of Object.entries(services)) assert.equal(/^ {6}BACKEND_URL: http:\/\/backend:4000( #.*)?$/m.test(body), ["frontend", "admin"].includes(name), name);
  assert.match(services.backend, /127\.0\.0\.1:4400:4000/);
  // Production and the manifest contract keep the public HTTPS origin.
  assert.doesNotMatch(read("deploy/compose.production.yml") + read("deploy/compose.production.images.yml"), /http:\/\/backend/);
  assert.doesNotMatch(read("deploy/caddy/porisrom-staging-sites.caddy"), /remote_ip[^\n]*\b(10|172|192)\./);
});

test("the server entrypoint never adds Docker access for the deploy user and never deletes data", () => {
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  assert.doesNotMatch(e, /\beval\b|\bdocker (volume|system) (rm|prune)|compose[^\n]* down|\bdown -v\b|--volumes|rm -rf \/(var|opt|etc)|usermod|groupadd|chmod 777/);
  assert.match(e, /migrate deploy/);
  assert.doesNotMatch(e, /migrate (reset|dev|resolve)|db push/, "never reverse or rewrite migrations");
});

// ---------------------------------------------------------------------------------------------------------------
// Phase 4.1 regression tests

test("server entrypoint: the promotion hash covers exactly the five shared images", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "promo-test-"));
  try {
    const sh = (f) => f.replace(/\\/g, "/");
    const staging = join(dir, "s.env"), production = join(dir, "p.env"), rebuilt = join(dir, "r.env"), frontendOnly = join(dir, "f.env");
    const base = renderImageEnv(manifestFor("staging"));
    writeFileSync(staging, base); writeFileSync(production, base.replace(/porisrom-frontend@sha256:1+/, `porisrom-frontend@sha256:${"e".repeat(64)}`));
    writeFileSync(rebuilt, base.replace(/porisrom-backend@sha256:[0-9a-f]+/, `porisrom-backend@sha256:${"9".repeat(64)}`));
    writeFileSync(frontendOnly, base.replace(/porisrom-admin@sha256:[0-9a-f]+/, `porisrom-admin@sha256:${"d".repeat(64)}`));
    const hash = (f) => sourced(`shared_set_hash '${sh(f)}'`).stdout.trim();
    assert.match(hash(staging), /^[0-9a-f]{64}$/);
    assert.equal(hash(production), hash(staging), "frontend/admin may differ between environments");
    assert.equal(hash(frontendOnly), hash(staging));
    assert.notEqual(hash(rebuilt), hash(staging), "a rebuilt backend must change the promotion hash");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("server entrypoint: baked origins must match the manifest, the environment file and the expected origin", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "origin-test-"));
  try {
    const sh = (f) => f.replace(/\\/g, "/");
    const m = (env, url) => JSON.stringify({ build: { backendUrl: url, publicBackendUrl: url } }, null, 2);
    const setup = (env, url, { metaUrl = url, envUrl = url, manifestUrl = url } = {}) => {
      writeFileSync(join(dir, "release-manifest.json"), m(env, manifestUrl));
      writeFileSync(join(dir, "release.meta"), `source_sha=${SHA}\nenvironment=${env}\nbackend_url=${metaUrl}\npublic_backend_url=${metaUrl}\n`);
      writeFileSync(join(dir, "e.env"), `BACKEND_URL=${envUrl}\nNEXT_PUBLIC_BACKEND_URL=${envUrl}\n`);
      return sourced(`build_config_problems ${env} '${sh(dir)}' '${sh(join(dir, "e.env"))}'`).stdout.trim();
    };
    assert.equal(setup("production", "https://api.porisrom.com"), "");
    assert.equal(setup("staging", "https://api-staging.porisrom.com"), "");
    assert.match(setup("production", "https://api-staging.porisrom.com"), /not the expected production origin/, "staging images must not run as production");
    assert.match(setup("staging", "https://api.porisrom.com"), /not the expected staging origin/);
    assert.match(setup("production", "https://api.porisrom.com", { envUrl: "https://api.other.example" }), /environment file differs/);
    assert.match(setup("production", "https://api.porisrom.com", { manifestUrl: "https://evil.example" }), /manifest records/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("server entrypoint: a recovery point must belong to this database, not merely exist", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "recovery-test-"));
  try {
    const set = join(dir, "20261201T021500Z-daily"); mkdirSync(set);
    const sh = (f) => f.replace(/\\/g, "/");
    const name = "20261201T021500Z-daily";
    const write = (over = {}) => writeFileSync(join(set, "metadata"), Object.entries({ set_id: name, created_at: "20261201T021500Z", class: "daily", postgres_image: "postgres:18.2-bookworm", state: "created", ...over }).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
    // A set with a manifest-covered identity file; `seal` re-creates manifest.sha256 the way the capture script does.
    const identity = (over = {}) => ({ set_id: name, database_system_identifier: "7412345678901234567", database_name: "porisrom", ...over });
    const writeIdentity = (over = {}) => writeFileSync(join(set, "database-identity"), Object.entries(identity(over)).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
    const seal = (withIdentity = true) => bash(`cd '${sh(set)}' && sha256sum --text database.dump.age ${withIdentity ? "database-identity" : ""} > manifest.sha256`);
    writeFileSync(join(set, "database.dump.age"), "dump");
    const problems = (adopted, image = "postgres:18.2-bookworm", sysid = "7412345678901234567", db = "porisrom") => sourced(`recovery_metadata_problems '${sh(set)}' ${adopted} ${image} '${sysid}' '${db}'`).stdout.trim();
    write(); writeIdentity(); seal(); assert.equal(problems("20261101T000000Z"), "");
    assert.match(problems("20261201T030000Z"), /predates the recorded adoption/, "a set from before adoption cannot be tied to this database");
    assert.match(problems("20261101T000000Z", "postgres:16-alpine"), /captured from/);
    write({ created_at: "20260101T000000Z" }); assert.match(problems("20251101T000000Z"), /does not match the set name/);
    write({ state: "weird" }); assert.match(problems("20261101T000000Z"), /unexpected metadata state/);
    write();
    // Mismatched identity: another cluster, another database, or a file that names another set.
    assert.match(problems("20261101T000000Z", undefined, "7499999999999999999"), /different database/, "another cluster");
    assert.match(problems("20261101T000000Z", undefined, undefined, "otherdb"), /different database/, "another database in the same cluster");
    writeIdentity({ database_system_identifier: "7499999999999999999" }); seal(); assert.match(problems("20261101T000000Z"), /different database/);
    writeIdentity({ set_id: "20261201T021500Z-weekly" }); seal(); assert.match(problems("20261101T000000Z"), /names a different set/);
    writeIdentity({ database_name: null }); seal(); assert.match(problems("20261101T000000Z"), /malformed/);
    // Modified AFTER sealing: the checksum manifest catches it even though the content would otherwise be acceptable.
    writeIdentity(); seal(); assert.equal(problems("20261101T000000Z"), "");
    writeIdentity({ database_system_identifier: "7412345678901234568" }); assert.match(problems("20261101T000000Z", undefined, "7412345678901234568"), /fails its checksum manifest/, "an edited identity file cannot be made to match");
    writeIdentity(); assert.equal(problems("20261101T000000Z"), "", "restoring the sealed content passes again");
    writeFileSync(join(set, "database.dump.age"), "tampered"); assert.match(problems("20261101T000000Z"), /fails its checksum manifest/, "any manifest-covered file");
    writeFileSync(join(set, "database.dump.age"), "dump");
    // Missing identity (every historical set): inspectable and restorable, never authorizes a migration; an identity file
    // that the manifest does not list is ignored, not trusted.
    seal(false); assert.match(problems("20261101T000000Z"), /no manifest-covered database identity/);
    rmSync(join(set, "database-identity")); assert.match(problems("20261101T000000Z"), /no manifest-covered database identity/);
    writeIdentity(); assert.match(problems("20261101T000000Z"), /no manifest-covered database identity/, "unlisted identity file");
    seal(); rmSync(join(set, "database-identity")); assert.match(problems("20261101T000000Z"), /no manifest-covered database identity/, "listed but missing");
    // A missing or malformed adopted identity fails closed instead of matching an empty value.
    writeIdentity(); seal(); assert.match(problems("20261101T000000Z", undefined, "", ""), /missing or malformed/);
    assert.match(problems("20261101T000000Z", undefined, "abc", "porisrom"), /missing or malformed/);
    // Restore evidence is bound to the set: it must carry the current manifest digest and the same identity.
    writeIdentity(); seal();
    const manifestSha = bash(`sha256sum '${sh(set)}/manifest.sha256' | cut -d' ' -f1`).stdout.trim();
    const record = (over = {}) => writeFileSync(join(set, "RESTORE_VERIFIED"), Object.entries({ set_id: name, restore_verified_at: "2026-12-01T03:00:00Z", project: "porisrom_restore_x", database: "porisrom_restore_db", manifest_sha256: manifestSha, database_system_identifier: "7412345678901234567", database_name: "porisrom", ...over }).filter(([, v]) => v !== null).map(([k, v]) => `${k}=${v}`).join("\n") + "\n");
    const valid = () => sourced(`rehearsal_record_valid '${sh(set)}/RESTORE_VERIFIED' 7412345678901234567 porisrom; echo "rc=$?"`).stdout.trim();
    record(); assert.equal(valid(), "rc=0");
    record({ set_id: "20261201T021500Z-weekly" }); assert.equal(valid(), "rc=1", "evidence for another set");
    record({ manifest_sha256: "0".repeat(64) }); assert.equal(valid(), "rc=1", "evidence for another manifest digest");
    record({ database_system_identifier: "7499999999999999999" }); assert.equal(valid(), "rc=1", "evidence for another cluster");
    record({ database_name: "otherdb" }); assert.equal(valid(), "rc=1", "evidence for another database");
    record({ database_name: null, database_system_identifier: null }); assert.equal(valid(), "rc=1", "historical evidence without identity");
    record(); writeFileSync(join(set, "database.dump.age"), "changed"); assert.equal(valid(), "rc=1", "the set changed after the rehearsal");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("server entrypoint: images, manifest and deployment files must carry valid attestations (fail closed)", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "attest-test-"));
  try {
    const d = dir.replace(/\\/g, "/");
    const hex = (c) => c.repeat(64);
    const SHA40 = "a".repeat(40);
    const vars = ["BACKEND", "FRONTEND", "ADMIN", "MIGRATE", "ADMISSION", "VERIFIER", "FINALIZER"];
    writeFileSync(join(dir, "release.images.env"), vars.map((v, i) => `PORISROM_${v}_IMAGE=ghcr.io/luitstudio/porisrom-${v.toLowerCase()}@sha256:${hex("abcdef1"[i])}`).join("\n") + "\n");
    const files = ["release-manifest.json", "compose.production.yml", "compose.production.images.yml", "migration-role-shell-bootstrap.sql"];
    for (const f of files) writeFileSync(join(dir, f), `content of ${f}\n`);
    mkdirSync(join(dir, "work"));
    // The stub plays gh: it logs its arguments, prints a JSON-ish result naming the subject digest and commit, and can fail.
    const stub = `#!/usr/bin/env bash\necho "$*" >> '${d}/gh.log'\n[[ -n \${FAKE_GH_FAIL_ON:-} && "$*" == *"$FAKE_GH_FAIL_ON"* ]] && { echo 'verification failed' >&2; exit 1; }\nsubject=$3\nif [[ -f $subject ]]; then digest=$(sha256sum "$subject" | cut -d' ' -f1); else digest=\${subject##*@sha256:}; fi\n[[ \${FAKE_GH_OMIT_DIGEST:-0} == 1 ]] && digest=none\n[[ \${FAKE_GH_OMIT_COMMIT:-0} == 1 ]] && printf '{"digest":"%s"}\\n' "$digest" || printf '{"digest":"%s","sourceRepositoryDigest":"%s"}\\n' "$digest" "$4"\nexit 0\n`.replace('"$4"', `"${SHA40}"`);
    writeFileSync(join(dir, "gh"), stub, { mode: 0o755 });
    const copy = join(dir, "entry.sh");
    writeFileSync(copy, readFileSync(entry, "utf8").replace("readonly GH_BIN=/usr/bin/gh", `readonly GH_BIN=${d}/gh`).replace("readonly ENV_DIR=/etc/porisrom", `readonly ENV_DIR=${d}`));
    const run = (env = {}, envName = "staging") => bash(`set +e; source '${d}/entry.sh'; set +e; ENV_NAME=${envName}; WORK='${d}/work'; verify_attestations '${d}' ${SHA40}; echo "rc=$?"`, env);
    const ok = run();
    assert.match(ok.stdout, /rc=0/); assert.match(ok.stdout, /attestations verified/);
    const calls = readFileSync(join(dir, "gh.log"), "utf8").trim().split("\n");
    assert.equal(calls.length, 7 + files.length, "seven images plus the manifest and every deployment file present");
    for (const c of calls) {
      assert.match(c, /^attestation verify /);
      assert.match(c, /--repo luitstudio\/porisrom /); assert.match(c, /--signer-workflow luitstudio\/porisrom\/\.github\/workflows\/publish-images\.yml /);
      assert.match(c, new RegExp(`--source-digest ${SHA40} `)); assert.match(c, /--deny-self-hosted-runners/);
      assert.match(c, /--cert-oidc-issuer https:\/\/token\.actions\.githubusercontent\.com /); assert.match(c, /--predicate-type https:\/\/slsa\.dev\/provenance\/v1 /);
    }
    assert.equal(calls.filter((c) => /^attestation verify oci:\/\/ghcr\.io\/luitstudio\/porisrom-[a-z]+@sha256:[0-9a-f]{64} /.test(c)).length, 7);
    // Any one failing subject (an image, the manifest or a Compose file) blocks the release; the output must name the digest and commit.
    assert.match(run({ FAKE_GH_FAIL_ON: "porisrom-finalizer" }).stdout, /no valid attestation for PORISROM_FINALIZER_IMAGE[\s\S]*rc=1/);
    assert.match(run({ FAKE_GH_FAIL_ON: "release-manifest.json" }).stdout, /no valid attestation for bundle file release-manifest\.json[\s\S]*rc=1/);
    assert.match(run({ FAKE_GH_FAIL_ON: "compose.production.yml" }).stdout, /no valid attestation for bundle file compose\.production\.yml[\s\S]*rc=1/);
    assert.match(run({ FAKE_GH_OMIT_DIGEST: "1" }).stdout, /does not name the expected digest[\s\S]*rc=1/);
    assert.match(run({ FAKE_GH_OMIT_COMMIT: "1" }).stdout, /does not name the source commit[\s\S]*rc=1/);
    // Missing gh fails closed.
    writeFileSync(join(dir, "entry2.sh"), readFileSync(copy, "utf8").replace(`readonly GH_BIN=${d}/gh`, `readonly GH_BIN=${d}/missing-gh`));
    assert.match(bash(`set +e; source '${d}/entry2.sh'; set +e; ENV_NAME=production; WORK='${d}/work'; verify_attestations '${d}' ${SHA40}; echo "rc=$?"`).stdout, /not installed[\s\S]*rc=1/);
    // The audit exception: staging only, explicit, expiring (<= 14 days). Production ignores it entirely.
    const day = (offset) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
    writeFileSync(join(dir, "attestation.mode"), `audit until=${day(5)}\n`);
    assert.match(run({ FAKE_GH_FAIL_ON: "porisrom-backend" }).stdout, /AUDIT EXCEPTION[\s\S]*rc=0/);
    const prod = run({ FAKE_GH_FAIL_ON: "porisrom-backend" }, "production");
    assert.match(prod.stdout, /rc=1/, "production never accepts audit mode"); assert.match(prod.stderr, /production always enforces/);
    for (const bad of ["audit", "audit\n", `audit until=${day(-1)}`, `audit until=${day(30)}`, "audit until=2026-13-45", "off", "audit until=2999-01-01"]) {
      writeFileSync(join(dir, "attestation.mode"), bad);
      assert.match(run({ FAKE_GH_FAIL_ON: "porisrom-backend" }).stdout, /rc=1/, `'${bad.trim()}' must not open an exception`);
    }
    // Replay / downgrade: the publishing run must be newer than the last successful deployment of this environment.
    const order = (history, run) => { mkdirSync(join(dir, "state"), { recursive: true }); writeFileSync(join(dir, "state", "history.jsonl"), history); return bash(`set +e; source '${d}/entry.sh'; set +e; STATE='${d}/state'; enforce_release_order ${run}; echo "rc=$?"`).stdout.trim(); };
    const h = (status, action, runId) => `{"ts":"2026-12-01T00:00:00Z","environment":"production","action":"${action}","status":"${status}","publish_run":"${runId}"}\n`;
    assert.equal(order("", 5), "rc=0", "first deployment");
    assert.equal(order(h("succeeded", "deploy", 100), 101), "rc=0");
    assert.equal(order(h("succeeded", "deploy", 100), 100), "rc=1", "the same run again");
    assert.equal(order(h("succeeded", "deploy", 100), 99), "rc=1", "an older release is a downgrade");
    assert.equal(order(h("succeeded", "deploy", 100) + h("failed_blocked", "deploy", 200), 101), "rc=0", "failed attempts do not advance the floor");
    assert.equal(order(h("succeeded", "deploy", 100) + h("succeeded", "rollback", 0), 99), "rc=1", "a rollback entry does not lower the floor");
    // Wiring: ordering and attestation checks run before anything is pulled, and the workflow produces both attestations.
    const e = readFileSync(entry, "utf8");
    const iOrder = e.indexOf('enforce_release_order "$R_RUN"'), iAtt = e.indexOf('verify_attestations "$rel" "$R_SHA"');
    assert.ok(iOrder > 0 && iOrder < iAtt && iAtt < e.indexOf("docker pull --quiet"));
    assert.match(e, /"publish_run":"%s"/);
    const pub = read(".github/workflows/publish-images.yml");
    assert.equal((pub.match(/actions\/attest-build-provenance@[0-9a-f]{40} # v3\.2\.0/g) ?? []).length, 2, "image digests and the release manifest/deployment files");
    assert.match(pub, /push-to-registry: true/);
    for (const f of ["release/release-manifest.json", "deploy/compose.production.yml", "deploy/compose.production.images.yml", "deploy/compose.vps-staging.yml", "deploy/migration-role-shell-bootstrap.sql"]) assert.ok(pub.includes(f), f);
    assert.equal((pub.match(/id-token: write/g) ?? []).length, 2); assert.equal((pub.match(/attestations: write/g) ?? []).length, 2);
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("bundle extraction: real tar archives with traversal, absolute paths, links and directories are rejected", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "tar-test-"));
  try {
    const sh = (f) => f.replace(/\\/g, "/");
    const d = sh(dir);
    const names = "release-manifest.json release.images.env release.meta compose.production.yml compose.production.images.yml";
    const run = (script) => bash(`cd '${d}' && rm -rf w && mkdir w && cd w && for f in ${names}; do echo x > $f; done && ${script}`, {});
    // The archive must really contain the hostile member (otherwise the test would pass vacuously).
    const verdict = (tarArgs, hostile) => {
      const r = run(`echo y > ../other; tar -cPf ../a.tar ${tarArgs} 2>/dev/null; tar -tf ../a.tar | grep -c -F -- '${hostile ?? "release.meta"}'; source '${entry}'; set +e; tar -tvf ../a.tar | validate_bundle_listing >/dev/null; echo rc=$?`).stdout.trim().split("\n");
      if (hostile) assert.ok(Number(r[0]) >= 1, `the hostile member '${hostile}' was not archived`);
      return r.pop();
    };
    assert.equal(verdict(names), "rc=0");
    assert.notEqual(verdict(`${names} "$PWD/../other"`, "../other"), "rc=0", "path outside the bundle directory");
    assert.notEqual(verdict(`${names} "$PWD/release.meta"`, "/release.meta"), "rc=0", "absolute path");
    assert.notEqual(verdict(`${names} --transform 's,^release.meta$,../release.meta,'`, "../release.meta"), "rc=0", "traversal through a member name");
    assert.notEqual(verdict(`${names} --transform 's,^release.meta$,/tmp/release.meta,'`, "/tmp/release.meta"), "rc=0", "absolute member name");
    assert.notEqual(verdict(`${names} .`, "./"), "rc=0", "directory entries");
    assert.notEqual(verdict(names.replace("release.meta", "")), "rc=0", "missing required member");
    assert.notEqual(verdict(`${names} --transform 's,^release.meta$,release.sh,'`, "release.sh"), "rc=0", "unlisted file name");
    // Links are the classic extraction attack. Creating a symlink needs privileges on some Windows hosts, so the
    // check is made when it can be created and always covered by the synthetic listing test above.
    const linked = run(`ln -s /etc/shadow evil 2>/dev/null && tar -cf ../l.tar ${names} evil && source '${entry}'; set +e; tar -tvf ../l.tar | validate_bundle_listing >/dev/null; echo rc=$?`);
    if (/rc=\d/.test(linked.stdout)) assert.notEqual(linked.stdout.trim().split("\n").pop(), "rc=0", "symlink");
    const hard = run(`ln release.meta hardlink 2>/dev/null && tar -cf ../h.tar ${names} hardlink && source '${entry}'; set +e; tar -tvf ../h.tar | validate_bundle_listing >/dev/null; echo rc=$?`);
    if (/rc=\d/.test(hard.stdout)) assert.notEqual(hard.stdout.trim().split("\n").pop(), "rc=0", "hardlink");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("the entrypoint enforces adoption identity, interruption safety and fail-closed rollback", () => {
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  // identity: the database may only be touched after the volume and the cluster are proven to be the adopted ones
  assert.match(e, /verify_volume_identity/); assert.match(e, /verify_database_identity/);
  assert.ok(e.indexOf("verify_volume_identity\n  \"${COMPOSE[@]}\" up -d --wait --wait-timeout 120 postgres") > 0, "volume check must precede starting PostgreSQL");
  assert.match(e, /refusing to let Compose create an empty replacement database/);
  assert.match(e, /\[\[ -f \$STATE\/initialized && -f \$STATE\/identity \]\]/);
  assert.match(e, /adopt-record/);
  // adopt-record is local-only: the SSH grammar cannot reach it
  assert.doesNotMatch(e.slice(e.indexOf("parse_header()"), e.indexOf("# validate_bundle_listing")), /adopt/);
  // interruption: detached worker, ignored HUP/PIPE, IN_PROGRESS blocks further requests
  assert.match(e, /trap '' HUP PIPE; exec/); assert.match(e, /IN_PROGRESS/); assert.match(e, /tail -n \+1 -f --pid=/);
  assert.match(e, /die "a previous operation did not finish/);
  // rollback: status AND identical migration sets AND readable images, otherwise refusal
  assert.match(e, /migration_listing_hash "\$target"/); assert.match(e, /different migration sets/); assert.match(e, /cannot read the previous release migration set/);
  // recovery evidence is tied to the adoption time and a restore-verified set taken after it
  assert.match(e, /recovery_metadata_problems/); assert.match(e, /taken after this database was adopted/);
  assert.match(e, /rehearsal_record_valid "\$candidate"/, "the restore-verified rehearsal record must be bound to its set and database identity");
  const capture = read("deploy/backup/porisrom-backup.sh");
  assert.match(capture, /database_system_identifier=%s\\ndatabase_name=%s/, "capture records the database identity");
  assert.match(capture, /sha256sum database\.dump\.age production_public_assets\.tar\.age production_private_documents\.tar\.age database-identity > manifest\.sha256/, "the identity file is covered by the manifest");
  assert.doesNotMatch(capture, /\\ndatabase_name=%s\\nstate=created/, "identity is not kept in the unprotected metadata file");
  const rehearsal = read("deploy/backup/porisrom-restore-rehearsal.sh");
  assert.match(rehearsal, /manifest_sha256=%s/); assert.match(rehearsal, /database_system_identifier\|database_name/, "rehearsal evidence records the set's manifest digest and database identity");
  assert.match(e, /grep -qx "manifest_sha256=\$\(sha256sum/, "the entrypoint requires the rehearsal record to match the set's current manifest digest");
  // promotion enforced again on the server
  assert.match(e, /"shared_set":/); assert.match(e, /exact shared images is recorded on this server/);
});

test("publish workflow promotes shared images in production and verifies baked configuration", () => {
  const w = read(".github/workflows/publish-images.yml");
  assert.match(w, /staging_deploy_run_id:/); assert.match(w, /staging_signoff_run_id:/);
  assert.match(w, /deploy-cli\.mjs verify-promotion/);
  assert.match(w, /id: build\n\s+if: steps\.promo\.outputs\.promoted != 'true'/, "shared images must not be rebuilt for production");
  assert.match(w, /steps\.promo\.outputs\.promoted == 'true' && steps\.promo\.outputs\.digest \|\| steps\.build\.outputs\.digest/);
  assert.match(w, /Verify the baked build configuration/);
  assert.ok(w.indexOf("verify-promotion") < w.indexOf("Build and push by digest"), "promotion is verified before anything is pushed");
  // promoted digests still pass image verification and the scan, which run for all seven targets
  assert.match(w, /scan:[\s\S]+target: \[backend, frontend, admin, migrate, admission, verifier, finalizer\]/);
});

test("sign-off workflow is manual, protected, secret-free and records the operator", () => {
  const w = read(".github/workflows/staging-signoff.yml");
  assert.match(w, /^on:\n  workflow_dispatch:/m);
  assert.match(w, /environment: staging-signoff/);
  assert.doesNotMatch(w, /\$\{\{\s*secrets\./); assert.doesNotMatch(w, /: write/);
  for (const input of ["google_oauth", "admin_authentication", "realtime_and_upload"]) assert.match(w, new RegExp(`${input}:`));
  const d = read(".github/workflows/deploy.yml");
  assert.doesNotMatch(d, /accept_rebuilt/, "the rebuilt-shared-image escape hatch is gone");
  assert.match(d, /signoff_run_id:/); assert.match(d, /staging-signoff/);
});

// ---------------------------------------------------------------- secret delivery, reconciliation, recovery (staging incident 2026-12-22)
const hasJq = spawnSync("bash", ["-c", "command -v jq"]).status === 0;
const linux = process.platform === "linux";
// A copy of the entrypoint whose root-only constants point at a sandbox: ENV_DIR, the expected owner (the runner) and no chown.
function sandboxEntry(dir) {
  const d = dir.replace(/\\/g, "/");
  const user = spawnSync("id", ["-un"], { encoding: "utf8" }).stdout.trim();
  const text = readFileSync(entry, "utf8").replace(/\r/g, "")
    .replace("readonly ENV_DIR=/etc/porisrom", `readonly ENV_DIR=${d}/etc`)
    .replace("readonly SECRET_FILE_OWNER=root", `readonly SECRET_FILE_OWNER=${user}`)
    .replace(`readonly DELIVERY_OWNERSHIP="0:$RUNTIME_GID"`, "readonly DELIVERY_OWNERSHIP=''");
  writeFileSync(join(dir, "entry.sh"), text);
  mkdirSync(join(dir, "etc", "pki"), { recursive: true }); mkdirSync(join(dir, "state"), { recursive: true }); mkdirSync(join(dir, "bin"), { recursive: true });
  // stub docker: only `docker info` is used by prepare_secret_delivery
  writeFileSync(join(dir, "bin", "docker"), `#!/usr/bin/env bash\n[[ $1 == info ]] && { printf '%s\\n' "\${FAKE_SECURITY:-[\\"name=seccomp,profile=builtin\\",\\"name=cgroupns\\"]}"; exit 0; }\nexit 1\n`, { mode: 0o755 });
  const names = ["ADMISSION_TLS_KEY_FILE:admission.key", "ADMISSION_TLS_CERT_FILE:admission.crt", "ADMISSION_TLS_CLIENT_CA_FILE:admission-client-ca.crt", "VERIFIER_TLS_KEY_FILE:verifier-client.key", "VERIFIER_TLS_CERT_FILE:verifier-client.crt", "VERIFIER_TLS_CA_FILE:verifier-server-ca.crt", "VERIFIER_SIGNING_KEY_FILE:verifier-signing.key"];
  const env = names.map((n) => { const [k, f] = n.split(":"); writeFileSync(join(dir, "etc", "pki", f), `material of ${f}\n`, { mode: f.endsWith(".key") ? 0o600 : 0o644 }); return `${k}=${d}/etc/pki/${f}`; });
  writeFileSync(join(dir, "etc", "staging.env"), `${env.join("\n")}\n`, { mode: 0o600 });
  if (!linux) { // chmod is not honoured here: only the link count is meaningful (modes are asserted on Linux runners)
    writeFileSync(join(dir, "entry.sh"), readFileSync(join(dir, "entry.sh"), "utf8").replace('[[ $mode == "$SECRET_FILE_MODE" && $links == 1 ]]', "[[ $links == 1 ]]"));
  }
  const runIn = (body, extraEnv = {}) => bash(`set +e; source '${d}/entry.sh'; set +e; setup_context staging; STATE='${d}/state'; SECRET_DIR='${d}/state/compose-secrets'; ENV_FILE='${d}/etc/staging.env'; PATH='${d.replace(/^([A-Za-z]):/, (m, l) => `/${l.toLowerCase()}`)}/bin':$PATH; ${body}`, extraEnv);
  return { d, runIn };
}

test("secret delivery: canonical files are validated strictly and never loosened", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "secret-src-"));
  try {
    const { d, runIn } = sandboxEntry(dir);
    const problem = (p, kind) => runIn(`secret_source_problem X '${p}' ${kind}`).stdout.trim();
    assert.equal(problem(`${d}/etc/pki/admission.crt`, "cert"), "");
    assert.match(problem("", "key"), /not set/);
    assert.match(problem("/tmp/elsewhere.key", "key"), /below .*\/etc/, "outside ENV_DIR");
    assert.match(problem(`${d}/etc/../etc/pki/admission.key`, "key"), /canonical file/, "no .. components");
    assert.match(problem(`${d}/state/compose-secrets/admission_tls_key`, "key"), /canonical file/, "a delivery copy is never a source");
    assert.match(problem(`${d}/etc/pki/missing.key`, "key"), /existing regular file/);
    writeFileSync(join(dir, "etc", "pki", "empty.crt"), "");
    assert.match(problem(`${d}/etc/pki/empty.crt`, "cert"), /empty/);
    if (linux) {
      assert.equal(problem(`${d}/etc/pki/admission.key`, "key"), "");
      bash(`ln -s '${d}/etc/pki/admission.key' '${d}/etc/pki/link.key'; ln '${d}/etc/pki/verifier-client.key' '${d}/etc/pki/hard.key'`);
      assert.match(problem(`${d}/etc/pki/link.key`, "key"), /without symbolic links/);
      assert.match(problem(`${d}/etc/pki/hard.key`, "key"), /one link/, "a hard-linked key could be exposed through another name");
      bash(`rm -f '${d}/etc/pki/hard.key'; chmod 0644 '${d}/etc/pki/admission.key'; chmod 0664 '${d}/etc/pki/admission.crt'`);
      assert.match(problem(`${d}/etc/pki/admission.key`, "key"), /private key: it must be mode 600/, "a loosened key is refused");
      assert.match(problem(`${d}/etc/pki/admission.crt`, "cert"), /writable by group or others/);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("secret delivery: byte-identical copies in a private directory; Compose is pointed at them; refusals change nothing", { skip: !hasBash || !linux }, () => {
  const dir = mkdtempSync(join(tmpdir(), "secret-dlv-"));
  try {
    const { d, runIn } = sandboxEntry(dir);
    const ok = runIn(`prepare_secret_delivery; echo "n=\${#SECRET_ENV[@]}"; printf '%s\\n' "\${SECRET_ENV[@]}"; compose_for /rel; printf 'compose: %s\\n' "\${COMPOSE[*]}"`);
    assert.equal(ok.status, 0, ok.stderr);
    assert.match(ok.stdout, /n=7/);
    for (const [k, n] of [["ADMISSION_TLS_KEY_FILE", "admission_tls_key"], ["VERIFIER_SIGNING_KEY_FILE", "verifier_signing_key"], ["ADMISSION_TLS_CLIENT_CA_FILE", "admission_client_ca"]]) assert.match(ok.stdout, new RegExp(`^${k}=${d}/state/compose-secrets/${n}$`, "m"));
    assert.match(ok.stdout, /compose: env ADMISSION_TLS_KEY_FILE=\S+ .* docker compose --project-name porisrom-staging/, "overrides precede the pinned Compose invocation");
    assert.equal(readFileSync(join(dir, "state", "compose-secrets", "admission_tls_key"), "utf8"), "material of admission.key\n");
    assert.equal(readFileSync(join(dir, "state", "compose-secrets", "verifier_tls_ca"), "utf8"), "material of verifier-server-ca.crt\n");
    if (linux) {
      assert.equal(bash(`stat -c %a '${d}/state/compose-secrets' '${d}/state/compose-secrets/admission_tls_key' '${d}/etc/pki/admission.key'`).stdout.trim(), "700\n440\n600");
    }
    // without delivery, compose_for uses the env file as before (no override)
    assert.match(runIn(`compose_for /rel; printf '%s' "\${COMPOSE[0]}"`).stdout, /^docker$/);
    // rotation: a replaced canonical file is copied on the next start
    writeFileSync(join(dir, "etc", "pki", "admission.key"), "rotated key\n", { mode: 0o600 });
    assert.equal(runIn("prepare_secret_delivery").status, 0);
    assert.equal(readFileSync(join(dir, "state", "compose-secrets", "admission_tls_key"), "utf8"), "rotated key\n");
    // user-namespace remapping would break the group mapping: refused
    const userns = runIn("prepare_secret_delivery", { FAKE_SECURITY: '["name=seccomp","name=userns"]' });
    assert.notEqual(userns.status, 0); assert.match(userns.stderr, /user-namespace remapping/);
    // an unusable canonical file stops delivery before anything is rewritten
    rmSync(join(dir, "state", "compose-secrets"), { recursive: true, force: true });
    rmSync(join(dir, "etc", "pki", "verifier-client.crt"));
    const missing = runIn("prepare_secret_delivery");
    assert.notEqual(missing.status, 0); assert.match(missing.stderr, /VERIFIER_TLS_CERT_FILE must be an existing regular file/);
    assert.equal(existsSyncSafe(join(dir, "state", "compose-secrets")), false, "nothing delivered on refusal");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
function existsSyncSafe(p) { try { readFileSync(p); return true; } catch (e) { return e.code !== "ENOENT"; } }

test("runtime verification: declared and running mounts are compared exactly (nested, stale and root-only mounts are caught)", { skip: !hasBash || !hasJq }, () => {
  const dir = mkdtempSync(join(tmpdir(), "mounts-"));
  try {
    const config = { services: { verifier: {
      volumes: [{ type: "volume", source: "production_private_documents", target: "/artifacts/private", read_only: true }, { type: "bind", source: "/opt/porisrom/staging-backups/candidates", target: "/artifacts/backup-candidates", read_only: true }],
      secrets: [{ source: "verifier_tls_key", target: "verifier_tls_key" }] } },
      volumes: { production_private_documents: { name: "porisrom-staging_production_private_documents" } },
      secrets: { verifier_tls_key: { name: "x", file: "/var/lib/porisrom/deployments/staging/compose-secrets/verifier_tls_key" } } };
    const good = [{ Type: "volume", Name: "porisrom-staging_production_private_documents", Source: "/var/lib/docker/volumes/x/_data", Destination: "/artifacts/private", RW: false },
      { Type: "bind", Source: "/opt/porisrom/staging-backups/candidates", Destination: "/artifacts/backup-candidates", RW: false },
      { Type: "bind", Source: "/var/lib/porisrom/deployments/staging/compose-secrets/verifier_tls_key", Destination: "/run/secrets/verifier_tls_key", RW: false }];
    writeFileSync(join(dir, "config.json"), JSON.stringify(config));
    const d = dir.replace(/\\/g, "/");
    const compare = (mounts) => { writeFileSync(join(dir, "mounts.json"), JSON.stringify(mounts));
      return sourced(`declared=$(jq -r --arg s verifier "$JQ_DECLARED_MOUNTS" '${d}/config.json'); actual=$(jq -r "$JQ_ACTUAL_MOUNTS" '${d}/mounts.json'); [[ $declared == "$actual" ]] && echo same || echo differ`).stdout.trim(); };
    assert.equal(compare(good), "same");
    assert.equal(compare(good.map((m) => (m.Destination === "/run/secrets/verifier_tls_key" ? { ...m, Source: "/etc/porisrom/staging-pki/runtime/verifier-client.key" } : m))), "differ", "a stale container mounting the root-only original");
    assert.equal(compare(good.map((m) => (m.Destination === "/artifacts/backup-candidates" ? { ...m, RW: true } : m))), "differ", "a writable inbox");
    assert.equal(compare([...good, { Type: "bind", Source: "/", Destination: "/host", RW: true }]), "differ", "an undeclared mount");
    assert.equal(compare(good.slice(1)), "differ", "a missing mount");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("lifecycle contract: application containers are always recreated and verified; PostgreSQL never is; output stays on the server", () => {
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  const start = /start_release\(\) \{[\s\S]+?\n\}/.exec(e)[0];
  assert.match(start, /up -d --wait --wait-timeout 120 postgres \\\n/, "postgres is started without --force-recreate");
  assert.match(start, /up -d --wait --wait-timeout 300 --force-recreate \$APP_SERVICES/);
  assert.match(start, /--profile verifier --profile finalizer up -d --wait --wait-timeout 180 --force-recreate \$WORKER_SERVICES/);
  assert.match(start, /SECRET_ENV\[@\]\} > 0\)\) \|\| \{ log 'internal: secret delivery was not prepared/, "refuses to start without delivered secrets");
  assert.match(e, /^readonly APP_SERVICES='admission backend frontend admin'$/m);
  assert.match(e, /^verify_running\(\) \{ start_release "\$1" && verify_runtime_state "\$1" && workers_stable "\$1" && verify_identity "\$1" && run_smoke; \}$/m);
  assert.match(/preflight\(\) \{[\s\S]+?\n\}/.exec(e)[0], /prepare_secret_delivery/);
  const diag = /record_failure_diagnostics\(\) \{[\s\S]+?\n\}/.exec(e)[0];
  assert.match(diag, /docker logs --tail 200 "\$cid" > "\$out\/\$svc\.log"/, "container output only to a root-only file");
  assert.equal((diag.match(/docker logs/g) ?? []).length, 1);
  assert.equal((e.match(/record_failure_diagnostics "\$/g) ?? []).length, 3, "deploy, rollback and staging-start record diagnostics");
  // recovery is local, interactive, staging-only and limited to zero-migration verification failures
  const rec = /cmd_recover_blocked\(\) \{[\s\S]+?\n\}/.exec(e)[0];
  assert.match(rec, /\[\[ \$ENV_NAME == staging \]\]/); assert.match(rec, /\[\[ -t 0 \]\]/);
  assert.match(rec, /\.status == "failed_blocked" and \.migrations_applied == 0/);
  assert.match(rec, /history_append cleared recover_blocked/);
  assert.doesNotMatch(rec, /IN_PROGRESS"?\s*$|rm -f[^\n]*IN_PROGRESS|ln -s/m, "never removes IN_PROGRESS or moves current/previous");
  assert.doesNotMatch(e, /volume rm|down -v|--volumes/);
  assert.doesNotMatch(read("deploy/server/bootstrap-ci-access.sh"), /recover-blocked/, "never reachable over the CI keys");
});

test("server entrypoint: recover-blocked refuses production and non-interactive use", { skip: !hasBash }, () => {
  const prod = sourced("main production recover-blocked </dev/null; echo rc=$?");
  // main requires root before dispatch; as non-root the refusal is the root check, as root (CI containers) the verb's own checks
  assert.match(`${prod.stdout}${prod.stderr}`, /staging-only|must run as root/);
  const stg = sourced("EUID_OVERRIDE=1; setup_context staging; cmd_recover_blocked </dev/null; echo rc=$?");
  assert.match(`${stg.stdout}${stg.stderr}`, /recover-blocked is interactive/);
});
