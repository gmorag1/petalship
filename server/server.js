// The builder's web server: the page you use, and the actions behind its buttons.
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { ADD_REQUESTS } from './appkeys.js';
import { createAuth } from './auth.js';
import { checkConfig, loadConfig } from './config.js';
import { commitIdentity } from './github.js';
import { currentPlan, setPlanFile } from './plan.js';
import { limitsInfo, sessionSeconds } from './limits.js';
import { createNewApp } from './newapp.js';
import { createProjects } from './projects.js';
import { createSetup } from './setup.js';
import { createShare } from './share.js';
import { createVercel } from './vercel.js';
import { checkSupabaseToken, createDbSetup } from './dbsetup.js';

// No tracking. Petalship itself sends nothing anywhere, and it switches off the usage reports that
// the tools it runs would otherwise send: Claude Code's usage and error reports, and Next.js's.
// Everything Petalship starts (Claude, the app, installs) inherits these.
for (const name of ['DISABLE_TELEMETRY', 'DISABLE_ERROR_REPORTING', 'NEXT_TELEMETRY_DISABLED', 'DO_NOT_TRACK']) {
  if (!process.env[name]) process.env[name] = '1';
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

export function createBuilderServer(config = loadConfig()) {
  const limits = () => limitsInfo({ plan: currentPlan(), codespace: Boolean(config.codespace), cores: os.cpus().length, uptimeSec: sessionSeconds() });
  const auth = createAuth(config);
  // Your apps: the builder works on one at a time, and you can switch or add one.
  const projects = createProjects(config);
  const setup = createSetup({ config, commands: config.setupCommands || {} });
  // Starting a brand-new app on your own GitHub (tests swap in a stand-in for GitHub).
  const newApp = config.newAppFactory ? config.newAppFactory(config) : createNewApp({ config, identity: () => commitIdentity({ config }) });
  // The share-for-feedback link for the open app.
  const share = createShare({ config, projects });
  // The plan meter's last reading from Claude Code (see plan.js).
  setPlanFile(config.dataDir);
  const webDir = path.join(config.root, 'web');

  let lastNote = 0;
  const noteInUse = (what) => {
    if (!config.codespace || Date.now() - lastNote < 60000) return;
    lastNote = Date.now();
    console.log(`${new Date().toLocaleTimeString()} ${what || 'Builder in use'}`);
  };
  const sendFile = (res, name) => {
    const file = path.join(webDir, name);
    if (!file.startsWith(webDir) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' });
    fs.createReadStream(file).pipe(res);
  };
  const modulesDir = path.join(config.root, 'node_modules');
  const sendVendor = (res, name) => {
    const file = path.join(modulesDir, name);
    if (!file.startsWith(modulesDir) || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'max-age=3600' });
    fs.createReadStream(file).pipe(res);
  };
  const sameToken = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a || '')).digest();
    const y = crypto.createHash('sha256').update(String(b || '')).digest();
    return Boolean(a) && crypto.timingSafeEqual(x, y);
  };
  const json = (res, code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
  const readBody = (req, limit = 100000) => new Promise((resolve) => {
    let raw = '';
    req.on('data', (d) => { raw += d; if (raw.length > limit) { req.destroy(); resolve({}); } });
    req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } });
  });

  // Videos play in the page (browsers ask for them in pieces, so "Range" requests are answered)
  // and can be downloaded.
  const sendVideo = (req, res, project, name, download) => {
    const file = project.videoFile(name);
    if (!file) { res.writeHead(404); return res.end('Not found'); }
    const size = fs.statSync(file).size;
    const headers = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
    if (download) headers['Content-Disposition'] = `attachment; filename="${name}"`;
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (m && (m[1] || m[2])) {
      let start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      let end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${size}` }); return res.end(); }
      res.writeHead(206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': end - start + 1 });
      return fs.createReadStream(file, { start, end }).pipe(res);
    }
    res.writeHead(200, { ...headers, 'Content-Length': size });
    return fs.createReadStream(file).pipe(res);
  };

  // Streams progress to the page as one JSON object per line.
  const streamAction = async (res, action) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' });
    const emit = (ev) => {
      noteInUse(ev.type === 'activity' ? ev.text : null);
      try { res.write(`${JSON.stringify(ev)}\n`); } catch { /* page closed */ }
    };
    try { await action(emit); } catch (err) { emit({ type: 'error', text: err.message, steps: err.steps, link: err.link, needs: err.needs, confirm: err.confirm }); }
    res.end();
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const route = `${req.method} ${url.pathname}`;
    // In a codespace, a line now and then while you use the page keeps it from switching off
    // as idle (GitHub counts terminal output as activity; see .devcontainer/attach.sh).
    if (url.pathname.startsWith('/api/')) noteInUse();
    const { project, entry, config: projectConfig } = projects.active() || { project: null, entry: null, config: {} };
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'no-referrer');

    // On a laptop, only answer pages that really are localhost. This stops a trick where a
    // website points its own name at your computer to reach the builder ("DNS rebinding").
    if (config.host === '127.0.0.1') {
      const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
      // In a codespace, GitHub forwards the builder's own private address here too.
      const forwarded = config.codespace && hostname === new URL(config.codespace.url(config.listeningPort || config.port)).hostname;
      if (!['localhost', '127.0.0.1', '::1'].includes(hostname) && !forwarded) return json(res, 403, { error: 'Blocked.' });
    }

    if (route === 'POST /login') {
      const body = await readBody(req);
      if (auth.tooManyTries()) return json(res, 429, { error: 'Too many wrong tries. Wait 15 minutes, then try again.' });
      if (!auth.checkPassword(body.password)) return json(res, 401, { error: 'Wrong password.' });
      res.setHeader('Set-Cookie', auth.makeCookie());
      return json(res, 200, { ok: true });
    }
    if (route === 'POST /logout') { res.setHeader('Set-Cookie', auth.clearCookie()); return json(res, 200, { ok: true }); }
    if (url.pathname === '/login.css' || url.pathname === '/styles.css') return sendFile(res, 'styles.css');

    // record-video, run by Claude Code, proves who it is with the token the builder gave that run.
    if (route === 'POST /api/record-video' && project && projectConfig.agentToken && sameToken(req.headers['x-builder-token'], projectConfig.agentToken)) {
      const body = await readBody(req);
      try { return json(res, 200, { ok: true, video: await project.record({ ...body, fromAgent: true }) }); } catch (err) { return json(res, 400, { error: err.message }); }
    }

    // look-at-page, also run by Claude Code with the same token: pictures of a page to check its design.
    if (route === 'POST /api/look' && project && projectConfig.agentToken && sameToken(req.headers['x-builder-token'], projectConfig.agentToken)) {
      const body = await readBody(req);
      try { return json(res, 200, { ok: true, ...(await project.look(body)) }); } catch (err) { return json(res, 400, { error: err.message }); }
    }

    // In a codespace: the first browser to open the page becomes yours (see auth.js).
    if (auth.device && !auth.isSignedIn(req)) {
      const opening = req.method === 'GET' && url.pathname === '/' && /text\/html/.test(String(req.headers.accept || ''));
      const cookie = opening ? auth.device.claim(url) : null;
      if (cookie) { res.writeHead(302, { 'Set-Cookie': cookie, Location: '/' }); return res.end(); }
      if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'This builder belongs to another browser.' });
      res.writeHead(403, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Petalship</title>
<body style="font:16px system-ui;max-width:34em;margin:3em auto;padding:0 1em;line-height:1.5"><h1>This builder is linked to another browser</h1>
<p>Each builder only opens in its owner's browser. If it's yours, go to your codespace, press <b>Control</b> and the backtick key <b>\`</b> together to show the Terminal, and click the link that starts with "Open the builder in another browser".</p></body>`);
    }

    if (!auth.isSignedIn(req)) {
      if (url.pathname.startsWith('/api/')) return json(res, 401, { error: 'Please sign in.' });
      return sendFile(res, 'login.html');
    }

    if (req.method === 'POST' && url.pathname.startsWith('/api/') && req.headers['x-builder'] !== '1') {
      return json(res, 403, { error: 'Blocked.' });
    }

    // Signing in to Claude and GitHub from the page (no Terminal).
    try {
      switch (route) {
        case 'GET /api/setup': return json(res, 200, await setup.status());
        case 'POST /api/setup/claude/start': return json(res, 200, await setup.startClaude());
        case 'GET /api/setup/claude/screen': return json(res, 200, setup.claudeScreen(url.searchParams.get('since')));
        case 'POST /api/setup/claude/keys': { const body = await readBody(req, 20000); return json(res, 200, setup.claudeKeys(body.data)); }
        case 'POST /api/setup/github/start': return json(res, 200, await setup.startGithub());
        // Your Vercel sign-in: an access token you make once at vercel.com.
        case 'GET /api/limits': return json(res, 200, limits());
        case 'GET /api/vercel': return json(res, 200, { connected: Boolean(config.vercelStore.token()) });
        case 'POST /api/vercel': {
          const body = await readBody(req);
          if (body.remove) { config.vercelStore.remove(); return json(res, 200, { connected: false }); }
          const token = String(body.token || '').trim();
          if (!/^[A-Za-z0-9_-]{16,200}$/.test(token)) return json(res, 400, { error: 'Paste the whole token from vercel.com/account/tokens. It is one long line of letters and numbers.' });
          const vercel = config.vercelFactory ? config.vercelFactory(token) : createVercel({ token });
          const who = await vercel.whoami();
          config.vercelStore.save(token);
          return json(res, 200, { connected: true, account: who.username });
        }
        // Your Supabase sign-in: an access token you make once. It lets Petalship make each app's
        // database and set up its tables, so you never copy project addresses or keys by hand.
        case 'GET /api/supabase': return json(res, 200, { connected: Boolean(config.supabaseStore.token()) });
        case 'POST /api/supabase': {
          const body = await readBody(req);
          if (body.remove) { config.supabaseStore.remove(); return json(res, 200, { connected: false }); }
          const token = checkSupabaseToken(body.token);
          const db = config.dbSetupFactory ? config.dbSetupFactory(token) : createDbSetup({ token });
          await db.projects();
          config.supabaseStore.save(token);
          return json(res, 200, { connected: true });
        }
        default: break;
      }
    } catch (err) { return json(res, 400, { error: err.message, steps: err.steps, link: err.link }); }

    // Things that need an app: with none added yet, the page shows the Projects list instead.
    const needsApp = url.pathname.startsWith('/api/') && !url.pathname.startsWith('/api/projects');
    if (!project && needsApp) {
      if (route === 'GET /api/state') return json(res, 200, { noProject: true, codespace: Boolean(config.codespace) });
      return json(res, 400, { error: 'Add an app first: press Projects at the top left.' });
    }

    try {
      switch (route) {
        case 'GET /': return sendFile(res, 'index.html');
        case 'GET /app.js': return sendFile(res, 'app.js');
        // The terminal panel that shows Claude Code's own sign-in (from the xterm.js package).
        case 'GET /vendor/xterm.js': return sendVendor(res, '@xterm/xterm/lib/xterm.js');
        case 'GET /vendor/xterm.css': return sendVendor(res, '@xterm/xterm/css/xterm.css');
        case 'GET /vendor/addon-fit.js': return sendVendor(res, '@xterm/addon-fit/lib/addon-fit.js');
        case 'GET /api/state': return json(res, 200, { ...await project.publicState(), projectId: entry.id, projectName: entry.name, codespace: Boolean(config.codespace), plan: currentPlan() });
        case 'GET /api/projects': return json(res, 200, projects.list());
        case 'POST /api/projects/add': {
          const body = await readBody(req);
          try { return json(res, 200, { project: await projects.add(body), ...projects.list() }); } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'GET /api/projects/starters': return json(res, 200, newApp.starters());
        case 'POST /api/projects/new': {
          const body = await readBody(req);
          try {
            const made = await newApp.create(body);
            const project = await projects.add({ repo: made.repo, name: made.name, start: 'npm run dev', port: 3000, host: 'vercel' });
            return json(res, 200, { project, firstRequest: made.firstRequest, ...projects.list() });
          } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/projects/switch': {
          const body = await readBody(req);
          try { await share.stop(); return json(res, 200, { project: await projects.switchTo(body.id), ...projects.list() }); } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/projects/pin': {
          const body = await readBody(req);
          try { projects.pin(body.id, body.pinned !== false); return json(res, 200, projects.list()); } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/projects/remove': {
          const body = await readBody(req);
          try { projects.remove(body.id); return json(res, 200, projects.list()); } catch (err) { return json(res, 400, { error: err.message }); }
        }
        // The app's database and payment keys, and the one-click additions that use them.
        case 'GET /api/keys': return json(res, 200, projects.keys());
        case 'POST /api/keys': {
          const body = await readBody(req);
          let summary;
          try { summary = body.remove ? projects.removeKeys(body.kind) : projects.setKeys(body.kind, body); } catch (err) { return json(res, 400, { error: err.message }); }
          return streamAction(res, async (emit) => {
            await project.restartPreview(emit);
            emit({ type: 'keys', keys: summary });
            // With the Supabase token in, set up the app's tables in the database just connected.
            if (body.kind === 'database' && !body.remove && config.supabaseStore.token()) {
              await project.setupDatabase(emit).catch((err) => emit(err.confirm ? { type: 'database-confirm', confirm: err.confirm } : { type: 'database', ok: false, text: err.message }));
            }
          });
        }
        // One click: makes the app's own Supabase database, connects it and sets up its tables.
        case 'POST /api/database/create': {
          const token = config.supabaseStore.token();
          if (!token) return json(res, 400, { error: 'Connect your Supabase account first.', needs: 'supabase' });
          if (projects.keys().database.connected) return json(res, 400, { error: 'This app already has a database.' });
          if (project.isBusy()) return json(res, 400, { error: 'Wait for the current change to finish, then try again.' });
          return streamAction(res, async (emit) => {
            const db = config.dbSetupFactory ? config.dbSetupFactory(token) : createDbSetup({ token });
            const name = String(entry.name || 'my-app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'my-app';
            const made = await db.createDatabase({ name, emit });
            const summary = projects.setKeys('database', { url: made.url, key: made.key });
            await project.restartPreview(emit);
            emit({ type: 'keys', keys: summary });
            const r = await project.setupDatabase(emit).catch((err) => { emit(err.confirm ? { type: 'database-confirm', confirm: err.confirm } : { type: 'database', ok: false, text: err.message }); return null; });
            emit({ type: 'done', text: `Your app now has its own database${r && r.ran.length ? ', with its tables set up' : ''}.` });
          });
        }
        // "Export code": the app's files as a .zip, with a guide to hosting it anywhere.
        case 'GET /api/export': {
          try {
            const { filename, zip } = await project.exportCode(entry.name);
            res.writeHead(200, { 'Content-Type': 'application/zip', 'Content-Length': zip.length, 'Content-Disposition': `attachment; filename="${filename}"`, 'Cache-Control': 'no-store' });
            return res.end(zip);
          } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/database/setup': return streamAction(res, async (emit) => { await project.setupDatabase(emit); });
        // Your answer to "this change touches data already in your database".
        case 'POST /api/database/confirm': {
          const body = await readBody(req);
          return streamAction(res, (emit) => project.confirmDatabase(emit, body.hash));
        }
        case 'POST /api/database/cancel': return streamAction(res, (emit) => project.cancelDatabase(emit));
        case 'POST /api/database/restore': {
          const body = await readBody(req);
          return streamAction(res, (emit) => project.restoreData(emit, body.id));
        }
        case 'POST /api/add': {
          const body = await readBody(req);
          const request = ADD_REQUESTS[body.what];
          if (!request) return json(res, 400, { error: 'Pick Sign-in or Payments.' });
          const have = projects.keys();
          if (body.what === 'signin' && !have.database.connected) return json(res, 400, { error: 'Sign-in needs a database first: connect one, then try again.', needs: 'database' });
          if (body.what === 'payments' && !have.payments.connected) return json(res, 400, { error: 'Payments need your Stripe test keys first.', needs: 'payments' });
          return streamAction(res, (emit) => project.chat(request, emit, 'build'));
        }
        // Share for feedback: a link friends can open and comment on.
        case 'GET /api/share': return json(res, 200, share.state());
        case 'POST /api/share': {
          const body = await readBody(req);
          try { return json(res, 200, body.on ? await share.start() : await share.stop()); } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/share/done': { const body = await readBody(req); return json(res, 200, share.markDone(String(body.id || ''))); }
        case 'POST /api/open': return streamAction(res, (emit) => project.open(emit));
        case 'POST /api/chat': {
          const body = await readBody(req, 30 * 1024 * 1024); // room for a few pictures
          return streamAction(res, (emit) => project.chat(body.text, emit, body.mode || 'build', body.selection || null, body.images || [], body.page || '/'));
        }
        case 'POST /api/publish': { const body = await readBody(req); return streamAction(res, (emit) => project.publish(emit, { acceptRisks: body.acceptRisks === true })); }
        case 'POST /api/golive': {
          const body = await readBody(req);
          if (projectConfig.project.host === 'vercel' && !config.vercelStore.token()) return json(res, 400, { error: 'Connect Vercel first, so the builder can put your app online.', needs: 'vercel' });
          return streamAction(res, (emit) => project.goLive(emit, { acceptRisks: body.acceptRisks === true }));
        }
        // The security check: see the last result, or run it now.
        case 'GET /api/security': return json(res, 200, project.securityState());
        case 'POST /api/security': return streamAction(res, async (emit) => { await project.checkSecurity(emit); });
        // Your own web address on Vercel.
        case 'POST /api/domain': {
          const body = await readBody(req);
          try { return json(res, 200, await project.setDomain(body.domain)); } catch (err) { return json(res, 400, { error: err.message, needs: err.needs }); }
        }
        case 'POST /api/domain/check': {
          try { return json(res, 200, await project.checkDomain()); } catch (err) { return json(res, 400, { error: err.message, needs: err.needs }); }
        }
        case 'POST /api/fresh': return streamAction(res, (emit) => project.startFresh(emit));
        // The plan's parts still to build: skip one, or carry on after a pause.
        case 'POST /api/parts': {
          const body = await readBody(req);
          if (typeof body.skip === 'string') return json(res, 200, project.skipPart(body.skip.slice(0, 80)));
          if (body.carryOn === true) return json(res, 200, project.carryOnParts());
          return json(res, 400, { error: 'Say which part to skip, or carry on.' });
        }
        case 'POST /api/stop': return json(res, 200, { stopping: await project.stop() });
        case 'POST /api/undo': return streamAction(res, (emit) => project.undo(emit));
        // A change cut off by a restart: finish it, or put the app back as it was.
        case 'POST /api/resume': return streamAction(res, (emit) => project.resume(emit));
        case 'POST /api/resume/drop': return streamAction(res, (emit) => project.dropInterrupted(emit));
        case 'POST /api/files/delete': {
          const body = await readBody(req);
          return json(res, 200, { deleted: project.deleteFile(body.name) });
        }
        case 'POST /api/recording': {
          // A screen recording from the Record button, sent as the raw video file.
          if (!/^video\/(webm|mp4)\b/.test(String(req.headers['content-type'] || ''))) return json(res, 400, { error: 'That is not a video.' });
          const file = project.incomingFile();
          const limit = 500 * 1048576;
          const saved = await new Promise((resolve) => {
            let size = 0;
            const out = fs.createWriteStream(file);
            req.on('data', (d) => { size += d.length; if (size > limit) { req.destroy(); out.destroy(); resolve(false); } });
            req.pipe(out);
            out.on('finish', () => resolve(size > 0));
            out.on('error', () => resolve(false));
            req.on('error', () => resolve(false));
          });
          if (!saved) { fs.rmSync(file, { force: true }); return json(res, 400, { error: 'The recording did not arrive, or it was over 500 MB.' }); }
          try {
            return json(res, 200, await project.saveRecording({ file, seconds: url.searchParams.get('seconds'), page: url.searchParams.get('page') }));
          } catch (err) { return json(res, 400, { error: err.message }); }
        }
        case 'POST /api/restore': {
          const body = await readBody(req);
          return streamAction(res, (emit) => project.restore(body.id, emit));
        }
        default:
          if (req.method === 'GET' && url.pathname.startsWith('/api/projects/cover/')) {
            const file = projects.cover(decodeURIComponent(url.pathname.slice(20)));
            if (!file) { res.writeHead(404); return res.end('Not found'); }
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
            return res.end(fs.readFileSync(file));
          }
          if (req.method === 'GET' && /^\/api\/shots\/\d{1,9}$/.test(url.pathname)) {
            const file = project.shotFile(Number(url.pathname.slice(11)));
            if (!file) { res.writeHead(404); return res.end('Not found'); }
            // The address carries the version's own code, so a picture never changes behind it.
            res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=31536000, immutable', 'X-Content-Type-Options': 'nosniff' });
            return res.end(fs.readFileSync(file));
          }
          if (req.method === 'GET' && url.pathname.startsWith('/api/videos/')) return sendVideo(req, res, project, decodeURIComponent(url.pathname.slice(12)), url.searchParams.has('download'));
          res.writeHead(404); return res.end('Not found');
      }
    } catch (err) {
      return json(res, 500, { error: err.message });
    }
  });

  // The page's real port, so the preview's select script only talks to this builder.
  server.on('listening', () => { config.listeningPort = server.address().port; });

  server.on('close', () => { setup.close(); share.stop().catch(() => {}); });
  return { server, projects, setup, share, config, auth, get project() { const a = projects.active(); return a && a.project; } };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  const config = loadConfig();
  const problems = checkConfig(config);
  if (problems.length) {
    console.error('The builder needs a few settings first:\n- ' + problems.join('\n- '));
    process.exit(1);
  }
  const { server, projects, share, auth } = createBuilderServer(config);
  server.listen(config.port, config.host, () => {
    console.log(`Petalship is running at ${config.codespace ? config.codespace.url(config.port) : `http://localhost:${config.port}`}`);
    if (auth.device) console.log(`Open the builder in another browser (keep this link to yourself): ${auth.device.joinLink(config.codespace.url(config.port))}`);
    const active = projects.active();
    if (active) console.log(`Project: ${active.entry.name}, ${active.config.project.repo} (code runs on this computer)`);
    else console.log('No app yet: add or start one in the page.');
  });
  const stop = async () => { await share.stop().catch(() => {}); await projects.close(); process.exit(0); };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}
