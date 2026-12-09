// Other people's data: as a new user who owns nothing (and as a visitor who isn't signed in),
// Petalship tries to read, change and delete each table's rows in the app's database, undoing
// every try. Anything it reaches belongs to someone else. Supabase is a stand-in here.
import assert from 'node:assert/strict';
import { execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { MARK, peopleCheck, peopleCheckSql, peopleFindings, readResult } from '../server/crossuser.js';
import { securityCheck } from '../server/security.js';

const tables = [
  { table: 'bookings', rows: 2, rls: true, columns: ['id', 'user_id', 'name', 'phone'], setcol: 'user_id' },
  { table: 'services', rows: 3, rls: true, columns: ['id', 'title', 'price'], setcol: 'title' },
  { table: 'leads', rows: 1, rls: true, columns: ['id', 'email'], setcol: 'email' },
  { table: 'orders', rows: 0, rls: true, columns: ['id', 'user_id'], setcol: 'user_id' },
];
const result = (reached, extra = {}) => ({ tables, reached, writes: true, ...extra });
// A stand-in database: answers the last line with the result the test left behind.
const fakeDb = (res) => async (sql) => {
  assert.match(sql, /set_config\('role', who, true\)/);
  return [{ result: `${MARK}${JSON.stringify(res)}`, cleared: '' }];
};

test('the test runs as a made-up user and undoes every change it tries', () => {
  const sql = peopleCheckSql('11111111-2222-3333-4444-555555555555');
  assert.match(sql, /"sub":"11111111-2222-3333-4444-555555555555"/);
  assert.match(sql, /array\['anon', 'authenticated'\]/);
  // Every update and delete is followed by an error that undoes it...
  assert.equal((sql.match(/raise exception using errcode = 'P5001'/g) || []).length, 2);
  // Only the counts come back, and the setting holding them is cleared as it's read.
  assert.match(sql, /select current_setting\('petalship\.people', true\) as result, set_config\('petalship\.people', '', false\)/);
  // No writes at all when the database can reach the internet by itself.
  assert.match(sql, /extname in \('http', 'dblink'\)/);
  assert.doesNotMatch(sql, /\bcommit\b/i);
});

test('rows a new user can reach are other people\'s; public lists and safe tables are left alone', () => {
  const { findings, empty } = peopleFindings(result([
    { who: 'authenticated', table: 'bookings', read: 2, emails: false, changed: 2, deleted: 0 },
    { who: 'authenticated', table: 'services', read: 3, emails: false, changed: 0, deleted: 0 },
  ]));
  assert.deepEqual(empty, ['orders']);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].title, 'Any signed-in person can read and change other people\'s rows in "bookings", including phone');
  assert.match(findings[0].why, /new user who owns nothing.*2 rows that belong to other people\. Nothing was kept/);
  assert.match(findings[0].fix, /only their own rows \(auth\.uid\(\) = /);
  assert.equal(findings[0].level, 'fix');
});

test('a stranger\'s reach is reported once, and the signed-in version of it is not repeated', () => {
  const { findings } = peopleFindings(result([
    { who: 'anon', table: 'leads', read: 1, emails: true, changed: 0, deleted: 1 },
    { who: 'authenticated', table: 'leads', read: 1, emails: true, changed: 0, deleted: 1 },
  ]));
  assert.equal(findings.length, 1);
  assert.equal(findings[0].title, 'Anyone, even without signing in, can read and delete other people\'s rows in "leads", including email');
  assert.match(findings[0].why, /1 row that belongs to other people/);
  // The stranger test already reported reading it: only the delete is new.
  const again = peopleFindings(result([{ who: 'anon', table: 'leads', read: 1, emails: true, changed: 0, deleted: 1 }]), { skipRead: new Set(['leads']) });
  assert.equal(again.findings[0].title, 'Anyone, even without signing in, can delete other people\'s rows in "leads"');
});

test('a missing answer means "try next time", never "safe"', async () => {
  const res = result([{ who: 'authenticated', table: 'bookings', read: 2, emails: false, changed: 0, deleted: 0 }]);
  assert.deepEqual(readResult([{ result: `${MARK}${JSON.stringify(res)}` }]), res);
  assert.equal(readResult(new Error('connection refused')), null);
  const r = await peopleCheck(fakeDb(res));
  assert.equal(r.findings.length, 1);
  assert.match(r.notes.join(' '), /One table is still empty \(orders\)/);
  const down = await peopleCheck(async () => { throw new Error('timeout'); });
  assert.equal(readResult([{ result: '' }]), null);
  assert.deepEqual(down.findings, []);
  assert.match(down.skipped, /couldn't reach the app's database/);
  const odd = await peopleCheck(async () => []);
  assert.match(odd.skipped, /didn't answer the test the expected way/);
});

function makeApp(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'people-app-'));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: dir });
  return dir;
}
const noAudit = (cmd, args, { cwd } = {}) => (cmd === 'npm'
  ? Promise.resolve({ code: 0, stdout: JSON.stringify({ metadata: { vulnerabilities: {} } }) })
  : new Promise((resolve) => execFile(cmd, args, { cwd }, (err, stdout) => resolve({ code: err ? 1 : 0, stdout: String(stdout || '') }))));
const noNet = async () => { throw new Error('offline'); };

test('"anyone signed in" rules are caught from the code too, and the live test replaces them when it proves the same thing', async () => {
  const dir = makeApp({
    'package.json': '{}',
    'supabase/migrations/001.sql': `
      create table bookings (id uuid primary key, user_id uuid default auth.uid(), phone text);
      alter table bookings enable row level security;
      create policy "signed in read" on bookings for select to authenticated using (true);
      create policy "signed in edit" on bookings for update using (auth.uid() is not null);
      create table orders (id uuid primary key, user_id uuid, total int);
      alter table orders enable row level security;
      create policy "own orders" on orders for all using (auth.uid() = user_id) with check (auth.uid() = user_id);
    `,
  });
  const fromCode = await securityCheck({ cwd: dir, run: noAudit, fetchImpl: noNet });
  const titles = fromCode.findings.map((f) => f.title);
  assert.deepEqual(titles.sort(), [
    'Any signed-in person can change other people\'s rows in "bookings"',
    'Any signed-in person can read other people\'s rows in "bookings", including phone',
  ]);
  assert.match(fromCode.checks.find((c) => c.id === 'people').skipped, /Connect your Supabase account/);

  const live = await securityCheck({ cwd: dir, run: noAudit, fetchImpl: noNet,
    peopleQuery: fakeDb(result([{ who: 'authenticated', table: 'bookings', read: 2, emails: false, changed: 2, deleted: 0 }])) });
  assert.deepEqual(live.findings.map((f) => [f.area, f.title]), [['people', 'Any signed-in person can read and change other people\'s rows in "bookings", including phone']]);
  assert.equal(live.checks.find((c) => c.id === 'people').fix, 1);
});
