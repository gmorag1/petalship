// Go live on Vercel: the builder sends the app's code (as it is on GitHub's live branch) straight
// to your own Vercel account, sets the app's settings there, and can point your own web address
// at it. It uses a Vercel access token you make once; the token stays in a file on this computer
// that only you can read, and Claude Code is not allowed to open it.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const VERCEL_FILE = 'vercel.json';
// The app's own settings that also go to the live site (see appkeys.js).
export const LIVE_SETTINGS = ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'STRIPE_SECRET_KEY'];
const API = 'https://api.vercel.com';
const DONE = ['READY'];
const FAILED = ['ERROR', 'CANCELED', 'BLOCKED'];

// Where the token is kept.
export function createVercelStore(dataDir) {
  const file = path.join(dataDir, VERCEL_FILE);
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

// A name Vercel accepts for the project, made from the repo's name.
export function vercelName(repo) {
  const last = String(repo || '').replace(/\/+$/, '').replace(/\.git$/, '').split('/').pop() || 'my-app';
  return last.toLowerCase().replace(/[^a-z0-9._-]+/g, '-').replace(/-{3,}/g, '--').replace(/^[-.]+|[-.]+$/g, '').slice(0, 100) || 'my-app';
}

// A web address someone types: "www.Example.com/" becomes "www.example.com".
export function cleanDomain(input) {
  const d = String(input || '').trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
  if (!/^(?=.{4,253}$)([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(d)) {
    throw new Error('Type the web address you own, like myshop.com or www.myshop.com.');
  }
  if (/\.vercel\.app$/.test(d)) throw new Error('That address is Vercel\'s own. Type a web address you bought, like myshop.com.');
  return d;
}

// Common two-part endings, so "shop.co.uk" counts as the main address, not a sub-address.
const TWO_PART = /\.(co|com|org|net|ac|gov|edu)\.[a-z]{2}$/;
export function isApex(domain) {
  const labels = domain.split('.');
  return labels.length === 2 || (labels.length === 3 && TWO_PART.test(domain));
}

export function createVercel({ token, fetchImpl = fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), pollMs = 5000, maxWaitMs = 15 * 60 * 1000 }) {
  async function api(method, p, body, extraHeaders = {}) {
    if (!token) throw Object.assign(new Error('Connect Vercel first.'), { needs: 'vercel' });
    const raw = Buffer.isBuffer(body);
    const res = await fetchImpl(`${API}${p}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body && !raw ? { 'Content-Type': 'application/json' } : {}), ...extraHeaders },
      body: body === undefined ? undefined : (raw ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let data = {};
    try { data = text ? JSON.parse(text) : {}; } catch { data = {}; }
    if (res.status === 401 || res.status === 403) {
      const err = new Error('Vercel turned the access token down. It may have expired or been removed: make a new one and connect Vercel again.');
      err.needs = 'vercel';
      err.status = res.status;
      throw err;
    }
    return { status: res.status, ok: res.ok, data };
  }
  const fail = (what, r) => new Error(`${what} (${r.status}${r.data && r.data.error && r.data.error.message ? `: ${r.data.error.message}` : ''}).`);

  // Checks the token works, and says whose account it is.
  async function whoami() {
    const r = await api('GET', '/v2/user');
    if (!r.ok) throw fail('Vercel did not accept that token', r);
    const u = r.data.user || {};
    return { username: u.username || u.email || 'your account' };
  }

  async function ensureProject(name, projectId) {
    if (projectId) {
      const r = await api('GET', `/v9/projects/${encodeURIComponent(projectId)}`);
      if (r.ok) return r.data.id;
    }
    const byName = await api('GET', `/v9/projects/${encodeURIComponent(name)}`);
    if (byName.ok) return byName.data.id;
    const made = await api('POST', '/v11/projects', { name, framework: 'nextjs' });
    if (!made.ok) throw fail('Vercel could not make the project', made);
    return made.data.id;
  }

  async function setSettings(projectId, env) {
    const items = Object.entries(env).filter(([, v]) => v).map(([key, value]) => ({
      key, value, type: key.startsWith('NEXT_PUBLIC_') ? 'plain' : 'encrypted', target: ['production', 'preview'],
    }));
    if (!items.length) return 0;
    const r = await api('POST', `/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true`, items);
    if (!r.ok) throw fail('Vercel would not take the app\'s settings', r);
    return items.length;
  }

  // Sends each file once (Vercel skips ones it already has), then starts the build and waits.
  async function deploy({ projectId, name, files, emit = () => {} }) {
    const list = [];
    emit({ type: 'activity', text: `Sending ${files.length} files to Vercel` });
    for (const f of files) {
      const sha = crypto.createHash('sha1').update(f.data).digest('hex');
      const up = await api('POST', '/v2/files', f.data, { 'Content-Type': 'application/octet-stream', 'x-vercel-digest': sha, 'Content-Length': String(f.data.length) });
      if (!up.ok) throw fail(`Vercel would not take ${f.file}`, up);
      list.push({ file: f.file, sha, size: f.data.length });
    }
    const made = await api('POST', '/v13/deployments?skipAutoDetectionConfirmation=1', {
      name, project: projectId, target: 'production', files: list, projectSettings: { framework: 'nextjs' },
    });
    if (!made.ok) throw fail('Vercel could not start the build', made);
    emit({ type: 'activity', text: 'Vercel is building the live site' });
    let d = made.data;
    const started = Date.now();
    while (!DONE.includes(d.readyState) && !FAILED.includes(d.readyState)) {
      if (Date.now() - started > maxWaitMs) throw new Error('Vercel is taking a long time to build. Check the project on vercel.com in a few minutes.');
      await sleep(pollMs);
      const r = await api('GET', `/v13/deployments/${encodeURIComponent(made.data.id)}`);
      if (!r.ok) throw fail('Could not check on the build', r);
      d = r.data;
    }
    if (FAILED.includes(d.readyState)) {
      const err = new Error(`The live build failed on Vercel, so the site was not changed.${d.errorMessage ? ` Vercel says: ${d.errorMessage}` : ''}`);
      err.buildFailed = true;
      throw err;
    }
    // The shortest *.vercel.app address is the project's own, which stays the same each time.
    const aliases = (d.alias || []).filter((a) => /\.vercel\.app$/.test(a)).sort((a, b) => a.length - b.length);
    const url = `https://${aliases[0] || d.url}`;
    return { url, deploymentId: made.data.id };
  }

  // What the person must set at the company they bought the address from.
  async function records(projectId, domain, verification = []) {
    const r = await api('GET', `/v6/domains/${encodeURIComponent(domain)}/config?projectIdOrName=${encodeURIComponent(projectId)}`);
    if (!r.ok) throw fail('Could not read the address\'s settings from Vercel', r);
    const best = (arr) => {
      const top = [...(arr || [])].sort((a, b) => (a.rank || 99) - (b.rank || 99))[0];
      if (!top) return '';
      return Array.isArray(top.value) ? top.value[0] || '' : top.value || '';
    };
    const out = [];
    if (isApex(domain)) out.push({ type: 'A', name: '@', value: best(r.data.recommendedIPv4) || '76.76.21.21' });
    else out.push({ type: 'CNAME', name: domain.split('.')[0], value: best(r.data.recommendedCNAME) || 'cname.vercel-dns.com' });
    for (const v of verification) if (v && v.type && v.domain && v.value) out.push({ type: v.type, name: v.domain, value: v.value });
    return { misconfigured: Boolean(r.data.misconfigured), records: out };
  }

  async function addDomain(projectId, domain) {
    const r = await api('POST', `/v10/projects/${encodeURIComponent(projectId)}/domains`, { name: domain });
    if (r.status === 409) throw new Error(`${domain} is already used by another Vercel project. Remove it there first.`);
    let verified = true;
    let verification = [];
    // 400 means it is already on this project: just check where it stands.
    if (r.status === 400) return checkDomain(projectId, domain);
    if (!r.ok) throw fail('Vercel could not add that address', r);
    verified = r.data.verified !== false;
    verification = r.data.verification || [];
    const dns = await records(projectId, domain, verified ? [] : verification);
    return { domain, verified, ...dns, working: verified && !dns.misconfigured };
  }

  async function checkDomain(projectId, domain) {
    const v = await api('POST', `/v9/projects/${encodeURIComponent(projectId)}/domains/${encodeURIComponent(domain)}/verify`);
    const verified = v.ok ? v.data.verified !== false : false;
    const dns = await records(projectId, domain, verified ? [] : ((v.data && v.data.verification) || []));
    return { domain, verified, ...dns, working: verified && !dns.misconfigured };
  }

  return { whoami, ensureProject, setSettings, deploy, addDomain, checkDomain };
}
