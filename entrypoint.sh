#!/bin/bash
set -e

# Ensure workspace directories exist
WORKSPACE="${DOGECLAW_WORKSPACE:-/root/agent-workspace}"
mkdir -p "$WORKSPACE"/{files,sessions,queues,logs}

# Shell commands run as an unprivileged user (DOGECLAW_COMMAND_USER, default
# sandbox; empty or root = as the agent). It gets the files directory, which
# is the commands' working directory, and may pass through the directories
# above it, but nothing else of the workspace.
COMMAND_USER="${DOGECLAW_COMMAND_USER-sandbox}"
if [ -n "$COMMAND_USER" ] && [ "$COMMAND_USER" != root ] && id "$COMMAND_USER" > /dev/null 2>&1; then
  dir="$WORKSPACE"
  while [ "$dir" != / ]; do
    chmod o+x "$dir"
    dir=$(dirname "$dir")
  done
  chown -R "$COMMAND_USER": "$WORKSPACE/files"
fi

# Production deps are baked into the image (`npm ci` at build time — see
# Dockerfile); the stamp file marks them, so a fresh container boots in
# seconds instead of cold-installing from the npm registry. A dev volume
# mount over /opt/agent hides the baked modules along with the stamp — for
# that case keep the old install-on-boot path:
# - Picks up new deps automatically after a `restart`.
# - `npm rebuild` recompiles native modules for the current platform — guards
#   against node_modules installed on a non-Linux host.
cd /opt/agent
LOCK_HASH=$(sha256sum package-lock.json | cut -d' ' -f1)
if [ -f node_modules/.image-baked ] || [ "$(cat node_modules/.lock-hash 2>/dev/null)" = "$LOCK_HASH" ]; then
  echo "[entrypoint] Dependencies up to date — skipping install."
else
  echo "[entrypoint] Installing agent dependencies (dev volume mount)..."
  npm install --omit=dev
  npm rebuild
  # ponytail: stale-hash ceiling — if the host reinstalls node_modules with
  # the same lockfile (e.g. on macOS), the hash still matches and rebuild is
  # skipped; `rm agent/node_modules/.lock-hash` (or rm -rf node_modules)
  # forces a fresh install+rebuild.
  echo "$LOCK_HASH" > node_modules/.lock-hash
fi

echo "[entrypoint] Starting DogeClaw agent (with --watch for hot reload)..."
exec node --watch /opt/agent/src/index.js
