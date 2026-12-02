// Automatic database setup: one Supabase access token lets Petalship make each app's database,
// fill in its address and key, and run its setup files. Supabase is a stand-in here, so nothing
// leaves this computer.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { GUIDES, checkSupabaseToken, createDbSetup, createSupabaseStore, migrationFiles, projectRef } from '../server/dbsetup.js';
import { buildAgentCommand } from '../server/agent.js';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-db-'));
// Made-up keys in the right shape, split so this file never looks like it holds one.
const fake = (...parts) => parts.join('_');
const TOKEN = fake('sbp', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0');
const PUB = fake('sb', 'publishable', 'AbCdEfGhIjKlMnOp');
const REF = 'qwertyuiopasdfghjklz';

// A pretend Supabase: remembers every call and the SQL it was asked to run.
function fakeSupabase({ orgs = [{ slug: 'mayas-org', name: 'Maya' }], create = null, keys = null, startAfter = 1, token = TOKEN } = {}) {
  const calls = [];
  const sql = [];
  const ran = new Set();
  let polls = 0;
  let keyList = keys || [{ name: 'anon', type: 'legacy', api_key: 'eyJ.anon.key' }, { name: 'service_role', type: 'legacy', api_key: 'eyJ.admin.key' }, { name: 'default', type: 'publishable', api_key: PUB }];
  const reply = (status, body) => ({ status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    calls.push({ method: opts.method, path: u.pathname + u.search, body });
    if (opts.headers.Authorization !== `Bearer ${token}`) return reply(401, { message: 'Unauthorized' });
    const p = u.pathname;
    if (p === '/v1/projects' && opts.method === 'GET') return reply(200, []);
    if (p === '/v1/organizations') return reply(200, orgs);
    if (p === '/v1/projects' && opts.method === 'POST') return create ? reply(...create) : reply(201, { ref: REF, status: 'COMING_UP' });
    if (p === `/v1/projects/${REF}` && opts.method === 'GET') { polls += 1; return reply(200, { ref: REF, status: polls > startAfter ? 'ACTIVE_HEALTHY' : 'COMING_UP' }); }
    if (p === `/v1/projects/${REF}/health`) return reply(200, [{ name: 'db', status: 'ACTIVE_HEALTHY' }, { name: 'rest', status: 'ACTIVE_HEALTHY' }]);
    if (p === `/v1/projects/${REF}/api-keys` && opts.method === 'GET') return reply(200, keyList);
    if (p === `/v1/projects/${REF}/api-keys` && opts.method === 'POST') { keyList = [...keyList, { name: body.name, type: body.type, api_key: PUB }]; return reply(201, {}); }
    if (p === `/v1/projects/${REF}/database/query`) {
      sql.push(body.query);
      if (/select name from public\.petalship_migrations/.test(body.query)) return reply(201, [...ran].map((name) => ({ name })));
      const m = body.query.match(/insert into public\.petalship_migrations \(name\) values \('([^']+)'\)/);
      if (m) ran.add(m[1]);
      return reply(201, []);
    }
    return reply(404, { message: 'not found' });
  };
  return { fetchImpl, calls, sql, ran };
}

test('only a Supabase access token is taken, never a project key', () => {
  assert.equal(checkSupabaseToken(` ${TOKEN} `), TOKEN);
  assert.throws(() => checkSupabaseToken(PUB), /access token instead/);
  assert.throws(() => checkSupabaseToken(fake('sb', 'secret', 'AbCdEfGhIjKlMnOp')), /access token instead/);
  assert.throws(() => checkSupabaseToken('hello'), /starts with sbp_/);
  assert.equal(projectRef(`https://${REF}.supabase.co`), REF);
  assert.equal(projectRef('https://evil.example.com'), null);
});

test('the token is kept in a file only you can read, and Claude Code may not open it', () => {
  const store = createSupabaseStore(path.join(tmp, 'store'));
  store.save(TOKEN);
  assert.equal(store.token(), TOKEN);
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);
  store.remove();
  assert.equal(store.token(), '');
  const cmd = buildAgentCommand({ config: { provider: 'local', root: '/opt/builder', supabaseFile: '/data/supabase.json' }, promptFile: '/p', systemFile: '/s', cwd: '/w' });
  assert.match(cmd, /'Read\(\/\/data\/supabase\.json\)'/);
  assert.match(cmd, /'Edit\(\/\/data\/supabase\.json\)'/);
});

test('each setup file runs once, in order, and a second run skips them', async () => {
  const sb = fakeSupabase();
  const db = createDbSetup({ token: TOKEN, fetchImpl: sb.fetchImpl });
  const files = [{ name: '20261128120000_create_bookings.sql', sql: 'create table bookings (id int)' }, { name: '20261129120000_add_notes.sql', sql: "alter table bookings add column note text default 'it''s';" }];
  const seen = [];
  assert.deepEqual(await db.migrate({ url: `https://${REF}.supabase.co`, files, emit: (e) => seen.push(e.text) }), files.map((f) => f.name));
  assert.ok(seen.some((t) => /create bookings/.test(t)), seen.join('|'));
  assert.match(sb.sql[0], /create table if not exists public\.petalship_migrations/);
  assert.match(sb.sql[0], /enable row level security/);
  assert.ok(sb.sql.some((q) => /create table bookings \(id int\);\ninsert into public\.petalship_migrations/.test(q)), 'the file and its record go in one request');
  assert.match(sb.sql.at(-1), /notify pgrst/);
  assert.deepEqual(await db.migrate({ url: `https://${REF}.supabase.co`, files }), []);
});

test('the setup files are read from supabase/migrations, in name order', () => {
  const dir = path.join(tmp, 'mig');
  fs.mkdirSync(path.join(dir, 'supabase', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'supabase', 'migrations', '2_b.sql'), 'b');
  fs.writeFileSync(path.join(dir, 'supabase', 'migrations', '1_a.sql'), 'a');
  fs.writeFileSync(path.join(dir, 'supabase', 'migrations', 'notes.txt'), 'x');
  assert.deepEqual(migrationFiles(dir).map((f) => f.name), ['1_a.sql', '2_b.sql']);
  assert.deepEqual(migrationFiles(path.join(tmp, 'none')), []);
});

test('one click makes the database, waits for it, and hands back its address and publishable key', async () => {
  const sb = fakeSupabase({ startAfter: 2 });
  const db = createDbSetup({ token: TOKEN, fetchImpl: sb.fetchImpl });
  const made = await db.createDatabase({ name: 'maya-yoga', pollMs: 0 });
  assert.deepEqual({ url: made.url, key: made.key }, { url: `https://${REF}.supabase.co`, key: PUB });
  const create = sb.calls.find((c) => c.method === 'POST' && c.path === '/v1/projects');
  assert.equal(create.body.organization_slug, 'mayas-org');
  assert.equal(create.body.name, 'maya-yoga');
  assert.ok(create.body.db_pass.length >= 24, 'a strong random database password');
  assert.deepEqual(create.body.region_selection, { type: 'smartGroup', code: 'americas' });
  assert.ok(sb.calls.filter((c) => c.path === `/v1/projects/${REF}`).length >= 3, 'it waited for the database to start');
  assert.ok(!JSON.stringify(made).includes('admin'), 'the admin key is never handed back');
});

test('a missing publishable key is made, and the old anon key is the last resort', async () => {
  const sb = fakeSupabase({ keys: [{ name: 'service_role', type: 'legacy', api_key: 'eyJ.admin.key' }] });
  const made = await createDbSetup({ token: TOKEN, fetchImpl: sb.fetchImpl }).createDatabase({ name: 'x', pollMs: 0 });
  assert.equal(made.key, PUB);
  assert.ok(sb.calls.some((c) => c.method === 'POST' && /api-keys/.test(c.path) && c.body.type === 'publishable'));
});

test('when Supabase needs the person, they get numbered steps and the right page', async () => {
  const full = fakeSupabase({ create: [402, { message: 'Payment required' }] });
  await assert.rejects(createDbSetup({ token: TOKEN, fetchImpl: full.fetchImpl }).createDatabase({ name: 'x', pollMs: 0 }), (err) => {
    assert.match(err.message, /free plan allows 2/);
    assert.deepEqual(err.steps, GUIDES.limit.steps);
    assert.match(err.link.url, /^https:\/\/supabase\.com\/dashboard\/projects$/);
    return true;
  });
  const wording = fakeSupabase({ create: [400, { message: 'The following organization members have reached their maximum limits for the number of active free projects' }] });
  await assert.rejects(createDbSetup({ token: TOKEN, fetchImpl: wording.fetchImpl }).createDatabase({ name: 'x', pollMs: 0 }), /free plan allows 2/);

  const expired = fakeSupabase({ token: 'something-else' });
  await assert.rejects(createDbSetup({ token: TOKEN, fetchImpl: expired.fetchImpl }).projects(), (err) => {
    assert.equal(err.needs, 'supabase');
    assert.match(err.message, /expired/);
    assert.match(err.link.url, /account\/tokens$/);
    assert.equal(err.steps.length, 4);
    return true;
  });

  const noOrg = fakeSupabase({ orgs: [] });
  await assert.rejects(createDbSetup({ token: TOKEN, fetchImpl: noOrg.fetchImpl }).createDatabase({ name: 'x', pollMs: 0 }), (err) => err.steps === GUIDES.organization.steps);

  const slow = fakeSupabase({ startAfter: 1e9 });
  await assert.rejects(createDbSetup({ token: TOKEN, fetchImpl: slow.fetchImpl }).createDatabase({ name: 'x', pollMs: 0, timeoutMs: 5 }), (err) => err.steps === GUIDES.start.steps);
});

// ----- The page's buttons, end to end -----
let built;
let base;
let sb;
const action = async (p, body) => {
  const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  const text = await res.text();
  if (!res.ok) return { status: res.status, ...JSON.parse(text) };
  if (/ndjson/.test(res.headers.get('content-type') || '')) return text.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return JSON.parse(text);
};

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'supabase', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'server.js'), 'require(\'node:http\').createServer((q, r) => r.end(process.env.NEXT_PUBLIC_SUPABASE_URL || \'\')).listen(process.env.PORT);');
  fs.writeFileSync(path.join(src, '.env.local'), 'MY_PRIVATE_THING=do-not-export\n');
  fs.writeFileSync(path.join(src, 'supabase', 'migrations', '20261128120000_create_bookings.sql'), 'create table bookings (id int);\nalter table bookings enable row level security;\n');
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: src });
  execSync(`git clone -q --bare ${src} ${path.join(tmp, 'app.git')}`);
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: path.join(tmp, 'app.git'),
    PROJECT_PORT: String(4990 + Math.floor(Math.random() * 100)), PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
    GIT_AUTHOR_NAME: 'Builder Test', GIT_AUTHOR_EMAIL: 'builder@example.com',
  });
  sb = fakeSupabase();
  config.dbSetupFactory = (token) => createDbSetup({ token, fetchImpl: sb.fetchImpl });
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

test('Add a database: asks for Supabase once, then makes, connects and sets up the database by itself', async () => {
  await action('/api/open');
  const first = await action('/api/database/create');
  assert.equal(first.status, 400);
  assert.equal(first.needs, 'supabase');

  const wrong = await action('/api/supabase', { token: PUB });
  assert.match(wrong.error, /access token instead/);
  assert.deepEqual(await action('/api/supabase', { token: TOKEN }), { connected: true });
  assert.equal((await (await fetch(`${base}/api/supabase`)).json()).connected, true);

  const made = await action('/api/database/create');
  assert.ok(Array.isArray(made), JSON.stringify(made));
  assert.deepEqual(made.find((e) => e.type === 'keys').keys.database, { connected: true, url: `https://${REF}.supabase.co` });
  assert.deepEqual(made.find((e) => e.type === 'database').ran, ['20261128120000_create_bookings.sql']);
  assert.match(made.find((e) => e.type === 'done').text, /tables set up/);
  assert.ok(!made.some((e) => e.type === 'error'), JSON.stringify(made));
  assert.ok(sb.sql.some((q) => /create table bookings/.test(q)));
  const preview = made.find((e) => e.type === 'ready').preview;
  assert.equal(await (await fetch(preview)).text(), `https://${REF}.supabase.co`, 'the preview restarted with the new database');

  assert.match((await action('/api/database/create')).error, /already has a database/);
  const again = await action('/api/database/setup');
  assert.deepEqual(again.find((e) => e.type === 'database').ran, [], 'nothing runs twice');
  assert.doesNotMatch(JSON.stringify(await (await fetch(`${base}/api/state`)).json()), /sbp_/, 'the page never sees the token');
});

// Reads a .zip into { name: text }, walking its file headers.
function unzip(buf) {
  const out = {};
  let at = 0;
  while (buf.readUInt32LE(at) === 0x04034b50) {
    const method = buf.readUInt16LE(at + 8);
    const size = buf.readUInt32LE(at + 18);
    const nameLen = buf.readUInt16LE(at + 26);
    const extra = buf.readUInt16LE(at + 28);
    const name = buf.subarray(at + 30, at + 30 + nameLen).toString('utf8');
    const body = buf.subarray(at + 30 + nameLen + extra, at + 30 + nameLen + extra + size);
    out[name] = (method === 8 ? zlib.inflateRawSync(body) : body).toString('utf8');
    at += 30 + nameLen + extra + size;
  }
  return out;
}

test('Export code: a .zip of the app with a hosting guide and the names of its settings, never their values', async () => {
  const res = await fetch(`${base}/api/export`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'application/zip');
  const name = res.headers.get('content-disposition').match(/filename="([^"]+)"/)[1];
  assert.match(name, /^[a-z0-9-]+\.zip$/);
  const raw = Buffer.from(await res.arrayBuffer());
  const files = unzip(raw);
  const dir = name.replace(/\.zip$/, '');
  assert.ok(files[`${dir}/server.js`], 'the code is in it');
  assert.ok(files[`${dir}/supabase/migrations/20261128120000_create_bookings.sql`], 'and the database setup');
  assert.ok(!Object.keys(files).some((f) => /\.env\.local$/.test(f)), 'a private settings file stays out');
  const guide = files[`${dir}/HOW-TO-PUT-IT-ONLINE.md`];
  assert.match(guide, /Step 1: Put the code on GitHub/);
  assert.match(guide, /SQL Editor/);
  assert.match(guide, /20261128120000_create_bookings\.sql/);
  assert.match(guide, /Render/);
  assert.match(files[`${dir}/.env.example`], /^NEXT_PUBLIC_SUPABASE_URL=$/m, 'the settings are listed by name');
  const all = raw.toString('latin1') + Object.values(files).join('\n');
  for (const secret of [PUB, TOKEN, REF, 'do-not-export']) assert.ok(!all.includes(secret), `no ${secret.slice(0, 6)}… in the export`);
});
