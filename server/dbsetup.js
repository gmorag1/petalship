// Sets up each app's tables in its own Supabase database. The app's database changes live in
// supabase/migrations/*.sql; Petalship runs each new file once, in name order, and remembers
// which ones ran in a small table (petalship_migrations) in that same database. It uses a
// Supabase access token you make once; the token stays in a file on this computer that only
// you can read, and Claude Code is not allowed to open it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { backupSql, describeChange, listBackupsSql, restoreSql, riskyChanges, rowCountSql } from './datasafety.js';

export const SUPABASE_FILE = 'supabase.json';

// When something on Supabase's side needs the person, they get numbered steps and a button to
// the right page, never a bare error.
export const GUIDES = {
  token: {
    steps: [
      'Press the button below to open Access Tokens in Supabase (sign in with GitHub if it asks).',
      'Press Generate new token, call it Petalship, and pick no expiry if Supabase offers it.',
      'Copy the token. It starts with sbp_ and Supabase shows it only once.',
      'Come back to this tab and paste it into the Supabase access token box.',
    ],
    link: { label: 'Open Access Tokens', url: 'https://supabase.com/dashboard/account/tokens' },
  },
  limit: {
    steps: [
      'Press the button below to open your Supabase projects.',
      'Open a project you are not using right now.',
      'Go to Project Settings, then General, and press Pause project. Its data is kept, and you can restore it later.',
      'Come back to this tab and press Add a database again.',
    ],
    link: { label: 'Open my Supabase projects', url: 'https://supabase.com/dashboard/projects' },
  },
  start: {
    steps: [
      'Wait two or three minutes. A new database is sometimes slow to start.',
      'Press the button below and check that the new project shows as healthy in Supabase.',
      'Come back to this tab and press Add a database again. Petalship picks up where it stopped.',
    ],
    link: { label: 'Open my Supabase projects', url: 'https://supabase.com/dashboard/projects' },
  },
  organization: {
    steps: [
      'Press the button below to open Supabase.',
      'Make an organization when it asks. The free plan is fine.',
      'Come back to this tab and press Add a database again.',
    ],
    link: { label: 'Open Supabase', url: 'https://supabase.com/dashboard/projects' },
  },
};
const guided = (message, guide, extra = {}) => Object.assign(new Error(message), GUIDES[guide], { guide }, extra);
const API = 'https://api.supabase.com';

export function createSupabaseStore(dataDir) {
  const file = path.join(dataDir, SUPABASE_FILE);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  return {
    file,
    token: () => read().token || '',
    save(token) {
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(`${file}.tmp`, JSON.stringify({ token }), { mode: 0o600 });
      fs.renameSync(`${file}.tmp`, file);
      fs.chmodSync(file, 0o600);
    },
    remove() { fs.rmSync(file, { force: true }); },
  };
}

export const checkSupabaseToken = (input) => {
  const token = String(input || '').trim();
  if (/^sb_(secret|publishable)_/.test(token)) {
    throw new Error('That is one of the project\'s API keys. This box needs an access token instead: in Supabase, click your picture at the top right, then Account preferences, then Access Tokens.');
  }
  if (!/^sbp_[A-Za-z0-9]{20,100}$/.test(token)) {
    throw new Error('Paste the whole access token. It starts with sbp_ and you make it in Supabase under your account, then Access Tokens.');
  }
  return token;
};

// "https://abcd.supabase.co" -> "abcd"
export const projectRef = (url) => (String(url || '').match(/^https:\/\/([a-z0-9]{10,40})\.supabase\.co\/?$/) || [])[1] || null;

export const migrationFiles = (dir) => {
  const folder = path.join(dir, 'supabase', 'migrations');
  let names = [];
  try { names = fs.readdirSync(folder).filter((f) => /\.sql$/i.test(f)); } catch { return []; }
  return names.sort().map((name) => ({ name, sql: fs.readFileSync(path.join(folder, name), 'utf8') }));
};

const sqlText = (s) => `'${String(s).replace(/'/g, "''")}'`;
// Names one exact version of a setup file, so an OK given for it never covers a later edit.
export const fileHash = (f) => crypto.createHash('sha256').update(`${f.name}\n${f.sql}`).digest('hex').slice(0, 16);
const listWords = (items) => (items.length < 2 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`);
const plainTable = (t) => (t.schema === 'public' ? t.table : `${t.schema}.${t.table}`);

export function createDbSetup({ token, fetchImpl = fetch }) {
  async function call(method, p, body) {
    if (!token) throw guided('Connect your Supabase account first, so Petalship can make and set up your database.', 'token', { needs: 'supabase' });
    const res = await fetchImpl(`${API}${p}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const text = await res.text();
    let data = null;
    try { data = text ? JSON.parse(text) : null; } catch { data = null; }
    if (res.status === 401) throw guided('Supabase did not accept your access token. It may have expired or been deleted. Make a new one like this:', 'token', { needs: 'supabase' });
    if (res.status === 404) throw new Error('Supabase could not find this app\'s project with your access token. Check that the project address is from the same Supabase account.');
    if (method === 'POST' && p === '/v1/projects' && (res.status === 402 || /limit|free (plan|tier)|maximum/i.test(text))) {
      throw guided('Your Supabase account has no room for another free database. The free plan allows 2 at a time, so pause one you are not using:', 'limit', { limit: true });
    }
    if (res.status >= 400) {
      const why = (data && (data.message || data.error)) || text || `error ${res.status}`;
      throw Object.assign(new Error(String(why).slice(0, 500)), { status: res.status, detail: String(why) });
    }
    return data;
  }
  const query = (ref, sql) => call('POST', `/v1/projects/${ref}/database/query`, { query: sql });
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  // The key that is safe to put in an app. New-style publishable key first, made if missing;
  // the older anon key if this account only has those.
  async function publishableKey(ref) {
    const list = async () => (await call('GET', `/v1/projects/${ref}/api-keys?reveal=true`)) || [];
    let keys = await list();
    let pub = keys.find((k) => k.type === 'publishable' && k.api_key);
    if (!pub) {
      await call('POST', `/v1/projects/${ref}/api-keys?reveal=true`, { type: 'publishable', name: 'default' }).catch(() => null);
      keys = await list();
      pub = keys.find((k) => k.type === 'publishable' && k.api_key);
    }
    if (!pub) pub = keys.find((k) => k.name === 'anon' && k.api_key);
    if (!pub) throw new Error('The database is ready, but Supabase did not hand over its publishable key. Copy it from Project Settings, then API Keys, into Setup.');
    return pub.api_key;
  }
  return {
    // Makes a new Supabase project for an app and returns its address and publishable key.
    // The database password is random and kept nowhere: the app never needs it, and Supabase
    // can reset it later if someone ever does.
    async createDatabase({ name, region = 'americas', emit = () => {}, pollMs = 5000, timeoutMs = 10 * 60 * 1000 }) {
      const orgs = (await call('GET', '/v1/organizations')) || [];
      if (!orgs.length) throw guided('Your Supabase account has no organization yet. Make one like this:', 'organization');
      const org = orgs[0];
      emit({ type: 'activity', text: 'Making your database in Supabase' });
      const made = await call('POST', '/v1/projects', {
        name: String(name || 'my-app').slice(0, 60),
        organization_slug: org.slug || org.id,
        db_pass: crypto.randomBytes(24).toString('base64url'),
        region_selection: { type: 'smartGroup', code: region },
      });
      const ref = made && (made.ref || made.id);
      if (!ref) throw new Error('Supabase did not say which project it made. Look in Supabase for it, then connect it under Setup.');
      emit({ type: 'activity', text: 'Waiting for the database to start (this takes a minute or two)' });
      const until = Date.now() + timeoutMs;
      for (;;) {
        const info = await call('GET', `/v1/projects/${ref}`).catch(() => null);
        if (info && /FAILED/.test(info.status || '')) throw guided('Supabase could not start the new database. Here is what to do:', 'start');
        if (info && info.status === 'ACTIVE_HEALTHY') {
          const health = (await call('GET', `/v1/projects/${ref}/health?services=db,rest`).catch(() => null)) || [];
          if (health.length && health.every((h) => h.status === 'ACTIVE_HEALTHY' || h.healthy === true)) break;
        }
        if (Date.now() > until) throw guided('The new database is taking longer than usual to start. Here is what to do:', 'start', { ref });
        await sleep(pollMs);
      }
      const key = await publishableKey(ref);
      return { ref, url: `https://${ref}.supabase.co`, key, organization: org.name || org.slug };
    },
    // Proves the token works: lists the projects it can reach.
    async projects() { return (await call('GET', '/v1/projects')) || []; },
    query,
    // Runs the migrations that have not run yet. Returns the names it ran.
    // A file that would delete, rename or reshape data the app already holds is not run until
    // you say so: Petalship stops and asks, naming what would change and how many rows it
    // reaches. Once you say go ahead (its fileHash is in approved), it first saves a copy of each
    // table it touches (see datasafety.js), then runs.
    async migrate({ url, files, emit = () => {}, approved = [], onBackup = () => {} }) {
      const ref = projectRef(url);
      if (!ref) throw new Error('Connect the app\'s database first.');
      if (!files.length) return [];
      await query(ref, 'create table if not exists public.petalship_migrations (name text primary key, ran_at timestamptz not null default now()); alter table public.petalship_migrations enable row level security;');
      const rows = (await query(ref, 'select name from public.petalship_migrations')) || [];
      const done = new Set(rows.map((r) => r.name));
      const ran = [];
      const reload = () => (ran.length ? query(ref, "notify pgrst, 'reload schema';").catch(() => {}) : null);
      for (const f of files) {
        if (done.has(f.name)) continue;
        const risky = riskyChanges(f.sql);
        if (risky.length) {
          const counts = (await query(ref, rowCountSql(risky))) || [];
          const held = (c) => counts.filter((r) => r.schema === c.schema && (!c.table || r.table === c.table) && Number(r.rows) > 0);
          const atRisk = risky.map((c) => ({ ...c, rows: held(c).reduce((n, r) => n + Number(r.rows), 0) })).filter((c) => c.rows > 0);
          if (atRisk.length) {
            const tables = [];
            for (const c of atRisk) for (const r of held(c)) if (!tables.some((t) => t.schema === r.schema && t.table === r.table)) tables.push({ schema: r.schema, table: r.table });
            const hash = fileHash(f);
            if (!approved.includes(hash)) {
              await reload();
              const said = atRisk.map((c) => describeChange(c, c.rows));
              const what = said.length === 1 ? `This change ${said[0]}.` : `This change:\n${said.map((x) => `- ${x[0].toUpperCase()}${x.slice(1)}`).join('\n')}`;
              const text = `Before I change your database, I need your OK. ${what}\n\nIf you go ahead, I'll save a copy of ${listWords(tables.map(plainTable))} first, so Restore data can put it back.`;
              throw Object.assign(new Error(text), { ran, confirm: { file: f.name, hash, changes: said, tables: tables.map(plainTable), text } });
            }
            emit({ type: 'activity', text: `Saving a copy of ${listWords(tables.map(plainTable))} first` });
            const stamp = `${new Date().toISOString().replace(/\D/g, '').slice(0, 14)}_${crypto.randomBytes(2).toString('hex')}`;
            try {
              const saved = (await query(ref, backupSql({ tables, file: f.name, stamp }))) || [];
              onBackup(saved.map((b) => ({ id: Number(b.id), table: plainTable(b), rows: Number(b.rows), at: b.at, file: f.name })));
            } catch (err) {
              throw Object.assign(new Error(`I stopped before changing your database, because saving a copy of ${listWords(tables.map(plainTable))} did not work: ${err.message}`), { file: f.name, ran, needs: err.needs, steps: err.steps, link: err.link });
            }
          }
        }
        emit({ type: 'activity', text: `Setting up the database: ${f.name.replace(/\.sql$/i, '').replace(/^\d+_?/, '').replace(/_/g, ' ') || f.name}` });
        // One request, so the file and its record either both happen or neither does.
        try {
          await query(ref, `${f.sql.trim().replace(/;?\s*$/, ';')}\ninsert into public.petalship_migrations (name) values (${sqlText(f.name)});`);
        } catch (err) {
          throw Object.assign(new Error(`The database setup file ${f.name} did not run: ${err.message}`), { file: f.name, needs: err.needs, steps: err.steps, link: err.link });
        }
        ran.push(f.name);
      }
      // So the database's web address notices new tables at once.
      await reload();
      return ran;
    },
    // The saved copies of tables, newest first.
    async backups({ url }) {
      const ref = projectRef(url);
      if (!ref) throw new Error('Connect the app\'s database first.');
      const there = (await query(ref, "select to_regclass('petalship_backup.saved') is not null as ok")) || [];
      if (!there.length || !there[0].ok) return [];
      return ((await query(ref, listBackupsSql)) || []).map((b) => ({ id: Number(b.id), table: plainTable(b), rows: Number(b.rows), at: b.at, file: b.file }));
    },
    // Puts a saved copy of a table back (see restoreSql in datasafety.js).
    async restoreBackup({ url, id }) {
      const ref = projectRef(url);
      if (!ref) throw new Error('Connect the app\'s database first.');
      try {
        await query(ref, restoreSql(id));
      } catch (err) {
        throw Object.assign(new Error(`I couldn't put the saved copy back: ${err.message}`), { needs: err.needs, steps: err.steps, link: err.link });
      }
    },
  };
}
