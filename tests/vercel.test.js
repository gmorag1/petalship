// Go live on Vercel and your own web address. A stand-in for Vercel's API answers the way its
// documentation describes, and a local git folder stands in for GitHub, so nothing leaves this
// computer. What the real Vercel does can only be checked with a real account.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { buildAgentCommand } from '../server/agent.js';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';
import { cleanDomain, createVercel, isApex, vercelName } from '../server/vercel.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-vercel-'));
const TOKEN = 'AbCdEfGh0123456789IjKlMnOp';

// A pretend Vercel: keeps projects, settings, files and builds in memory.
function fakeVercel({ failBuild = false } = {}) {
  const v = { calls: [], projects: {}, env: [], uploads: {}, deployments: {}, domains: {}, failBuild };
  const reply = (status, data) => new Response(data === undefined ? '' : JSON.stringify(data), { status });
  v.fetch = async (url, opts = {}) => {
    const u = new URL(url);
    const route = `${opts.method || 'GET'} ${u.pathname}`;
    v.calls.push({ route, query: u.search, headers: opts.headers || {}, body: opts.body });
    if (opts.headers.Authorization !== `Bearer ${TOKEN}`) return reply(403, { error: { message: 'Not authorized' } });
    let m;
    if (route === 'GET /v2/user') return reply(200, { user: { username: 'maya' } });
    if ((m = route.match(/^GET \/v9\/projects\/([^/]+)$/))) {
      const p = Object.values(v.projects).find((x) => x.id === m[1] || x.name === m[1]);
      return p ? reply(200, p) : reply(404, { error: { message: 'Not found' } });
    }
    if (route === 'POST /v11/projects') {
      const body = JSON.parse(opts.body);
      const p = { id: `prj_${body.name}`, name: body.name, framework: body.framework };
      v.projects[p.id] = p;
      return reply(200, p);
    }
    if ((m = route.match(/^POST \/v10\/projects\/([^/]+)\/env$/))) {
      for (const item of JSON.parse(opts.body)) {
        v.env = v.env.filter((e) => e.key !== item.key);
        v.env.push(item);
      }
      return reply(201, { created: [], failed: [] });
    }
    if (route === 'POST /v2/files') {
      const sha = crypto.createHash('sha1').update(opts.body).digest('hex');
      if (sha !== opts.headers['x-vercel-digest']) return reply(400, { error: { message: 'Digest is not valid' } });
      v.uploads[sha] = opts.body;
      return reply(200, {});
    }
    if (route === 'POST /v13/deployments') {
      const body = JSON.parse(opts.body);
      for (const f of body.files) if (!v.uploads[f.sha]) return reply(400, { error: { message: `missing ${f.file}` } });
      const p = v.projects[body.project];
      const d = { id: `dpl_${Object.keys(v.deployments).length + 1}`, url: `${p.name}-abc123.vercel.app`, readyState: 'QUEUED', body, polls: 0 };
      v.deployments[d.id] = d;
      return reply(200, { id: d.id, url: d.url, readyState: d.readyState });
    }
    if ((m = route.match(/^GET \/v13\/deployments\/([^/]+)$/))) {
      const d = v.deployments[m[1]];
      d.polls += 1;
      if (d.polls >= 2) d.readyState = v.failBuild ? 'ERROR' : 'READY';
      const p = v.projects[d.body.project];
      return reply(200, { id: d.id, url: d.url, readyState: d.readyState, alias: d.readyState === 'READY' ? [`${p.name}-git-main.vercel.app`, `${p.name}.vercel.app`] : [], errorMessage: v.failBuild ? 'Module not found' : null });
    }
    if ((m = route.match(/^POST \/v10\/projects\/([^/]+)\/domains$/))) {
      const { name } = JSON.parse(opts.body);
      if (name === 'taken.com') return reply(409, { error: { message: 'in use' } });
      v.domains[name] = { verified: false };
      return reply(200, { name, verified: false, verification: [{ type: 'TXT', domain: `_vercel.${name.split('.').slice(-2).join('.')}`, value: 'vc-domain-verify=abc', reason: 'pending' }] });
    }
    if ((m = route.match(/^POST \/v9\/projects\/([^/]+)\/domains\/([^/]+)\/verify$/))) {
      const d = v.domains[decodeURIComponent(m[2])];
      return reply(200, { verified: Boolean(d && d.verified) });
    }
    if ((m = route.match(/^GET \/v6\/domains\/([^/]+)\/config$/))) {
      const d = v.domains[decodeURIComponent(m[1])] || {};
      return reply(200, {
        misconfigured: !d.verified, configuredBy: d.verified ? 'CNAME' : null,
        recommendedIPv4: [{ rank: 2, value: ['76.76.21.21'] }, { rank: 1, value: ['216.198.79.1'] }],
        recommendedCNAME: [{ rank: 1, value: 'd1d4fc829fe7bc7c.vercel-dns-017.com.' }],
      });
    }
    return reply(404, { error: { message: `no route ${route}` } });
  };
  return v;
}
const quick = (v, token = TOKEN) => createVercel({ token, fetchImpl: v.fetch, sleep: async () => {}, pollMs: 0 });

test('names and web addresses are tidied, and bad ones are explained', () => {
  assert.equal(vercelName('https://github.com/maya/Maya_Yoga.git'), 'maya_yoga');
  assert.equal(cleanDomain(' https://Shop.Example.com/about '), 'shop.example.com');
  assert.throws(() => cleanDomain('not a domain'), /web address you own/);
  assert.throws(() => cleanDomain('maya.vercel.app'), /Vercel's own/);
  assert.equal(isApex('example.com'), true);
  assert.equal(isApex('shop.co.uk'), true);
  assert.equal(isApex('www.example.com'), false);
});

test('going live makes the project once, sends every file, sets the settings and waits for the build', async () => {
  const v = fakeVercel();
  const vercel = quick(v);
  assert.deepEqual(await vercel.whoami(), { username: 'maya' });
  const id = await vercel.ensureProject('maya-yoga');
  assert.equal(await vercel.ensureProject('maya-yoga', id), id, 'the same project the second time');
  assert.equal(v.calls.filter((c) => c.route === 'POST /v11/projects').length, 1);
  await vercel.setSettings(id, { NEXT_PUBLIC_SUPABASE_URL: 'https://x.supabase.co', STRIPE_SECRET_KEY: 'k', EMPTY: '' });
  assert.deepEqual(v.env.map((e) => [e.key, e.type]), [['NEXT_PUBLIC_SUPABASE_URL', 'plain'], ['STRIPE_SECRET_KEY', 'encrypted']]);
  const events = [];
  const out = await vercel.deploy({ projectId: id, name: 'maya-yoga', files: [{ file: 'app/page.jsx', data: Buffer.from('hi') }], emit: (e) => events.push(e) });
  assert.equal(out.url, 'https://maya-yoga.vercel.app', 'the project\'s own address, not a one-off one');
  const made = v.calls.find((c) => c.route === 'POST /v13/deployments');
  assert.equal(JSON.parse(made.body).target, 'production');
  assert.ok(events.some((e) => e.text === 'Vercel is building the live site'));
});

test('a failed build, a bad token and a taken address are each explained', async () => {
  const v = fakeVercel({ failBuild: true });
  const vercel = quick(v);
  const id = await vercel.ensureProject('shop');
  await assert.rejects(vercel.deploy({ projectId: id, name: 'shop', files: [] }), /live build failed on Vercel.*Module not found/);
  await assert.rejects(quick(v, 'wrong-token-1234567890').whoami(), (err) => err.needs === 'vercel' && /turned the access token down/.test(err.message));
  await assert.rejects(vercel.addDomain(id, 'taken.com'), /already used by another Vercel project/);
});

test('your own web address: the records to add come from Vercel, then it shows as working', async () => {
  const v = fakeVercel();
  const vercel = quick(v);
  const id = await vercel.ensureProject('shop');
  const apex = await vercel.addDomain(id, 'myshop.com');
  assert.equal(apex.working, false);
  assert.deepEqual(apex.records[0], { type: 'A', name: '@', value: '216.198.79.1' }, 'the rank 1 address');
  assert.deepEqual(apex.records[1], { type: 'TXT', name: '_vercel.myshop.com', value: 'vc-domain-verify=abc' });
  const sub = await vercel.addDomain(id, 'www.myshop.com');
  assert.deepEqual(sub.records[0], { type: 'CNAME', name: 'www', value: 'd1d4fc829fe7bc7c.vercel-dns-017.com.' });
  v.domains['myshop.com'].verified = true;
  const now = await vercel.checkDomain(id, 'myshop.com');
  assert.equal(now.working, true);
});

test('Claude Code may not read or change the Vercel sign-in', () => {
  const cmd = buildAgentCommand({ config: { provider: 'local', root: '/opt/builder', vercelFile: '/data/vercel.json' }, promptFile: '/p', systemFile: '/s', cwd: '/w' });
  assert.match(cmd, /'Read\(\/\/data\/vercel\.json\)'/);
  assert.match(cmd, /'Edit\(\/\/data\/vercel\.json\)'/);
});

// ----- The page's buttons, end to end -----
let built;
let base;
let fake;
let remote;
const post = async (p, body) => {
  const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok || (res.headers.get('content-type') || '').includes('application/json')) return { status: res.status, ...JSON.parse(text) };
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'maya-yoga', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), '.book-button { background: blue; }\n');
  fs.writeFileSync(path.join(src, '.env.local'), 'SECRET=never-sent\n');
  fs.writeFileSync(path.join(src, 'server.js'), 'require(\'node:http\').createServer((q, r) => r.end(\'<html><body>Maya</body></html>\')).listen(process.env.PORT);');
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: src });
  remote = path.join(tmp, 'maya-yoga.git');
  execSync(`git clone -q --bare ${src} ${remote}`);
  fake = fakeVercel();
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: '',
    PROJECT_INSTALL: 'true', AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
    GIT_AUTHOR_NAME: 'Builder Test', GIT_AUTHOR_EMAIL: 'builder@example.com',
  });
  config.vercelFactory = (token) => quick(fake, token);
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
  const added = await post('/api/projects/add', { repo: remote, name: 'Maya Yoga', start: 'node server.js', port: 5300 + Math.floor(Math.random() * 100), host: 'vercel' });
  assert.equal(added.status, 200, added.error);
  const switched = await post('/api/projects/switch', { id: added.project.id });
  assert.equal(switched.status, 200, switched.error);
  await post('/api/open');
});

after(async () => {
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Go live asks for Vercel first, then puts the change on main and online', async () => {
  const refused = await post('/api/golive');
  assert.equal(refused.status, 400);
  assert.equal(refused.needs, 'vercel');
  assert.equal((await post('/api/vercel', { token: 'short' })).status, 400);
  assert.equal((await post('/api/vercel', { token: 'WrongWrongWrong12345' })).status, 400, 'a token Vercel turns down is not saved');
  const connected = await post('/api/vercel', { token: TOKEN });
  assert.deepEqual({ connected: connected.connected, account: connected.account }, { connected: true, account: 'maya' });
  assert.equal(fs.statSync(built.config.vercelFile).mode & 0o777, 0o600);

  await post('/api/chat', { text: 'make the Book button green' });
  // This app has a .env.local file saved in it, so the security check stops Go live first.
  const stopped = await post('/api/golive');
  const sec = stopped.find((e) => e.type === 'security');
  assert.ok(sec && sec.blocked, 'the security check stops it');
  assert.ok(sec.result.findings.some((f) => f.file === '.env.local' && f.level === 'fix'));
  assert.ok(stopped.some((e) => e.type === 'error' && /Nothing was sent/.test(e.text)));
  assert.ok(!stopped.some((e) => e.type === 'live'));
  // "Go live anyway" after reading the list.
  const events = await post('/api/golive', { acceptRisks: true });
  const live = events.find((e) => e.type === 'live');
  assert.ok(live, JSON.stringify(events.filter((e) => e.type === 'error')));
  assert.equal(live.url, 'https://maya-yoga.vercel.app');
  assert.equal(live.vercel, true);
  assert.match(execSync(`git --git-dir=${remote} show main:web/styles.css`).toString(), /green/, 'the change is on main on GitHub');

  const sent = Object.values(fake.deployments)[0].body.files.map((f) => f.file).sort();
  assert.ok(sent.includes('server.js') && sent.includes('web/styles.css'));
  assert.ok(!sent.includes('.env.local'), '.env files never go to Vercel');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.liveUrl, 'https://maya-yoga.vercel.app');
  assert.equal(state.wentLive, true);

  // Go live again with nothing new puts the same code online again (for example after a failed build).
  const again = await post('/api/golive');
  assert.ok(again.find((e) => e.type === 'live'), JSON.stringify(again.filter((e) => e.type === 'error')));
  assert.equal(Object.keys(fake.deployments).length, 2);
  assert.equal(fake.calls.filter((c) => c.route === 'POST /v11/projects').length, 1, 'the Vercel project is made only once');
});

test('your own web address can be added after going live, and checked again later', async () => {
  assert.match((await post('/api/domain', { domain: 'nope' })).error, /web address you own/);
  const added = await post('/api/domain', { domain: 'https://www.MayaYoga.com/' });
  assert.equal(added.status, 200, added.error);
  assert.equal(added.domain, 'www.mayayoga.com');
  assert.equal(added.records[0].type, 'CNAME');
  assert.equal((await (await fetch(`${base}/api/state`)).json()).domain, 'www.mayayoga.com');
  fake.domains['www.mayayoga.com'].verified = true;
  const checked = await post('/api/domain/check');
  assert.equal(checked.working, true);
});
