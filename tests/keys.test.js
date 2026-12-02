// One-click additions and each app's own keys: what is accepted and refused, where the keys are
// kept, that the preview gets them and Claude Code never does. A local git folder stands in for
// GitHub and a stand-in for Claude Code does the building, so nothing leaves this computer.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { ADD_REQUESTS, checkKeys, createAppKeys } from '../server/appkeys.js';
import { buildAgentCommand } from '../server/agent.js';
import { loadConfig } from '../server/config.js';
import { scanPatch } from '../server/scan.js';
import { createBuilderServer } from '../server/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-keys-'));
const jwt = (payload) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2lnbmF0dXJlc2lnbmF0dXJl`;
// Made-up keys in the right shape. They are split so this file never looks like it holds a key.
const fake = (...parts) => parts.join('_');
const DB = { url: 'https://abcdefghijklmnopqrst.supabase.co', key: fake('sb', 'publishable', 'AbCdEfGhIjKlMnOp') };
const PAY = { publishable: fake('pk', 'test', 'AbCdEfGhIjKlMnOp'), secret: fake('sk', 'test', 'QrStUvWxYz012345') };

test('database keys: the public key is taken, the admin key and odd addresses are refused', () => {
  assert.deepEqual(checkKeys('database', { url: `${DB.url}/`, key: DB.key }), { NEXT_PUBLIC_SUPABASE_URL: DB.url, NEXT_PUBLIC_SUPABASE_ANON_KEY: DB.key });
  assert.ok(checkKeys('database', { url: DB.url, key: jwt({ role: 'anon' }) }), 'the older anon key works too');
  assert.equal(checkKeys('database', { url: `${DB.url}/rest/v1/`, key: DB.key }).NEXT_PUBLIC_SUPABASE_URL, DB.url, 'the longer API address Supabase shows works too');
  assert.throws(() => checkKeys('database', { url: DB.url, key: fake('sb', 'secret', 'AbCdEfGhIjKlMnOp') }), /admin/);
  assert.throws(() => checkKeys('database', { url: DB.url, key: jwt({ role: 'service_role' }) }), /admin/);
  assert.throws(() => checkKeys('database', { url: 'https://evil.example.com', key: DB.key }), /should look like/);
  assert.throws(() => checkKeys('database', { url: 'http://abcdefghijklmnopqrst.supabase.co', key: DB.key }), /should look like/);
  assert.throws(() => checkKeys('database', { url: DB.url, key: 'hello' }), /publishable key/);
});

test('payment keys: test mode only, live keys are refused', () => {
  assert.deepEqual(checkKeys('payments', PAY), { NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: PAY.publishable, STRIPE_SECRET_KEY: PAY.secret });
  assert.ok(checkKeys('payments', { ...PAY, secret: fake('rk', 'test', 'QrStUvWxYz012345') }), 'a restricted test key works');
  assert.throws(() => checkKeys('payments', { ...PAY, secret: fake('sk', 'live', 'QrStUvWxYz012345') }), /live Stripe keys/);
  assert.throws(() => checkKeys('payments', { ...PAY, publishable: fake('pk', 'live', 'AbCdEfGhIjKlMnOp') }), /live Stripe keys/);
  assert.throws(() => checkKeys('payments', { publishable: PAY.secret, secret: PAY.publishable }), /pk_test_/);
  assert.throws(() => checkKeys('nope', {}), /Unknown/);
});

test('keys are kept in a file only you can read, one set per app, and the page sees no secret', () => {
  const keys = createAppKeys(path.join(tmp, 'store'));
  keys.set('maya', 'database', DB);
  keys.set('maya', 'payments', PAY);
  keys.set('shop', 'payments', PAY);
  assert.equal(fs.statSync(keys.file).mode & 0o777, 0o600);
  assert.equal(keys.get('maya').STRIPE_SECRET_KEY, PAY.secret);
  const summary = keys.summary('maya');
  assert.deepEqual(summary, { database: { connected: true, url: DB.url }, payments: { connected: true, mode: 'test' } });
  assert.doesNotMatch(JSON.stringify(summary), /sk_test|sb_publishable/);
  keys.remove('maya', 'payments');
  assert.equal(keys.summary('maya').payments.connected, false);
  assert.equal(keys.summary('maya').database.connected, true, 'removing payments leaves the database');
  keys.forget('shop');
  assert.deepEqual(keys.get('shop'), {});
});

test('a Stripe test secret key or webhook secret in the code is stopped before GitHub', () => {
  const patch = (line) => `diff --git a/lib/pay.js b/lib/pay.js\n--- a/lib/pay.js\n+++ b/lib/pay.js\n@@ -0,0 +1 @@\n+${line}\n`;
  assert.match(scanPatch(patch(`const s = '${PAY.secret}'`))[0].what, /Stripe test secret key/);
  assert.match(scanPatch(patch(`const w = '${fake('whsec', 'AbCdEfGhIjKlMnOpQrSt')}'`))[0].what, /webhook secret/);
  assert.equal(scanPatch(patch(`const p = '${PAY.publishable}'`)).length, 0, 'the publishable key is meant to be public');
});

test('Claude Code may not read or change the keys file, or the running preview\'s settings', () => {
  const cmd = buildAgentCommand({ config: { provider: 'local', root: '/opt/builder', keysFile: '/data/app-keys.json' }, promptFile: '/p', systemFile: '/s', cwd: '/w' });
  assert.match(cmd, /'Read\(\/\/data\/app-keys\.json\)'/);
  assert.match(cmd, /'Edit\(\/\/data\/app-keys\.json\)'/);
  assert.match(cmd, /'Read\(\/\/proc\/\*\*\)'/);
});

test('the one-click requests ask for safe, server-only payments and private rows', () => {
  assert.match(ADD_REQUESTS.signin, /row level security/);
  assert.match(ADD_REQUESTS.payments, /only ever be used on the server/);
  assert.match(ADD_REQUESTS.payments, /test mode/);
});

// ----- The page's buttons, end to end -----
let built;
let base;
const action = async (p, body) => {
  const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) return { status: res.status, ...JSON.parse(text) };
  return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
};

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), 'body { color: black; }\n');
  // The sample app says which of its keys it can see.
  fs.writeFileSync(path.join(src, 'server.js'), `require('node:http').createServer((q, r) => r.end(JSON.stringify({
      db: process.env.NEXT_PUBLIC_SUPABASE_URL || '', stripe: Boolean(process.env.STRIPE_SECRET_KEY) }))).listen(process.env.PORT);`);
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: src });
  execSync(`git clone -q --bare ${src} ${path.join(tmp, 'app.git')}`);
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: path.join(tmp, 'app.git'),
    PROJECT_PORT: String(4890 + Math.floor(Math.random() * 100)), PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
    GIT_AUTHOR_NAME: 'Builder Test', GIT_AUTHOR_EMAIL: 'builder@example.com',
  });
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
});

after(async () => {
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('Add asks for the keys it needs first, and the preview restarts with them', async () => {
  const opened = await action('/api/open');
  const preview = opened.find((e) => e.type === 'ready').preview;
  assert.deepEqual(JSON.parse(await (await fetch(preview)).text()), { db: '', stripe: false });

  const refused = await action('/api/add', { what: 'signin' });
  assert.equal(refused.status, 400);
  assert.equal(refused.needs, 'database');
  assert.equal((await action('/api/add', { what: 'payments' })).needs, 'payments');
  assert.equal((await action('/api/add', { what: 'nothing' })).status, 400);

  const bad = await action('/api/keys', { kind: 'payments', ...PAY, secret: fake('sk', 'live', 'QrStUvWxYz012345') });
  assert.match(bad.error, /live Stripe keys/);

  const saved = await action('/api/keys', { kind: 'database', ...DB });
  assert.deepEqual(saved.find((e) => e.type === 'keys').keys.database, { connected: true, url: DB.url });
  const ready = saved.find((e) => e.type === 'ready');
  assert.ok(ready, JSON.stringify(saved));
  assert.deepEqual(JSON.parse(await (await fetch(ready.preview)).text()), { db: DB.url, stripe: false });
  const onDisk = JSON.parse(fs.readFileSync(built.config.keysFile, 'utf8'));
  assert.equal(Object.values(onDisk)[0].NEXT_PUBLIC_SUPABASE_ANON_KEY, DB.key);

  const added = await action('/api/add', { what: 'signin' });
  assert.ok(added.find((e) => e.type === 'done'), JSON.stringify(added));
  // Claude Code's run never gets the keys: they live only in the preview's settings.
  assert.doesNotMatch(JSON.stringify(added), /sb_publishable/);

  const removed = await action('/api/keys', { kind: 'database', remove: true });
  assert.equal(removed.find((e) => e.type === 'keys').keys.database.connected, false);
  const after2 = removed.find((e) => e.type === 'ready');
  assert.deepEqual(JSON.parse(await (await fetch(after2.preview)).text()), { db: '', stripe: false });
  assert.deepEqual((await (await fetch(`${base}/api/keys`)).json()).database, { connected: false });
});
