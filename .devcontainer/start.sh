#!/usr/bin/env bash
# Runs every time the codespace starts: starts the builder in the background.
cd "$(dirname "$0")/.."
export PATH="$HOME/.local/bin:$PATH"   # where Claude Code's installer puts it

# Already running (for example after a page reload)? Then there is nothing to do.
if curl -s -o /dev/null http://127.0.0.1:4000/; then exit 0; fi

# If the builder ever stops by itself, start it again a few seconds later.
setsid nohup bash -c 'while :; do npm start; echo "Petalship stopped. Starting it again..."; sleep 3; done' >/tmp/petalship.log 2>&1 < /dev/null &
for _ in $(seq 1 30); do
  curl -s -o /dev/null http://127.0.0.1:4000/ && { echo "Petalship is running."; exit 0; }
  sleep 1
done
echo "The builder did not start. See /tmp/petalship.log"
