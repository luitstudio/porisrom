// Pure helpers for .github/workflows/deploy.yml. No network, no filesystem, no process state: everything is
// unit-tested in deploy.test.mjs and driven by deploy-cli.mjs. Reuses the publishing helpers so one definition of
// "a valid seven-image manifest" and "a successful publishing run" exists.
import { IMAGES, checkPublishRun, verifyManifest } from "./publish-lib.mjs";

export const DEPLOY_ENVIRONMENTS = ["staging", "production"];
export const DEPLOY_ACTIONS = ["deploy", "rollback", "staging-start", "staging-stop"];
export const REQUIRED_DEPLOY_JOBS = ["Release gate", "Deploy"];
export const DEPLOY_WORKFLOW_PATH = ".github/workflows/deploy.yml";
/** Exact files allowed inside the bundle sent to the server (the server enforces the same allowlist). */
export const BUNDLE_FILES = [
  "release-manifest.json", "release.images.env", "release.meta",
  "compose.production.yml", "compose.production.images.yml", "compose.vps-staging.yml",
  "migration-role-shell-bootstrap.sql",
];

const SHA_RE = /^[0-9a-f]{40}$/;
const HASH_RE = /^[0-9a-f]{64}$/;
const ID_RE = /^[0-9]{1,20}$/;
export const RECOVERY_RE = /^[0-9]{8}T[0-9]{6}Z-(daily|weekly|monthly)$/;

/** Validate workflow_dispatch inputs and trust context before any secret or network is touched. */
export function validateDeployInputs(i) {
  const p = [];
  if (i.isFork) p.push("deployment from a fork is not allowed");
  if (i.eventName !== "workflow_dispatch") p.push(`deployment only runs on manual dispatch, not '${i.eventName}'`);
  const ref = String(i.ref ?? "");
  if (!ref.startsWith("refs/heads/")) p.push(`deployment requires a branch ref, got '${ref}'`);
  if (!DEPLOY_ENVIRONMENTS.includes(i.environment)) p.push(`environment must be one of: ${DEPLOY_ENVIRONMENTS.join(", ")}`);
  if (!DEPLOY_ACTIONS.includes(i.action)) p.push(`action must be one of: ${DEPLOY_ACTIONS.join(", ")}`);
  const production = i.environment === "production";
  if (production && !(ref === "refs/heads/main" || ref.startsWith("refs/heads/release/"))) p.push("production deployments may only be dispatched from main or release/** branches");
  if (i.action === "staging-start" || i.action === "staging-stop") {
    if (i.environment !== "staging") p.push(`${i.action} is only valid for the staging environment`);
    return p;
  }
  if (i.action === "rollback") {
    if (i.confirm !== `rollback ${i.environment}`) p.push(`confirm must be exactly 'rollback ${i.environment}'`);
    return p;
  }
  if (!SHA_RE.test(i.sourceSha ?? "")) p.push("source_sha must be a full 40-character lowercase commit SHA");
  else {
    if (i.sourceSha !== i.githubSha) p.push(`source_sha (${i.sourceSha.slice(0, 12)}) must equal the dispatched commit (${String(i.githubSha).slice(0, 12)})`);
    if (i.confirm !== `deploy ${i.environment} ${i.sourceSha.slice(0, 12)}`) p.push(`confirm must be exactly 'deploy ${i.environment} ${i.sourceSha.slice(0, 12)}'`);
  }
  if (!ID_RE.test(i.publishRunId ?? "")) p.push("publish_run_id must be the numeric id of the successful publishing run");
  if (!HASH_RE.test(i.manifestSha256 ?? "")) p.push("manifest_sha256 must be the 64-character lowercase SHA-256 recorded by the publishing run");
  if (production) {
    if (!ID_RE.test(i.stagingRunId ?? "")) p.push("production requires staging_run_id: the successful staging deployment run for the same commit");
    if (i.allowMigrations && !RECOVERY_RE.test(i.recoveryPointId ?? "")) p.push("allow_migrations on production requires recovery_point_id (for example 20261201T021500Z-daily)");
  }
  if (i.recoveryPointId && !RECOVERY_RE.test(i.recoveryPointId)) p.push("recovery_point_id must look like 20261201T021500Z-daily");
  return p;
}

/** Cross-check the downloaded manifest against the dispatch inputs and the target environment. */
export function verifyReleaseInputs({ manifest, environment, sourceSha, publishRunId }) {
  const p = verifyManifest(manifest);
  if (p.length) return p;
  if (manifest.source.sha !== sourceSha) p.push(`manifest is for ${manifest.source.sha.slice(0, 12)}, not ${sourceSha.slice(0, 12)}`);
  if (manifest.build.environment !== environment) p.push(`manifest was published for '${manifest.build.environment}', not '${environment}'`);
  if (String(manifest.workflow.runId) !== String(publishRunId)) p.push(`manifest belongs to publishing run ${manifest.workflow.runId}, not ${publishRunId}`);
  return p;
}

export function sharedDigests(manifest) {
  const shared = IMAGES.filter((i) => !i.envSpecific).map((i) => i.target);
  return Object.fromEntries(manifest.images.filter((i) => shared.includes(i.target)).map((i) => [i.target, i.digest]));
}

export function buildEvidence({ environment, action, status, manifest, manifestSha256, releaseId, runId, finishedAt }) {
  return {
    schemaVersion: 1, kind: "porisrom-deploy-evidence", environment, action, status, sourceSha: manifest.source.sha,
    manifestSha256, publishRunId: String(manifest.workflow.runId), releaseId, deployRunId: String(runId), finishedAt,
    sharedDigests: sharedDigests(manifest),
  };
}

/**
 * Production gate: the same commit must have been deployed to staging by a successful deploy.yml run whose evidence
 * says "succeeded". Shared images (everything not baked with an environment) that were rebuilt for production are
 * reported so a human has to accept that the tested bytes differ from the production bytes.
 */
export async function checkStagingEvidence({ fetchJson, repository, stagingRunId, evidence, manifest }) {
  const p = [];
  if (!evidence || evidence.kind !== "porisrom-deploy-evidence" || evidence.schemaVersion !== 1) return { ok: false, problems: ["staging evidence is missing or malformed"], rebuiltShared: [] };
  if (evidence.environment !== "staging") p.push(`evidence is for '${evidence.environment}', expected staging`);
  if (evidence.action !== "deploy" || evidence.status !== "succeeded") p.push(`staging evidence says ${evidence.action}/${evidence.status}, expected deploy/succeeded`);
  if (evidence.sourceSha !== manifest.source.sha) p.push(`staging verified ${String(evidence.sourceSha).slice(0, 12)}, production manifest is ${manifest.source.sha.slice(0, 12)}`);
  if (String(evidence.deployRunId) !== String(stagingRunId)) p.push(`evidence belongs to run ${evidence.deployRunId}, not ${stagingRunId}`);
  const run = await fetchJson(`/repos/${repository}/actions/runs/${stagingRunId}`);
  if (run.path !== DEPLOY_WORKFLOW_PATH) p.push(`run ${stagingRunId} is not the deploy workflow (${run.path})`);
  if (run.event !== "workflow_dispatch") p.push(`run ${stagingRunId} was triggered by '${run.event}'`);
  if (run.status !== "completed" || run.conclusion !== "success") p.push(`run ${stagingRunId} is ${run.status}/${run.conclusion}, expected completed/success`);
  if (run.head_sha !== manifest.source.sha) p.push(`staging run ${stagingRunId} ran ${String(run.head_sha).slice(0, 12)}, expected ${manifest.source.sha.slice(0, 12)}`);
  if (run.head_repository?.full_name !== repository) p.push(`staging run ${stagingRunId} did not run in ${repository}`);
  const { jobs = [] } = await fetchJson(`/repos/${repository}/actions/runs/${stagingRunId}/jobs?per_page=100`);
  const byName = new Map(jobs.map((j) => [j.name, j.conclusion]));
  const bad = REQUIRED_DEPLOY_JOBS.filter((n) => byName.get(n) !== "success");
  if (bad.length) p.push(`staging jobs not successful: ${bad.join(", ")}`);
  const mine = sharedDigests(manifest);
  const rebuiltShared = Object.keys(mine).filter((t) => evidence.sharedDigests?.[t] !== mine[t]);
  return { ok: p.length === 0, problems: p, rebuiltShared, url: run.html_url };
}

/**
 * The single request line sent on stdin to the root-owned server entrypoint. Every field has a strict shape; the
 * server validates the same grammar again and never evaluates any of it as shell text.
 */
export function buildRequestHeader({ verb, sourceSha, manifestSha256, bundleSha256, publishRunId, migrations, recoveryPointId, acceptRebuilt, stagingRunId }) {
  if (["identify", "status", "smoke", "rollback", "staging-start", "staging-stop"].includes(verb)) return `v1 ${verb}`;
  if (verb !== "deploy") throw new Error(`unknown verb '${verb}'`);
  const checks = [[SHA_RE, sourceSha, "sourceSha"], [HASH_RE, manifestSha256, "manifestSha256"], [HASH_RE, bundleSha256, "bundleSha256"], [ID_RE, publishRunId, "publishRunId"]];
  for (const [re, value, name] of checks) if (!re.test(value ?? "")) throw new Error(`invalid ${name}`);
  if (recoveryPointId && !RECOVERY_RE.test(recoveryPointId)) throw new Error("invalid recoveryPointId");
  if (stagingRunId && !ID_RE.test(stagingRunId)) throw new Error("invalid stagingRunId");
  return `v1 deploy sha=${sourceSha} manifest=${manifestSha256} bundle=${bundleSha256} run=${publishRunId} migrations=${migrations ? 1 : 0} recovery=${recoveryPointId || "-"} accept=${acceptRebuilt ? 1 : 0} staging=${stagingRunId || "-"}`;
}

export { checkPublishRun };
