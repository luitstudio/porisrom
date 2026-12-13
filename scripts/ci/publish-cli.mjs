// Command-line entry points used by .github/workflows/publish-images.yml. All inputs arrive through
// environment variables (never interpolated into shell text). Outputs go to stdout, files or GITHUB_OUTPUT.
//
//   validate-inputs   validate dispatch inputs and trust context
//   ci-gate           require a fully successful CI run for the exact commit
//   hygiene           fail if a tracked file looks like a secret/key/env file
//   build-args        print the build arguments and tags for one target (TARGET env)
//   manifest          assemble and validate the release manifest from digest files
//   env-file          render the Compose image env file from a verified manifest
//   verify-manifest   validate a release manifest (offline); --sha256 pins its hash, --check-run also proves the
//                     publishing workflow run succeeded (needs GITHUB_TOKEN with actions: read)
import { createHash } from "node:crypto";
import { appendFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { dirname, join } from "node:path";
import { buildArgsFor, buildManifest, checkPublishRun, imageName, renderImageEnv, tagsFor, validateInputs, verifyCiGate, verifyManifest } from "./publish-lib.mjs";

const env = process.env;
const [command, ...rest] = process.argv.slice(2);
const option = (name) => { const i = rest.indexOf(name); return i === -1 ? undefined : rest[i + 1]; };
const fail = (title, problems) => { for (const p of problems) console.error(`::error title=${title}::${p}`); process.exit(1); };
const summary = (text) => { if (env.GITHUB_STEP_SUMMARY) appendFileSync(env.GITHUB_STEP_SUMMARY, text + "\n"); console.log(text); };
const need = (name) => { if (!env[name]) fail("Configuration", [`${name} is not set`]); return env[name]; };

const githubFetch = (token) => async (path) => {
  const response = await fetch(`https://api.github.com${path}`, { headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
  if (!response.ok) throw new Error(`GitHub API ${response.status} for ${path.split("?")[0]}`);
  return response.json();
};

if (command === "validate-inputs") {
  const problems = validateInputs({
    eventName: env.GITHUB_EVENT_NAME, ref: env.GITHUB_REF, githubSha: env.GITHUB_SHA, isFork: env.REPO_IS_FORK === "true",
    sourceSha: env.INPUT_SOURCE_SHA, confirm: env.INPUT_CONFIRM, environment: env.INPUT_ENVIRONMENT, semver: env.INPUT_SEMVER,
    backendUrl: env.INPUT_BACKEND_URL, publicBackendUrl: env.INPUT_PUBLIC_BACKEND_URL,
  });
  if (problems.length) fail("Publish input validation", problems);
  summary(["### Publish inputs validated", "", `- Source commit: \`${env.INPUT_SOURCE_SHA}\``, `- Branch: \`${env.GITHUB_REF_NAME}\``,
    `- Environment: \`${env.INPUT_ENVIRONMENT}\``, `- BACKEND_URL (baked at build): \`${env.INPUT_BACKEND_URL}\``,
    `- NEXT_PUBLIC_BACKEND_URL (baked into browser bundle): \`${env.INPUT_PUBLIC_BACKEND_URL}\``, `- Semantic version tag: ${env.INPUT_SEMVER ? `\`${env.INPUT_SEMVER}\`` : "none"}`, `- \`latest\` tag: never published`].join("\n"));
} else if (command === "ci-gate") {
  const fetchJson = githubFetch(need("GITHUB_TOKEN"));
  const result = await verifyCiGate({ fetchJson, repository: need("GITHUB_REPOSITORY"), sha: need("INPUT_SOURCE_SHA") });
  if (!result.ok) fail("CI gate", result.problems);
  summary(`### CI gate passed\n\nEvery required job succeeded for \`${env.INPUT_SOURCE_SHA}\` in [run ${result.runId}](${result.url}).`);
} else if (command === "hygiene") {
  const tracked = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).split("\0").filter(Boolean);
  const sensitive = tracked.filter((file) => /\.(pem|key|p12|pfx|crt)$/i.test(file) || (/(^|\/)\.env(\.|$)/.test(file) && !/\.env\.example$/.test(file)));
  if (sensitive.length) fail("Repository hygiene", sensitive.map((f) => `tracked file looks like a secret or environment file: ${f}`));
  summary(`### Repository hygiene passed\n\n${tracked.length} tracked files checked; no key, certificate or environment file other than \`.env.example\` placeholders.`);
} else if (command === "build-args") {
  const target = need("TARGET");
  const args = buildArgsFor(target, { backendUrl: env.INPUT_BACKEND_URL, publicBackendUrl: env.INPUT_PUBLIC_BACKEND_URL });
  const tags = tagsFor(target, { sha: need("INPUT_SOURCE_SHA"), environment: need("INPUT_ENVIRONMENT"), semver: env.INPUT_SEMVER || "" });
  const lines = Object.entries(args).map(([k, v]) => `${k}=${v}`).join("\n");
  if (env.GITHUB_OUTPUT) appendFileSync(env.GITHUB_OUTPUT, `build_args<<__ARGS__\n${lines}\n__ARGS__\ntags=${tags.join(",")}\nname=${imageName(need("GITHUB_REPOSITORY_OWNER"), target)}\n`);
  console.log(JSON.stringify({ target, buildArgs: Object.keys(args), tags }));
} else if (command === "manifest") {
  const dir = option("--digests-dir"), out = option("--out");
  const digests = {};
  for (const file of readdirSync(dir).filter((f) => /^digest-.*\.json$/.test(f))) {
    const entry = JSON.parse(readFileSync(join(dir, file), "utf8"));
    if (digests[entry.target]) fail("Release manifest", [`duplicate digest file for ${entry.target}`]);
    digests[entry.target] = entry.digest;
  }
  let manifest;
  try {
    manifest = buildManifest({
      owner: need("GITHUB_REPOSITORY_OWNER"), repository: need("GITHUB_REPOSITORY"), sha: need("INPUT_SOURCE_SHA"), ref: need("GITHUB_REF"),
      environment: need("INPUT_ENVIRONMENT"), semver: env.INPUT_SEMVER || "", backendUrl: need("INPUT_BACKEND_URL"), publicBackendUrl: need("INPUT_PUBLIC_BACKEND_URL"),
      runId: need("GITHUB_RUN_ID"), runAttempt: need("GITHUB_RUN_ATTEMPT"), runUrl: `${need("GITHUB_SERVER_URL")}/${need("GITHUB_REPOSITORY")}/actions/runs/${need("GITHUB_RUN_ID")}`,
      generatedAt: new Date().toISOString(), digests,
    });
  } catch (error) { fail("Release manifest", [error.message]); }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, JSON.stringify(manifest, null, 2) + "\n");
  console.log(`manifest written: ${manifest.images.length} images, status ${manifest.status}`);
} else if (command === "env-file") {
  const manifest = JSON.parse(readFileSync(option("--manifest"), "utf8"));
  writeFileSync(option("--out"), renderImageEnv(manifest));
} else if (command === "verify-manifest") {
  const file = option("--manifest");
  const bytes = readFileSync(file);
  const expectedHash = option("--sha256");
  const actualHash = createHash("sha256").update(bytes).digest("hex");
  const problems = [];
  if (expectedHash && expectedHash.toLowerCase() !== actualHash) problems.push(`manifest SHA-256 is ${actualHash}, expected ${expectedHash.toLowerCase()}`);
  let manifest;
  try { manifest = JSON.parse(bytes.toString("utf8")); } catch { fail("Manifest verification", ["manifest is not valid JSON"]); }
  problems.push(...verifyManifest(manifest));
  if (problems.length === 0 && rest.includes("--check-run")) {
    const result = await checkPublishRun({ fetchJson: githubFetch(need("GITHUB_TOKEN")), manifest });
    problems.push(...result.problems);
  }
  if (problems.length) fail("Manifest verification", problems);
  console.log(`manifest OK: 7 images, source ${manifest.source.sha}, environment ${manifest.build.environment}, sha256 ${actualHash}${rest.includes("--check-run") ? ", publishing run verified" : " (offline checks only)"}`);
} else {
  console.error("Usage: publish-cli.mjs validate-inputs | ci-gate | hygiene | build-args | manifest | env-file | verify-manifest");
  process.exit(2);
}
