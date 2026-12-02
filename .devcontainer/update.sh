#!/usr/bin/env bash
# Gets the newest Petalship and restarts it, without cutting off a change that is running:
# if Claude is in the middle of a change, it waits for that change to finish first.
cd "$(dirname "$0")/.."
before=$(sha1sum package-lock.json 2>/dev/null)
git pull --ff-only origin "$(git branch --show-current)" || exit 1
# A new version can bring new packages (like the Claude sign-in panel's): add them first.
if [ "$before" != "$(sha1sum package-lock.json 2>/dev/null)" ]; then
  echo "Adding Petalship's new packages."
  npm ci --omit=dev --no-audit --no-fund || exit 1
fi
marker=/tmp/petalship-busy
running() { [ -f "$marker" ] && kill -0 "$(cat "$marker" 2>/dev/null)" 2>/dev/null; }
if running; then
  echo "A change is running. Petalship will restart as soon as it finishes."
  while running; do sleep 3; done
fi
pkill -f "node server/server.js" && echo "Restarting Petalship with the newest version."
