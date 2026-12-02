#!/usr/bin/env bash
# Runs each time this codespace's screen opens: starts the builder if it isn't running, shows
# the link to open it, then keeps showing what the builder does. GitHub counts output here as
# "in use", so the codespace stays on while you work in the builder's tab.
cd "$(dirname "$0")/.."
bash .devcontainer/start.sh
touch /tmp/petalship.log
if [ -n "${CODESPACE_NAME:-}" ]; then
  link="https://${CODESPACE_NAME}-4000.${GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN:-app.github.dev}"
  printf '\n  Petalship is ready: %s\n\n' "$link"
fi
# The link for adding another browser of yours (the builder prints it when it starts).
grep -h "Open the builder in another browser" /tmp/petalship.log | tail -n 1
echo
exec tail -n 0 -F /tmp/petalship.log
