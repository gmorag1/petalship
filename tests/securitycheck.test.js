// The security check: finds keys, secrets in browser code, open database tables, what a stranger
// can read, and add-ons with known problems. And a clean app passes.
import assert from 'node:assert/strict';
import { execFile, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fixRequest, isDue, securityCheck } from '../server/security.js';

const realRun = (cmd, args, { cwd } = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd }, (err, stdout) => resolve({ code: err ? 1 : 0, stdout: String(stdout || '') }));
});

function makeApp(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sec-app-'));
  for (const [f, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), text);
  }
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: dir });
  return dir;
}

const audit = (vulns) => async (cmd, args, opts) => {
  if (cmd === 'npm') return { code: 1, stdout: JSON.stringify({ vulnerabilities: { 'next': {}, 'lodash': {} }, metadata: { vulnerabilities: vulns } }) };
  return realRun(cmd, args, opts);
};
const noNet = async () => { throw new Error('offline'); };

test('a clean app passes every check', async () => {
  const dir = makeApp({
    'package.json': JSON.stringify({ dependencies: { next: '15.0.0' } }),
    'package-lock.json': '{}',
    '.gitignore': '.env*\n',
    'app/page.jsx': 'export default function Home() { return <h1>Hello</h1>; }\n',
    'app/booking.jsx': "'use client';\nexport default function Booking() { const url = process.env.NEXT_PUBLIC_SUPABASE_URL; return <p>{url}</p>; }\n",
    'supabase/migrations/001.sql': `
      create table bookings (id uuid primary key, user_id uuid, email text, slot timestamptz);
      alter table bookings enable row level security;
      create policy "own bookings" on bookings for select using (auth.uid() = user_id);
      create policy "book for yourself" on bookings for insert with check (auth.uid() = user_id);
      create table services (id int primary key, name text, price int);
      alter table services enable row level security;
      create policy "anyone sees services" on services for select using (true);
    `,
  });
  const r = await securityCheck({ cwd: dir, run: audit({ critical: 0, high: 0, moderate: 0, low: 1 }), fetchImpl: noNet });
  assert.deepEqual(r.counts, { fix: 0, warn: 0 }, JSON.stringify(r.findings));
  assert.equal(r.checks.length, 6);
  assert.match(r.checks.find((c) => c.id === 'probe').skipped, /preview/);
});

test('it finds keys, a .env file, secrets in browser code and open database tables', async () => {
  const dir = makeApp({
    'package.json': JSON.stringify({ dependencies: { next: '15.0.0' } }),
    '.env.local': 'STRIPE_SECRET_KEY=nope\n',
    'lib/pay.js': `const stripe = 'sk_live_${'a'.repeat(24)}';\n`,
    'components/Admin.jsx': "'use client';\nconst key = process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY;\nexport default () => <div dangerouslySetInnerHTML={{ __html: note }} />;\n",
    'supabase/migrations/001.sql': `
      create table customers (id uuid primary key, email text, phone text);
      create table orders (id uuid primary key, user_id uuid, total int);
      alter table orders enable row level security;
      create policy "anyone edits" on orders for update using (true);
      create table leads (id uuid primary key, email text);
      alter table leads enable row level security;
      create policy "everyone reads leads" on leads for select using (true);
    `,
  });
  const r = await securityCheck({ cwd: dir, run: realRun, fetchImpl: noNet });
  const titles = r.findings.map((f) => `${f.level}: ${f.title}`).join('\n');
  assert.match(titles, /fix: The \.env\.local file is part of the app/);
  assert.match(titles, /fix: A Stripe secret key is written into lib\/pay\.js/);
  assert.match(titles, /fix: components\/Admin\.jsx sends a secret setting to every visitor/);
  assert.match(titles, /warn: components\/Admin\.jsx puts raw HTML on the page/);
  assert.match(titles, /fix: The "customers" table has no row level security/);
  assert.match(titles, /fix: Anyone can update rows in "orders"/);
  assert.match(titles, /fix: Anyone can read every row of "leads", including email/);
  assert.ok(r.findings[0].level === 'fix', 'things to fix come first');
  const ask = fixRequest(r.findings);
  assert.match(ask, /customers/);
  assert.match(ask, /Keep the app looking and working the same/);
});

test('a stranger\'s try: it reads the preview and the database with only the public key, never writing', async () => {
  const dir = makeApp({
    'package.json': JSON.stringify({ dependencies: { next: '15.0.0' } }),
    'app/api/members/route.js': 'export async function GET() { return Response.json([]); }\n',
    'app/api/[id]/route.js': 'export async function GET() {}\n',
    'supabase/migrations/001.sql': `
      create table members (id uuid primary key, email text);
      alter table members enable row level security;
      create policy "own" on members for select using (auth.uid() = id);
      create table posts (id int primary key, title text);
      alter table posts enable row level security;
    `,
  });
  const asked = [];
  const fakeFetch = async (url, opts = {}) => {
    asked.push({ url, method: opts.method || 'GET' });
    const reply = (status, body) => ({ status, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
    if (url.endsWith('/.env')) return reply(200, 'DATABASE_PASSWORD=hunter2\n');
    if (url.endsWith('/api/members')) return reply(200, [{ name: 'Ana', email: 'ana@example.com' }]);
    if (url.includes('/rest/v1/members')) return reply(200, [{ id: 1, email: 'bo@example.com' }]);
    if (url.includes('/rest/v1/posts')) return reply(200, [{ id: 1, title: 'Hello' }]);
    return reply(404, 'Not found');
  };
  const env = { NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', NEXT_PUBLIC_SUPABASE_ANON_KEY: 'sb_publishable_xyz' };
  const r = await securityCheck({ cwd: dir, appUrl: 'http://127.0.0.1:3000', env, run: realRun, fetchImpl: fakeFetch });
  const probe = r.findings.filter((f) => f.area === 'probe').map((f) => f.title).join('\n');
  assert.match(probe, /hands out \/\.env/);
  assert.match(probe, /\/api\/members shows email addresses to anyone/);
  assert.match(probe, /A stranger could read the "members" table, including email/);
  assert.doesNotMatch(probe, /posts/, 'public rows with no personal details are fine');
  assert.ok(asked.every((a) => a.method === 'GET'), 'it only reads');
  assert.ok(!asked.some((a) => a.url.includes('[id]')), 'it skips addresses that need an id');
});

test('add-ons: serious known problems must be fixed, moderate ones are worth a look, offline is skipped', async () => {
  const files = { 'package.json': '{}', 'package-lock.json': '{}' };
  const serious = await securityCheck({ cwd: makeApp(files), run: audit({ critical: 1, high: 2, moderate: 0 }), fetchImpl: noNet });
  assert.match(serious.findings[0].title, /3 add-on problems rated serious or critical/);
  assert.equal(serious.findings[0].level, 'fix');
  const moderate = await securityCheck({ cwd: makeApp(files), run: audit({ critical: 0, high: 0, moderate: 2 }), fetchImpl: noNet });
  assert.equal(moderate.findings[0].level, 'warn');
  const offline = await securityCheck({ cwd: makeApp(files), run: async (c, a, o) => (c === 'npm' ? { code: 1, stdout: '' } : realRun(c, a, o)), fetchImpl: noNet });
  assert.match(offline.checks.find((c) => c.id === 'addons').skipped, /internet/);
});

test('a check is due again after a month', () => {
  assert.equal(isDue(null), true);
  assert.equal(isDue(new Date().toISOString()), false);
  assert.equal(isDue(new Date(Date.now() - 31 * 86400000).toISOString()), true);
});
