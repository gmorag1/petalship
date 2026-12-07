// Changing an app that already holds real data: a database change that would delete, rename or
// reshape that data waits for the owner's OK, a copy of each table it touches is saved first, and
// Restore data puts a table back. Supabase is a stand-in here, so nothing leaves this computer.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { backupSql, describeChange, restoreSql, riskyChanges } from '../server/datasafety.js';
import { createDbSetup, fileHash } from '../server/dbsetup.js';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-safe-'));
const TOKEN = ['sbp', 'a1b2c3d4e5f6a7b8c9d0e1f2a3b4c5d6e7f8a9b0'].join('_');
const REF = 'zxcvbnmasdfghjklqwer';
const URL_ = `https://${REF}.supabase.co`;
const kinds = (sql) => riskyChanges(sql).map((c) => [c.kind, c.table, c.column || c.to || ''].join(':'));

test('changes that delete, rename or reshape data are spotted', () => {
  assert.deepEqual(kinds('alter table public.bookings drop column phone;'), ['drop_column:bookings:phone']);
  assert.deepEqual(kinds('alter table bookings rename column phone to mobile; alter table bookings rename to visits;'), ['rename_column:bookings:phone', 'rename_table:bookings:visits']);
  assert.deepEqual(kinds('ALTER TABLE "Bookings" ALTER COLUMN price TYPE numeric USING price::numeric, ADD COLUMN note text;'), ['change_type:Bookings:price']);
  assert.deepEqual(kinds('drop table if exists a, public.b cascade;'), ['drop_table:a:', 'drop_table:b:']);
  assert.deepEqual(kinds('truncate table bookings restart identity;'), ['truncate:bookings:']);
  assert.deepEqual(kinds('delete from bookings where id = 3; delete from logs;'), ['delete:bookings:', 'delete:logs:']);
  assert.deepEqual(kinds('update bookings b set price = 0 where b.id > 3;'), ['update:bookings:']);
  assert.deepEqual(kinds('do $$ begin alter table bookings drop column phone; end $$;'), ['drop_column:bookings:phone'], 'a do block runs now, so it is read');
  assert.deepEqual(kinds('drop schema shop cascade;'), ['drop_schema::']);
});

test('changes that only add are left alone', () => {
  assert.deepEqual(kinds('create table notes (id int); drop table notes;'), [], 'a table made in the same file is new');
  assert.deepEqual(kinds('alter table bookings add column status text; update bookings set status = \'new\';'), [], 'filling in a new field');
  assert.deepEqual(kinds('alter table bookings add column mobile text; update bookings set mobile = phone;'), [], 'copying into a new field');
  assert.deepEqual(kinds('-- drop table bookings\n/* delete from x */ select \'drop table y\';'), [], 'comments and quoted text');
  assert.deepEqual(kinds('create function f() returns void as $$ delete from bookings $$ language sql;'), [], 'a function body does not run now');
  assert.deepEqual(kinds('alter table bookings alter column phone drop default, drop constraint c; create index on bookings (phone);'), []);
  assert.deepEqual(kinds('create policy "staff" on bookings for select using (true); alter table bookings enable row level security;'), []);
  assert.deepEqual(kinds('delete from petalship_migrations; drop table petalship_backup.x;'), [], "Petalship's own tables");
});

test('each change is said in plain words, with how many rows it reaches', () => {
  const t = { schema: 'public', table: 'bookings' };
  assert.equal(describeChange({ ...t, kind: 'drop_column', column: 'phone' }, 50), 'deletes the "phone" field from all 50 rows in bookings');
  assert.equal(describeChange({ ...t, kind: 'drop_table' }, 1), 'deletes the bookings table and the 1 row in it');
  assert.equal(describeChange({ ...t, kind: 'rename_column', column: 'phone', to: 'mobile' }, 1200), 'renames the "phone" field in bookings to "mobile" (1,200 rows)');
  assert.equal(describeChange({ ...t, kind: 'delete', where: true }, 50), 'deletes some rows from bookings, which has 50 rows');
  assert.equal(describeChange({ ...t, kind: 'update', columns: ['price'], where: false }, 50), 'changes the "price" field on all 50 rows in bookings');
});

test('copies live in their own schema with row level security on, and only the newest few are kept', () => {
  const sql = backupSql({ tables: [{ schema: 'public', table: 'bookings' }], file: '2_drop.sql', stamp: '20261207120000_ab12' });
  assert.match(sql, /create schema if not exists petalship_backup;/);
  assert.match(sql, /revoke all on schema petalship_backup from public;/);
  assert.match(sql, /create table petalship_backup\."bookings__20261207120000_ab12" as table "public"\."bookings";/);
  assert.match(sql, /alter table petalship_backup\."bookings__20261207120000_ab12" enable row level security;/);
  assert.match(sql, /n > 3 loop/);
  assert.throws(() => restoreSql('1; drop table x'), /not one Petalship knows/);
  assert.match(restoreSql(7), /where id = 7;/);
});

// A pretend Supabase that knows bookings holds 50 rows.
function fakeSupabase(rows = 50) {
  const sql = [];
  const ran = new Set();
  const reply = (status, body) => ({ status, text: async () => JSON.stringify(body) });
  const fetchImpl = async (url, opts) => {
    const u = new URL(url);
    const body = opts.body ? JSON.parse(opts.body) : null;
    if (opts.headers.Authorization !== `Bearer ${TOKEN}`) return reply(401, { message: 'Unauthorized' });
    if (u.pathname === '/v1/projects' && opts.method === 'GET') return reply(200, []);
    if (u.pathname === '/v1/organizations') return reply(200, [{ slug: 'o', name: 'O' }]);
    if (u.pathname === '/v1/projects' && opts.method === 'POST') return reply(201, { ref: REF });
    if (u.pathname === `/v1/projects/${REF}`) return reply(200, { status: 'ACTIVE_HEALTHY' });
    if (u.pathname === `/v1/projects/${REF}/health`) return reply(200, [{ status: 'ACTIVE_HEALTHY' }]);
    if (u.pathname === `/v1/projects/${REF}/api-keys`) return reply(200, [{ type: 'publishable', name: 'default', api_key: ['sb', 'publishable', 'AbCdEfGhIjKlMnOp'].join('_') }]);
    if (u.pathname !== `/v1/projects/${REF}/database/query`) return reply(404, { message: 'not found' });
    const q = body.query;
    sql.push(q);
    if (/select name from public\.petalship_migrations/.test(q)) return reply(201, [...ran].map((name) => ({ name })));
    if (/from information_schema\.tables where table_type/.test(q)) return reply(201, /'bookings'/.test(q) && rows ? [{ schema: 'public', table: 'bookings', rows }] : []);
    if (/create table petalship_backup\./.test(q)) return reply(201, [{ id: 4, schema: 'public', table: 'bookings', rows, at: '2026-12-07T12:00:00Z' }]);
    const m = q.match(/insert into public\.petalship_migrations \(name\) values \('([^']+)'\)/);
    if (m) ran.add(m[1]);
    return reply(201, []);
  };
  return { fetchImpl, sql, ran };
}

test('a change that would lose data waits for an OK, then saves a copy before it runs', async () => {
  const sb = fakeSupabase();
  const db = createDbSetup({ token: TOKEN, fetchImpl: sb.fetchImpl });
  const files = [{ name: '1_start.sql', sql: 'create table bookings (id int primary key, phone text);' }, { name: '2_drop.sql', sql: 'alter table bookings drop column phone;' }];
  let asked;
  await assert.rejects(db.migrate({ url: URL_, files }), (err) => { asked = err; return true; });
  assert.deepEqual(asked.ran, ['1_start.sql'], 'what came before it still runs');
  assert.equal(asked.confirm.file, '2_drop.sql');
  assert.deepEqual(asked.confirm.changes, ['deletes the "phone" field from all 50 rows in bookings']);
  assert.deepEqual(asked.confirm.tables, ['bookings']);
  assert.match(asked.message, /I need your OK\. This change deletes the "phone" field from all 50 rows in bookings\./);
  assert.ok(!sb.sql.some((q) => /drop column phone/.test(q)), 'nothing was deleted');

  const edited = [files[0], { ...files[1], sql: 'alter table bookings drop column phone, drop column id;' }];
  await assert.rejects(db.migrate({ url: URL_, files: edited, approved: [asked.confirm.hash] }), (err) => Boolean(err.confirm), 'an OK covers only the exact change it was given for');

  const saved = [];
  assert.deepEqual(await db.migrate({ url: URL_, files, approved: [asked.confirm.hash], onBackup: (b) => saved.push(...b) }), ['2_drop.sql']);
  const copyAt = sb.sql.findIndex((q) => /create table petalship_backup\./.test(q));
  const dropAt = sb.sql.findIndex((q) => /drop column phone/.test(q));
  assert.ok(copyAt > -1 && copyAt < dropAt, 'the copy is made before the change');
  assert.deepEqual(saved, [{ id: 4, table: 'bookings', rows: 50, at: '2026-12-07T12:00:00Z', file: '2_drop.sql' }]);
  assert.equal(fileHash(files[1]), asked.confirm.hash);
});

test('a table with no rows yet has nothing to lose, so nobody is asked', async () => {
  const sb = fakeSupabase(0);
  const db = createDbSetup({ token: TOKEN, fetchImpl: sb.fetchImpl });
  assert.deepEqual(await db.migrate({ url: URL_, files: [{ name: '2_drop.sql', sql: 'alter table bookings drop column phone;' }] }), ['2_drop.sql']);
  assert.ok(!sb.sql.some((q) => /petalship_backup/.test(q)));
});

// ----- The card's buttons, end to end -----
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
const state = async () => (await fetch(`${base}/api/state`)).json();

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'supabase', 'migrations'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'server.js'), 'require(\'node:http\').createServer((q, r) => r.end(\'ok\')).listen(process.env.PORT);');
  fs.writeFileSync(path.join(src, 'supabase', 'migrations', '1_start.sql'), 'create table bookings (id int primary key, phone text);');
  fs.writeFileSync(path.join(src, 'supabase', 'migrations', '2_drop_phone.sql'), 'alter table bookings drop column phone;');
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: src });
  execSync(`git clone -q --bare ${src} ${path.join(tmp, 'app.git')}`);
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: path.join(tmp, 'app.git'),
    PROJECT_PORT: String(5090 + Math.floor(Math.random() * 100)), PROJECT_INSTALL: 'true',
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

test('the builder asks with Go ahead and Cancel, saves a copy on Go ahead, and Restore data puts it back', async () => {
  await action('/api/open');
  await action('/api/supabase', { token: TOKEN });
  await action('/api/database/create');
  const first = await action('/api/database/setup');
  const ask = first.find((e) => e.type === 'error');
  assert.ok(ask && ask.confirm, JSON.stringify(first));
  assert.deepEqual(ask.confirm.changes, ['deletes the "phone" field from all 50 rows in bookings']);
  assert.equal((await state()).dbConfirm.hash, ask.confirm.hash, 'the question is still there after a reload');

  const stale = await action('/api/database/confirm', { hash: 'nope' });
  assert.match(stale.find((e) => e.type === 'error').text, /out of date/);
  assert.ok(!sb.sql.some((q) => /drop column phone/.test(q)));

  const go = await action('/api/database/confirm', { hash: ask.confirm.hash });
  const done = go.find((e) => e.type === 'database');
  assert.ok(done, JSON.stringify(go));
  assert.match(done.text, /I saved a copy of bookings first\. If anything looks wrong, press Restore data/);
  assert.deepEqual(done.backups.map((b) => b.id), [4]);
  assert.ok(sb.sql.some((q) => /drop column phone/.test(q)));
  const s = await state();
  assert.equal(s.dbConfirm, null);
  assert.deepEqual(s.messages.at(-1).backups.map((b) => b.table), ['bookings'], 'the Restore data button comes back after a reload');

  const back = await action('/api/database/restore', { id: 4 });
  assert.match(back.find((e) => e.type === 'database').text, /I put bookings back the way it was before the change/);
  assert.ok(sb.sql.some((q) => /do \$restore\$/.test(q) && /where id = 4;/.test(q)));
  assert.match((await action('/api/database/restore', { id: 99 })).find((e) => e.type === 'error').text, /no longer in this app's list/);
});

test('Cancel leaves the database as it is', async () => {
  sb.ran.delete('2_drop_phone.sql');
  const before = sb.sql.length;
  const ask = (await action('/api/database/setup')).find((e) => e.type === 'error');
  assert.ok(ask.confirm);
  const no = await action('/api/database/cancel');
  assert.match(no.find((e) => e.type === 'database').text, /Nothing in your database changed/);
  assert.ok(!sb.sql.slice(before).some((q) => /drop column phone|petalship_backup\./.test(q)));
  assert.equal((await state()).dbConfirm, null);
});
