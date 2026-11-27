// Focused production backup canonical-publication acceptance runner.
// Checkpoint 1 intentionally prepares the isolated topology only; later
// checkpoints execute it and assert the terminal lifecycle.
import assert from "node:assert/strict";
import { execFile as callback } from "node:child_process";
import { access, mkdtemp, rm, writeFile } from "node:fs/promises";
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
    `POSTGRES_PASSWORD=fixture-${randomUUID()}`,
    `POSTGRES_DB=${project.replaceAll("-", "_")}`,
    "PORISROM_BACKUP_CANDIDATE_ROOT=/backups/candidates",
    "BACKUP_SCHEDULER_ENABLED=false",
    "",
  ].join("\n"), { mode: 0o600 });
  await writeFile(compose, `name: ${project}\nservices:\n  postgres:\n    image: postgres:18.2-bookworm\n    labels: [\"${ownedLabel}\"]\n    env_file: ${envFile.replaceAll("\\", "/")}\n  backend:\n    image: porisrom-b2-backend-validation:local\n    labels: [\"${ownedLabel}\"]\n    depends_on: [postgres]\nvolumes:\n  backup_candidates:\n`, { mode: 0o600 });

  // Static Compose parsing is deliberately the only Docker action in this
  // checkpoint. Runtime setup adds real PKI, role provisioning and services.
  await docker(["compose", "--project-name", project, "--env-file", envFile, "--file", compose, "config", "--quiet"]);
  prepared = true;
  console.log(JSON.stringify({ result: "prepared", runId, project, root, ownedLabel, runtime, runtimeExecuted: false }));
} finally {
  // No containers, volumes, or networks exist in checkpoint 1. Keep the
  // cleanup ownership proof explicit for the runtime checkpoint.
  if (prepared) await rm(root, { recursive: true, force: true });
}
