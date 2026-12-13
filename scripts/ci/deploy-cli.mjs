// Command-line entry points for .github/workflows/deploy.yml. Inputs arrive through environment variables only,
// never through shell interpolation. Outputs go to stdout, files or GITHUB_OUTPUT.
//
//   validate-inputs   dispatch inputs and trust context (no secrets, no network)
//   verify-release    manifest SHA-256 pin, seven-image validity, input cross-checks, successful publishing run
//   check-staging     production only: successful staging deployment evidence for the same commit
//   bundle            assemble the files sent to the server into a directory (fixed allowlist)
//   header            print the single request line sent to the server entrypoint
//   evidence          write the deployment evidence artifact
import { createHash } from "node:crypto";
import { appendFileSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUNDLE_FILES, buildEvidence, buildRequestHeader, checkStagingEvidence, validateDeployInputs, verifyReleaseInputs } from "./deploy-lib.mjs";
import { checkPublishRun, renderImageEnv } from "./publish-lib.mjs";

const env = process.env;
const [command, ...rest] = process.argv.slice(2);
const option = (name) => { const i = rest.indexOf(name); return i === -1 ? undefined : rest[i + 1]; };
const fail = (title, problems) => { for (const p of problems) console.error(`::error title=${title}::${p}`); process.exit(1); };
const out = (key, value) => { if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `${key}=${value}\n`); };
const summary = (text) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n"); console.log(text); };
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const flag = (name) => String(env[name] ?? "").toLowerCase() === "true";

const githubFetch = (token) => async (path) => {
  const response = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path.split("?")[0]}`);
  return response.json();
};
const readManifest = (file) => { const bytes = readFileSync(file); return { bytes, manifest: JSON.parse(bytes.toString("utf8")) }; };

if (command === "validate-inputs") {
  const problems = validateDeployInputs({
    eventName: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, githubSha: env.GITHUB_SHA, isFork: env.REPO_IS_FORK === "true",
    action: env.INPUT_ACTION, environment: env.INPUT_ENVIRONMENT, sourceSha: env.INPUT_SOURCE_SHA, publishRunId: env.INPUT_PUBLISH_RUN_ID,
    manifestSha256: env.INPUT_MANIFEST_SHA256, stagingRunId: env.INPUT_STAGING_RUN_ID, recoveryPointId: env.INPUT_RECOVERY_POINT_ID,
    confirm: env.INPUT_CONFIRM, allowMigrations: flag("INPUT_ALLOW_MIGRATIONS"),
  });
  if (problems.length) fail("Deploy input validation", problems);
  summary(["### Deployment inputs validated", "", `- Action: \`${env.INPUT_ACTION}\``, `- Environment: \`${env.INPUT_ENVIRONMENT}\``, `- Commit: \`${env.INPUT_SOURCE_SHA || "(rollback: recorded previous release)"}\``,
    `- Migrations allowed: ${flag("INPUT_ALLOW_MIGRATIONS") ? "yes" : "no"}`].join("\n"));
} else if (command === "verify-release") {
  const { bytes, manifest } = readManifest(option("--manifest"));
  const problems = [];
  if (sha256(bytes) !== env.INPUT_MANIFEST_SHA256) problems.push(`manifest SHA-256 is ${sha256(bytes)}, not the pinned ${env.INPUT_MANIFEST_SHA256}`);
  problems.push(...verifyReleaseInputs({ manifest, environment: env.INPUT_ENVIRONMENT, sourceSha: env.INPUT_SOURCE_SHA, publishRunId: env.INPUT_PUBLISH_RUN_ID }));
  if (problems.length === 0) {
    const result = await checkPublishRun({ fetchJson: githubFetch(env.GITHUB_TOKEN ?? fail("Configuration", ["GITHUB_TOKEN is not set"])), manifest });
    problems.push(...result.problems);
  }
  if (problems.length) fail("Release verification", problems);
  summary(`Release verified: 7 images, commit \`${manifest.source.sha}\`, environment \`${manifest.build.environment}\`, manifest \`${sha256(bytes)}\`, publishing run ${manifest.workflow.runId} succeeded.`);
} else if (command === "check-staging") {
  const { manifest } = readManifest(option("--manifest"));
  const evidence = JSON.parse(readFileSync(option("--evidence"), "utf8"));
  const result = await checkStagingEvidence({ fetchJson: githubFetch(env.GITHUB_TOKEN ?? fail("Configuration", ["GITHUB_TOKEN is not set"])), repository: manifest.source.repository, stagingRunId: env.INPUT_STAGING_RUN_ID, evidence, manifest });
  if (!result.ok) fail("Staging verification", result.problems);
  if (result.rebuiltShared.length) {
    const message = `images not bit-identical to the staging-tested ones (rebuilt by the production publish): ${result.rebuiltShared.join(", ")}`;
    if (!flag("INPUT_ACCEPT_REBUILT_SHARED_IMAGES")) fail("Staging verification", [`${message}. Same commit, different bytes: re-dispatch with accept_rebuilt_shared_images only after reviewing this.`]);
    console.log(`::warning title=Rebuilt shared images accepted::${message}`);
  }
  out("rebuilt", result.rebuiltShared.length ? "true" : "false");
  summary(`Staging evidence accepted: ${result.url}`);
} else if (command === "bundle") {
  const { manifest } = readManifest(option("--manifest"));
  const dir = option("--out"); mkdirSync(dir, { recursive: true });
  copyFileSync(option("--manifest"), join(dir, "release-manifest.json"));
  writeFileSync(join(dir, "release.images.env"), renderImageEnv(manifest));
  writeFileSync(join(dir, "release.meta"), [`source_sha=${manifest.source.sha}`, `environment=${manifest.build.environment}`, `publish_run=${manifest.workflow.runId}`, `deploy_run=${env.GITHUB_RUN_ID ?? ""}`, ""].join("\n"));
  for (const name of ["compose.production.yml", "compose.production.images.yml", "compose.vps-staging.yml", "migration-role-shell-bootstrap.sql"]) copyFileSync(join("deploy", name), join(dir, name));
  console.log(BUNDLE_FILES.join(" "));
} else if (command === "header") {
  try {
    const verb = env.INPUT_ACTION;
    console.log(buildRequestHeader({ verb, sourceSha: verb === "deploy" ? env.INPUT_SOURCE_SHA : undefined, manifestSha256: env.INPUT_MANIFEST_SHA256, bundleSha256: env.BUNDLE_SHA256,
      publishRunId: env.INPUT_PUBLISH_RUN_ID, migrations: flag("INPUT_ALLOW_MIGRATIONS"), recoveryPointId: env.INPUT_RECOVERY_POINT_ID, acceptRebuilt: flag("INPUT_ACCEPT_REBUILT_SHARED_IMAGES"), stagingRunId: env.INPUT_STAGING_RUN_ID }));
  } catch (error) { fail("Request header", [error.message]); }
} else if (command === "evidence") {
  const { manifest } = readManifest(option("--manifest"));
  const evidence = buildEvidence({ environment: env.INPUT_ENVIRONMENT, action: env.INPUT_ACTION, status: option("--status"), manifest, manifestSha256: env.INPUT_MANIFEST_SHA256, releaseId: option("--release-id") ?? "", runId: env.GITHUB_RUN_ID, finishedAt: new Date().toISOString() });
  writeFileSync(option("--out"), JSON.stringify(evidence, null, 2) + "\n");
} else {
  console.error("Usage: deploy-cli.mjs validate-inputs | verify-release | check-staging | bundle | header | evidence");
  process.exit(2);
}
