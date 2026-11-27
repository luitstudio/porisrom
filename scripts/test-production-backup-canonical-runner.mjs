import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

const source = await readFile(resolve(import.meta.dirname, "run-production-backup-canonical-it.mjs"), "utf8");
for (const required of ["postgres:18.2-bookworm", "porisrom-backup.sh", "porisrom-backup-coordinator.sh", "PORISROM_BACKUP_CANDIDATE_ROOT", "com.porisrom.canonical-it", "docker", "config", "runtimeExecuted: false", "rm(root"]) assert.match(source, new RegExp(required.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
assert.doesNotMatch(source, /docker system prune|--volumes|porisrom-postgres-1/);
console.log("production backup canonical runner checkpoint contracts passed");
