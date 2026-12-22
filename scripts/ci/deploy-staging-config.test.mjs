// Regression tests for deploy/server/configure-staging-env.sh, run against a sandbox root (never the real /etc).
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const path = (p) => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const script = path("deploy/server/configure-staging-env.sh");
const lib = path("deploy/server/porisrom-deploy-entrypoint");
const hasBash = spawnSync("bash", ["-c", "command -v openssl"]).status === 0;
const OPERATOR = "AUTH_GOOGLE_ID=canary-gid-1111\nAUTH_GOOGLE_SECRET=canary-gsecret-2222\nGOOGLE_CLIENT_ID=canary-gid-1111\nCLOUDINARY_CLOUD_NAME=canary-cloud-3333\nCLOUDINARY_API_KEY=canary-key-4444\nCLOUDINARY_API_SECRET=canary-secret-5555\n";
const PROD = "POSTGRES_USER=porisrom\nPOSTGRES_PASSWORD=prodprodprodprodprod\nPOSTGRES_DB=porisrom\nJWT_ACCESS_SECRET=prodjwtaccessprodjwtaccess\nAUTH_GOOGLE_ID=prod-gid\n";
const sha = (f) => createHash("sha256").update(readFileSync(f)).digest("hex");

const sandbox = (stagingEnv = OPERATOR) => {
  const d = mkdtempSync(join(tmpdir(), "stg-")).replace(/\\/g, "/");
  mkdirSync(`${d}/etc/porisrom`, { recursive: true });
  writeFileSync(`${d}/etc/porisrom/staging.env`, stagingEnv);
  writeFileSync(`${d}/etc/porisrom/production.env`, PROD);
  return d;
};
const run = (d, ...args) => spawnSync("bash", [script, ...args], { encoding: "utf8", env: { ...process.env, PORISROM_STAGING_TEST_ROOT: d, PORISROM_STAGING_TEST_LIB: lib, PORISROM_STAGING_TEST_SKIP_MODES: "1" } });
const out = (r) => `${r.stdout}${r.stderr}`;
const kv = (d) => Object.fromEntries(readFileSync(`${d}/etc/porisrom/staging.env`, "utf8").split("\n").filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

test("configure: fills every missing staging setting, preserves the operator values byte for byte, leaks nothing", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    const prodHash = sha(`${d}/etc/porisrom/production.env`);
    const r = run(d, "configure");
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /CHECK OK/);
    const env = readFileSync(`${d}/etc/porisrom/staging.env`, "utf8");
    assert.ok(env.startsWith(OPERATOR), "operator lines unchanged and first");
    assert.doesNotMatch(out(r), /canary|[0-9a-f]{32}/, "no value is ever printed");
    const v = kv(d);
    for (const k of ["POSTGRES_PASSWORD", "JWT_ACCESS_SECRET", "JWT_REFRESH_SECRET", "AUTH_SECRET", "BACKUP_COORDINATOR_MTLS_PROXY_TOKEN"]) assert.match(v[k], /^[0-9a-f]{32,}$/, k);
    assert.equal(new Set([v.JWT_ACCESS_SECRET, v.JWT_REFRESH_SECRET, v.AUTH_SECRET, v.BACKUP_COORDINATOR_MTLS_PROXY_TOKEN, v.POSTGRES_PASSWORD]).size, 5);
    assert.equal(v.AUTH_URL, "https://staging.porisrom.com");
    assert.equal(v.BACKEND_URL, "https://api-staging.porisrom.com");
    assert.match(v.DATABASE_URL, /^postgresql:\/\/porisrom_backend_runtime:[0-9a-f]{64}@postgres:5432\/porisrom_staging$/);
    assert.match(v.MIGRATION_DATABASE_URL, /^postgresql:\/\/porisrom_staging_owner:/);
    assert.match(v.VERIFIER_CERTIFICATE_FINGERPRINT, /^[0-9a-f]{64}$/);
    assert.equal(sha(`${d}/etc/porisrom/production.env`), prodHash, "production.env untouched");
    assert.equal(readdirSync(`${d}/etc/porisrom`).filter((f) => f.startsWith("staging.env.bak-")).length, 1);
    assert.ok(existsSync(`${d}/opt/porisrom/staging-backups/candidates`));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("configure: second run is a no-op (same file, no new backup, same key material)", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    assert.equal(run(d, "configure").status, 0);
    const files = ["etc/porisrom/staging.env", "etc/porisrom/staging-pki/runtime/verifier-signing.key", "etc/porisrom/staging-pki/runtime/admission.key", "etc/porisrom/staging-pki/server-ca/ca.key"].map((f) => `${d}/${f}`);
    const before = files.map(sha), n = readdirSync(`${d}/etc/porisrom`).length;
    const r = run(d, "configure");
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /nothing to add/);
    assert.deepEqual(files.map(sha), before);
    assert.equal(readdirSync(`${d}/etc/porisrom`).length, n);
    assert.equal(run(d, "check").status, 0);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("configure: existing credentials are never overwritten; empty and placeholder values are replaced", { skip: !hasBash }, () => {
  const d = sandbox(`${OPERATOR}POSTGRES_PASSWORD=keep-this-existing-password-0123456789\nPOSTGRES_USER=\nAUTH_SECRET=replace-with-a-long-random-value\nJWT_ACCESS_SECRET=existing-jwt-access-secret-value-0123456789`);
  try {
    const r = run(d, "configure");
    assert.equal(r.status, 0, out(r));
    const v = kv(d);
    assert.equal(v.POSTGRES_PASSWORD, "keep-this-existing-password-0123456789");
    assert.equal(v.JWT_ACCESS_SECRET, "existing-jwt-access-secret-value-0123456789");
    assert.equal(v.POSTGRES_USER, "porisrom_staging_owner");
    assert.match(v.AUTH_SECRET, /^[0-9a-f]{96}$/);
    assert.equal((readFileSync(`${d}/etc/porisrom/staging.env`, "utf8").match(/^POSTGRES_USER=/gm) || []).length, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("configure --dry-run changes nothing", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    const before = sha(`${d}/etc/porisrom/staging.env`);
    const r = run(d, "configure", "--dry-run");
    assert.equal(r.status, 0, out(r));
    assert.match(out(r), /DRY RUN/);
    assert.equal(sha(`${d}/etc/porisrom/staging.env`), before);
    assert.ok(!existsSync(`${d}/etc/porisrom/staging-pki`));
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("check: fails on production secret reuse (by value, under any key) and on a swapped signing key", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    assert.equal(run(d, "configure").status, 0);
    const prod = `${d}/etc/porisrom/production.env`;
    writeFileSync(prod, `${PROD}LEGACY_OTHER=${kv(d).JWT_REFRESH_SECRET}\n`);
    const r = run(d, "check");
    assert.equal(r.status, 1);
    assert.match(out(r), /staging JWT_REFRESH_SECRET holds a value that production\.env also uses/);
    assert.doesNotMatch(out(r), new RegExp(kv(d).JWT_REFRESH_SECRET));
    writeFileSync(prod, PROD);
    assert.equal(run(d, "check").status, 0);
    const key = `${d}/etc/porisrom/staging-pki/runtime/verifier-signing.pub.pem`;
    writeFileSync(key, spawnSync("bash", ["-c", `openssl genpkey -algorithm ed25519 | openssl pkey -pubout`], { encoding: "utf8" }).stdout);
    const r2 = run(d, "check");
    assert.equal(r2.status, 1);
    assert.match(out(r2), /fingerprint|does not match/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("check: the shared in-project ADMISSION_ENDPOINT is not secret reuse; a rerun after that failure keeps every credential and certificate", { skip: !hasBash }, () => {
  // VPS regression: production.env uses the same Compose service address. Compose defines no shared network, so
  // `admission` resolves per project; only this key with exactly this value is exempt from the value comparison.
  const internal = "https://admission:7443/v1/capture-verifications";
  const d = sandbox();
  try {
    const prod = `${d}/etc/porisrom/production.env`;
    writeFileSync(prod, `${PROD}ADMISSION_ENDPOINT=${internal}\nADMISSION_TLS_SERVER_NAME=admission.production.internal\n`);
    const prodHash = sha(prod);
    const r = run(d, "configure");
    assert.equal(r.status, 0, out(r));
    assert.doesNotMatch(out(r), /ADMISSION_ENDPOINT holds a value/);
    const kept = ["etc/porisrom/staging.env", "etc/porisrom/staging-pki/runtime/verifier-signing.key", "etc/porisrom/staging-pki/runtime/verifier-client.crt", "etc/porisrom/staging-pki/runtime/admission.key", "etc/porisrom/staging-pki/client-ca/ca.key"].map((f) => `${d}/${f}`);
    const before = kept.map(sha), backups = readdirSync(`${d}/etc/porisrom`).filter((f) => f.startsWith("staging.env.bak-")).length;
    const again = run(d, "configure");
    assert.equal(again.status, 0, out(again));
    assert.match(out(again), /nothing to add/);
    assert.deepEqual(kept.map(sha), before, "rerun regenerates nothing");
    assert.equal(readdirSync(`${d}/etc/porisrom`).filter((f) => f.startsWith("staging.env.bak-")).length, backups, "no extra backup");
    assert.equal(sha(prod), prodHash, "production.env untouched");
    // The exemption is exact: a staging endpoint that differs from the internal address but equals a production value fails,
    // and a staging server name equal to production's fails, as does a real shared secret under ADMISSION_ENDPOINT's neighbour keys.
    const env = `${d}/etc/porisrom/staging.env`, original = readFileSync(env, "utf8");
    writeFileSync(prod, `${PROD}ADMISSION_ENDPOINT=https://admission.prod.example:7443/v1/capture-verifications\n`);
    writeFileSync(env, original.replace(`ADMISSION_ENDPOINT=${internal}`, "ADMISSION_ENDPOINT=https://admission.prod.example:7443/v1/capture-verifications"));
    const bad1 = run(d, "check");
    assert.equal(bad1.status, 1);
    assert.match(out(bad1), /staging ADMISSION_ENDPOINT holds a value that production\.env also uses/);
    assert.match(out(bad1), /ADMISSION_ENDPOINT is not the in-project service address/);
    writeFileSync(env, original);
    writeFileSync(prod, `${PROD}ADMISSION_ENDPOINT=${internal}\nOTHER=${kv(d).AUTH_SECRET}\nADMISSION_TLS_SERVER_NAME=admission.staging.internal\n`);
    const bad2 = run(d, "check");
    assert.equal(bad2.status, 1);
    assert.match(out(bad2), /staging AUTH_SECRET holds a value that production\.env also uses/);
    assert.match(out(bad2), /staging ADMISSION_TLS_SERVER_NAME holds a value that production\.env also uses/);
    assert.doesNotMatch(out(bad2), /staging ADMISSION_ENDPOINT holds/);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("configure: refuses to create staging.env and never runs without a production.env to compare", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    rmSync(`${d}/etc/porisrom/staging.env`);
    const r = run(d, "configure");
    assert.equal(r.status, 1);
    assert.match(out(r), /must already exist/);
    writeFileSync(`${d}/etc/porisrom/staging.env`, OPERATOR);
    rmSync(`${d}/etc/porisrom/production.env`);
    assert.equal(run(d, "configure").status, 1);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("configure: refuses while a staging operation is IN_PROGRESS", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    mkdirSync(`${d}/var/lib/porisrom/deployments/staging`, { recursive: true });
    writeFileSync(`${d}/var/lib/porisrom/deployments/staging/IN_PROGRESS`, "x");
    const r = run(d, "configure");
    assert.equal(r.status, 75);
    assert.equal(readFileSync(`${d}/etc/porisrom/staging.env`, "utf8"), OPERATOR);
  } finally { rmSync(d, { recursive: true, force: true }); }
});

test("static contract: staging-only writes, no production writes, no secret on a command line, no docker outside db-apply/check", () => {
  const s = readFileSync(script, "utf8").replace(/\r/g, "").replace(/^\s*#.*$/gm, "");
  assert.doesNotMatch(s, />>?\s*"?\$S_PROD_ENV|mv [^\n]*\$S_PROD_ENV|chmod [^\n]*PROD_ENV/);
  assert.doesNotMatch(s, /\bdocker (compose )?(up|down|restart|stop|rm|run|volume (rm|create)|pull)\b|\bsystemctl\b|\bcaddy\b.*reload|\bsudo\b/);
  assert.doesNotMatch(s, /docker group|usermod|git push|prisma migrate|--migrate/i);
  assert.doesNotMatch(s, /^\s*(set -x|set -o xtrace)/m);
  assert.match(s, /set \+o xtrace/);
  assert.doesNotMatch(s, /PASSWORD[^\n]*\|\s*(docker|psql)\b.*-c |psql[^\n]*PASSWORD=/);
  assert.doesNotMatch(s, /production\.env.*(cp|install|cat)\b[^\n]*staging/);
});

test("check + normalize-secret-paths: manual delivery copies are rejected, then repointed only when byte-identical (staging incident 2026-12-22)", { skip: !hasBash }, () => {
  const d = sandbox();
  try {
    assert.equal(run(d, "configure").status, 0);
    const env = `${d}/etc/porisrom/staging.env`, rt = `${d}/etc/porisrom/staging-pki/runtime`, copies = `${d}/etc/porisrom/staging-pki/compose-secrets`;
    // the operator's manual workaround: identical copies and staging.env pointing at them
    mkdirSync(copies, { recursive: true });
    let text = readFileSync(env, "utf8");
    for (const [key, file] of [["ADMISSION_TLS_KEY_FILE", "admission.key"], ["VERIFIER_TLS_KEY_FILE", "verifier-client.key"], ["VERIFIER_SIGNING_KEY_FILE", "verifier-signing.key"]]) {
      writeFileSync(`${copies}/${file}`, readFileSync(`${rt}/${file}`));
      text = text.replace(new RegExp(`^${key}=.*$`, "m"), `${key}=/etc/porisrom/staging-pki/compose-secrets/${file}`);
    }
    writeFileSync(env, text);
    const rejected = run(d, "check");
    assert.equal(rejected.status, 1);
    for (const key of ["ADMISSION_TLS_KEY_FILE", "VERIFIER_TLS_KEY_FILE", "VERIFIER_SIGNING_KEY_FILE"]) assert.match(out(rejected), new RegExp(`${key} must name the canonical /etc/porisrom/staging-pki/runtime/`));
    const before = kv(d), backups = () => readdirSync(`${d}/etc/porisrom`).filter((f) => f.startsWith("staging.env.bak-")).length, n = backups();
    const fixed = run(d, "normalize-secret-paths");
    assert.equal(fixed.status, 0, out(fixed));
    assert.match(out(fixed), /normalize  ADMISSION_TLS_KEY_FILE -> canonical \/etc\/porisrom\/staging-pki\/runtime\/admission\.key \(identical content\)/);
    assert.match(out(fixed), /CHECK OK/);
    assert.match(out(fixed), /no longer referenced .*compose-secrets\/admission\.key/);
    const after = kv(d);
    assert.equal(after.ADMISSION_TLS_KEY_FILE, "/etc/porisrom/staging-pki/runtime/admission.key");
    assert.equal(after.VERIFIER_SIGNING_KEY_FILE, "/etc/porisrom/staging-pki/runtime/verifier-signing.key");
    for (const [k, v] of Object.entries(before)) if (!/_FILE$/.test(k)) assert.equal(after[k], v, `${k} unchanged`);
    assert.equal(backups(), n + 1, "one backup of the previous file");
    assert.doesNotMatch(out(fixed), /canary|[0-9a-f]{32}/, "no value printed");
    const again = run(d, "normalize-secret-paths");
    assert.equal(again.status, 0, out(again)); assert.match(out(again), /nothing to add/); assert.equal(backups(), n + 1, "idempotent");
    // a copy that differs from the canonical file (a silent key change) is refused and nothing is written
    writeFileSync(`${copies}/admission.key`, "different key material\n");
    writeFileSync(env, readFileSync(env, "utf8").replace(/^ADMISSION_TLS_KEY_FILE=.*$/m, "ADMISSION_TLS_KEY_FILE=/etc/porisrom/staging-pki/compose-secrets/admission.key"));
    const envHash = sha(env);
    const refused = run(d, "normalize-secret-paths");
    assert.equal(refused.status, 1);
    assert.match(out(refused), /not byte-identical to the canonical/);
    assert.equal(sha(env), envHash, "staging.env unchanged on refusal");
  } finally { rmSync(d, { recursive: true, force: true }); }
});
