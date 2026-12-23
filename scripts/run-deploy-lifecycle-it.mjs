#!/usr/bin/env node
// Deployment lifecycle integration test. Runs the REAL server entrypoint, smoke script, staging configuration script,
// Compose files and Caddy site file against the REAL application images inside disposable Docker-in-Docker "VPS"
// containers (privileged, labelled, removed afterwards). It never contacts a real server.
//
//   node scripts/run-deploy-lifecycle-it.mjs --new-tag <tag> --new-sha <40 hex> [--new-tree <dir>]
//        [--old-tag <tag> --old-sha <40 hex> --old-tree <dir>]   baseline: reproduce the release's failures first
//        [--out <dir>] [--keep] [--scope core]   core: host A only, root cause + recovery + deploy + redeploy
//
// Images must already exist locally as porisrom-it/<target>:<tag> for backend frontend admin migrate admission verifier
// finalizer (built from the Dockerfile with BACKEND_URL=NEXT_PUBLIC_BACKEND_URL=https://api-staging.porisrom.com and the
// label org.opencontainers.image.revision=<sha>). Host A: [baseline failure + manual workaround,] upgrade, recovery,
// repeated deploys, rotation, permission/path changes, failure injection, restarts and a daemon restart ("reboot").
// Host B: fresh installation on empty volumes. Exit status 0 only if every assertion in every phase passed.
import { spawnSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { resolve } from "node:path";

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, value, index, all) => (value.startsWith("--") ? [...acc, [value.slice(2), all[index + 1]?.startsWith("--") || all[index + 1] === undefined ? "1" : all[index + 1]]] : acc), []));
const root = resolve(import.meta.dirname, "..");
const newTree = resolve(args["new-tree"] ?? root);
const out = resolve(args.out ?? resolve(root, "tmp/deploy-lifecycle-it"));
const TARGETS = ["backend", "frontend", "admin", "migrate", "admission", "verifier", "finalizer"];
const fail = (message) => { console.error(`deploy-lifecycle-it: ${message}`); process.exit(2); };
if (!args["new-tag"] || !/^[0-9a-f]{40}$/.test(args["new-sha"] ?? "")) fail("--new-tag and --new-sha are required");
if (args["old-tag"] && (!/^[0-9a-f]{40}$/.test(args["old-sha"] ?? "") || !args["old-tree"])) fail("--old-tag needs --old-sha and --old-tree");

const run = (command, list, options = {}) => {
  const result = spawnSync(command, list, { stdio: options.capture ? ["pipe", "pipe", "pipe"] : ["pipe", "inherit", "inherit"], encoding: "utf8", maxBuffer: 1 << 28, ...options });
  if (result.status !== 0 && !options.allowFailure) fail(`${command} ${list.slice(0, 4).join(" ")} failed (${result.status})${options.capture ? `: ${result.stderr}` : ""}`);
  return result;
};
const docker = (list, options) => run("docker", list, options);
const sh = (command, options) => run(process.platform === "win32" ? "bash" : "sh", ["-c", command], options);

for (const tag of [args["new-tag"], args["old-tag"]].filter(Boolean)) for (const target of TARGETS) docker(["image", "inspect", `porisrom-it/${target}:${tag}`], { capture: true });

const hosts = [];
function startHost(name) {
  docker(["rm", "-f", name], { capture: true, allowFailure: true });
  docker(["volume", "rm", "-f", `${name}-docker`], { capture: true, allowFailure: true });
  docker(["run", "-d", "--privileged", "--name", name, "--label", "porisrom.it=deploy-lifecycle", "--add-host", "ghcr.io:127.0.0.1", "-e", "DOCKER_TLS_CERTDIR=",
    "-v", `${name}-docker:/var/lib/docker`, "docker:29-dind"], { capture: true });
  hosts.push(name);
  waitDaemon(name);
  // docker:dind is Alpine without bash; the harness is bash. Everything else is installed by "prepare".
  docker(["exec", name, "sh", "-c", "command -v bash >/dev/null || apk add --no-cache -q bash"], { capture: true });
  docker(["exec", name, "mkdir", "-p", "/it/old", "/it/new"], { capture: true });
  docker(["cp", resolve(newTree, "scripts/it/deploy-lifecycle"), `${name}:/it/harness`], { capture: true });
  docker(["cp", resolve(newTree, "deploy"), `${name}:/it/new/deploy`], { capture: true });
  if (args["old-tree"]) docker(["cp", resolve(args["old-tree"], "deploy"), `${name}:/it/old/deploy`], { capture: true });
  for (const tag of [args["new-tag"], args["old-tag"]].filter(Boolean)) {
    console.log(`loading ${tag} images into ${name}`);
    sh(`docker save ${TARGETS.map((t) => `porisrom-it/${t}:${tag}`).join(" ")} | docker exec -i ${name} docker load -q`, { capture: true });
  }
}
function waitDaemon(name) {
  for (let i = 0; i < 60; i += 1) { if (docker(["exec", name, "docker", "info"], { capture: true, allowFailure: true }).status === 0) return; spawnSync(process.execPath, ["-e", "setTimeout(()=>{},1000)"]); }
  fail(`the Docker daemon in ${name} did not start`);
}
const env = ["-e", `NEW_TAG=${args["new-tag"]}`, "-e", `NEW_SHA=${args["new-sha"]}`, ...(args["old-tag"] ? ["-e", `OLD_TAG=${args["old-tag"]}`, "-e", `OLD_SHA=${args["old-sha"]}`] : [])];
const phase = (name, verb) => {
  console.log(`\n##### ${name}: ${verb}`);
  const result = docker(["exec", ...env, name, "bash", "/it/harness/scenarios.sh", verb], { capture: true, allowFailure: true });
  process.stdout.write(result.stdout); if (result.status !== 0 && result.stderr) process.stdout.write(result.stderr.split("\n").slice(-30).join("\n"));
  const summary = /RESULT passed=(\d+) failed=(\d+)/.exec(result.stdout);
  return { name: `${name} ${verb}`, status: result.status, passed: Number(summary?.[1] ?? 0), failed: Number(summary?.[2] ?? (verb === "prepare" ? 0 : 1)) };
};

const results = [];
try {
  rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
  const prepared = (r) => { results.push(r); if (r.status !== 0) throw new Error(`${r.name} failed (${r.status})`); };
  startHost("porisrom-it-host-a");
  prepared(phase("porisrom-it-host-a", "prepare"));
  if (args.scope === "core") {
    if (!args["old-tag"]) fail("--scope core needs the baseline (--old-tag)");
    results.push(phase("porisrom-it-host-a", "core"));
    throw Object.assign(new Error("core scope complete"), { done: true });
  }
  results.push(phase("porisrom-it-host-a", args["old-tag"] ? "baseline-and-upgrade" : "ci-upgrade"));
  console.log("\n##### porisrom-it-host-a: host reboot (Docker daemon restart)");
  docker(["restart", "porisrom-it-host-a"], { capture: true }); waitDaemon("porisrom-it-host-a");
  results.push(phase("porisrom-it-host-a", "after-reboot"));
  startHost("porisrom-it-host-b");
  prepared(phase("porisrom-it-host-b", "prepare"));
  results.push(phase("porisrom-it-host-b", "fresh"));
} catch (error) {
  if (!error.done) console.error(`deploy-lifecycle-it: stopped: ${error.message}`);
} finally {
  for (const name of hosts) {
    docker(["cp", `${name}:/it/logs`, resolve(out, name)], { capture: true, allowFailure: true });
    if (!args.keep) { docker(["rm", "-f", name], { capture: true, allowFailure: true }); docker(["volume", "rm", "-f", `${name}-docker`], { capture: true, allowFailure: true }); }
  }
}
console.log("\n##### Summary");
for (const r of results) console.log(`${r.status === 0 && r.failed === 0 ? "ok  " : "FAIL"} ${r.name}: ${r.passed} passed, ${r.failed} failed`);
console.log(`logs: ${out}`);
process.exit(results.every((r) => r.status === 0 && r.failed === 0) ? 0 : 1);
