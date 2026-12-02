// Keeps the builder's own keys away from your app. The app, its packages (which can run their
// own install scripts) and Claude Code's commands start with every key below blanked out, so a
// bad package can't read your GitHub sign-in, the builder's password or a cloud key from them.
const NAMED = [
  'GITHUB_TOKEN', 'GH_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_CODESPACE_TOKEN', 'BUILDER_GITHUB_TOKEN',
  'BUILDER_PASSWORD', 'SESSION_SECRET', 'DAYTONA_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'ANTHROPIC_API_KEY',
];
const LOOKS_SECRET = /(TOKEN|SECRET|PASSWORD|PASSWD|_KEY)$/i;

export function hiddenSecrets(env = process.env) {
  const out = {};
  for (const name of NAMED) out[name] = '';
  for (const name of Object.keys(env)) if (LOOKS_SECRET.test(name)) out[name] = '';
  return out;
}
