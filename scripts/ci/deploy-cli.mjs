// Command-line entry points for deploy.yml, staging-signoff.yml and the promotion gate of publish-images.yml.
// Inputs arrive through environment variables only, never through shell interpolation. Outputs go to stdout,
// files or GITHUB_OUTPUT.
//
//   validate-inputs      deploy dispatch inputs and trust context (no secrets, no network)
//   verify-release       manifest SHA-256 pin, seven-image validity, input cross-checks, successful publishing run
//   check-staging        production deploy: staging evidence + operator sign-off + EXACT shared-digest equality
//   validate-promotion   production publish: promotion inputs present (staging publish: absent)
//   verify-promotion     production publish: verify staging evidence + sign-off, write promotion.json
//   promoted-digest      production publish: is this matrix target promoted, and with which digest
//   signoff              staging-signoff.yml: verify the staging deploy run and write the sign-off evidence
//   bundle               assemble the files sent to the server into a directory (fixed allowlist)
//   header               print the single request line sent to the server entrypoint
//   evidence             write the deployment evidence artifact
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUNDLE_FILES, SHARED_TARGETS, SIGNOFF_CHECKS, buildEvidence, buildRequestHeader, checkSignoff, checkStagingEvidence, compareSharedDigests, validateDeployInputs, validatePromotionInputs, verifyReleaseInputs } from "./deploy-lib.mjs";
import { checkPublishRun, renderImageEnv } from "./publish-lib.mjs";

const env = process.env;
const [command, ...rest] = process.argv.slice(2);
const option = (name) => { const i = rest.indexOf(name); return i === -1 ? undefined : rest[i + 1]; };
const fail = (title, problems) => { for (const p of problems) console.error(`::error title=${title}::${p}`); process.exit(1); };
const out = (key, value) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`); };
const summary = (text) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n"); console.log(text); };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const flag = (name) => String(env[name] ?? "").toLowerCase() === "true";
const token = () => env.GITHUB_TOKEN ?? fail("Configuration", ["GITHUB_TOKEN is not set"]);

const githubFetch = (t) => async (path) => {
  const response = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${t}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path.split("?")[0]}`);
  return response.json();
};
const readJson = (file) => JSON.parse(readFileSync(file, "utf8"));
const readManifest = (file) => { const bytes = readFileSync(file); return { bytes, manifest: JSON.parse(bytes.toString("utf8")) }; };
const repository = () => env.GITHUB_REPOSITORY ?? fail("Configuration", ["GITHUB_REPOSITORY is not set"]);

if (command === "validate-inputs") {
  const problems = validateDeployInputs({
    eventName: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, githubSha: env.GITHUB_SHA, isFork: env.REPO_IS_FORK === "true",
    action: env.INPUT_ACTION, environment: env.INPUT_ENVIRONMENT, sourceSha: env.INPUT_SOURCE_SHA, publishRunId: env.INPUT_PUBLISH_RUN_ID,
    manifestSha256: env.INPUT_MANIFEST_SHA256, stagingRunId: env.INPUT_STAGING_RUN_ID, signoffRunId: env.INPUT_SIGNOFF_RUN_ID, recoveryPointId: env.INPUT_RECOVERY_POINT_ID,
    confirm: env.INPUT_CONFIRM, allowMigrations: flag("INPUT_ALLOW_MIGRATIONS"),
  });
  if (problems.length) fail("Deploy input validation", problems);
  summary(["### Deployment inputs validated", "", `- Action: \`${env.INPUT_ACTION}\``, `- Environment: \`${env.INPUT_ENVIRONMENT}\``, `- Commit: \`${env.INPUT_SOURCE_SHA || "(not applicable)"}\``,
    `- Migrations allowed: ${flag("INPUT_ALLOW_MIGRATIONS") ? "yes" : "no"}`].join("\n"));
} else if (command === "verify-release") {
  const { bytes, manifest } = readManifest(option("--manifest"));
  const problems = [];
  if (sha256(bytes) !== env.INPUT_MANIFEST_SHA256) problems.push(`manifest SHA-256 is ${sha256(bytes)}, not the pinned ${env.INPUT_MANIFEST_SHA256}`);
  problems.push(...verifyReleaseInputs({ manifest, environment: env.INPUT_ENVIRONMENT, sourceSha: env.INPUT_SOURCE_SHA, publishRunId: env.INPUT_PUBLISH_RUN_ID }));
  if (problems.length === 0) problems.push(...(await checkPublishRun({ fetchJson: githubFetch(token()), manifest })).problems);
  if (problems.length) fail("Release verification", problems);
  summary(`Release verified: 7 images, commit \`${manifest.source.sha}\`, environment \`${manifest.build.environment}\`, manifest \`${sha256(bytes)}\`, publishing run ${manifest.workflow.runId} succeeded.`);
} else if (command === "check-staging") {
  const { manifest } = readManifest(option("--manifest"));
  const fetchJson = githubFetch(token());
  const evidence = await checkStagingEvidence({ fetchJson, repository: manifest.source.repository, stagingRunId: env.INPUT_STAGING_RUN_ID, evidence: readJson(option("--evidence")), sourceSha: manifest.source.sha });
  const signoff = await checkSignoff({ fetchJson, repository: manifest.source.repository, signoffRunId: env.INPUT_SIGNOFF_RUN_ID, signoff: readJson(option("--signoff")), sourceSha: manifest.source.sha, stagingRunId: env.INPUT_STAGING_RUN_ID });
  const problems = [...evidence.problems, ...(signoff.problems ?? [])];
  if (evidence.ok) problems.push(...compareSharedDigests({ tested: evidence.sharedDigests, manifest }).map((m) => `promotion violated: ${m}`));
  if (problems.length) fail("Staging verification", problems);
  summary(`Staging verified (${evidence.url}) and signed off by \`${signoff.signedBy}\` (${signoff.url}). The five shared images are exactly the staging-tested digests.`);
} else if (command === "validate-promotion") {
  const problems = validatePromotionInputs({ environment: env.INPUT_ENVIRONMENT, stagingDeployRunId: env.INPUT_STAGING_DEPLOY_RUN_ID, signoffRunId: env.INPUT_STAGING_SIGNOFF_RUN_ID });
  if (problems.length) fail("Promotion inputs", problems);
} else if (command === "verify-promotion") {
  const fetchJson = githubFetch(token());
  const sourceSha = env.INPUT_SOURCE_SHA;
  const evidence = await checkStagingEvidence({ fetchJson, repository: repository(), stagingRunId: env.INPUT_STAGING_DEPLOY_RUN_ID, evidence: readJson(option("--evidence")), sourceSha });
  const signoff = await checkSignoff({ fetchJson, repository: repository(), signoffRunId: env.INPUT_STAGING_SIGNOFF_RUN_ID, signoff: readJson(option("--signoff")), sourceSha, stagingRunId: env.INPUT_STAGING_DEPLOY_RUN_ID });
  const problems = [...evidence.problems, ...(signoff.problems ?? [])];
  if (problems.length) fail("Promotion verification", problems);
  writeFileSync(option("--out"), JSON.stringify({ schemaVersion: 1, sourceSha, stagingRunId: env.INPUT_STAGING_DEPLOY_RUN_ID, signoffRunId: env.INPUT_STAGING_SIGNOFF_RUN_ID, signedBy: signoff.signedBy, sharedDigests: evidence.sharedDigests }, null, 2) + "\n");
  summary(["### Promotion verified", "", `Production reuses the staging-tested digests of: ${SHARED_TARGETS.join(", ")}.`, `- Staging deploy: ${evidence.url}`, `- Sign-off: ${signoff.url} by \`${signoff.signedBy}\``,
    ...SHARED_TARGETS.map((t) => `- \`${t}\`: \`${evidence.sharedDigests[t]}\``)].join("\n"));
} else if (command === "promoted-digest") {
  const target = env.TARGET;
  const promoted = env.INPUT_ENVIRONMENT === "production" && SHARED_TARGETS.includes(target);
  if (promoted) {
    const digest = readJson(option("--promotion")).sharedDigests?.[target];
    if (!/^sha256:[0-9a-f]{64}$/.test(digest ?? "")) fail("Promotion", [`no valid staging-tested digest for ${target}`]);
    out("promoted", "true"); out("digest", digest);
  } else out("promoted", "false");
} else if (command === "signoff") {
  const checks = Object.fromEntries(SIGNOFF_CHECKS.map((c) => [c, flag(`INPUT_${c.replace(/[A-Z]/g, (m) => `_${m}`).toUpperCase()}`)]));
  const problems = SIGNOFF_CHECKS.filter((c) => !checks[c]).map((c) => `manual check '${c}' must be performed and ticked`);
  if (env.INPUT_SOURCE_SHA !== env.GITHUB_SHA) problems.push("source_sha must equal the dispatched commit");
  if (!/^[0-9]{1,20}$/.test(env.INPUT_STAGING_RUN_ID ?? "")) problems.push("staging_run_id must be numeric");
  if (problems.length) fail("Sign-off", problems);
  const evidence = await checkStagingEvidence({ fetchJson: githubFetch(token()), repository: repository(), stagingRunId: env.INPUT_STAGING_RUN_ID, evidence: readJson(option("--evidence")), sourceSha: env.INPUT_SOURCE_SHA });
  if (!evidence.ok) fail("Sign-off", evidence.problems);
  writeFileSync(option("--out"), JSON.stringify({ schemaVersion: 1, kind: "porisrom-staging-signoff", sourceSha: env.INPUT_SOURCE_SHA, stagingRunId: env.INPUT_STAGING_RUN_ID, signoffRunId: env.GITHUB_RUN_ID, signedBy: env.GITHUB_ACTOR, checks, notes: (env.INPUT_NOTES ?? "").slice(0, 500), signedAt: new Date().toISOString() }, null, 2) + "\n");
  summary(`Sign-off recorded by \`${env.GITHUB_ACTOR}\` for staging run ${env.INPUT_STAGING_RUN_ID} (${evidence.url}).`);
} else if (command === "bundle") {
  const { manifest } = readManifest(option("--manifest"));
  const dir = option("--out"); mkdirSync(dir, { recursive: true });
  copyFileSync(option("--manifest"), join(dir, "release-manifest.json"));
  writeFileSync(join(dir, "release.images.env"), renderImageEnv(manifest));
  writeFileSync(join(dir, "release.meta"), [`source_sha=${manifest.source.sha}`, `environment=${manifest.build.environment}`, `publish_run=${manifest.workflow.runId}`, `deploy_run=${env.GITHUB_RUN_ID ?? ""}`,
    `backend_url=${manifest.build.backendUrl}`, `public_backend_url=${manifest.build.publicBackendUrl}`, ""].join("\n"));
  for (const name of ["compose.production.yml", "compose.production.images.yml", "compose.vps-staging.yml", "migration-role-shell-bootstrap.sql"]) copyFileSync(join("deploy", name), join(dir, name));
  console.log(BUNDLE_FILES.join(" "));
} else if (command === "header") {
  try {
    console.log(buildRequestHeader({ verb: env.INPUT_ACTION, sourceSha: env.INPUT_ACTION === "deploy" ? env.INPUT_SOURCE_SHA : undefined, manifestSha256: env.INPUT_MANIFEST_SHA256, bundleSha256: env.BUNDLE_SHA256,
      publishRunId: env.INPUT_PUBLISH_RUN_ID, migrations: flag("INPUT_ALLOW_MIGRATIONS"), recoveryPointId: env.INPUT_RECOVERY_POINT_ID, stagingRunId: env.INPUT_STAGING_RUN_ID }));
  } catch (error) { fail("Request header", [error.message]); }
} else if (command === "evidence") {
  const { manifest } = readManifest(option("--manifest"));
  const evidence = buildEvidence({ environment: env.INPUT_ENVIRONMENT, action: env.INPUT_ACTION, status: option("--status"), manifest, manifestSha256: env.INPUT_MANIFEST_SHA256, releaseId: option("--release-id") ?? "", runId: env.GITHUB_RUN_ID, finishedAt: new Date().toISOString() });
  writeFileSync(option("--out"), JSON.stringify(evidence, null, 2) + "\n");
} else {
  console.error("Usage: deploy-cli.mjs validate-inputs | verify-release | check-staging | validate-promotion | verify-promotion | promoted-digest | signoff | bundle | header | evidence");
  process.exit(2);
}
