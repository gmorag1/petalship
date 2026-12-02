// Share for feedback: a link friends can open to try the app's preview and leave comments, which
// show up in the builder. The link carries a long random key; without it every page is refused.
// Turning sharing off stops the link at once, and turning it on again makes a new one.
// Friends only ever reach the running preview and the comment box, never the builder.
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asLocalOrigin } from './preview-proxy.js';

const widgetFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'feedback.js');
const LOCAL_NAMES = ['localhost', '127.0.0.1', '::1'];
const COOKIE = 'builder_share';
const MAX_SAVED = 200;
const MAX_PER_TEN_MINUTES = 30;

const sameKey = (a, b) => {
  const x = crypto.createHash('sha256').update(String(a || '')).digest();
  const y = crypto.createHash('sha256').update(String(b || '')).digest();
  return Boolean(a) && Boolean(b) && crypto.timingSafeEqual(x, y);
};
const cookieOf = (req) => {
  const m = String(req.headers.cookie || '').match(new RegExp(`(?:^|;\\s*)${COOKIE}=([^;]+)`));
  return m ? m[1] : '';
};
// The app never sees the share key in its own cookies.
const withoutShareCookie = (cookie) => String(cookie || '').split(/;\s*/).filter((c) => c && !c.startsWith(`${COOKIE}=`)).join('; ');

// In a codespace a forwarded port is private (only you) until it is made public. The builder
// asks GitHub's own command for that; if it can't, it shows the two clicks to do it by hand.
export function codespacePortVisibility(config) {
  const run = (env) => new Promise((resolve) => {
    execFile('gh', ['codespace', 'ports', 'visibility', `${config.sharePort}:${env.visibility}`, '-c', config.codespace.name],
      { timeout: 30000, env: { ...process.env, GH_PROMPT_DISABLED: '1', ...env.extra } }, (err) => resolve(!err));
  });
  return async (visibility) => {
    if (await run({ visibility, extra: {} })) return true;
    // The builder's own GitHub sign-in may be allowed where the codespace's built-in key is not.
    if (config.githubToken) return run({ visibility, extra: { GH_TOKEN: config.githubToken } });
    return false;
  };
}

export function createShare({ config, projects }) {
  let server = null;
  let key = '';
  let madePublic = false;
  const recent = [];

  const feedbackFile = () => {
    const a = projects.active();
    return a ? path.join(a.config.dataDir, 'feedback.json') : null;
  };
  const readFeedback = () => { try { return JSON.parse(fs.readFileSync(feedbackFile(), 'utf8')) || []; } catch { return []; } };
  const writeFeedback = (items) => {
    const file = feedbackFile();
    if (!file) return;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(items.slice(-MAX_SAVED), null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };

  const shareHost = () => (config.codespace ? new URL(config.codespace.url(config.sharePort)).hostname : null);
  const hostOk = (req) => {
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    return LOCAL_NAMES.includes(hostname) || hostname === shareHost();
  };
  const appPort = () => { const a = projects.active(); return a && a.project.appPort ? a.project.appPort() : null; };
  const plain = (res, status, text) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' }); res.end(text); };

  function addFeedback(req, res) {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 20000) req.destroy(); else chunks.push(c); });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch { return plain(res, 400, 'That did not look right.'); }
      const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);
      const text = String(body.text || '').trim().slice(0, 1000);
      if (!text) return plain(res, 400, 'Write something first.');
      const now = Date.now();
      while (recent.length && now - recent[0] > 10 * 60 * 1000) recent.shift();
      if (recent.length >= MAX_PER_TEN_MINUTES) return plain(res, 429, 'Lots of feedback just now. Try again in a few minutes.');
      recent.push(now);
      const items = readFeedback();
      items.push({
        id: crypto.randomBytes(6).toString('hex'), at: new Date(now).toISOString(),
        name: clip(body.name, 60) || 'Someone', text, page: clip(body.page, 200), element: clip(body.element, 200), done: false,
      });
      writeFeedback(items);
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end('{"ok":true}');
    });
  }

  function handle(req, res) {
    if (!hostOk(req)) return plain(res, 403, 'Blocked.');
    const url = new URL(req.url, 'http://share');
    // Opening the link: the key goes into a cookie, so the app's own links keep working.
    const open = url.pathname.match(/^\/s\/([A-Za-z0-9_-]{20,})\/?$/);
    if (open) {
      if (!sameKey(open[1], key)) return plain(res, 404, 'This share link has been turned off. Ask for a new one.');
      res.writeHead(302, { Location: '/', 'Set-Cookie': `${COOKIE}=${key}; Path=/; HttpOnly;${config.codespace ? ' Secure;' : ''} SameSite=Lax; Max-Age=604800`, 'Cache-Control': 'no-store' });
      return res.end();
    }
    if (!sameKey(cookieOf(req), key)) return plain(res, 404, 'This share link has been turned off, or the link was not opened in full. Ask for a new one.');
    if (url.pathname === '/__feedback/widget.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(fs.readFileSync(widgetFile, 'utf8'));
    }
    if (url.pathname === '/__feedback/send') {
      if (req.method !== 'POST' || req.headers['x-feedback'] !== '1') return plain(res, 400, 'That did not look right.');
      return addFeedback(req, res);
    }
    const port = appPort();
    if (!port) return plain(res, 502, 'The app is not running right now. Try again in a minute.');
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    const headers = asLocalOrigin({ ...req.headers, host: `localhost:${port}` }, hostname, port);
    const cookie = withoutShareCookie(headers.cookie);
    if (cookie) headers.cookie = cookie; else delete headers.cookie;
    delete headers['accept-encoding'];
    const tag = '<script src="/__feedback/widget.js" defer></script>';
    const upstream = http.request({ host: '127.0.0.1', port, method: req.method, path: req.url, headers }, (up) => {
      const type = String(up.headers['content-type'] || '');
      if (!type.includes('text/html')) { res.writeHead(up.statusCode, up.headers); return up.pipe(res); }
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        let page = Buffer.concat(chunks).toString('utf8');
        page = /<\/body>/i.test(page) ? page.replace(/<\/body>/i, `${tag}</body>`) : page + tag;
        const out = { ...up.headers };
        for (const h of ['content-length', 'content-encoding', 'transfer-encoding', 'content-security-policy']) delete out[h];
        res.writeHead(up.statusCode, { ...out, 'content-length': Buffer.byteLength(page) });
        res.end(page);
      });
    });
    upstream.on('error', () => { if (!res.headersSent) plain(res, 502, 'The app is not answering right now.'); else res.end(); });
    req.pipe(upstream);
  }

  function upgrade(req, socket, head) {
    const port = appPort();
    if (!hostOk(req) || !sameKey(cookieOf(req), key) || !port) return socket.destroy();
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    const headers = asLocalOrigin({ ...req.headers }, hostname, port);
    const cookie = withoutShareCookie(headers.cookie);
    if (cookie) headers.cookie = cookie; else delete headers.cookie;
    const up = net.connect(port, '127.0.0.1', () => {
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(headers).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  }

  const linkBase = () => (config.codespace && config.sharePort ? config.codespace.url(config.sharePort) : `http://localhost:${server.address().port}`);
  const visibility = config.portVisibility || (config.codespace && config.sharePort ? codespacePortVisibility(config) : null);

  function state() {
    const items = projects.active() ? readFeedback() : [];
    return {
      on: Boolean(server),
      url: server ? `${linkBase()}/s/${key}` : '',
      // public: anyone with the link can open it. manual: you still need to make the port public.
      // local: only works on this computer (the builder is not in a codespace).
      reach: !server ? null : (!visibility ? 'local' : (madePublic ? 'public' : 'manual')),
      port: config.sharePort || (server ? server.address().port : null),
      feedback: items.filter((f) => !f.done).reverse(),
    };
  }

  async function start() {
    if (!projects.active()) throw new Error('Open an app first.');
    if (!server) {
      key = crypto.randomBytes(24).toString('base64url');
      server = http.createServer(handle);
      server.on('upgrade', upgrade);
      await new Promise((resolve, reject) => {
        server.once('error', reject);
        server.listen(config.sharePort || 0, '127.0.0.1', resolve);
      }).catch((err) => { server = null; key = ''; throw new Error(`Could not start the share link (${err.code || err.message}).`); });
    }
    if (visibility && !madePublic) madePublic = await visibility('public').catch(() => false);
    return state();
  }

  async function stop() {
    if (server) {
      server.closeAllConnections();
      server.close();
      server = null;
    }
    key = '';
    if (visibility && madePublic) { await visibility('private').catch(() => false); madePublic = false; }
    return state();
  }

  function markDone(id) {
    const items = readFeedback();
    const item = items.find((f) => f.id === id);
    if (item) { item.done = true; writeFeedback(items); }
    return state();
  }

  return { start, stop, state, markDone };
}
