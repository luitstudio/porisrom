// Regression tests for the Phase 5.3 bootstrap hardening: the root entrypoint's fixed environment and credential
// handling, the operator bootstrap scripts, and the documentation contract for the dedicated CI users.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir, userInfo } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const root = new URL("../../", import.meta.url);
const read = (p) => readFileSync(new URL(p, root), "utf8").replace(/\r/g, "");
const path = (p) => new URL(p, root).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const sh = (f) => f.replace(/\\/g, "/");
const hasBash = spawnSync("bash", ["-c", "true"]).status === 0;
const hasKeygen = hasBash && spawnSync("bash", ["-c", "command -v ssh-keygen"]).status === 0;
const bash = (script, env = {}, opts = {}) => spawnSync("bash", ["-c", script], { encoding: "utf8", env: { ...process.env, ...env }, ...opts });
const entry = path("deploy/server/porisrom-deploy-entrypoint");
const bootstrap = path("deploy/server/bootstrap-ci-access.sh");
const user = userInfo().username;
// File modes are only meaningful where chmod is honoured (Linux CI); elsewhere the mode-specific assertions are skipped.
const modesWork = (() => { const d = mkdtempSync(join(tmpdir(), "mode-")); try { const f = join(d, "f"); writeFileSync(f, "x"); chmodSync(f, 0o600); const a = statSync(f).mode & 0o777; chmodSync(f, 0o644); return a === 0o600 && (statSync(f).mode & 0o777) === 0o644; } finally { rmSync(d, { recursive: true, force: true }); } })();

// Where chmod is not honoured (Windows Git Bash) the sandbox copy expects the mode the platform reports; on Linux it keeps the real 600.
const fileMode = modesWork ? "600" : (() => { const d = mkdtempSync(join(tmpdir(), "umask-")); try { return bash(`umask 027; : > '${sh(d)}/f'; stat -c %a '${sh(d)}/f'`).stdout.trim(); } finally { rmSync(d, { recursive: true, force: true }); } })();

test("entrypoint: HOME, DOCKER_CONFIG, PATH and locale are fixed and hostile caller variables are removed", { skip: !hasBash }, () => {
  const hostile = { HOME: "/tmp/attacker", DOCKER_CONFIG: "/tmp/attacker/.docker", DOCKER_HOST: "tcp://203.0.113.9:2375", DOCKER_CONTEXT: "evil", COMPOSE_FILE: "/tmp/evil.yml", COMPOSE_PROJECT_NAME: "evil",
    LC_ALL: "de_DE.UTF-8", LANG: "tr_TR.UTF-8", LC_TIME: "x", LC_COLLATE: "x", LANGUAGE: "x", GH_TOKEN: "ghp_callerSuppliedTokenValue0123456789", GITHUB_TOKEN: "x", GH_HOST: "evil.example", GH_CONFIG_DIR: "/tmp/ghcfg",
    HTTPS_PROXY: "http://203.0.113.9:3128", SSL_CERT_FILE: "/tmp/ca.pem", PATH: `/tmp/evil:${process.env.PATH}`, BASH_ENV: "/tmp/evil.sh", ENV: "/tmp/evil.sh", CDPATH: "/tmp", PS4: "+TRACE ", XDG_CONFIG_HOME: "/tmp/x" };
  const r = bash(`source '${sh(entry)}'; set +e; echo "HOME=$HOME"; echo "DOCKER_CONFIG=$DOCKER_CONFIG"; echo "PATH=$PATH"; echo "LC_ALL=$LC_ALL LANG=$LANG"; for v in DOCKER_HOST DOCKER_CONTEXT COMPOSE_FILE COMPOSE_PROJECT_NAME LC_TIME LC_COLLATE LANGUAGE GH_TOKEN GITHUB_TOKEN GH_HOST GH_CONFIG_DIR HTTPS_PROXY SSL_CERT_FILE BASH_ENV ENV CDPATH PS4 XDG_CONFIG_HOME; do [[ \${!v+set} ]] && echo "LEAK $v"; done; echo "--ENV--"; env | grep -E '^(HOME|DOCKER_CONFIG|LC_ALL|LANG)=' | sort`, hostile);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /^HOME=\/root$/m); assert.match(r.stdout, /^DOCKER_CONFIG=\/root\/\.docker$/m);
  assert.match(r.stdout, /^PATH=\/usr\/sbin:\/usr\/bin:\/sbin:\/bin$/m); assert.match(r.stdout, /^LC_ALL=C LANG=C$/m);
  assert.doesNotMatch(r.stdout, /LEAK/, r.stdout);
  // exported, so every child (docker, gh, tar, sort) inherits them
  assert.deepEqual(r.stdout.split("--ENV--")[1].trim().split("\n").map((l) => l.trim()), ["DOCKER_CONFIG=/root/.docker", "HOME=/root", "LANG=C", "LC_ALL=C"]);
  // the script text itself pins the same values (so a refactor cannot silently drop them)
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  assert.match(e, /^export HOME=\/root DOCKER_CONFIG=\/root\/\.docker LC_ALL=C LANG=C$/m); assert.match(e, /^export PATH=\/usr\/sbin:\/usr\/bin:\/sbin:\/bin$/m);
});

test("entrypoint: tracing is switched off even when a caller turns it on", { skip: !hasBash }, () => {
  const r = bash(`source '${sh(entry)}'; set +e; set -o | grep -E '^(xtrace|verbose)' `, { SHELLOPTS: "xtrace" });
  assert.match(r.stdout, /xtrace\s+off/); assert.match(r.stdout, /verbose\s+off/);
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  assert.match(e, /^set \+o xtrace \+o verbose$/m);
  assert.doesNotMatch(e, /\bset -[a-zA-Z]*x|bash -x|\bset -o xtrace\b/, "the entrypoint never enables tracing");
  assert.ok(e.indexOf("set +o xtrace +o verbose") < e.indexOf("export PATH="), "tracing is disabled before anything else runs");
});

const CANARY = "ghp_" + "Zq7Lm2Xp9Vb4Nc8Rd3Ts6Wy1Hk5Jf0Ga2Qe";
const attestSandbox = (fn) => {
  const dir = mkdtempSync(join(tmpdir(), "token-test-")); const d = sh(dir);
  try {
    const vars = ["BACKEND", "FRONTEND", "ADMIN", "MIGRATE", "ADMISSION", "VERIFIER", "FINALIZER"];
    writeFileSync(join(dir, "release.images.env"), vars.map((v, i) => `PORISROM_${v}_IMAGE=ghcr.io/luitstudio/porisrom-${v.toLowerCase()}@sha256:${"abcdef1"[i].repeat(64)}`).join("\n") + "\n");
    writeFileSync(join(dir, "release-manifest.json"), "manifest\n"); mkdirSync(join(dir, "work"));
    const SHA40 = "a".repeat(40);
    // The stub plays gh: records argv, records the token it receives in its ENVIRONMENT, prints a result naming digest and commit, can fail and leak.
    writeFileSync(join(dir, "gh"), `#!/usr/bin/env bash\necho "$*" >> '${d}/gh.argv'\nprintf '%s\\n' "\${GH_TOKEN-unset}" >> '${d}/gh.token'\nif [[ -n \${FAKE_GH_LEAK:-} ]]; then echo "error using token \${GH_TOKEN} and \${FAKE_GH_LEAK}" >&2; exit 1; fi\nsubject=$3\nif [[ -f $subject ]]; then digest=$(sha256sum "$subject" | cut -d' ' -f1); else digest=\${subject##*@sha256:}; fi\nprintf '{"digest":"%s","sourceRepositoryDigest":"${SHA40}"}\\n' "$digest"\n`, { mode: 0o755 });
    const copy = join(dir, "entry.sh");
    writeFileSync(copy, readFileSync(entry, "utf8").replace("readonly GH_BIN=/usr/bin/gh", `readonly GH_BIN=${d}/gh`).replace("readonly ENV_DIR=/etc/porisrom", `readonly ENV_DIR=${d}`).replace("readonly SECRET_FILE_OWNER=root", `readonly SECRET_FILE_OWNER=${user}`).replace("readonly SECRET_FILE_MODE=600", `readonly SECRET_FILE_MODE=${fileMode}`));
    const run = (extra = {}, trace = false) => bash(`set +e; source '${d}/entry.sh'; set +e; ENV_NAME=staging; WORK='${d}/work'; ${trace ? "set -x;" : ""} verify_attestations '${d}' ${SHA40}; echo "rc=$?"`, extra);
    return fn({ dir, d, run, token: (t, mode = 0o600) => { const f = join(dir, "attestation.gh-token"); rmSync(f, { force: true }); writeFileSync(f, t); chmodSync(f, mode); return f; } });
  } finally { rmSync(dir, { recursive: true, force: true }); }
};

test("attestation token: contract path kept, delivered only through the child's environment, never in argv, logs or traces", { skip: !hasBash }, () => attestSandbox(({ dir, run, token }) => {
  // no token file: the documented optional contract still works (unauthenticated lookup)
  assert.match(run().stdout, /rc=0/);
  token(CANARY + "\n");
  const r = run({}, true);
  assert.match(r.stdout, /rc=0/, r.stdout + r.stderr);
  assert.ok(readFileSync(join(dir, "gh.token"), "utf8").includes(CANARY), "gh receives the token (in GH_TOKEN)");
  const argv = readFileSync(join(dir, "gh.argv"), "utf8");
  assert.ok(!argv.includes(CANARY) && !/--token|GH_TOKEN|ghp_|github_pat_/.test(argv), "the token is never an argument");
  assert.ok(!(r.stdout + r.stderr).includes(CANARY), "the token is not in stdout/stderr even with `set -x` active in the caller");
  // a failing gh that echoes the token on stderr must be redacted before it reaches the log
  const leak = run({ FAKE_GH_LEAK: "github_pat_11ABCDEFG0abcdefghijklmnop_qrstuvwxyz0123456789" });
  assert.match(leak.stdout, /no valid attestation[\s\S]*rc=1/); assert.match(leak.stdout, /\[redacted\]/);
  assert.ok(!(leak.stdout + leak.stderr).includes(CANARY) && !/github_pat_11ABC/.test(leak.stdout + leak.stderr), "token shapes are redacted from logged gh errors");
  // malformed token content fails closed and is never echoed
  for (const bad of ["short", "two\nlines_aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "has space aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", ""]) {
    token(bad); const o = run();
    assert.match(o.stdout, /must be a regular file[\s\S]*rc=1/, JSON.stringify(bad)); assert.ok(!(o.stdout + o.stderr).includes("aaaaaaaaaaaa"), "contents are not shown");
  }
  // wrong mode / symlink
  if (modesWork) { token(CANARY, 0o644); const o = run(); assert.match(o.stdout, /rc=1/); assert.ok(!(o.stdout + o.stderr).includes(CANARY)); token(CANARY); }
  try { rmSync(join(dir, "attestation.gh-token"), { force: true }); writeFileSync(join(dir, "real"), CANARY); symlinkSync(join(dir, "real"), join(dir, "attestation.gh-token")); assert.match(run().stdout, /rc=1/, "a symlinked token file is refused"); } catch (error) { if (error.code !== "EPERM") throw error; }
}));

test("attestation token: production wiring never puts the token in a command line and never traces", () => {
  const e = read("deploy/server/porisrom-deploy-entrypoint");
  assert.match(e, /GH_TOKEN=\$token GH_PROMPT_DISABLED=1/); assert.doesNotMatch(e, /--token|-t "\$token"|--with-token|gh auth login/);
  assert.match(e, /readonly ATTEST_TOKEN_FILE=\$ENV_DIR\/attestation\.gh-token/, "the contract path is unchanged");
  assert.match(e, /readonly GH_BIN=\/usr\/bin\/gh/);
  assert.doesNotMatch(e.replace(/redact_secret "\$token"/g, "").replace(/GH_TOKEN=\$token/g, ""), /\$\{?token\b/, "the token variable is used only for the child's environment and for redaction");
  assert.ok(e.indexOf('require_registry_credential\n  verify_attestations "$rel"') > 0, "the registry credential is checked before attestation verification");
});

test("registry credential: required where Docker and gh look for it, root-owned mode 600, holds a ghcr.io login", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "cred-test-")); const d = sh(dir);
  try {
    const cfg = join(dir, "config.json");
    writeFileSync(join(dir, "entry.sh"), readFileSync(entry, "utf8").replace("readonly DOCKER_CREDENTIAL_FILE=$DOCKER_CONFIG/config.json", `readonly DOCKER_CREDENTIAL_FILE=${d}/config.json`).replace("readonly SECRET_FILE_OWNER=root", `readonly SECRET_FILE_OWNER=${user}`).replace("readonly SECRET_FILE_MODE=600", `readonly SECRET_FILE_MODE=${fileMode}`));
    const run = () => bash(`source '${d}/entry.sh'; set +e; ENV_NAME=staging; require_registry_credential; echo rc=$?`);
    const missing = run(); assert.equal(missing.status, 69); assert.match(missing.stderr, /registry credential .* must exist as a regular file/);
    writeFileSync(cfg, JSON.stringify({ auths: { "ghcr.io": { auth: "x" } } })); chmodSync(cfg, 0o600);
    assert.match(run().stdout, /rc=0/);
    writeFileSync(cfg, JSON.stringify({ auths: { "registry.example": { auth: "x" } } })); chmodSync(cfg, 0o600);
    const other = run(); assert.equal(other.status, 69); assert.match(other.stderr, /no ghcr\.io login/);
    if (modesWork) { writeFileSync(cfg, JSON.stringify({ auths: { "ghcr.io": {} } })); chmodSync(cfg, 0o644); assert.equal(run().status, 69, "group/world-readable credential is refused"); }
    assert.ok(!(missing.stdout + missing.stderr + other.stderr).includes('"auth"'), "contents are never printed");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------------
// Bootstrap scripts

const keygen = (dir, name) => { const f = join(dir, name); const r = bash(`ssh-keygen -q -t ed25519 -N '' -C ci-test -f '${sh(f)}' && ssh-keygen -l -f '${sh(f)}.pub' -E sha256 | awk '{print $2}'`); assert.equal(r.status, 0, r.stderr); return { pub: `${f}.pub`, fp: r.stdout.trim() }; };

test("bootstrap: public keys are validated before they can reach authorized_keys", { skip: !hasKeygen }, () => {
  const dir = mkdtempSync(join(tmpdir(), "pub-test-")); const d = sh(dir);
  try {
    const a = keygen(dir, "a"), b = keygen(dir, "b");
    const check = (file, fp, admin = "") => { const r = bash(`source '${sh(bootstrap)}'; set +e; validate_pubkey_file '${sh(file)}' '${fp}' ${admin ? `'${sh(admin)}'` : ""}; echo "rc=$? problem=$PUBKEY_PROBLEM"`); return r.stdout.trim(); };
    assert.match(check(a.pub, a.fp), /^rc=0 problem=$/);
    assert.match(check(a.pub, b.fp), /rc=1 problem=fingerprint mismatch/, "a different key than the one whose fingerprint was recorded");
    const line = readFileSync(a.pub, "utf8").trim();
    const put = (name, text) => { const f = join(dir, name); writeFileSync(f, text); return f; };
    for (const [name, text, why] of [
      ["opts", `command="rm -rf /" ${line}\n`, "options before the key"], ["from", `from="*" ${line}\n`, "from= option"], ["two", `${line}\n${readFileSync(b.pub, "utf8")}`, "two keys"],
      ["empty", "", "empty"], ["rsa", "ssh-rsa AAAAB3NzaC1yc2EAAAADAQABAAABAQC7 x\n", "other key type"], ["junk", `${line} extra field\n`, "extra field"],
      ["private", "-----BEGIN OPENSSH PRIVATE KEY-----\nabc\n-----END OPENSSH PRIVATE KEY-----\n", "private key"], ["quote", `${line.replace("ci-test", 'ci"test')}\n`, "quote in comment"], ["nl", `${line}\r\n`, "CRLF"],
    ]) assert.match(check(put(name, text), a.fp), /rc=1 problem=./, why);
    for (const badFp of ["", "SHA256:short", `${a.fp}x`, "MD5:aa", "sha256:" + a.fp.slice(7)]) assert.match(check(a.pub, badFp), /rc=1 problem=./, `fingerprint '${badFp}'`);
    const admin = put("admin_authorized_keys", `ssh-ed25519 AAAAdifferent x\n${line}\n`);
    assert.match(check(a.pub, a.fp, admin), /rc=1 problem=this is the administrative key/, "the administrative key can never be reused for CI");
    assert.match(check(b.pub, b.fp, admin), /^rc=0/);
    assert.match(check(join(dir, "missing.pub"), a.fp), /rc=1 problem=public key file .* is not a regular file/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const s = read("deploy/server/bootstrap-ci-access.sh");
  assert.ok(s.indexOf("validate_pubkey_file \"$pub\"") > 0 && s.indexOf("validate_pubkey_file \"$pub\"") < s.indexOf("restrict,command="), "validation precedes writing the key");
  assert.match(s, /restrict,command="\/usr\/bin\/env -i \/usr\/bin\/sudo -n %s %s"/, "forced command with a cleared environment and a fixed environment argument");
});

test("bootstrap: rollback and entrypoint removal fail closed while a worker, an in-progress marker or the lock exists", { skip: !hasBash }, () => {
  const dir = mkdtempSync(join(tmpdir(), "busy-test-")); const d = sh(dir);
  try {
    mkdirSync(join(dir, "state/staging"), { recursive: true }); mkdirSync(join(dir, "state/production"), { recursive: true });
    const probe = (extra = "") => bash(`source '${sh(bootstrap)}'; set +e; pgrep() { return 1; }; getent() { return 2; }; ${extra ? extra + ";" : ""} busy_reasons '${d}/state' '${d}/lock' porisrom-ci-staging porisrom-ci-production; echo "end"`).stdout.trim();
    assert.equal(probe(), "end", "an idle server reports nothing");
    writeFileSync(join(dir, "state/production/IN_PROGRESS"), "2026-12-15T00:00:00Z deploy 1\n");
    assert.match(probe(), /production\/IN_PROGRESS exists/);
    rmSync(join(dir, "state/production/IN_PROGRESS"));
    assert.match(probe("pgrep() { echo 4242; }"), /deployment entrypoint process\(es\) running: 4242/, "a running entrypoint or detached worker blocks");
    assert.match(probe("pgrep() { echo 99; }; getent() { return 0; }"), /user porisrom-ci-staging has live processes/, "a live CI session blocks");
    // state evidence keeps the entrypoint installed
    assert.equal(bash(`source '${sh(bootstrap)}'; state_evidence '${d}/state'`).stdout.trim(), "");
    writeFileSync(join(dir, "state/production/identity"), "x\n");
    assert.match(bash(`source '${sh(bootstrap)}'; state_evidence '${d}/state'`).stdout, /production\/identity/);
  } finally { rmSync(dir, { recursive: true, force: true }); }
  const s = read("deploy/server/bootstrap-ci-access.sh");
  const rb = s.slice(s.indexOf("cmd_rollback() {"), s.indexOf("cmd_rollback_code() {"));
  assert.ok(rb.indexOf("require_idle 'rollback'") > 0 && rb.indexOf("require_idle 'rollback'") < rb.indexOf("rm -f"), "the idle check precedes every removal");
  assert.ok(rb.indexOf("rm -f -- \"$CI_ROOT/$e/.ssh/authorized_keys\"") < rb.lastIndexOf("require_idle"), "access is revoked, then idleness is re-checked before users are removed");
  assert.match(s.slice(s.indexOf("cmd_rollback_code() {")), /require_idle 'removing the entrypoint'[\s\S]*state_evidence[\s\S]*rm -f -- "\$ENTRYPOINT"/);
  assert.match(s, /^set -Eeuo pipefail$/m);
  const code = s.split("\n").filter((l) => !l.trim().startsWith("#")).join("\n");
  assert.doesNotMatch(code, /\|\| false|\bfalse\b|usermod -aG|gpasswd|groupadd|\/etc\/sudoers[^.\n]|sshd_config|systemctl|docker (run|exec|volume|rm|compose)|authorized_keys\b.*deploy\/\.ssh/, "never touches admin access, sshd, Docker groups or runtime");
  assert.doesNotMatch(code, /\/etc\/porisrom|\/opt\/porisrom\/(backups|app)/, "never touches env files, backups or the production tree");
});

test("verify-ci-ssh: private keys are deleted only after the tests passed and the GitHub secrets exist", { skip: !hasBash }, () => {
  const s = read("deploy/server/verify-ci-ssh.sh");
  assert.equal(bash(`bash -n '${sh(path("deploy/server/verify-ci-ssh.sh"))}'`).status, 0);
  assert.ok(s.indexOf('rm -f -- "$marker"') < s.indexOf("run_tests() {".length ? 'pass "$e: identify' : ""), "a stale pass marker is removed before testing");
  assert.match(s, /if \(\(failures == 0\)\); then[\s\S]*>"\$marker"/, "the marker is written only when every check passed");
  const cleanup = s.slice(s.indexOf("run_cleanup() {"));
  assert.ok(cleanup.indexOf('[[ -f $marker ]]') < cleanup.indexOf("rm -f"), "no deletion without the marker");
  assert.ok(cleanup.indexOf("gh secret list") < cleanup.indexOf("rm -f"), "no deletion before both GitHub secrets are confirmed");
  assert.match(cleanup, /-ot \$marker/); assert.match(cleanup, /grep -qx DEPLOY_SSH_PRIVATE_KEY/);
  // the test set covers authentication, command, environment, pty, forwarding, password, cross-key and host-key pinning
  for (const needle of ["identify returns the reviewed hashes", "requested command is ignored", "is not executed", "no pty", "remote port forwarding refused", "password authentication refused", "key is refused for this user", "unknown host key refused", "different pinned host key is refused", "administrative login still works"]) assert.ok(s.includes(needle), needle);
  assert.doesNotMatch(s, /v1 deploy sha=[0-9a-f]{40}|v1 (rollback|staging-start|staging-stop)['"\\n]/, "no valid mutating request is ever sent");
  assert.doesNotMatch(s, /\bcat\b[^\n]*_ed25519(?!\.pub)|<\s*"?\$keydir\/[^\n]*_ed25519(?!\.pub)|\$\(<[^\n]*_ed25519/, "private key contents are never read into output (only paths and public-key fingerprints appear)");
});

test("documentation: dedicated CI users, fail-closed commands, sudo-prefixed Docker and the staging bring-up", () => {
  const ssh = read("docs/deploy/SSH-DEPLOY-ACCESS.md"), run = read("docs/deploy/RUNBOOK.md");
  for (const doc of [ssh, run]) { assert.match(doc, /porisrom-ci-staging/); assert.match(doc, /porisrom-ci-production/); }
  assert.doesNotMatch(ssh, /^\s*deploy ALL=\(root\) NOPASSWD/m, "the shared deploy account no longer carries the CI sudo rule");
  assert.match(ssh, /porisrom-ci-staging ALL=\(root\) NOPASSWD: \/usr\/local\/sbin\/porisrom-deploy-entrypoint staging/);
  assert.match(ssh, /porisrom-ci-production ALL=\(root\) NOPASSWD: \/usr\/local\/sbin\/porisrom-deploy-entrypoint production/);
  assert.match(ssh, /restrict,command="\/usr\/bin\/env -i \/usr\/bin\/sudo -n \/usr\/local\/sbin\/porisrom-deploy-entrypoint (staging|production)"/);
  // Docker on the VPS always runs as root: either a `sudo docker …` line, or inside a script launched with `sudo`.
  for (const doc of [ssh, run]) {
    const outside = doc.replace(/^(.*)<<'EOS'\n[\s\S]*?\nEOS$/gm, (block, head) => { if (!/^sudo\b/.test(head.trim())) assert.doesNotMatch(block, /^\s*(docker|docker compose) /m, `unprivileged script calls docker without sudo: ${head}`); return ""; });
    assert.doesNotMatch(outside, /^\s*(docker|docker compose) /m, "every Docker command on the VPS uses sudo");
  }
  assert.doesNotMatch(ssh + run, /\|\| false|; false\b/, "no ineffective STOP conditions");
  assert.match(ssh, /DEPLOY_SSH_PRIVATE_KEY/); for (const v of ["DEPLOY_SSH_HOST", "DEPLOY_SSH_PORT", "DEPLOY_SSH_USER", "DEPLOY_SSH_KNOWN_HOSTS"]) assert.match(ssh, new RegExp(v));
  assert.match(ssh, /\.auth-tests-passed|verify-ci-ssh\.sh cleanup/); assert.match(ssh, /bootstrap-ci-access\.sh rollback/);
  assert.match(run, /First staging deployment/); assert.match(run, /adopt-record/); assert.match(run, /porisrom-staging_production_postgres_18/);
  assert.match(run, /SSH restriction, sudoers, keys/);
});

test("documented reviewed hashes equal the server scripts in this commit", () => {
  const run = read("docs/deploy/RUNBOOK.md");
  for (const f of ["porisrom-deploy-entrypoint", "porisrom-smoke.sh", "bootstrap-ci-access.sh", "verify-ci-ssh.sh"]) {
    const hash = createHash("sha256").update(read(`deploy/server/${f}`)).digest("hex");
    assert.ok(run.includes(`| \`${f}\` | \`${hash}\` |`), `RUNBOOK.md must list the current SHA-256 of ${f}: ${hash}`);
  }
});
