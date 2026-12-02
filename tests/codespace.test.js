// The browser version (GitHub Codespaces): starting with no app, its private web addresses,
// and signing in to Claude and GitHub from the page. Stand-ins replace the real claude and gh
// tools, so nothing leaves this computer.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { codespaceFrom, loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';
import { deviceCode, firstUrl } from '../server/setup.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-cs-'));
const state = path.join(tmp, 'state');
fs.mkdirSync(state);

// Stand-in "claude": "auth status" reads a file; "auth login" prints a link and waits for the code.
const fakeClaude = path.join(tmp, 'fake-claude-auth');
fs.writeFileSync(fakeClaude, `#!/usr/bin/env node
const fs = require('node:fs'); const f = ${JSON.stringify(path.join(state, 'claude'))};
const [a, b] = process.argv.slice(2);
if (a === 'auth' && b === 'status') { const on = fs.existsSync(f); console.log(JSON.stringify(on ? { loggedIn: true, email: 'maya@example.com' } : { loggedIn: false })); process.exit(on ? 0 : 1); }
if (a === 'auth' && b === 'login') {
  console.log('Opening browser to sign in…\\nIf the browser didn\\'t open, visit:\\nhttps://claude.ai/oauth/authorize?code=true&state=abc');
  process.stdout.write('Paste code here if prompted > ');
  process.stdin.once('data', (d) => { if (String(d).trim() === 'good-code#state') { fs.writeFileSync(f, 'yes'); console.log('Login successful.'); process.exit(0); } console.error('Invalid code'); process.exit(1); });
}
`, { mode: 0o755 });

// Stand-in "gh": "api user" answers once signed in; "auth login" shows a device code, then signs in.
const fakeGh = path.join(tmp, 'fake-gh');
fs.writeFileSync(fakeGh, `#!/usr/bin/env node
const fs = require('node:fs'); const f = ${JSON.stringify(path.join(state, 'gh'))};
const args = process.argv.slice(2);
if (process.env.GITHUB_TOKEN) { console.error('must not see the codespace GITHUB_TOKEN'); process.exit(9); }
if (args[0] === 'api') { if (fs.existsSync(f)) { console.log('octo-maya'); process.exit(0); } console.error('not logged in'); process.exit(4); }
if (args[0] === 'auth' && args[1] === 'login') {
  console.error('! First copy your one-time code: AB12-CD34');
  console.error('Open this URL to continue in your web browser: https://github.com/login/device');
  setTimeout(() => { fs.writeFileSync(f, 'yes'); console.error('✓ Logged in as octo-maya'); process.exit(0); }, 400);
}
`, { mode: 0o755 });

const env = {
  CODESPACES: 'true', CODESPACE_NAME: 'shiny-space-x7', GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN: 'app.github.dev',
  GITHUB_TOKEN: 'codespace-token-for-the-builder-repo-only',
  BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local',
};
let built; let base; let port; let savedToken; let cookie = '';

before(async () => {
  // The real codespace puts its own GITHUB_TOKEN in the environment; the sign-in tools must ignore it.
  savedToken = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = env.GITHUB_TOKEN;
  const config = loadConfig(env);
  config.setupCommands = { claude: fakeClaude, gh: fakeGh };
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  port = built.server.address().port;
  base = `http://127.0.0.1:${port}`;
  // The first browser to open the page becomes the owner's browser.
  const first = await f(`${base}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(first.status, 302);
  cookie = String(first.headers.get('set-cookie')).split(';')[0];
});
after(() => {
  if (savedToken === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = savedToken;
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

// fetch() always sends the real address, so the website name is set with node:http instead.
const statusAs = async (p, host, targetPort = port) => {
  const http = await import('node:http');
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: targetPort, path: p, headers: { Host: host, cookie } }, (r) => {
      let text = ''; r.on('data', (d) => { text += d; }); r.on('end', () => resolve({ status: r.statusCode, text }));
    });
  });
};
const f = (u, o = {}) => fetch(u, { ...o, headers: { ...(o.headers || {}), cookie } });
const post = async (p, body) => {
  const res = await f(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1', cookie }, body: JSON.stringify(body || {}) });
  return { status: res.status, body: await res.json() };
};

test('knows it is in a codespace, and each port gets its private address', () => {
  const cs = codespaceFrom(env);
  assert.equal(cs.url(4000), 'https://shiny-space-x7-4000.app.github.dev');
  assert.equal(codespaceFrom({}), null);
  const config = loadConfig(env);
  assert.equal(config.previewPort, 4001);
  assert.equal(config.project.repo, '', 'no app opens by default');
});

test('the codespace\'s own GitHub token is never used for your apps', () => {
  const config = loadConfig(env);
  config.forgetGithubToken();
  assert.notEqual(config.githubToken, env.GITHUB_TOKEN);
  assert.equal(loadConfig({ ...env, BUILDER_GITHUB_TOKEN: 'set-by-hand' }).githubToken, 'set-by-hand');
  assert.equal(loadConfig({ GITHUB_TOKEN: 'laptop-token' }).githubToken, 'laptop-token', 'laptop setup unchanged');
});

test('starts with no app: the page loads and asks you to add one', async () => {
  const page = await f(`${base}/`);
  assert.equal(page.status, 200);
  const s = await (await f(`${base}/api/state`)).json();
  assert.equal(s.noProject, true);
  assert.deepEqual((await (await f(`${base}/api/projects`)).json()).projects, []);
  const chat = await post('/api/open');
  assert.equal(chat.status, 400);
  assert.match(chat.body.error, /Add an app first/);
});

test('answers its own codespace address, and still refuses other website names', async () => {
  assert.equal((await statusAs('/api/state', `shiny-space-x7-${port}.app.github.dev`)).status, 200);
  assert.equal((await statusAs('/api/state', 'evil.example.com')).status, 403);
  assert.equal((await statusAs('/api/state', `someone-else-${port}.app.github.dev`)).status, 403);
});

test('Claude sign-in from the page: Claude Code\'s own prompt in a panel, typed into directly', async () => {
  let s = await (await f(`${base}/api/setup`)).json();
  assert.equal(s.claude.signedIn, false);
  assert.equal(s.codespace, true);
  const start = await post('/api/setup/claude/start');
  assert.equal(start.status, 200);
  assert.match(start.body.url, /^https:\/\/claude\.ai\/oauth\/authorize\?/);
  // The panel shows what Claude Code printed, including its own paste prompt.
  let screen = await (await f(`${base}/api/setup/claude/screen?since=0`)).json();
  for (let i = 0; i < 20 && !/Paste code here/.test(screen.text); i++) { await new Promise((r) => setTimeout(r, 100)); screen = await (await f(`${base}/api/setup/claude/screen?since=0`)).json(); }
  assert.match(screen.text, /Paste code here if prompted/);
  assert.equal(screen.running, true);
  // The old Petalship code box is gone.
  assert.notEqual((await post('/api/setup/claude/finish', { code: 'good-code#state' })).status, 200);
  // Keystrokes go straight to Claude Code, which finishes the sign-in itself.
  assert.equal((await post('/api/setup/claude/keys', { data: 'good-code#state\r' })).status, 200);
  for (let i = 0; i < 30 && screen.running; i++) { await new Promise((r) => setTimeout(r, 100)); screen = await (await f(`${base}/api/setup/claude/screen?since=${screen.next}`)).json(); }
  assert.equal(screen.running, false);
  s = await (await f(`${base}/api/setup`)).json();
  assert.equal(s.claude.signedIn, true);
  assert.equal(s.claude.email, 'maya@example.com');
  assert.equal((await post('/api/setup/claude/keys', { data: 'x' })).status, 400, 'no sign-in waiting, nothing to type into');
});

test('GitHub sign-in from the page: a device code, then signed in by itself', async () => {
  let s = await (await f(`${base}/api/setup`)).json();
  assert.equal(s.github.signedIn, false);
  const start = await post('/api/setup/github/start');
  assert.equal(start.status, 200, JSON.stringify(start.body));
  assert.equal(start.body.code, 'AB12-CD34');
  assert.equal(start.body.url, 'https://github.com/login/device');
  for (let i = 0; i < 20 && !s.github.signedIn; i++) {
    await new Promise((r) => setTimeout(r, 150));
    s = await (await f(`${base}/api/setup`)).json();
  }
  assert.equal(s.github.signedIn, true);
  assert.equal(s.github.login, 'octo-maya');
});

test('sign-in links and codes are read from the tools\' own wording', () => {
  assert.equal(firstUrl('visit:\nhttps://claude.ai/oauth/authorize?x=1).', 'claude.ai'), 'https://claude.ai/oauth/authorize?x=1');
  assert.equal(deviceCode('! First copy your one-time code: 9F3A-K2LM'), '9F3A-K2LM');
  assert.equal(deviceCode('nothing here'), null);
});

test('the preview answers its own codespace address and gives the builder\'s address to the select script', async () => {
  const { startPreviewProxy } = await import('../server/preview-proxy.js');
  const http = await import('node:http');
  const app = http.createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<html><body>hi</body></html>'); });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const proxy = await startPreviewProxy({
    getAppPort: () => app.address().port, getBuilderPort: () => 4000,
    builderOrigins: () => ['https://shiny-space-x7-4000.app.github.dev'],
    allowedHosts: () => ['shiny-space-x7-4001.app.github.dev'],
  });
  try {
    const ok = await statusAs('/', 'shiny-space-x7-4001.app.github.dev', proxy.port);
    assert.equal(ok.status, 200);
    assert.match(ok.text, /__builder\/picker\.js/);
    assert.equal((await statusAs('/', 'evil.example.com', proxy.port)).status, 403);
    const script = await (await fetch(`http://127.0.0.1:${proxy.port}/__builder/picker.js`)).text();
    assert.match(script, /\["https:\/\/shiny-space-x7-4000\.app\.github\.dev"\]/);
    assert.doesNotMatch(script, /__BUILDER_ORIGINS__/);
  } finally { proxy.close(); app.close(); }
});

test('the preview passes its own page\'s requests on as the app\'s own, so Next.js does not block its dev files', async () => {
  const { startPreviewProxy, asLocalOrigin } = await import('../server/preview-proxy.js');
  const http = await import('node:http');
  let seen = null;
  const app = http.createServer((q, r) => { seen = { origin: q.headers.origin, referer: q.headers.referer }; r.end('ok'); });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const appPort = app.address().port;
  const host = 'shiny-space-x7-4001.app.github.dev';
  const proxy = await startPreviewProxy({ getAppPort: () => appPort, getBuilderPort: () => 4000, allowedHosts: () => [host] });
  const ask = (headers) => new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: proxy.port, path: '/_next/static/chunks/main.js', headers: { Host: host, ...headers } }, (r) => { r.resume(); r.on('end', resolve); });
  });
  try {
    await ask({ Origin: `https://${host}`, Referer: `https://${host}/history?x=1` });
    assert.equal(seen.origin, `http://localhost:${appPort}`);
    assert.equal(seen.referer, `http://localhost:${appPort}/history?x=1`);
    await ask({ Origin: 'https://evil.example.com', Referer: 'https://evil.example.com/page' });
    assert.equal(seen.origin, 'https://evil.example.com');
    assert.equal(seen.referer, 'https://evil.example.com/page');
    const h = asLocalOrigin({ origin: 'not a url' }, host, 3000);
    assert.equal(h.origin, 'not a url');
  } finally { proxy.close(); app.close(); }
});

test('the preview tells the builder page whether this browser is signed in to it, and /connect closes itself or goes back', async () => {
  const { startPreviewProxy } = await import('../server/preview-proxy.js');
  const http = await import('node:http');
  let appHits = 0;
  const app = http.createServer((q, r) => { appHits += 1; r.end('app'); });
  await new Promise((r) => app.listen(0, '127.0.0.1', r));
  const builder = 'https://shiny-space-x7-4000.app.github.dev';
  const proxy = await startPreviewProxy({ getAppPort: () => app.address().port, getBuilderPort: () => 4000, builderOrigins: () => [builder] });
  try {
    const at = (p, headers = {}) => fetch(`http://127.0.0.1:${proxy.port}${p}`, { headers, redirect: 'manual' });
    const ping = await at('/__builder/ping', { Origin: builder });
    assert.equal(ping.status, 200);
    assert.deepEqual(await ping.json(), { ok: true });
    assert.equal(ping.headers.get('access-control-allow-origin'), builder);
    assert.equal(ping.headers.get('access-control-allow-credentials'), 'true');
    // Other websites can't read the answer.
    const other = await at('/__builder/ping', { Origin: 'https://evil.example.com' });
    assert.equal(other.headers.get('access-control-allow-origin'), null);
    // /connect closes the small window the builder opened, or else goes back to the builder's own
    // address only, never one from the link.
    const back = await at('/__builder/connect?to=https://evil.example.com');
    assert.equal(back.status, 200);
    const page = await back.text();
    assert.match(page, /window\.close\(\)/);
    assert.ok(page.includes(`location.replace("${builder}/")`));
    assert.ok(!page.includes('evil.example.com'));
    assert.equal(appHits, 0, 'neither reaches the app');
  } finally { proxy.close(); app.close(); }
});

test('only the owner\'s browser gets in, even if the address were made public', async () => {
  const stranger = await fetch(`${base}/`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(stranger.status, 403);
  assert.match(await stranger.text(), /linked to another browser/);
  assert.equal((await fetch(`${base}/api/setup`)).status, 401);
  assert.equal((await fetch(`${base}/api/state`, { headers: { cookie: 'builder_device=guess' } })).status, 401);
  const wrongKey = await fetch(`${base}/?key=${'0'.repeat(64)}`, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(wrongKey.status, 403);
  // Your own second browser joins with the link printed in the codespace's terminal.
  const link = built.auth.device.joinLink(base);
  const join = await fetch(link, { headers: { Accept: 'text/html' }, redirect: 'manual' });
  assert.equal(join.status, 302);
  assert.equal(String(join.headers.get('set-cookie')).split(';')[0], cookie);
  assert.match(String(join.headers.get('set-cookie')), /HttpOnly; Secure; SameSite=Lax/);
});
