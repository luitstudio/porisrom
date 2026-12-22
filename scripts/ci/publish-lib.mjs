// Pure helpers for the GHCR publishing workflow (.github/workflows/publish-images.yml).
// No I/O except through the injected `fetchJson`, so every rule is unit-testable offline.

export const REGISTRY = "ghcr.io";
/** Every deployable image. `envSpecific` images bake environment-specific origins in at build time. */
export const IMAGES = [
  { target: "backend", envSpecific: false },
  { target: "frontend", envSpecific: true },
  { target: "admin", envSpecific: true },
  { target: "migrate", envSpecific: false },
  { target: "admission", envSpecific: false },
  { target: "verifier", envSpecific: false },
  { target: "finalizer", envSpecific: false },
];
export const TARGETS = IMAGES.map((i) => i.target);
export const ENVIRONMENTS = ["staging", "production"];

export const imageName = (owner, target) => `${REGISTRY}/${String(owner).toLowerCase()}/porisrom-${target}`;
export const envVarName = (target) => `PORISROM_${target.toUpperCase()}_IMAGE`;

const SHA_RE = /^[0-9a-f]{40}$/;
const DIGEST_RE = /^sha256:[0-9a-f]{64}$/;
const SEMVER_RE = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(-[0-9A-Za-z][0-9A-Za-z.-]*)?$/;
const PLACEHOLDER_SUFFIXES = [".test", ".example", ".invalid", ".localhost", ".local", ".internal", ".lan"];
const PLACEHOLDER_DOMAINS = ["example.com", "example.org", "example.net"];

/** A build-time origin must be a bare HTTPS origin on a real-looking public host. Returns an error string or null. */
export function originProblem(value, name) {
  let url;
  try { url = new URL(String(value ?? "")); } catch { return `${name} is not a valid URL`; }
  if (url.protocol !== "https:") return `${name} must use https`;
  if (url.username || url.password) return `${name} must not contain credentials`;
  if (url.search || url.hash) return `${name} must not contain a query string or fragment`;
  if (url.pathname !== "/") return `${name} must be a bare origin without a path`;
  const host = url.hostname.toLowerCase();
  if (!host.includes(".") || /^\[.*\]$/.test(host) || /^\d+(\.\d+){3}$/.test(host)) return `${name} must be a DNS host name (no IP literals, no single-label hosts)`;
  if (host === "localhost" || PLACEHOLDER_SUFFIXES.some((s) => host.endsWith(s))) return `${name} uses a placeholder or non-public host (${host})`;
  if (PLACEHOLDER_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`))) return `${name} uses a reserved example domain (${host})`;
  return null;
}

/** Validates the dispatch inputs and trust context. Returns a list of problems (empty = valid). */
export function validateInputs(i) {
  const problems = [];
  if (i.isFork) problems.push("publishing from a fork is not allowed");
  if (i.eventName !== "workflow_dispatch") problems.push(`publishing only runs on manual dispatch, not '${i.eventName}'`);
  if (!String(i.ref ?? "").startsWith("refs/heads/")) problems.push(`publishing requires a branch ref, got '${i.ref}'`);
  if (!SHA_RE.test(i.sourceSha ?? "")) problems.push("source_sha must be a full 40-character lowercase commit SHA");
  else if (i.sourceSha !== i.githubSha) problems.push(`source_sha (${i.sourceSha.slice(0, 12)}) must equal the tip of the dispatched branch (${String(i.githubSha).slice(0, 12)}); dispatch from the branch that contains the commit`);
  if (SHA_RE.test(i.sourceSha ?? "") && i.confirm !== `publish ${i.sourceSha.slice(0, 12)}`) problems.push(`confirm must be exactly 'publish ${i.sourceSha.slice(0, 12)}'`);
  if (!ENVIRONMENTS.includes(i.environment)) problems.push(`environment must be one of: ${ENVIRONMENTS.join(", ")}`);
  if (i.semver) {
    if (!SEMVER_RE.test(i.semver)) problems.push("semver must look like 4.0.1 or 4.1.0-rc.1 (no leading 'v')");
    if (!(i.ref === "refs/heads/main" || String(i.ref).startsWith("refs/heads/release/"))) problems.push("semantic-version image tags may only be published from main or release/** branches");
  }
  for (const [name, value] of [["backend_url", i.backendUrl], ["public_backend_url", i.publicBackendUrl]]) {
    const problem = originProblem(value, name);
    if (problem) problems.push(problem);
  }
  return problems;
}

/** Immutable tags for one image. Never emits `latest`, and env-specific images never share a tag across environments. */
export function tagsFor(target, { sha, environment, semver }) {
  if (!TARGETS.includes(target)) throw new Error(`unknown image target '${target}'`);
  const envSpecific = IMAGES.find((i) => i.target === target).envSpecific;
  const suffix = envSpecific ? `-${environment}` : "";
  const tags = [`sha-${sha}${suffix}`];
  if (semver) tags.push(`${semver}${suffix}`);
  if (tags.some((t) => t === "latest" || t.startsWith("latest"))) throw new Error("latest must never be published");
  return tags;
}

/** Build arguments baked into each image; only environment-specific images take any. Never secrets. */
export function buildArgsFor(target, { backendUrl, publicBackendUrl }) {
  if (target === "frontend") return { BACKEND_URL: backendUrl, NEXT_PUBLIC_BACKEND_URL: publicBackendUrl };
  if (target === "admin") return { BACKEND_URL: backendUrl };
  return {};
}

/**
 * Builds the release manifest. Throws unless EXACTLY the seven images are present with valid digests, so a
 * partial publish can never produce a document that looks like a complete release.
 */
export function buildManifest({ owner, repository, sha, ref, environment, semver, backendUrl, publicBackendUrl, runId, runAttempt, runUrl, generatedAt, digests }) {
  const supplied = Object.keys(digests ?? {}).sort();
  const expected = [...TARGETS].sort();
  if (supplied.join() !== expected.join()) {
    const missing = expected.filter((t) => !supplied.includes(t));
    const extra = supplied.filter((t) => !expected.includes(t));
    throw new Error(`release is incomplete or malformed: missing [${missing.join(", ")}], unexpected [${extra.join(", ")}]`);
  }
  for (const target of TARGETS) {
    if (!DIGEST_RE.test(digests[target] ?? "")) throw new Error(`image '${target}' has an invalid digest`);
  }
  if (!SHA_RE.test(sha ?? "")) throw new Error("manifest requires a full source SHA");
  return {
    schemaVersion: 1,
    status: "complete",
    source: { repository, sha, ref },
    build: { environment, backendUrl, publicBackendUrl },
    semver: semver || null,
    workflow: { runId, runAttempt, url: runUrl },
    generatedAt,
    images: IMAGES.map(({ target }) => {
      const name = imageName(owner, target);
      return { target, name, digest: digests[target], reference: `${name}@${digests[target]}`, tags: tagsFor(target, { sha, environment, semver }) };
    }),
  };
}

/** Renders the Compose env file that feeds deploy/compose.production.images.yml (digest references only). */
export function renderImageEnv(manifest) {
  const problems = verifyManifest(manifest);
  if (problems.length) throw new Error(`refusing to render an env file from an invalid or incomplete manifest: ${problems.join("; ")}`);
  return [
    "# Generated from the release manifest. Digest references are immutable; do not edit by hand.",
    `# source ${manifest.source.sha} | environment ${manifest.build.environment} | generated ${manifest.generatedAt}`,
    `# Baked into the frontend/admin images; the runtime values in production.env must match:`,
    `#   BACKEND_URL=${manifest.build.backendUrl}`,
    `#   NEXT_PUBLIC_BACKEND_URL=${manifest.build.publicBackendUrl}`,
    ...manifest.images.map((image) => `${envVarName(image.target)}=${image.reference}`),
    "",
  ].join("\n");
}

export const REQUIRED_CI_JOBS = [
  "CI plan", "verify", "Storage maintenance integration", "Backup verifier security integration", "Backup capture shell harness",
  "Dependency security (production gate)", "Deployment lifecycle integration", "CI result", ...TARGETS.map((t) => `Image build (${t})`),
];

/**
 * Confirms that the exact commit passed the full CI pipeline: a completed, successful run of verify.yml for this
 * SHA, from this repository (not a fork), in which every required job concluded `success` (a skipped or
 * deferred job, or a missing job, fails the gate).
 */
export async function verifyCiGate({ fetchJson, repository, sha }) {
  const runs = await fetchJson(`/repos/${repository}/actions/workflows/verify.yml/runs?head_sha=${sha}&per_page=30`);
  const candidates = (runs.workflow_runs ?? []).filter((run) =>
    run.head_sha === sha && run.status === "completed" && run.conclusion === "success" &&
    run.head_repository?.full_name === repository && ["push", "pull_request", "workflow_dispatch"].includes(run.event));
  if (candidates.length === 0) return { ok: false, problems: [`no successful verify.yml run found for ${sha.slice(0, 12)} from ${repository}`] };
  const problems = [];
  for (const run of candidates.sort((a, b) => b.id - a.id)) {
    const { jobs = [] } = await fetchJson(`/repos/${repository}/actions/runs/${run.id}/jobs?per_page=100`);
    const byName = new Map(jobs.map((job) => [job.name, job.conclusion]));
    const bad = REQUIRED_CI_JOBS.filter((name) => byName.get(name) !== "success");
    if (bad.length === 0) return { ok: true, runId: run.id, url: run.html_url, problems: [] };
    problems.push(`run ${run.id}: required jobs not successful: ${bad.map((n) => `${n} (${byName.get(n) ?? "missing"})`).join(", ")}`);
  }
  return { ok: false, problems };
}

/**
 * Offline validation of a release manifest. A deployment MUST pass this (and the publishing-run check) before
 * any image reference is used; image tags alone never authorize anything. Returns a list of problems.
 */
export function verifyManifest(manifest) {
  const problems = [];
  if (!manifest || typeof manifest !== "object") return ["manifest is not an object"];
  if (manifest.schemaVersion !== 1) problems.push(`unsupported schemaVersion ${manifest.schemaVersion}`);
  if (manifest.status !== "complete") problems.push(`status is '${manifest.status}', expected 'complete'`);
  const sha = manifest.source?.sha, repository = manifest.source?.repository;
  if (!SHA_RE.test(sha ?? "")) problems.push("source.sha must be a full 40-character commit SHA");
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(repository ?? "")) problems.push("source.repository is missing or malformed");
  const environment = manifest.build?.environment;
  if (!ENVIRONMENTS.includes(environment)) problems.push(`build.environment must be one of ${ENVIRONMENTS.join(", ")}`);
  for (const [key, name] of [["backendUrl", "build.backendUrl"], ["publicBackendUrl", "build.publicBackendUrl"]]) {
    const problem = originProblem(manifest.build?.[key], name);
    if (problem) problems.push(problem);
  }
  if (!manifest.workflow?.runId) problems.push("workflow.runId is missing");
  const images = Array.isArray(manifest.images) ? manifest.images : [];
  const seen = images.map((image) => image?.target).sort();
  if (seen.join() !== [...TARGETS].sort().join()) problems.push(`images must be exactly [${[...TARGETS].sort().join(", ")}], found [${seen.join(", ")}]`);
  const owner = String(repository ?? "").split("/")[0];
  for (const image of images) {
    if (!TARGETS.includes(image?.target)) continue;
    const expectedName = imageName(owner, image.target);
    if (image.name !== expectedName) problems.push(`${image.target}: name '${image.name}' is not '${expectedName}'`);
    if (!DIGEST_RE.test(image.digest ?? "")) problems.push(`${image.target}: invalid digest`);
    else if (image.reference !== `${image.name}@${image.digest}`) problems.push(`${image.target}: reference does not equal name@digest`);
    if (SHA_RE.test(sha ?? "") && ENVIRONMENTS.includes(environment)) {
      const expectedTags = tagsFor(image.target, { sha, environment, semver: manifest.semver || "" });
      if (JSON.stringify(image.tags) !== JSON.stringify(expectedTags)) problems.push(`${image.target}: tags ${JSON.stringify(image.tags)} do not match the expected immutable tags`);
    }
    if ((image.tags ?? []).some((t) => /^latest/.test(t))) problems.push(`${image.target}: must not carry a latest tag`);
  }
  return problems;
}

export const REQUIRED_PUBLISH_JOBS = [
  "Trust gate", ...TARGETS.map((t) => `Publish (${t})`), ...TARGETS.map((t) => `Scan (${t})`),
  "Manifest and immutable tags", "Release status",
];

/**
 * Online check that the manifest was produced by a COMPLETED, SUCCESSFUL run of this repository's publishing
 * workflow for the same commit, in which every required job succeeded.
 */
export async function checkPublishRun({ fetchJson, manifest }) {
  const repository = manifest.source.repository, runId = manifest.workflow.runId;
  const run = await fetchJson(`/repos/${repository}/actions/runs/${runId}`);
  const problems = [];
  if (run.path !== ".github/workflows/publish-images.yml") problems.push(`run ${runId} is not the publishing workflow (${run.path})`);
  if (run.event !== "workflow_dispatch") problems.push(`run ${runId} was triggered by '${run.event}', expected workflow_dispatch`);
  if (run.status !== "completed" || run.conclusion !== "success") problems.push(`run ${runId} is ${run.status}/${run.conclusion}, expected completed/success`);
  if (run.head_sha !== manifest.source.sha) problems.push(`run ${runId} built ${String(run.head_sha).slice(0, 12)}, manifest says ${manifest.source.sha.slice(0, 12)}`);
  if (run.head_repository?.full_name !== repository) problems.push(`run ${runId} did not run in ${repository}`);
  const { jobs = [] } = await fetchJson(`/repos/${repository}/actions/runs/${runId}/jobs?per_page=100`);
  const byName = new Map(jobs.map((job) => [job.name, job.conclusion]));
  const bad = REQUIRED_PUBLISH_JOBS.filter((name) => byName.get(name) !== "success");
  if (bad.length) problems.push(`required jobs not successful: ${bad.map((n) => `${n} (${byName.get(n) ?? "missing"})`).join(", ")}`);
  return { ok: problems.length === 0, problems, url: run.html_url };
}
