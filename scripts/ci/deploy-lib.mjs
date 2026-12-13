// Pure helpers for .github/workflows/deploy.yml, staging-signoff.yml and the promotion gate of publish-images.yml.
// No network, no filesystem, no process state: everything is unit-tested in deploy.test.mjs and driven by
// deploy-cli.mjs. Reuses the publishing helpers so one definition of "a valid seven-image manifest" and "a
// successful publishing run" exists.
import { IMAGES, checkPublishRun, verifyManifest } from "./publish-lib.mjs";

export const DEPLOY_ENVIRONMENTS = ["staging", "production"];
export const DEPLOY_ACTIONS = ["deploy", "rollback", "staging-start", "staging-stop"];
export const REQUIRED_DEPLOY_JOBS = ["Release gate", "Deploy"];
export const DEPLOY_WORKFLOW_PATH = ".github/workflows/deploy.yml";
export const SIGNOFF_WORKFLOW_PATH = ".github/workflows/staging-signoff.yml";
export const SIGNOFF_JOB = "Staging sign-off";
/** Targets that are identical across environments and therefore PROMOTED (same digest) from staging to production. */
export const SHARED_TARGETS = IMAGES.filter((i) => !i.envSpecific).map((i) => i.target);
export const ENV_SPECIFIC_TARGETS = IMAGES.filter((i) => i.envSpecific).map((i) => i.target);
/** Manual checks a human must attest on staging before production becomes eligible. */
export const SIGNOFF_CHECKS = ["googleOauth", "adminAuthentication", "realtimeAndUpload"];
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
    if (!ID_RE.test(i.signoffRunId ?? "")) p.push("production requires signoff_run_id: the operator sign-off run for that staging deployment");
    if (i.allowMigrations && !RECOVERY_RE.test(i.recoveryPointId ?? "")) p.push("allow_migrations on production requires recovery_point_id (for example 20261201T021500Z-daily)");
  }
  if (i.recoveryPointId && !RECOVERY_RE.test(i.recoveryPointId)) p.push("recovery_point_id must look like 20261201T021500Z-daily");
  return p;
}

/**
 * Inputs of a PRODUCTION publish. Production images are promotions, not rebuilds: the five shared images must be
 * the digests that a successful staging deployment verified, and a human must have signed off that deployment.
 * A staging publish must not carry promotion inputs.
 */
export function validatePromotionInputs({ environment, stagingDeployRunId, signoffRunId }) {
  const p = [];
  if (environment === "production") {
    if (!ID_RE.test(stagingDeployRunId ?? "")) p.push("a production publish requires staging_deploy_run_id (the successful staging Deploy run that tested the shared images)");
    if (!ID_RE.test(signoffRunId ?? "")) p.push("a production publish requires staging_signoff_run_id (the operator sign-off run)");
  } else if (stagingDeployRunId || signoffRunId) p.push("promotion inputs are only valid for a production publish");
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
  return Object.fromEntries(manifest.images.filter((i) => SHARED_TARGETS.includes(i.target)).map((i) => [i.target, i.digest]));
}

export function buildEvidence({ environment, action, status, manifest, manifestSha256, releaseId, runId, finishedAt }) {
  return {
    schemaVersion: 1, kind: "porisrom-deploy-evidence", environment, action, status, sourceSha: manifest.source.sha,
    manifestSha256, publishRunId: String(manifest.workflow.runId), releaseId, deployRunId: String(runId), finishedAt,
    sharedDigests: sharedDigests(manifest),
    build: { backendUrl: manifest.build.backendUrl, publicBackendUrl: manifest.build.publicBackendUrl },
  };
}

async function checkRun({ fetchJson, repository, runId, path, sha, jobNames, label }) {
  const p = [];
  const run = await fetchJson(`/repos/${repository}/actions/runs/${runId}`);
  if (run.path !== path) p.push(`${label} run ${runId} is not ${path} (${run.path})`);
  if (run.event !== "workflow_dispatch") p.push(`${label} run ${runId} was triggered by '${run.event}'`);
  if (run.status !== "completed" || run.conclusion !== "success") p.push(`${label} run ${runId} is ${run.status}/${run.conclusion}, expected completed/success`);
  if (run.head_sha !== sha) p.push(`${label} run ${runId} ran ${String(run.head_sha).slice(0, 12)}, expected ${sha.slice(0, 12)}`);
  if (run.head_repository?.full_name !== repository) p.push(`${label} run ${runId} did not run in ${repository}`);
  const { jobs = [] } = await fetchJson(`/repos/${repository}/actions/runs/${runId}/jobs?per_page=100`);
  const byName = new Map(jobs.map((j) => [j.name, j.conclusion]));
  const bad = jobNames.filter((n) => byName.get(n) !== "success");
  if (bad.length) p.push(`${label} jobs not successful: ${bad.join(", ")}`);
  return { problems: p, url: run.html_url };
}

/**
 * A successful staging deploy run for `sourceSha` whose evidence says deploy/succeeded. Returns the digests it
 * verified. Used by the production publish (to choose the digests to promote) and by the production deploy (to prove
 * the manifest it is about to apply carries exactly those digests).
 */
export async function checkStagingEvidence({ fetchJson, repository, stagingRunId, evidence, sourceSha }) {
  if (!evidence || evidence.kind !== "porisrom-deploy-evidence" || evidence.schemaVersion !== 1) return { ok: false, problems: ["staging evidence is missing or malformed"], sharedDigests: {} };
  const p = [];
  if (evidence.environment !== "staging") p.push(`evidence is for '${evidence.environment}', expected staging`);
  if (evidence.action !== "deploy" || evidence.status !== "succeeded") p.push(`staging evidence says ${evidence.action}/${evidence.status}, expected deploy/succeeded`);
  if (evidence.sourceSha !== sourceSha) p.push(`staging verified ${String(evidence.sourceSha).slice(0, 12)}, expected ${sourceSha.slice(0, 12)}`);
  if (String(evidence.deployRunId) !== String(stagingRunId)) p.push(`evidence belongs to run ${evidence.deployRunId}, not ${stagingRunId}`);
  for (const t of SHARED_TARGETS) if (!/^sha256:[0-9a-f]{64}$/.test(evidence.sharedDigests?.[t] ?? "")) p.push(`staging evidence has no valid digest for ${t}`);
  const run = await checkRun({ fetchJson, repository, runId: stagingRunId, path: DEPLOY_WORKFLOW_PATH, sha: sourceSha, jobNames: REQUIRED_DEPLOY_JOBS, label: "staging" });
  p.push(...run.problems);
  return { ok: p.length === 0, problems: p, url: run.url, sharedDigests: evidence.sharedDigests ?? {} };
}

/** Operator sign-off of the manual staging checks, bound to one staging deploy run and one commit. */
export async function checkSignoff({ fetchJson, repository, signoffRunId, signoff, sourceSha, stagingRunId }) {
  if (!signoff || signoff.kind !== "porisrom-staging-signoff" || signoff.schemaVersion !== 1) return { ok: false, problems: ["sign-off evidence is missing or malformed"] };
  const p = [];
  if (signoff.sourceSha !== sourceSha) p.push(`sign-off is for ${String(signoff.sourceSha).slice(0, 12)}, expected ${sourceSha.slice(0, 12)}`);
  if (String(signoff.stagingRunId) !== String(stagingRunId)) p.push(`sign-off covers staging run ${signoff.stagingRunId}, not ${stagingRunId}`);
  if (String(signoff.signoffRunId) !== String(signoffRunId)) p.push(`sign-off evidence belongs to run ${signoff.signoffRunId}, not ${signoffRunId}`);
  for (const c of SIGNOFF_CHECKS) if (signoff.checks?.[c] !== true) p.push(`manual check '${c}' is not attested`);
  if (!/^[A-Za-z0-9-]{1,39}$/.test(signoff.signedBy ?? "")) p.push("sign-off has no valid signer");
  const run = await checkRun({ fetchJson, repository, runId: signoffRunId, path: SIGNOFF_WORKFLOW_PATH, sha: sourceSha, jobNames: [SIGNOFF_JOB], label: "sign-off" });
  p.push(...run.problems);
  return { ok: p.length === 0, problems: p, url: run.url, signedBy: signoff.signedBy };
}

/** Production deploy: the manifest must carry EXACTLY the staging-tested shared digests. Any difference is a failure. */
export function compareSharedDigests({ tested, manifest }) {
  const mine = sharedDigests(manifest);
  return SHARED_TARGETS.filter((t) => tested?.[t] !== mine[t]).map((t) => `${t}: manifest ${mine[t]?.slice(0, 19)} differs from the staging-tested ${String(tested?.[t]).slice(0, 19)}`);
}

/**
 * The single request line sent on stdin to the root-owned server entrypoint. Every field has a strict shape; the
 * server validates the same grammar again and never evaluates any of it as shell text.
 */
export function buildRequestHeader({ verb, sourceSha, manifestSha256, bundleSha256, publishRunId, migrations, recoveryPointId, stagingRunId }) {
  if (["identify", "status", "smoke", "rollback", "staging-start", "staging-stop"].includes(verb)) return `v1 ${verb}`;
  if (verb !== "deploy") throw new Error(`unknown verb '${verb}'`);
  const checks = [[SHA_RE, sourceSha, "sourceSha"], [HASH_RE, manifestSha256, "manifestSha256"], [HASH_RE, bundleSha256, "bundleSha256"], [ID_RE, publishRunId, "publishRunId"]];
  for (const [re, value, name] of checks) if (!re.test(value ?? "")) throw new Error(`invalid ${name}`);
  if (recoveryPointId && !RECOVERY_RE.test(recoveryPointId)) throw new Error("invalid recoveryPointId");
  if (stagingRunId && !ID_RE.test(stagingRunId)) throw new Error("invalid stagingRunId");
  return `v1 deploy sha=${sourceSha} manifest=${manifestSha256} bundle=${bundleSha256} run=${publishRunId} migrations=${migrations ? 1 : 0} recovery=${recoveryPointId || "-"} staging=${stagingRunId || "-"}`;
}

export { checkPublishRun };
