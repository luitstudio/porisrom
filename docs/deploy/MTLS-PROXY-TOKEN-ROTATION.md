# Rotation of the backup-coordinator mTLS proxy token

Applies to `BACKUP_COORDINATOR_MTLS_PROXY_TOKEN` (backend) and the `X-Porisrom-Mtls-Proxy-Token` value that Caddy injects
on the coordinator route (`backup-coordinator.caddy` on the VPS). **The token that was exposed must be treated as
compromised. Never write the old or the new token into the repository, a commit, an issue, a chat, a command line
argument, shell history or a log.** This document contains no token.

Status: this runbook is a procedure only. **No rotation has been performed by this work** (no VPS access, no credential
changes were made). Executing it is an operator action that needs your approval and a maintenance window.

## What the token protects (impact assessment)

The backend guard (`backup-coordinator-mtls.guard.ts`) admits a coordinator request only if ALL of these hold:

1. the TCP peer is one of `BACKUP_COORDINATOR_TRUSTED_PROXY_IPS` (the proxy, not the client);
2. `X-Porisrom-Mtls-Verified: SUCCESS` and a constant-time match of the proxy token;
3. the injected certificate fingerprint is in the active `BackupCoordinatorCertificate` allowlist (principal active, within validity).

The token alone therefore does not let someone call the coordinator API: they would also need to originate from a trusted
proxy address and present a fingerprint of an authorized certificate. Rotation still removes the one layer that is
known to be exposed. While investigating, also confirm that the route is unreachable except through Caddy and that port
4000 is only on loopback.

## Properties that shape the procedure

- The backend accepts exactly **one** token value; there is no overlap window. Backend and Caddy must change in a short,
  ordered sequence, and capture requests during the gap fail closed (HTTP 403).
- The backend reads the value at process start (Compose environment), so the backend container is recreated. Recreating
  it interrupts the API for a few seconds; do it in a quiet period.
- Do not restore the old value as a rollback target: it is compromised. The safe fallback is to **block the route**.
- The nightly capture and the coordinator timers must not be running during the change.

## Preconditions (read-only checks, no secrets printed)

1. A recent restore-verified, integrity-verified backup set exists (`ls /opt/porisrom/backups/sets`, `RESTORE_VERIFIED`).
2. No capture in progress: backup service and timers idle (`systemctl list-timers` and `systemctl status` of the backup
   units; the lease/maintenance state shows no active capture). Pick a window that ends well before the next scheduled
   capture, and note the RPO effect if one capture is skipped.
3. `caddy validate` passes for the current configuration; keep a copy of the current files for reference only.
4. The deployment is not mid-operation (`porisrom-deploy-entrypoint production status` shows no IN_PROGRESS/BLOCKED).
5. You have the secret store entry (or `/etc/porisrom/production.env`, root-only, mode 0600) open in a session whose
   history is disabled (`set +o history`) and the terminal is not recorded.

## Procedure

1. **Pause backups.** Stop the backup timers (`systemctl stop <backup-timer>`; do not delete units or data). Confirm no
   backup unit is active.
2. **Close the route (safe state).** In the Caddy coordinator site, make the coordinator path respond 404/403 (or comment
   its `reverse_proxy`), `caddy validate`, `caddy reload`. From now on nothing can reach the guard.
3. **Generate the new token** on the server with the system CSPRNG, at least 48 random bytes, base64/hex, straight into a
   root-only file with `umask 077` (for example `openssl rand -base64 48 | tr -d '\n' > /root/.new-mtls-token`). Do not
   `echo` it. Store it in the secret manager at the same time.
4. **Backend.** Replace the `BACKUP_COORDINATOR_MTLS_PROXY_TOKEN` value in `/etc/porisrom/production.env` (edit with a
   tool that does not print it, preserve owner `root` and mode 0600), then recreate only the backend:
   `docker compose --project-name porisrom-production ... up -d --no-deps backend`, and wait for health and
   `/health/ready`. The environment-file diff must not be pasted anywhere.
5. **Caddy.** Put the new value into the coordinator site's injected header. Prefer an environment placeholder
   (`{$PORISROM_MTLS_PROXY_TOKEN}` loaded from a root-only file by the Caddy service) over a literal in the Caddyfile, so
   the token is not in a config file that is copied or backed up. Keep the three required behaviours unchanged: client
   certificate required and verified against the coordinator CA, inbound `X-Porisrom-Mtls-*` headers stripped before the
   proxy injects its own, and upstream connection only from a trusted proxy address. Do not weaken or restructure the
   mTLS configuration while rotating. `caddy validate`, then `caddy reload`.
6. **Re-open the route** only after step 7 passes from a local check.
7. **Verify (without printing any secret).**
   - A request through Caddy with a **valid client certificate** completes the coordinator `validate` or `claim` path
     (use the coordinator's own dry-run/validate call, not a real capture) and the guard returns 200.
   - A request with no client certificate, an unknown certificate, or a wrong/missing proxy token header is refused
     (the TLS handshake fails, or 403 from the guard). Test the missing-token case by calling the backend directly from
     the proxy's address without the header (expected 403).
   - A request from a client-supplied `X-Porisrom-Mtls-Proxy-Token` header is stripped by Caddy (the injected value wins).
   - The backend log shows 403 events only for the negative tests above. Search the logs for earlier 403 events that used
     the old token during the exposure period (possible use by an attacker) and keep that evidence.
   - `/health/ready` is 200 and the application sites respond normally.
8. **Resume backups.** Start the timers. Trigger or wait for one capture and confirm the result is `succeeded`, the set is
   integrity-verified, and the coordinator verifier accepts it. Run a restore rehearsal for the new set when scheduled.
9. **Clean up.** Remove the temporary token file securely (`shred -u` or remove from the secret manager staging area),
   confirm history is clean, and record the rotation (date, operator, reason; never the value) in the operations log.
10. **Hunt for the leak.** Find where the old value was exposed (repository history, ticket, chat, CI log, backup of a
    config file) and remove or invalidate those copies. If it ever reached a git remote, treat the history as exposed
    permanently (the rotation is what makes it harmless).

## Rollback and continuity

- If step 4 or 5 fails, **leave the route closed** (step 2) and the backup timers stopped; fix forward. Do not reinstate the
  old token. A missed capture is recoverable (take a manual capture after the fix); an exposed token is not.
- If the backend does not become healthy, inspect `docker compose logs backend` (do not print the environment) and the
  environment file permissions; the previous container image is unchanged, so `up -d --no-deps backend` retries safely.
- If Caddy fails to reload, the previous configuration stays active (reload is atomic); correct the file and retry.
- Backup continuity: existing backup sets are not touched. During the window no capture runs; the next successful capture
  restores the normal schedule. If the window overlaps a scheduled capture, run it manually afterwards and note the gap.
- A future improvement (not done here, application change) is to let the guard accept two tokens during rotation so that no
  window of refused requests is needed.
