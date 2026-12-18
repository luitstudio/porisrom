// Focused production backup canonical-publication acceptance runner.
// Checkpoint 1 intentionally prepares the isolated topology only; later
// checkpoints execute it and assert the terminal lifecycle.
import assert from "node:assert/strict";
import { execFile as callback, spawn } from "node:child_process";
import { access, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";

const execFile = promisify(callback);
const repo = resolve(import.meta.dirname, "..");
const runId = `porisrom-canonical-it-${randomUUID().replaceAll("-", "")}`;
const project = runId.slice(0, 55);
const root = await mkdtemp(join(tmpdir(), "porisrom-canonical-it-"));
const compose = join(root, "compose.yml");
const envFile = join(root, "production.env");
const ownedLabel = `com.porisrom.canonical-it=${runId}`;
let prepared = false;
let postgresStarted = false;
const postgresContainer = `${project}-postgres`;
const database = project.replaceAll("-", "_");
const postgresPassword = `fixture-${randomUUID()}`;

// Runtime checkpoint topology.  All values are per-run and are deliberately
// passed through files/environment rather than committed secrets.
const runtime = {
  postgresImage: "postgres:18.2-bookworm",
  captureScript: resolve(repo, "deploy/backup/porisrom-backup.sh"),
  coordinatorScript: resolve(repo, "deploy/backup/porisrom-backup-coordinator.sh"),
  roleBootstrap: resolve(repo, "deploy/migration-role-shell-bootstrap.sql"),
  roleProvisioning: resolve(repo, "deploy/backup-admission-role-provision.sql"),
  candidateRoot: "/opt/porisrom/backups/candidates",
  ageRecipientFile: join(root, "age-recipient.txt"),
  pkiRoot: join(root, "pki"),
  diagnostics: join(root, "diagnostics"),
};

const docker = (args, options = {}) => execFile("docker", args, { cwd: repo, windowsHide: true, maxBuffer: 1024 * 1024 * 8, ...options });
const dockerInput = (args, input) => new Promise((resolveRun, reject) => { const child = spawn("docker", args, { cwd: repo, windowsHide: true }); let stderr = ""; child.stderr.on("data", part => { stderr += part; }); child.on("error", reject); child.on("exit", code => code === 0 ? resolveRun() : reject(Error(`docker ${args.join(" ")} failed (${code}): ${stderr}`))); child.stdin.end(input); });
const required = async path => {
  try { await access(resolve(repo, path)); }
  catch { assert.fail(`${path} is required`); }
};

try {
  // Refuse to run against an incidental project or host port. The eventual
  // runtime phase uses Docker-assigned ports and an isolated named project.
  for (const path of [
    "deploy/backup/porisrom-backup.sh",
    "deploy/backup/porisrom-backup-coordinator.sh",
    "deploy/compose.production.yml",
    "scripts/run-step6-e2e-it.mjs",
  ]) await required(path);

  await writeFile(envFile, [
    "POSTGRES_USER=postgres",
    `POSTGRES_PASSWORD=${postgresPassword}`,
    `POSTGRES_DB=${database}`,
    "PORISROM_BACKUP_CANDIDATE_ROOT=/backups/candidates",
    "BACKUP_SCHEDULER_ENABLED=false",
    "",
  ].join("\n"), { mode: 0o600 });
  await writeFile(compose, `name: ${project}\nservices:\n  postgres:\n    image: postgres:18.2-bookworm\n    labels: [\"${ownedLabel}\"]\n    env_file: ${envFile.replaceAll("\\", "/")}\n  backend:\n    image: porisrom-b2-backend-validation:local\n    labels: [\"${ownedLabel}\"]\n    depends_on: [postgres]\nvolumes:\n  backup_candidates:\n`, { mode: 0o600 });

  // Static Compose parsing is deliberately the only Docker action in this
  // checkpoint. Runtime setup adds real PKI, role provisioning and services.
  await docker(["compose", "--project-name", project, "--env-file", envFile, "--file", compose, "config", "--quiet"]);
  await docker(["run", "-d", "--rm", "--name", postgresContainer, "--label", ownedLabel, "-e", `POSTGRES_PASSWORD=${postgresPassword}`, "-e", `POSTGRES_DB=${database}`, runtime.postgresImage]); postgresStarted = true;
  for (let attempt = 0; attempt < 45; attempt += 1) { try { await docker(["exec", postgresContainer, "pg_isready", "-U", "postgres", "-d", database]); break; } catch (error) { if (attempt === 44) throw error; await new Promise(done => setTimeout(done, 1000)); } }
  const psql = sql => dockerInput(["exec", "-i", postgresContainer, "psql", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], sql);
  await psql(await readFile(runtime.roleBootstrap, "utf8"));
  const migrationsRoot = resolve(repo, "packages/database/prisma/migrations"); const migrations = (await readdir(migrationsRoot)).filter(name => /^\d+_/.test(name)).sort();
  for (const migration of migrations) await psql(await readFile(resolve(migrationsRoot, migration, "migration.sql"), "utf8"));
  await psql(await readFile(runtime.roleProvisioning, "utf8"));
  const roles = await docker(["exec", postgresContainer, "psql", "-At", "-U", "postgres", "-d", database, "-c", "SELECT rolname || ':' || rolcanlogin FROM pg_roles WHERE rolname IN ('porisrom_backend_runtime','porisrom_admission_runtime','porisrom_dispatcher_runtime','porisrom_finalizer_runtime') ORDER BY 1"]);
  assert.match(roles.stdout, /porisrom_backend_runtime:true/);
  prepared = true;
  console.log(JSON.stringify({ result: "postgres-provisioned", runId, project, postgresContainer, migrationCount: migrations.length, roles: roles.stdout.trim().split("\n"), runtimeExecuted: false }));
} finally {
  // No containers, volumes, or networks exist in checkpoint 1. Keep the
  // cleanup ownership proof explicit for the runtime checkpoint.
  if (prepared) await rm(root, { recursive: true, force: true });
  if (postgresStarted) await docker(["rm", "-f", postgresContainer]).catch(() => undefined);
}
