# Restricted SSH deployment access, GitHub settings and VPS checklist

**Nothing in this document has been applied.** It specifies what an operator must configure, with approval, before the first deployment. Status of every control is in the matrix at the end of `RUNBOOK.md`.

## Design

```
GitHub runner --ssh (pinned host key, per-environment key)--> deploy@VPS
   authorized_keys forced command:  sudo -n /usr/local/sbin/porisrom-deploy-entrypoint <environment>
   sudoers: that exact command line only (no wildcard, no other command)
   entrypoint (root-owned, reviewed, hash-checked by the workflow): reads ONE request line, validates it against a strict grammar, then drives Docker Compose as root
```

- The `deploy` user keeps its restricted shell. It is **not** in the `docker` group and has no general sudo.
- The environment is fixed by the key, so the staging key cannot deploy production even if the workflow were tampered with.
- The caller supplies only: a verb, a 40-hex commit, 64-hex hashes, numeric run ids, an optional backup-set id (`YYYYMMDDTHHMMSSZ-daily|weekly|monthly`) and two booleans. Nothing is used as a path or shell text. The release directory name is generated on the server.
- The bundle (stdin, max 1 MiB, SHA-256 pinned in the request) may contain only seven allowlisted file names, regular files only. The image env must contain exactly seven `ghcr.io/luitstudio/porisrom-<target>@sha256:<64 hex>` lines that also appear in the manifest.
- Mutating requests run in a detached root worker (see `SECURITY-REVIEW.md`), so a dropped connection cannot interrupt a deployment; `IN_PROGRESS` and `BLOCKED` markers stop further requests until an operator acts.

Before every deployment the workflow runs `identify` and refuses to continue unless the installed entrypoint and smoke script hashes equal the files in the dispatched commit (server drift detection).

## Server configuration (operator, not applied)

1. **Review and install** (as root, after reading the scripts):
   ```
   install -o root -g root -m 0755 deploy/server/porisrom-deploy-entrypoint /usr/local/sbin/porisrom-deploy-entrypoint
   install -d -o root -g root -m 0755 /usr/local/lib/porisrom
   install -o root -g root -m 0755 deploy/server/porisrom-smoke.sh /usr/local/lib/porisrom/porisrom-smoke.sh
   install -d -o root -g root -m 0750 /var/lib/porisrom/deployments/{production,staging} /opt/porisrom/releases/{production,staging}
   ```
   Required tools: bash 5, coreutils, `flock`, `tar`, `curl`, `ss`, Docker 29 with Compose v2. Node.js is **not** required on the server.
2. **sudoers** (`/etc/sudoers.d/porisrom-deploy`, mode 0440, validate with `visudo -cf`):
   ```
   deploy ALL=(root) NOPASSWD: /usr/local/sbin/porisrom-deploy-entrypoint staging, /usr/local/sbin/porisrom-deploy-entrypoint production
   ```
3. **Keys.** Generate two Ed25519 keys on a trusted workstation (`ssh-keygen -t ed25519 -C porisrom-deploy-staging`), one per environment. Add to `~deploy/.ssh/authorized_keys`, one line each:
   ```
   restrict,command="sudo -n /usr/local/sbin/porisrom-deploy-entrypoint production" ssh-ed25519 AAAA… porisrom-deploy-production
   restrict,command="sudo -n /usr/local/sbin/porisrom-deploy-entrypoint staging" ssh-ed25519 AAAA… porisrom-deploy-staging
   ```
   `restrict` disables pty, port/agent/X11 forwarding and `~/.ssh/rc`. Keep `authorized_keys` root-owned and not writable by `deploy` so the forced command cannot be edited by the user it restricts. Do not add `from=` unless GitHub's runner ranges are accepted (they change).
4. **Host key pinning.** Read the fingerprint on the VPS console (Hostinger panel or `ssh-keygen -lf /etc/ssh/ssh_host_ed25519_key.pub`) and build the `known_hosts` line from that public key file. Do not run `ssh-keyscan` over the internet and trust the result. Store it in the `DEPLOY_SSH_KNOWN_HOSTS` environment variable (public data). The workflow uses `StrictHostKeyChecking=yes`, `IdentitiesOnly=yes`, `BatchMode=yes` and ignores global known_hosts.
5. **Registry pull credential (root, read-only).** `docker login ghcr.io --username <machine-user> --password-stdin` as root with a classic token carrying only `read:packages`, stored root-only. See `docs/ci/GHCR-ACTIVATION.md` section 4.
6. **Environment files.** `/etc/porisrom/production.env` (existing) and `/etc/porisrom/staging.env` (new), root-owned, mode 600. The entrypoint refuses to run otherwise and never prints them. `staging.env` must differ from production for every credential and identity (the entrypoint compares names, never values, and reports only the shared variable names).
7. **Adoption record (not a touched marker).** First bring-up of an environment is the manual procedure in `deploy/PRODUCTION-DEPLOYMENT.md`. Afterwards an operator runs, locally as root, `porisrom-deploy-entrypoint <env> adopt-record`, which verifies and records the Compose project, PostgreSQL volume, cluster identity and migration history (see RUNBOOK). Until that record exists the entrypoint refuses every request. This form is deliberately absent from sudoers and from the SSH request grammar.
8. **Backups of deployment history.** `/var/lib/porisrom/deployments/` and `/opt/porisrom/releases/production/` must be included in an independent backup (see RUNBOOK, "Release history").

## GitHub settings checklist (configured in the UI, not by YAML)

| Where | Setting |
|---|---|
| Environments → `staging` | Secret `DEPLOY_SSH_PRIVATE_KEY` (staging key). Variables `DEPLOY_SSH_HOST`, `DEPLOY_SSH_PORT`, `DEPLOY_SSH_USER=deploy`, `DEPLOY_SSH_KNOWN_HOSTS`. Deployment branches: `main`, `feature/porisrom-v4`. One required reviewer who is not the dispatcher. |
| Environments → `staging-signoff` | No secrets. Required reviewers (a person other than the one dispatching, **Prevent self-review**). Used only by the Staging sign-off workflow. |
| Environments → `production` | Separate secret `DEPLOY_SSH_PRIVATE_KEY` (production key) and the same variables. Required reviewers (at least two), **Prevent self-review**, administrator bypass off. Deployment branches: `main` and `release/*` only (the workflow enforces the same). |
| Environments → `ghcr-publish` | As in `docs/ci/GHCR-ACTIVATION.md`. |
| Repository → Actions | Default `GITHUB_TOKEN` permissions read-only; fork PR workflows require approval. |
| Branch protection (`main`) | Required status check `CI result`; the V4 merge decision stays with you. |

No registry credential, VPS password or database secret is stored in GitHub. The deploy workflow has no write permission and reads Actions metadata only (`actions: read`) to verify the publishing and staging runs.

## VPS checklist (read-only inspection first)

Before applying anything, inspect and record (no changes): `docker ps`, `docker compose ls`, `docker volume ls`, which process owns ports 3000/3001/3100/4000 and what 3100 is, the current Caddyfile and `caddy version`, `/etc/porisrom/`, `/opt/porisrom/` contents and the current project directory used by the running stack, whether the running production stack was built from a checkout, free disk (`df -h /var/lib/docker /opt`), `age` and `flock` presence, `sshd -T | grep -E 'passwordauthentication|permitrootlogin|allowusers'`, the pending reboot reason, and the state of the backup timers.
