// When Petalship restarts in the middle of a change (an update, the codespace stopping), the change
// is not lost or silently half-done: the page offers to finish it or put the app back. And Claude
// can look at its own pages on a computer and a phone, and new apps get a design playbook.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';
import { designDoc, pickPlaybook } from '../server/design.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-recover-'));
const sh = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'pipe' }).toString();
const APP_PORT = 5190 + Math.floor(Math.random() * 100);
const busyFile = path.join(tmp, 'busy');
let built;
let base;
let config;

function makeSampleRepo() {
  const src = path.join(tmp, 'sample');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'sample', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), '.book-button { background: blue; }\n');
  fs.writeFileSync(path.join(src, 'server.js'), `
    const http = require('node:http'); const fs = require('node:fs');
    http.createServer((q, r) => {
      if (q.url === '/styles.css') return r.end(fs.readFileSync('web/styles.css'));
      r.setHeader('Content-Type', 'text/html'); r.end('<html><head><link rel="stylesheet" href="/styles.css"></head><body><h1>Sample</h1></body></html>');
    }).listen(process.env.PORT);`);
  sh('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', src);
  const bare = path.join(tmp, 'remote.git');
  sh(`git clone -q --bare ${src} ${bare}`, tmp);
  return bare;
}

async function start() {
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
}
async function stop() {
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
}
async function action(p, body) {
  const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}
const state = async () => (await fetch(`${base}/api/state`)).json();
const appFile = () => {
  const sandboxes = path.join(tmp, 'data', 'sandboxes');
  const id = fs.readdirSync(sandboxes)[0];
  return path.join(sandboxes, id, 'project', 'web', 'styles.css');
};

before(async () => {
  config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: makeSampleRepo(),
    PROJECT_PORT: String(APP_PORT), PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`, VIDEO_BROWSER_MODULE: 'tools/fake-browser.js',
    GIT_AUTHOR_NAME: 'Builder Test', GIT_AUTHOR_EMAIL: 'builder@example.com',
  });
  config.busyFile = busyFile;
  await start();
  const opened = await action('/api/open');
  assert.ok(opened.some((e) => e.type === 'ready'), JSON.stringify(opened));
});

after(async () => {
  await stop();
  // The builders stopped mid-change (as a restart would) finish winding down before the folder goes.
  await new Promise((r) => setTimeout(r, 3000));
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('a restart mid-change keeps its files and offers to finish it, which Claude then does', async () => {
  const running = action('/api/chat', { text: 'a slow change to the colours', mode: 'build' });
  await new Promise((r) => setTimeout(r, 1500));
  assert.ok(fs.existsSync(busyFile), 'while a change runs, an update knows to wait');
  assert.equal((await state()).status, 'working');
  // Petalship restarts while Claude is halfway (the half-made edit is already on disk).
  await stop();
  await running.catch(() => {});
  assert.match(fs.readFileSync(appFile(), 'utf8'), /half-done/);
  await start();
  const s = await state();
  assert.ok(s.interrupted, 'the page is told a change was cut off');
  assert.match(s.interrupted.text, /slow change to the colours/);
  assert.match(fs.readFileSync(appFile(), 'utf8'), /half-done/, 'nothing was thrown away');
  const events = await action('/api/resume');
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(events));
  const after = await state();
  assert.equal(after.interrupted, null);
  assert.equal(after.messages.filter((m) => m.role === 'you').at(-1).text, 'Finish the change that was cut off');
  assert.ok(!fs.existsSync(busyFile), 'the marker is gone once the change is done');
});

test('or the cut-off change can be put back, leaving the app as it was', async () => {
  const before = fs.readFileSync(appFile(), 'utf8');
  const running = action('/api/chat', { text: 'a slow change to the header', mode: 'build' });
  await new Promise((r) => setTimeout(r, 1500));
  await stop();
  await running.catch(() => {});
  await start();
  assert.ok((await state()).interrupted);
  const events = await action('/api/resume/drop');
  assert.ok(events.some((e) => e.type === 'restored'), JSON.stringify(events));
  assert.equal(fs.readFileSync(appFile(), 'utf8'), before);
  assert.equal((await state()).interrupted, null);
  const again = await action('/api/resume');
  assert.match(again.find((e) => e.type === 'error').text, /no unfinished change/);
});

test('Claude can look at a page on a computer and a phone before it finishes', async () => {
  const events = await action('/api/chat', { text: 'check the look of the home page', mode: 'build' });
  assert.ok(events.find((e) => e.type === 'done'), JSON.stringify(events));
  assert.ok(events.some((e) => e.type === 'activity' && /computer and a phone/.test(e.text)));
  const looked = fs.readFileSync(path.join(path.dirname(path.dirname(appFile())), '.git', 'fake-claude-looked'), 'utf8').split('\n');
  assert.deepEqual(looked.map((f) => path.basename(f)), ['desktop.jpg', 'desktop-full.jpg', 'phone.jpg', 'phone-full.jpg']);
  assert.ok(looked.every((f) => f.includes(`${path.sep}.git${path.sep}petalship-look${path.sep}`)), 'kept out of the app');
  const noToken = await fetch(`${base}/api/look`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1', 'X-Builder-Token': 'guess' }, body: '{"path":"/"}' });
  assert.notEqual(noToken.status, 200);
});

test('a new app gets the design playbook for its kind', () => {
  assert.equal(pickPlaybook("Ben's Hockey Sticks: an online store for custom hockey sticks"), 'online-store');
  assert.equal(pickPlaybook('A booking site for my plumbing business'), 'local-services');
  assert.equal(pickPlaybook('Menu and opening hours for our cafe'), 'restaurant');
  assert.equal(pickPlaybook('A habit tracker for my team'), 'dashboard');
  assert.equal(pickPlaybook('something else entirely'), null);
  const doc = designDoc(root, 'online-store');
  assert.match(doc, /look-at-page/);
  assert.match(doc, /first screen/i);
  for (const kind of ['online-store','restaurant','local-services','portfolio','saas-landing','dashboard','community-blog','event','nonprofit','listings']) {
    const d = designDoc(root, kind);
    assert.match(d, /- Logo: .*Never a lone initial letter/, `${kind} has its own logo idea`);
    assert.match(d, /## 6b\. Logo/, `${kind} gets the shared logo rules`);
    assert.match(d, /11\. Is the logo a small mark/, `${kind} self-check covers the logo`);
  }
});
