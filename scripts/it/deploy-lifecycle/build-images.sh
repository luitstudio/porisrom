#!/usr/bin/env bash
# build-images.sh <context dir> <tag> <revision>: builds the seven release targets exactly as the Dockerfile defines them,
# with the STAGING origins baked in (as the staging publish does) and the revision label the server entrypoint checks.
# Output: porisrom-it/<target>:<tag>. Logs: tmp/deploy-lifecycle-build/<tag>-<target>.log
set -euo pipefail
ctx=$1 tag=$2 rev=$3
[[ $rev =~ ^[0-9a-f]{40}$ ]] || { echo 'revision must be a 40-character commit SHA' >&2; exit 64; }
logs=${PORISROM_IT_BUILD_LOGS:-tmp/deploy-lifecycle-build}; mkdir -p "$logs"
export DOCKER_BUILDKIT=1
for t in migrate backend admission verifier finalizer frontend admin; do
  echo "=== $t $(date -u +%T)"
  for attempt in 1 2 3; do  # registry fetches inside `pnpm install` are retried as a whole on transient network errors
    if docker build --progress=plain --target "$t" --label "org.opencontainers.image.revision=$rev" \
      --build-arg BACKEND_URL=https://api-staging.porisrom.com --build-arg NEXT_PUBLIC_BACKEND_URL=https://api-staging.porisrom.com \
      -t "porisrom-it/$t:$tag" "$ctx" >"$logs/$tag-$t.log" 2>&1; then break; fi
    if ((attempt == 3)); then echo "BUILD FAILED $t"; tail -n 40 "$logs/$tag-$t.log"; exit 1; fi
    echo "  retrying $t after a failed attempt $attempt"
  done
done
echo "=== all built $(date -u +%T)"
