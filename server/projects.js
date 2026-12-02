// Your apps. The builder works on one at a time; each keeps its own chat, versions, files and
// preview in its own folder, so switching never mixes them up. An app set in the builder's
// settings (PROJECT_REPO) comes first and keeps the folder it has always used.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createAppKeys } from './appkeys.js';
import { createSupabaseStore } from './dbsetup.js';
import { gitAuthEnv } from './github.js';
import { createProject, slugify } from './project.js';
import { createStore } from './store.js';
import { createVercelStore } from './vercel.js';

const DEFAULT_INSTALL = 'if [ -d node_modules ] && [ -f package-lock.json ]; then npm install --no-audit --no-fund --prefer-offline; elif [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi';

const niceName = (repo) => {
  const base = path.basename(String(repo).replace(/\/+$/, '')).replace(/\.git$/, '');
  const words = base.replace(/[-_.]+/g, ' ').trim() || 'My app';
  return words.charAt(0).toUpperCase() + words.slice(1);
};

// Accepts a GitHub link in its usual shapes (or owner/name). A folder on this computer also
// works, which the tests use.
export function normalizeRepo(input) {
  const text = String(input || '').trim();
  let m = text.match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/.*)?$/i)
    || text.match(/^git@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?$/i)
    || text.match(/^([\w.-]+)\/([\w.-]+?)(?:\.git)?$/);
  if (m && !text.startsWith('/')) return `https://github.com/${m[1]}/${m[2]}`;
  if (path.isAbsolute(text) && fs.existsSync(text)) return text;
  throw new Error('Paste the GitHub link to the app, like https://github.com/you/your-app');
}

function cleanLiveUrl(input) {
  const text = String(input || '').trim();
  if (!text) return '';
  const withScheme = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  try {
    const u = new URL(withScheme);
    if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw new Error();
    return u.href.replace(/\/$/, '');
  } catch {
    throw new Error('The live site should be a web address, like https://your-app.onrender.com');
  }
}

export function createProjects(rootConfig) {
  const file = path.join(rootConfig.dataDir, 'projects.json');
  fs.mkdirSync(rootConfig.dataDir, { recursive: true });
  // Each app's database and payment keys, kept apart from the list (see appkeys.js).
  const keys = createAppKeys(rootConfig.dataDir);
  rootConfig.keysFile = keys.file;
  // Your Vercel sign-in, used by Go live for apps that live on Vercel (see vercel.js).
  rootConfig.vercelStore = rootConfig.vercelStore || createVercelStore(rootConfig.dataDir);
  rootConfig.vercelFile = rootConfig.vercelStore.file;
  // Your Supabase access token, used to set up each app's tables (see dbsetup.js).
  rootConfig.supabaseStore = rootConfig.supabaseStore || createSupabaseStore(rootConfig.dataDir);
  rootConfig.supabaseFile = rootConfig.supabaseStore.file;

  const settingsEntry = () => ({ id: slugify(niceName(rootConfig.project.repo)), name: niceName(rootConfig.project.repo), fromSettings: true });
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { /* first run */ }
  let list = Array.isArray(saved && saved.projects) ? saved.projects.filter((p) => p && p.id) : [];
  // With no app in the settings (a fresh codespace), the list starts empty until you add one.
  const hasSettingsApp = Boolean(rootConfig.project.repo);
  if (!hasSettingsApp) list = list.filter((p) => !p.fromSettings);
  else if (!list.some((p) => p.fromSettings)) list.unshift(settingsEntry());
  let activeId = saved && list.some((p) => p.id === saved.activeId) ? saved.activeId : (list[0] ? list[0].id : null);

  const save = () => {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ activeId, projects: list }, null, 2));
    fs.renameSync(tmp, file);
  };
  save();

  // Each app gets its own copy of the builder's settings. Anything not set here (the builder's
  // port, the sandbox kind, tokens) is read from the main settings.
  function configFor(entry) {
    const pc = Object.create(rootConfig);
    if (entry.fromSettings) {
      pc.project = { ...rootConfig.project, env: { ...rootConfig.project.env } };
      pc.dataDir = rootConfig.dataDir;
    } else {
      pc.project = {
        repo: entry.repo, baseBranch: entry.baseBranch || 'main', install: entry.install || DEFAULT_INSTALL,
        start: entry.start || 'npm start', port: Number(entry.port) || 3000, env: { ...(entry.env || {}) }, liveUrl: entry.liveUrl || '',
        host: entry.host || '', vercelProjectId: entry.vercelProjectId || '', domain: entry.domain || '',
      };
      pc.dataDir = path.join(rootConfig.dataDir, 'projects', entry.id);
    }
    Object.assign(pc.project.env, keys.get(entry.id));
    // Remembers where the app lives once it has gone live (its Vercel project and web address).
    pc.saveHosting = (fields) => {
      if (entry.fromSettings) return;
      for (const k of ['vercelProjectId', 'liveUrl', 'domain']) if (fields[k] !== undefined) { entry[k] = fields[k]; pc.project[k] = fields[k]; }
      save();
    };
    // The preview must never reach a live database.
    delete pc.project.env.DATABASE_URL;
    return pc;
  }

  const make = (entry) => {
    const config = configFor(entry);
    return { entry, config, project: createProject({ config, store: createStore(config.dataDir) }) };
  };
  let active = activeId ? make(list.find((p) => p.id === activeId)) : null;

  // Asks GitHub (with git, as the builder does when it copies the app) whether the app can be
  // reached, and which branch is the live one.
  const gitRemote = (repo, args) => new Promise((resolve) => {
    execFile('git', args, { timeout: 60000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...gitAuthEnv(rootConfig.githubToken, repo) } },
      (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || '') }));
  });

  async function findLiveBranch(repo, wanted) {
    const head = await gitRemote(repo, ['ls-remote', '--symref', repo, 'HEAD']);
    if (!head.ok) {
      throw new Error(`I couldn't reach that repo. Check the link, and that you're signed in to GitHub in the builder (private repos need it).\n${head.err.trim().split('\n').slice(-2).join('\n')}`);
    }
    if (wanted) {
      const branch = String(wanted).trim();
      if (!/^[\w./-]{1,100}$/.test(branch)) throw new Error('That live branch name does not look right.');
      const has = await gitRemote(repo, ['ls-remote', '--heads', repo, branch]);
      if (!has.ok || !has.out.trim()) throw new Error(`That repo has no branch called ${branch}.`);
      return branch;
    }
    const m = head.out.match(/^ref: refs\/heads\/(\S+)\s+HEAD/m);
    if (!m) throw new Error('That repo looks empty. Push some code to it first, then add it here.');
    return m[1];
  }

  let changing = false;
  const once = async (fn) => {
    if (changing) throw new Error('Still switching. Give it a moment.');
    changing = true;
    try { return await fn(); } finally { changing = false; }
  };

  async function add(body = {}) {
    return once(async () => {
      const repo = normalizeRepo(body.repo);
      const key = (r) => String(r).trim().replace(/\/+$/, '').replace(/\.git$/, '').toLowerCase();
      const existing = list.find((p) => key(p.fromSettings ? rootConfig.project.repo : p.repo) === key(repo));
      if (existing) throw new Error(`${existing.name} is already in your projects.`);
      const liveUrl = cleanLiveUrl(body.liveUrl);
      const start = String(body.start || '').trim() || 'npm start';
      if (start.length > 300 || /[\r\n]/.test(start)) throw new Error('The start command should be one short line, like npm start.');
      const port = body.port === undefined || body.port === '' ? 3000 : Number(body.port);
      if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('The port should be a number between 1024 and 65535, like 3000.');
      const name = String(body.name || '').trim().slice(0, 60) || niceName(repo);
      const baseBranch = await findLiveBranch(repo, body.baseBranch);

      // A fresh folder, unless this app was in the list before: then its chat and files come back.
      let id = slugify(name);
      for (let n = 2; ; n += 1) {
        const dir = path.join(rootConfig.dataDir, 'projects', id);
        let before = null;
        try { before = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).project; } catch { /* new */ }
        const taken = list.some((p) => p.id === id);
        if (!taken && (!fs.existsSync(dir) || (before && before.repo === repo))) break;
        id = `${slugify(name)}-${n}`;
      }
      const entry = { id, name, repo, baseBranch, start, port, liveUrl, addedAt: new Date().toISOString() };
      // Apps started here go live on your own Vercel.
      if (body.host === 'vercel') entry.host = 'vercel';
      list.push(entry);
      save();
      return entry;
    });
  }

  async function switchTo(id) {
    return once(async () => {
      const entry = list.find((p) => p.id === id);
      if (!entry) throw new Error('That project is not in your list.');
      if (active && entry.id === active.entry.id) { entry.openedAt = new Date().toISOString(); save(); return entry; }
      if (active && active.project.isBusy()) throw new Error(`Still working on ${active.entry.name}. Wait for it to finish, or press Stop, then switch.`);
      if (active) await active.project.close();
      active = make(entry);
      activeId = entry.id;
      entry.openedAt = new Date().toISOString(); // for the home screen's "Recently opened"
      save();
      return entry;
    });
  }

  // Takes an app off the list. Nothing on GitHub changes, and its folder stays on this
  // computer, so adding it again brings its chat and files back.
  function remove(id) {
    const entry = list.find((p) => p.id === id);
    if (!entry) throw new Error('That project is not in your list.');
    if (entry.fromSettings) throw new Error(`${entry.name} is the builder's main project, so it stays in the list.`);
    if (active && entry.id === active.entry.id) throw new Error('Switch to another project first, then remove this one.');
    list = list.filter((p) => p.id !== id);
    save();
    keys.forget(id); // its keys go with it
  }

  // Pins an app to the top of the home screen, or takes the pin off.
  function pin(id, pinned) {
    const entry = list.find((p) => p.id === id);
    if (!entry) throw new Error('That project is not in your list.');
    if (pinned) entry.pinned = true; else delete entry.pinned;
    save();
  }

  const repoOf = (p) => (p.fromSettings ? rootConfig.project.repo : p.repo);
  const liveOf = (p) => (p.fromSettings ? rootConfig.project.liveUrl : p.liveUrl) || '';

  // Saves or removes an app's keys. The open app picks them up when its preview restarts.
  function setKeys(kind, body) {
    if (!active) throw new Error('Open an app first.');
    const values = keys.set(active.entry.id, kind, body);
    Object.assign(active.config.project.env, values);
    return keys.summary(active.entry.id);
  }
  function removeKeys(kind) {
    if (!active) throw new Error('Open an app first.');
    const before = keys.get(active.entry.id);
    keys.remove(active.entry.id, kind);
    const after = keys.get(active.entry.id);
    for (const n of Object.keys(before)) if (!(n in after)) delete active.config.project.env[n];
    return keys.summary(active.entry.id);
  }

  // For the home screen: the latest picture of an app and when it last changed, read from its saved
  // state without opening it.
  function coverOf(entry) {
    const dir = configFor(entry).dataDir;
    let versions = [];
    try { versions = JSON.parse(fs.readFileSync(path.join(dir, 'state.json'), 'utf8')).project?.versions || []; } catch { /* never opened */ }
    const changed = versions.length ? versions.at(-1).at : null;
    for (let i = versions.length - 1; i >= 0; i -= 1) {
      const file = path.join(dir, 'shots', `v${Math.floor(Number(versions[i].id))}.jpg`);
      if (fs.existsSync(file)) return { file, changed, key: `${versions[i].id}-${Math.round(fs.statSync(file).mtimeMs).toString(36)}` };
    }
    return { file: null, changed, key: null };
  }
  const cover = (id) => { const entry = list.find((p) => p.id === id); return entry ? coverOf(entry).file : null; };

  return {
    cover,
    keys: () => (active ? keys.summary(active.entry.id) : null),
    setKeys,
    removeKeys,
    active: () => active,
    list: () => ({
      activeId: active ? active.entry.id : null,
      projects: list.map((p) => {
        const c = coverOf(p);
        return { id: p.id, name: p.name, repo: repoOf(p), liveUrl: liveOf(p), host: p.host || '', main: !!p.fromSettings, current: !!active && p.id === active.entry.id, changed: c.changed, cover: c.key, pinned: !!p.pinned, openedAt: p.openedAt || null, addedAt: p.addedAt || null };
      }),
    }),
    add,
    switchTo,
    remove,
    pin,
    close: () => (active ? active.project.close() : undefined),
  };
}
