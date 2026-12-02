// All settings come from environment variables, so no secret ever sits in the code.
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// "KEY=value KEY2=value2" -> { KEY: 'value', KEY2: 'value2' }
export function parseEnvList(text) {
  const out = {};
  for (const part of String(text || '').split(/\s+/).filter(Boolean)) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i)] = part.slice(i + 1);
  }
  return out;
}

// GitHub Codespaces: a free cloud computer GitHub opens in the browser. Each port the builder
// uses gets its own private web address there, which only the codespace's owner can open.
export function codespaceFrom(env = process.env) {
  if (env.CODESPACES !== 'true' || !env.CODESPACE_NAME) return null;
  const domain = env.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN || 'app.github.dev';
  return { name: env.CODESPACE_NAME, domain, url: (port) => `https://${env.CODESPACE_NAME}-${port}.${domain}` };
}

// The GitHub sign-in made with the builder's "Sign in to GitHub" button (the gh tool).
// In a codespace, GitHub also sets its own GITHUB_TOKEN, but that one only reaches the
// builder's own repo, so it is left out here.
export function ghToken(env = process.env) {
  const clean = { ...env };
  delete clean.GITHUB_TOKEN;
  delete clean.GH_TOKEN;
  try {
    const out = execFileSync('gh', ['auth', 'token', '--hostname', 'github.com'], { env: clean, stdio: ['ignore', 'pipe', 'ignore'], timeout: 10000 });
    return String(out).trim();
  } catch { return ''; }
}

export function loadConfig(env = process.env) {
  const production = env.NODE_ENV === 'production';
  const codespace = codespaceFrom(env);
  // The builder starts with no app until you add or start one (PROJECT_REPO can open one first).
  const config = {
    root,
    production,
    port: Number(env.PORT) || 4000,
    // Not called "data": some apps refuse to serve any file whose path has a /data/ folder in it.
    dataDir: path.resolve(env.BUILDER_DATA_DIR || path.join(root, 'workspace')),
    password: env.BUILDER_PASSWORD || '',
    sessionSecret: env.SESSION_SECRET || '',
    provider: env.SANDBOX_PROVIDER || 'local',
    // On a laptop the builder only listens to the laptop itself, so no one else can reach it.
    host: env.HOST || '127.0.0.1',
    project: {
      repo: env.PROJECT_REPO || '',
      baseBranch: env.PROJECT_BASE_BRANCH || 'main',
      // The first time, npm ci installs exactly what the lock file says. After that, a change to the
      // add-ons only adds what changed (npm ci would delete and redo everything, which takes much longer).
      install: env.PROJECT_INSTALL || 'if [ -d node_modules ] && [ -f package-lock.json ]; then npm install --no-audit --no-fund --prefer-offline; elif [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi',
      start: env.PROJECT_START || 'npm start',
      port: Number(env.PROJECT_PORT) || 3000,
      env: parseEnvList(env.PROJECT_ENV || ''),
      // The live website that rebuilds when the base branch changes, if there is one.
      liveUrl: env.PROJECT_LIVE_URL || '',
    },
    codespace,
    // In a codespace the preview gets a fixed port, so it has a fixed web address to forward.
    previewPort: Number(env.PREVIEW_PORT) || (codespace ? 4001 : 0),
    // The share-for-feedback link (see share.js).
    sharePort: Number(env.SHARE_PORT) || (codespace ? 4002 : 0),
    // For tests only: replaces the real "claude" program with a stand-in.
    agentCommand: env.AGENT_COMMAND || '',
    // For tests only: a stand-in for Chrome when making videos.
    videoBrowserModule: env.VIDEO_BROWSER_MODULE || '',
    gitAuthor: { name: env.GIT_AUTHOR_NAME || '', email: env.GIT_AUTHOR_EMAIL || '' },
  };
  // The preview must never reach the live database.
  delete config.project.env.DATABASE_URL;
  // GitHub access: a token set by hand wins. In a codespace, the GitHub sign-in made in the builder
  // is used (read each time, briefly remembered, so signing in takes effect without a restart).
  const fixedToken = codespace ? (env.BUILDER_GITHUB_TOKEN || '') : (env.GITHUB_TOKEN || '');
  let cached = { at: 0, token: '' };
  Object.defineProperty(config, 'githubToken', {
    enumerable: true,
    get() {
      if (fixedToken || !codespace) return fixedToken;
      if (Date.now() - cached.at > 30000) cached = { at: Date.now(), token: ghToken(env) };
      return cached.token;
    },
  });
  config.forgetGithubToken = () => { cached = { at: 0, token: '' }; };
  return config;
}

export function checkConfig(config) {
  const problems = [];
  if (config.production && !config.password) problems.push('BUILDER_PASSWORD is required when NODE_ENV=production.');
  // The cloud-computer option is gone: it needed a stored Claude token, which Anthropic's rules don't allow.
  if (config.provider !== 'local') problems.push(`SANDBOX_PROVIDER "${config.provider}" is not supported. Petalship runs in a codespace or on your computer.`);
  if (config.host !== '127.0.0.1' && !config.password) problems.push('BUILDER_PASSWORD is required when the builder is reachable from other computers.');
  return problems;
}
