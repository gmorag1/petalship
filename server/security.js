// The security check. It runs before every Publish and Go live, when you press Security, and once
// a month by itself. It follows the "build, test, scan, fix, test again, publish" routine:
//
//   1. Keys and passwords: none written anywhere in the app's code, and no .env file in it.
//   2. What visitors' browsers download: nothing secret in the code that runs in the browser.
//   3. Database rules (Supabase): every table has row level security, nobody can change data
//      they don't own, and personal details aren't readable by everyone.
//   4. An attacker's try: it pokes the running preview and the app's database the way a stranger
//      would, with no sign-in. It only reads; it never changes your data.
//   5. Other people's data: as a made-up new user who owns nothing (and as a signed-out visitor),
//      it tries to read, change and delete each table's rows in the app's real database. Every
//      try is undone; see crossuser.js.
//   6. Add-ons: npm's own free check ("npm audit") against the public list of known problems.
//
// Each finding is "fix" (should stop a Publish) or "warn" (worth a look), with a plain-English
// reason and a fix Claude can make. No check can promise an app is safe; this catches the
// common mistakes that get small apps hacked.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { KEYS, isServiceRoleToken } from './scan.js';
import { peopleCheck } from './crossuser.js';

const MAX_FILE = 1024 * 1024;
const SKIP = /(^|\/)(node_modules|\.next|dist|build|out|coverage|\.git)\//;
const TEXT = /\.(m?[jt]sx?|cjs|json|html?|css|scss|sql|md|txt|ya?ml|toml|env[\w.-]*|sh|py|rb|vue|svelte|astro)$|(^|\/)\.env[\w.-]*$/i;
const LOCKS = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/;
const ENV_FILE = /(^|\/)\.env(\.[\w-]+)?$/;
const ENV_OK = /(^|\/)\.env\.(example|sample|template)$/;
const PERSONAL = /\b(e?mail|phone|mobile|address|street|postcode|zip|birth|dob|password|ssn|passport|card|iban|salary|note|notes|message|ip_address)\b/i;
const EMAILISH = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/;

export const CHECKS = [
  ['keys', 'No keys or passwords in the code'],
  ['browser', 'Nothing secret in what visitors\' browsers download'],
  ['database', 'Database rules keep each table to the right people'],
  ['probe', 'Tried to get in the way a stranger would'],
  ['people', 'Each person can only reach their own data'],
  ['addons', 'Add-ons checked for known security problems'],
];

const defaultRun = (cmd, args, { cwd, timeout = 90000 } = {}) => new Promise((resolve) => {
  execFile(cmd, args, { cwd, timeout, maxBuffer: 20 * 1024 * 1024, env: { ...process.env, npm_config_fund: 'false', npm_config_update_notifier: 'false' } },
    (err, stdout, stderr) => resolve({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: String(stdout || ''), stderr: String(stderr || ''), failed: Boolean(err && typeof err.code !== 'number') }));
});

// The app's files: what's in git plus new files not yet saved (but not ignored ones).
async function appFiles(cwd, run) {
  const list = async (extra) => {
    const r = await run('git', ['ls-files', '-z', ...extra], { cwd, timeout: 30000 });
    return r.code === 0 ? r.stdout.split('\0').filter(Boolean) : [];
  };
  const files = [...new Set([...await list([]), ...await list(['--others', '--exclude-standard'])])];
  return files.filter((f) => !SKIP.test(f));
}

const read = (cwd, f) => {
  try {
    const full = path.join(cwd, f);
    const st = fs.lstatSync(full);
    if (!st.isFile() || st.size > MAX_FILE) return null;
    return fs.readFileSync(full, 'utf8');
  } catch { return null; }
};

function readPackage(cwd) {
  try { return JSON.parse(fs.readFileSync(path.join(cwd, 'package.json'), 'utf8')); } catch { return null; }
}

// Which files end up in visitors' browsers.
function browserFile(f, text, kind) {
  if (/(^|\/)(public|static)\//.test(f)) return true;
  if (/(^|\/)(api|server|supabase|scripts|migrations)\//.test(f) || /\.config\.[cm]?[jt]s$/.test(f) || /(^|\/)(middleware|instrumentation)\.[jt]s$/.test(f)) return false;
  if (kind === 'next') return /^\s*(['"])use client\1/.test(text.slice(0, 300));
  if (kind === 'vite') return /(^|\/)src\//.test(f) || /\.html?$/.test(f);
  return /\.html?$/.test(f) || /(^|\/)(web|client|frontend|assets)\//.test(f);
}

// ---------- Supabase SQL: tables, row level security and rules ----------
const nameOf = (raw) => raw.replace(/["`]/g, '').split('.').pop().toLowerCase();
export function readSql(sqlFiles) {
  const tables = new Map(); // name -> { file, personal: [columns] }
  const rls = new Set();
  const rlsOff = new Map();
  const policies = [];
  const notes = [];
  for (const { file, text } of sqlFiles) {
    const sql = text.replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of sql.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."`]+)\s*\(([\s\S]*?)\)\s*;/gi)) {
      const cols = m[2].split(/,(?![^(]*\))/).map((c) => c.trim().split(/\s+/)[0]?.replace(/["`]/g, '') || '');
      tables.set(nameOf(m[1]), { file, personal: cols.filter((c) => PERSONAL.test(c.replace(/_/g, ' '))), owned: cols.some((c) => /^(user_?id|owner(_?id)?|profile_?id|created_?by|author_?id|customer_?id)$/i.test(c)) });
    }
    for (const m of sql.matchAll(/alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?([\w."`]+)\s+enable\s+row\s+level\s+security/gi)) rls.add(nameOf(m[1]));
    for (const m of sql.matchAll(/alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?([\w."`]+)\s+disable\s+row\s+level\s+security/gi)) rlsOff.set(nameOf(m[1]), file);
    for (const m of sql.matchAll(/create\s+policy\s+("[^"]*"|\w+)\s+on\s+([\w."`]+)([\s\S]*?);/gi)) {
      const rest = m[3];
      const cmd = (rest.match(/\bfor\s+(select|insert|update|delete|all)\b/i) || [, 'all'])[1].toLowerCase();
      const roles = (rest.match(/\bto\s+([\w\s,]+?)(?=\s+(?:using|with)\b|$)/i) || [, 'public'])[1].toLowerCase();
      const using = (rest.match(/\busing\s*\(([\s\S]*?)\)\s*(?:with\b|$)/i) || [, ''])[1].trim();
      const check = (rest.match(/\bwith\s+check\s*\(([\s\S]*?)\)\s*$/i) || [, ''])[1].trim();
      policies.push({ file, table: nameOf(m[2]), name: m[1].replace(/"/g, ''), cmd, roles, using, check });
    }
    for (const m of sql.matchAll(/create\s+(?:or\s+replace\s+)?function\s+([\w."`]+)[\s\S]*?(?:\$\$[\s\S]*?\$\$|\$\w+\$[\s\S]*?\$\w+\$)[^;]*;/gi)) {
      if (/security\s+definer/i.test(m[0]) && !/set\s+search_path/i.test(m[0])) notes.push({ file, kind: 'definer', name: nameOf(m[1]) });
    }
    for (const m of sql.matchAll(/grant\s+(all|insert|update|delete)[\s\S]*?\bto\s+anon\b/gi)) notes.push({ file, kind: 'grant', what: m[1].toLowerCase() });
  }
  return { tables, rls, rlsOff, policies, notes };
}

function databaseFindings(db) {
  const out = [];
  for (const [table, { file }] of db.tables) {
    if (!db.rls.has(table)) out.push({ level: 'fix', area: 'database', file, title: `The "${table}" table has no row level security`, why: 'Anyone who finds your app\'s public database address can read, change or delete everything in it.', fix: `Turn on row level security for the "${table}" table and add rules so people only see and change what they should.` });
  }
  for (const [table, file] of db.rlsOff) out.push({ level: 'fix', area: 'database', file, title: `Row level security is switched off for "${table}"`, why: 'With it off, the table\'s rules are ignored and anyone can read or change it.', fix: `Keep row level security on for "${table}" and use rules instead.` });
  // "Anyone signed in": keeps strangers out, but lets every customer reach every other one's rows.
  const signedIn = (e) => /^\(*\s*(?:\(\s*select\s+)?auth\.(?:uid\(\s*\)|role\(\s*\))\s*\)?\s*(?:is\s+not\s+null|=\s*'authenticated'|<>\s*'anon')\s*\)*$/i.test(e) || /^\(*\s*auth\.jwt\(\s*\)\s*->>\s*'role'\s*\)?\s*=\s*'authenticated'\s*\)*$/i.test(e);
  for (const p of db.policies) {
    const writes = p.cmd !== 'select';
    const open = (e) => /^\(?\s*true\s*\)?$/i.test(e);
    const onlySignedIn = /^\s*authenticated\s*$/.test(p.roles);
    const anySignedIn = (e) => signedIn(e) || (onlySignedIn && open(e));
    if (writes && p.cmd !== 'insert' && (anySignedIn(p.using) || (!p.using && anySignedIn(p.check)))) {
      const verb = p.cmd === 'all' ? 'change or delete' : p.cmd === 'update' ? 'change' : p.cmd;
      out.push({ level: 'fix', area: 'database', file: p.file, table: p.table, title: `Any signed-in person can ${verb} other people's rows in "${p.table}"`, why: `The rule "${p.name}" only checks that someone is signed in, not that the row is theirs.`, fix: `Change the "${p.name}" rule on "${p.table}" so people can ${verb} only their own rows (auth.uid() = user_id, adding a user_id column with default auth.uid() if it has none).` });
      continue;
    }
    if (p.cmd === 'select' && anySignedIn(p.using)) {
      const t = db.tables.get(p.table);
      const personal = t?.personal || [];
      if (personal.length || t?.owned) out.push({ level: 'fix', area: 'database', file: p.file, table: p.table, title: `Any signed-in person can read other people's rows in "${p.table}"${personal.length ? `, including ${personal.slice(0, 3).join(', ')}` : ''}`, why: `The rule "${p.name}" only checks that someone is signed in, so every customer can read every other customer's rows.`, fix: `Change the "${p.name}" rule on "${p.table}" so people read only their own rows (auth.uid() = user_id), and let the app's owner see the rest.` });
      continue;
    }
    if (writes && (open(p.using) || open(p.check))) {
      const verb = p.cmd === 'all' ? 'change or delete' : p.cmd === 'insert' ? 'add' : p.cmd;
      const anonOk = p.cmd === 'insert' && /anon|public/.test(p.roles) && !db.tables.get(p.table)?.personal.length;
      out.push({ level: anonOk ? 'warn' : 'fix', area: 'database', file: p.file, title: `Anyone can ${verb} rows in "${p.table}"`, why: `The rule "${p.name}" lets anyone, signed in or not, ${verb} data in this table.`, fix: `Limit the "${p.name}" rule on "${p.table}" to signed-in people and their own rows (for example auth.uid() = user_id).` });
    }
    if (p.cmd === 'select' && open(p.using)) {
      const personal = db.tables.get(p.table)?.personal || [];
      if (personal.length) out.push({ level: 'fix', area: 'database', file: p.file, title: `Anyone can read every row of "${p.table}", including ${personal.slice(0, 3).join(', ')}`, why: 'Personal details like these should only be visible to the person they belong to, or to you.', fix: `Change the "${p.name}" rule so people only read their own rows in "${p.table}", and let the owner see the rest.` });
    }
  }
  for (const n of db.notes) {
    if (n.kind === 'definer') out.push({ level: 'warn', area: 'database', file: n.file, title: `The database function "${n.name}" runs with full rights`, why: 'A "security definer" function skips the table rules, and without a fixed search path it can be tricked.', fix: `Add "set search_path = ''" to the "${n.name}" function, or make it "security invoker".` });
    if (n.kind === 'grant') out.push({ level: 'warn', area: 'database', file: n.file, title: `Signed-out visitors are given ${n.what === 'all' ? 'full' : n.what} rights`, why: 'Giving the "anon" role extra rights makes the table rules the only thing in the way.', fix: 'Remove the grant to anon unless the app really needs it, and rely on row level security rules.' });
  }
  return out;
}

// ---------- The attacker's try ----------
const timed = async (fetchImpl, url, opts = {}, ms = 6000) => {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try { const r = await fetchImpl(url, { ...opts, redirect: 'manual', signal: ctrl.signal }); return { status: r.status, text: await r.text().catch(() => '') }; } catch { return null; } finally { clearTimeout(t); }
};

function apiRoutes(files) {
  const routes = new Set();
  for (const f of files) {
    let m = f.match(/^(?:src\/)?app\/(.*?)\/?route\.[cm]?[jt]sx?$/);
    if (m && /(^|\/)api(\/|$)/.test(m[1])) routes.add(`/${m[1]}`);
    m = f.match(/^(?:src\/)?pages\/(api\/.*?)\.[cm]?[jt]sx?$/);
    if (m) routes.add(`/${m[1].replace(/\/index$/, '')}`);
  }
  return [...routes].map((r) => r.replace(/\/\([^)]*\)/g, '')).filter((r) => !/\[/.test(r)).slice(0, 15);
}

async function probe({ appUrl, files, env, tables, fetchImpl }) {
  const out = [];
  let tried = 0;
  if (appUrl) {
    for (const p of ['/.env', '/.env.local', '/.git/config', '/.git/HEAD']) {
      const r = await timed(fetchImpl, `${appUrl}${p}`);
      if (r) tried += 1;
      if (r && r.status === 200 && /(^|\n)\s*[A-Z_]{3,}\s*=|\[core\]|^ref: refs\//.test(r.text)) {
        out.push({ level: 'fix', area: 'probe', file: p, title: `Your app hands out ${p} to anyone who asks`, why: 'That file can hold keys or the app\'s history. A stranger can download it straight from your web address.', fix: `Make sure ${p} is never served by the app or copied into its public folder.` });
      }
    }
    for (const route of apiRoutes(files)) {
      const r = await timed(fetchImpl, `${appUrl}${route}`, { headers: { accept: 'application/json' } });
      if (!r) continue;
      tried += 1;
      if (r.status === 200 && EMAILISH.test(r.text)) {
        out.push({ level: 'fix', area: 'probe', file: route, title: `${route} shows email addresses to anyone, with no sign-in`, why: 'A stranger can open this address and collect your users\' details.', fix: `Make ${route} check who is signed in and only return what that person is allowed to see.` });
      }
    }
  }
  const url = env.NEXT_PUBLIC_SUPABASE_URL || env.VITE_SUPABASE_URL || env.SUPABASE_URL;
  const key = env.NEXT_PUBLIC_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || env.VITE_SUPABASE_ANON_KEY || env.SUPABASE_ANON_KEY;
  if (url && key && /^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url)) {
    for (const table of [...tables.keys()].slice(0, 25)) {
      const r = await timed(fetchImpl, `${url}/rest/v1/${encodeURIComponent(table)}?select=*&limit=5`, { headers: { apikey: key, authorization: `Bearer ${key}` } });
      if (!r) continue;
      tried += 1;
      if (r.status !== 200) continue;
      let rows = [];
      try { rows = JSON.parse(r.text); } catch { /* not a list */ }
      if (!Array.isArray(rows) || !rows.length) continue;
      const cols = Object.keys(rows[0] || {});
      const personal = cols.filter((c) => PERSONAL.test(c.replace(/_/g, ' ')));
      const leaks = personal.length || rows.some((row) => Object.values(row).some((v) => typeof v === 'string' && EMAILISH.test(v)));
      if (leaks) {
        out.push({ level: 'fix', area: 'probe', file: `database: ${table}`, title: `A stranger could read the "${table}" table${personal.length ? `, including ${personal.slice(0, 3).join(', ')}` : ''}`, why: 'Petalship asked your database for this table using only the public key every visitor has, and it answered with real rows.', fix: `Tighten the row level security rules on "${table}" so signed-out visitors can't read people's details.` });
      }
    }
  }
  return { findings: out, tried };
}

// ---------- npm audit ----------
async function addons(cwd, run) {
  if (!fs.existsSync(path.join(cwd, 'package-lock.json'))) return { skipped: 'Only checked for apps with a package-lock.json file.', findings: [] };
  const r = await run('npm', ['audit', '--json', '--omit=dev'], { cwd, timeout: 90000 });
  let data;
  try { data = JSON.parse(r.stdout); } catch { return { skipped: 'npm\'s check could not be reached just now (it needs the internet).', findings: [] }; }
  if (data.error) return { skipped: 'npm\'s check could not be reached just now (it needs the internet).', findings: [] };
  const v = (data.metadata && data.metadata.vulnerabilities) || {};
  const names = Object.keys(data.vulnerabilities || {});
  const serious = (v.critical || 0) + (v.high || 0);
  const findings = [];
  const list = names.slice(0, 4).join(', ') + (names.length > 4 ? ` and ${names.length - 4} more` : '');
  if (serious) findings.push({ level: 'fix', area: 'addons', file: 'package.json', title: `${serious} add-on problem${serious === 1 ? '' : 's'} rated serious or critical`, why: `These add-ons have known security problems: ${list}.`, fix: 'Update the add-ons with known security problems to fixed versions (npm audit fix), without changing how the app works.' });
  else if (v.moderate) findings.push({ level: 'warn', area: 'addons', file: 'package.json', title: `${v.moderate} add-on problem${v.moderate === 1 ? '' : 's'} rated moderate`, why: `These add-ons have known, less serious problems: ${list}.`, fix: 'Update the add-ons with known security problems to fixed versions (npm audit fix), without changing how the app works.' });
  return { findings };
}

// ---------- The whole check ----------
export async function securityCheck({ cwd, appUrl = '', env = {}, emit = () => {}, run = defaultRun, fetchImpl = globalThis.fetch, now = () => new Date(), peopleQuery = null }) {
  const step = (text) => emit({ type: 'activity', text, phase: 'check' });
  const findings = [];
  const skipped = {};
  const files = await appFiles(cwd, run);
  const pkg = readPackage(cwd) || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const kind = deps.next ? 'next' : deps.vite ? 'vite' : 'plain';

  step('Looking for keys and passwords in the code');
  const sqlFiles = [];
  for (const f of files) {
    if (ENV_FILE.test(f) && !ENV_OK.test(f)) {
      findings.push({ level: 'fix', area: 'keys', file: f, title: `The ${f} file is part of the app`, why: '.env files hold secret keys, and this one would be saved to GitHub with the code.', fix: `Remove ${f} from the app and add .env* to .gitignore. Keep keys in Petalship's settings instead.` });
      continue;
    }
    if (LOCKS.test(f) || !TEXT.test(f)) continue;
    const text = read(cwd, f);
    if (text === null) continue;
    if (/\.sql$/i.test(f)) sqlFiles.push({ file: f, text });
    const seen = new Set();
    for (const line of text.split('\n')) {
      for (const [pattern, label] of KEYS) {
        if (pattern.test(line) && !seen.has(label)) { seen.add(label); findings.push({ level: 'fix', area: 'keys', file: f, title: `${label[0].toUpperCase()}${label.slice(1)} is written into ${f}`, why: 'Anyone who can see the code can use it, and on GitHub that can mean anyone.', fix: `Move it out of ${f} into a setting, then make a new key at the service, since this one may have been seen.` }); }
      }
      if (isServiceRoleToken(line) && !seen.has('sr')) { seen.add('sr'); findings.push({ level: 'fix', area: 'keys', file: f, title: `Supabase's admin key is written into ${f}`, why: 'The admin key skips every database rule.', fix: `Take it out of ${f}. Apps should only use Supabase's public key.` }); }
    }
    if (browserFile(f, text, kind)) {
      if (/\b(?:NEXT_PUBLIC_|VITE_|PUBLIC_)[A-Z0-9_]*(?:SECRET|SERVICE_ROLE|PRIVATE|PASSWORD)[A-Z0-9_]*\b/.test(text) || /service_role/.test(text)) {
        findings.push({ level: 'fix', area: 'browser', file: f, title: `${f} sends a secret setting to every visitor`, why: 'Code that runs in the browser can be read by anyone who opens the site.', fix: `Move the secret part of ${f} into a server-only route, and only use public keys in the browser.` });
      }
      if (/dangerouslySetInnerHTML\s*=\s*\{\{\s*__html\s*:\s*(?!['"`])/.test(text) || /\.innerHTML\s*=\s*(?!['"`]\s*[;'"`])[^;\n]*\$\{|\.innerHTML\s*=\s*[a-z_$][\w$.]*\s*;/i.test(text)) {
        findings.push({ level: 'warn', area: 'browser', file: f, title: `${f} puts raw HTML on the page`, why: 'If that HTML ever includes something a visitor typed, they could run their own code on your site (cross-site scripting).', fix: `In ${f}, show text as plain text, or clean the HTML before showing it.` });
      }
      if (/\beval\s*\(|new\s+Function\s*\(/.test(text)) {
        findings.push({ level: 'warn', area: 'browser', file: f, title: `${f} runs code built from text`, why: 'eval and new Function can run whatever ends up in that text, including a visitor\'s.', fix: `Replace eval / new Function in ${f} with ordinary code.` });
      }
    }
  }

  step('Checking the database rules');
  const db = readSql(sqlFiles);
  if (!db.tables.size && !db.policies.length) skipped.database = 'No database tables in the app\'s code yet.';
  findings.push(...databaseFindings(db));

  step('Trying to get in the way a stranger would');
  const p = await probe({ appUrl, files, env, tables: db.tables, fetchImpl });
  findings.push(...p.findings);
  if (!p.tried) skipped.probe = 'The preview wasn\'t running, so this part waits for next time.';

  step('Trying to reach other people\'s data, as a new user who owns nothing');
  if (!peopleQuery) skipped.people = db.tables.size ? 'Connect your Supabase account under Setup so this part can run.' : 'No database tables yet.';
  else {
    const strangerSaw = new Set(p.findings.filter((f) => f.file.startsWith('database: ')).map((f) => f.file.slice(10)));
    const pc = await peopleCheck(peopleQuery, { skipRead: strangerSaw });
    // The live test proves it on the real data; drop the matching "rules say" finding.
    const proven = new Set(pc.findings.map((f) => f.table));
    for (let i = findings.length - 1; i >= 0; i -= 1) if (findings[i].area === 'database' && findings[i].table && proven.has(findings[i].table)) findings.splice(i, 1);
    findings.push(...pc.findings);
    if (pc.skipped) skipped.people = pc.skipped;
  }

  step('Checking add-ons against the list of known problems');
  const a = await addons(cwd, run);
  findings.push(...a.findings);
  if (a.skipped) skipped.addons = a.skipped;

  findings.sort((x, y) => (x.level === y.level ? 0 : x.level === 'fix' ? -1 : 1));
  const checks = CHECKS.map(([id, name]) => {
    const mine = findings.filter((f) => f.area === id);
    return { id, name, fix: mine.filter((f) => f.level === 'fix').length, warn: mine.filter((f) => f.level === 'warn').length, skipped: skipped[id] || '' };
  });
  return { at: now().toISOString(), checks, findings, counts: { fix: findings.filter((f) => f.level === 'fix').length, warn: findings.filter((f) => f.level === 'warn').length } };
}

// What to ask Claude, from the findings the owner wants fixed.
export function fixRequest(findings) {
  const list = findings.slice(0, 12).map((f, i) => `${i + 1}. ${f.title}${f.file ? ` (${f.file})` : ''}. ${f.fix}`);
  return [
    'Fix these problems from Petalship\'s security check. Keep the app looking and working the same for the people who should use it.',
    ...list,
    'If a key was written into the code, move it to a setting and tell me to make a new one, since the old one may have been seen. Never put a secret key in code that runs in the browser.',
    'When you change database rules, add a new file under supabase/migrations rather than editing old ones, and tell me to run it in Supabase if it needs running.',
  ].join('\n');
}

export const MONTH_MS = 30 * 24 * 60 * 60 * 1000;
export const isDue = (at, now = Date.now()) => !at || now - new Date(at).getTime() > MONTH_MS;
