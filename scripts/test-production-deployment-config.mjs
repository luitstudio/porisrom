// Hermetic checks for production credential separation and role provisioning.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { validateProductionDatabaseUrl } from "../deploy/validate-production-database-url.mjs";
import { executePreflight } from "../deploy/production-preflight.mjs";

const root = resolve(import.meta.dirname, "..");
const environment = {
  POSTGRES_USER: "controlled_migration_owner", POSTGRES_PASSWORD: "migration-password", POSTGRES_DB: "porisrom",
  MIGRATION_DATABASE_URL: "postgresql://controlled_migration_owner:migration-password@postgres:5432/porisrom",
  DATABASE_URL: "postgresql://porisrom_backend_runtime:backend-password@postgres:5432/porisrom",
};
validateProductionDatabaseUrl(environment);
assert.throws(() => validateProductionDatabaseUrl({ ...environment, DATABASE_URL: environment.MIGRATION_DATABASE_URL }), /separate credentials|porisrom_backend_runtime/);
assert.throws(() => validateProductionDatabaseUrl({ ...environment, DATABASE_URL: "postgresql://porisrom_backend_runtime:migration-password@postgres:5432/porisrom" }), /must not match POSTGRES_PASSWORD/);
assert.throws(() => validateProductionDatabaseUrl({ ...environment, MIGRATION_DATABASE_URL: "postgresql://porisrom_backend_runtime:backend-password@postgres:5432/porisrom" }), /MIGRATION_DATABASE_URL username/);

const commands = [];
assert.equal(executePreflight("--validate-only", (command, args) => commands.push([command, args]), () => {}), "validate-only");
assert.equal(commands.length, 1);
assert.deepEqual(commands[0][0], "docker");
assert.ok(commands[0][1].includes("--env-file") && commands[0][1].includes("production-config-check"));

const [compose, provision, bootstrap, admission, verifier, dockerfile] = await Promise.all([
  readFile(resolve(root, "deploy/compose.production.yml"), "utf8"),
  readFile(resolve(root, "deploy/backup-admission-role-provision.sql"), "utf8"),
  readFile(resolve(root, "deploy/migration-role-shell-bootstrap.sql"), "utf8"),
  readFile(resolve(root, "apps/admission/src/main.ts"), "utf8"),
  readFile(resolve(root, "apps/verifier/src/main.ts"), "utf8"),
  readFile(resolve(root, "Dockerfile"), "utf8"),
].map((pending) => pending.then((text) => text.replace(/\r\n/g, "\n"))));
assert.match(compose, /DATABASE_URL: \$\{DATABASE_URL:\?Supply the restricted backend-runtime PostgreSQL URL\}/);
assert.match(compose, /DATABASE_URL: \$\{MIGRATION_DATABASE_URL:\?Supply the controlled migration-executor PostgreSQL URL\}/);
assert.match(compose, /ADMISSION_TLS_SERVER_NAME: \$\{ADMISSION_TLS_SERVER_NAME:\?Supply the admission certificate DNS name\}/);
for (const coordinatorSetting of ["BACKUP_COORDINATOR_TRUSTED_PROXY_IPS", "BACKUP_COORDINATOR_MTLS_PROXY_TOKEN"]) {
  const occurrences = compose.match(new RegExp(coordinatorSetting, "g")) ?? [];
  assert.equal(occurrences.length, 2, `${coordinatorSetting} appears only in its backend-only environment entry`);
  assert.match(compose, new RegExp(`${coordinatorSetting}: \\$\\{${coordinatorSetting}:\\?Supply the private mTLS proxy`));
}
for (const role of ["porisrom_backend_runtime", "porisrom_admission_runtime", "porisrom_dispatcher_runtime", "porisrom_finalizer_runtime"]) {
  assert.match(bootstrap, new RegExp(`CREATE ROLE ${role} NOLOGIN NOINHERIT`));
  assert.match(provision, new RegExp(`ALTER ROLE ${role} LOGIN NOINHERIT NOSUPERUSER`));
}
for (const role of ["porisrom_db_owner", "porisrom_verifier_runtime"]) assert.match(provision, new RegExp(`CREATE ROLE ${role} NOLOGIN NOINHERIT`));
assert.equal((compose.match(/context: \./g) ?? []).length, 8, "all production image builds use the preflight project directory");
assert.doesNotMatch(compose, /context: \.\./);
// Regression (staging EACCES): standalone Compose ignores service-level secret uid/gid/mode and mounts the host file
// as-is. They must not be declared (false assurance); the entrypoint delivers group-readable copies instead.
for (const secret of ["admission_tls_key", "admission_tls_cert", "admission_client_ca", "verifier_tls_key", "verifier_tls_cert", "verifier_tls_ca", "verifier_signing_key"]) {
  assert.match(compose, new RegExp(`- source: ${secret}\\n\\s+target: ${secret}\\n`), `${secret} is mounted under its own name`);
  assert.match(compose, new RegExp(`^  ${secret}:\\n    file: "\\$\\{[A-Z_]+_FILE:\\?`, "m"), `${secret} is a file-backed secret named by a *_FILE variable`);
}
assert.doesNotMatch(compose.replace(/^\s*#.*$/gm, ""), /^\s+(uid|gid|mode):/m, "no Swarm-only secret ownership options");
// Regression (staging verifier): no mount target of a service may be nested below another of its mount targets. A bind
// below a read-only volume needs its mountpoint inside that volume and fails wherever it is missing.
const mountTargets = new Map();
{
  let section = "", service = "", inMounts = false;
  for (const line of compose.split("\n")) {
    if (/^[a-z]/.test(line)) { section = line.replace(/:.*/, ""); service = ""; continue; }
    const svc = /^  ([a-z][a-z0-9-]*):\s*$/.exec(line);
    if (section === "services" && svc) { service = svc[1]; inMounts = false; mountTargets.set(service, []); continue; }
    if (!service) continue;
    if (/^    [a-z_]+:/.test(line)) inMounts = /^    (volumes|secrets):/.test(line);
    if (!inMounts) continue;
    const short = /^      - [A-Za-z0-9_.${}:?/ -]*?:(\/[^:\s]+)(:ro|:rw)?\s*$/.exec(line);
    const long = /^        target: (\S+)\s*$/.exec(line);
    if (short) mountTargets.get(service).push(short[1]);
    else if (long) mountTargets.get(service).push(long[1].startsWith("/") ? long[1] : `/run/secrets/${long[1]}`);
  }
}
assert.deepEqual(mountTargets.get("verifier").sort(), ["/artifacts/backup-candidates", "/artifacts/private", "/artifacts/public", "/run/secrets/verifier_signing_key", "/run/secrets/verifier_tls_ca", "/run/secrets/verifier_tls_cert", "/run/secrets/verifier_tls_key"]);
for (const [service, targets] of mountTargets) {
  for (const a of targets) for (const b of targets) assert.ok(a === b || !b.startsWith(`${a}/`), `${service}: mount ${b} is nested below mount ${a}`);
}
assert.match(admission, /requestCert: true, rejectUnauthorized: false/);
assert.match(admission, /workloadFingerprint\(request\)/);
assert.match(dockerfile, /path:'\/health\/ready',rejectUnauthorized:false,minVersion:'TLSv1\.3'/);
assert.match(verifier, /VERIFIER_ENGINE_MODULE \?\? "\.\/backup-artifact-verifier\.engine\.js"/);
assert.match(dockerfile, /backup-artifact-verifier\.engine\.js \.\/dist\/verifier\/src\/backup-artifact-verifier\.engine\.js/);
assert.match(compose, /PORISROM_BACKUP_CANDIDATE_ROOT:\?Supply the root-owned verifier candidate inbox path/);
assert.match(compose, /target: \/artifacts\/backup-candidates\n\s+read_only: true\n\s+bind:\n\s+create_host_path: false/);
assert.match(compose, /VERIFIER_CANDIDATE_INBOX_ROOT: \/artifacts\/backup-candidates\n/);
assert.doesNotMatch(compose, /\/artifacts\/private\/backup-candidates/);
// Readiness through the real startup paths: workers report healthy only after their startup checks passed.
for (const [service, variable] of [["verifier", "VERIFIER_READY_FILE"], ["finalizer", "FINALIZER_READY_FILE"]]) {
  assert.match(compose, new RegExp(`  ${service}:[\\s\\S]*?${variable}: /tmp/porisrom-ready[\\s\\S]*?healthcheck:\\n\\s+test: \\[CMD-SHELL, test -f /tmp/porisrom-ready\\]`), `${service} healthcheck`);
}
assert.match(verifier, /admission\.checkReadiness\(\)/);
assert.match(admission, /\/health\/mtls/);
assert.match(admission, /SELECT 1/);
assert.match(compose, /BACKUP_SCHEDULER_ENABLED: \$\{BACKUP_SCHEDULER_ENABLED:-false\}/);
console.log("production deployment credential and role configuration passed");
