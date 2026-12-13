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
  if (manifest?.status !== "complete" || manifest.images?.length !== TARGETS.length) throw new Error("refusing to render an env file from an incomplete manifest");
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
  "CI plan", "verify", "Storage maintenance integration", "Backup verifier security integration",
  "Dependency security (production gate)", "CI result", ...TARGETS.map((t) => `Image build (${t})`),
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
