#!/usr/bin/env bash
# Runs once, when the codespace is made.
set -u
cd "$(dirname "$0")/.."

# Where sign-ins and your apps are kept (outside the builder's own code, so they are never published).
mkdir -p /workspaces/.builder-home 2>/dev/null || { sudo mkdir -p /workspaces/.builder-home && sudo chown "$(id -u):$(id -g)" /workspaces/.builder-home; }
mkdir -p /workspaces/.builder-home/data /workspaces/.builder-home/claude /workspaces/.builder-home/gh

echo "Installing Claude Code (its official installer)..."
curl -fsSL https://claude.ai/install.sh | bash || echo "Claude Code did not install. The builder's Sign-ins screen will say so."

echo "Installing the builder's packages..."
npm ci --omit=dev # the test-only packages are not needed to use the builder

# New apps start from templates/next-supabase. Fetching its packages now, into npm's cache,
# makes the first app's install (and so its first preview) quicker. With prebuilds on, this
# happens once on GitHub's side instead of on every new codespace.
echo "Getting the starter app's packages ready..."
warm="$(mktemp -d)" && cp templates/next-supabase/package.json "$warm/" \
  && (cd "$warm" && npm install --no-audit --no-fund --ignore-scripts >/dev/null 2>&1) \
  || echo "Could not fetch the starter's packages ahead of time. New apps still work."
rm -rf "$warm"

# Google Chrome lets Claude film videos of your app. Optional: everything else works without it.
echo "Installing Google Chrome for videos (optional)..."
npx --yes playwright-core install --with-deps chrome >/tmp/chrome-install.log 2>&1 \
  || echo "Chrome did not install, so Claude can't make videos here. Everything else works."
