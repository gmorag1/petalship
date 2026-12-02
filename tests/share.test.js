// Share for feedback: the link opens only with its key, friends reach the app and the comment box
// and nothing else, comments come back to the builder, and turning it off stops the link.
// A local git folder stands in for GitHub, so nothing leaves this computer.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-share-'));
let built;
let base;
const visibilityCalls = [];
let canMakePublic = true;

const api = async (p, body) => {
  const res = await fetch(`${base}${p}`, body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body) });
  return res.json();
};

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), 'body { color: black; }\n');
  // The sample app shows the cookies it was sent, so the test can check the share key is not among them.
  fs.writeFileSync(path.join(src, 'server.js'), `require('node:http').createServer((q, r) => {
      r.setHeader('Content-Type', 'text/html'); r.end('<html><body><h1>Shared app</h1><p id="c">' + (q.headers.cookie || '') + '</p></body></html>');
    }).listen(process.env.PORT);`);
  execSync('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', { cwd: src });
  execSync(`git clone -q --bare ${src} ${path.join(tmp, 'app.git')}`);
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: path.join(tmp, 'app.git'),
    PROJECT_PORT: String(5090 + Math.floor(Math.random() * 100)), PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
  });
  // A stand-in for GitHub's command that makes a codespace port public or private.
  config.portVisibility = async (v) => { visibilityCalls.push(v); return v === 'private' || canMakePublic; };
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
  await (await fetch(`${base}/api/open`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: '{}' })).text();
});

after(async () => {
  await built.share.stop();
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the share link only opens with its key, and friends see the app with a feedback button', async () => {
  assert.equal((await api('/api/share')).on, false);
  const on = await api('/api/share', { on: true });
  assert.equal(on.on, true);
  assert.equal(on.reach, 'public');
  assert.deepEqual(visibilityCalls, ['public']);
  const link = new URL(on.url);
  const origin = link.origin;
  assert.match(link.pathname, /^\/s\/[A-Za-z0-9_-]{30,}$/);

  assert.equal((await fetch(`${origin}/`)).status, 404, 'no key, no app');
  assert.equal((await fetch(`${origin}/s/${'x'.repeat(32)}`, { redirect: 'manual' })).status, 404, 'a wrong key opens nothing');
  const http = await import('node:http');
  const otherName = await new Promise((resolve) => http.get({ host: '127.0.0.1', port: link.port, path: '/', headers: { Host: 'evil.example.com' } }, (r) => { r.resume(); resolve(r.statusCode); }));
  assert.equal(otherName, 403, 'a page claiming another website name is refused');

  const opened = await fetch(on.url, { redirect: 'manual' });
  assert.equal(opened.status, 302);
  const cookie = opened.headers.get('set-cookie').split(';')[0];
  assert.match(opened.headers.get('set-cookie'), /HttpOnly/);
  const page = await (await fetch(`${origin}/`, { headers: { cookie: `${cookie}; theme=dark` } })).text();
  assert.match(page, /Shared app/);
  assert.match(page, /\/__feedback\/widget\.js/);
  assert.match(page, /<p id="c">theme=dark<\/p>/, 'the app gets its own cookies but never the share key');
  assert.match(await (await fetch(`${origin}/__feedback/widget.js`, { headers: { cookie } })).text(), /Leave feedback/);
  assert.equal((await fetch(`${origin}/api/share`, { headers: { cookie } })).status, 200, 'paths go to the app, not the builder');
  assert.doesNotMatch(await (await fetch(`${origin}/api/share`, { headers: { cookie } })).text(), /feedback"/);

  // Comments arrive in the builder.
  const send = (body, headers = { 'X-Feedback': '1' }) => fetch(`${origin}/__feedback/send`, { method: 'POST', headers: { cookie, 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) });
  assert.equal((await send({ text: 'hi' }, {})).status, 400, 'the comment box\'s own header is needed');
  assert.equal((await send({ text: '   ' })).status, 400);
  assert.equal((await send({ text: 'The Book button is hard to find', name: 'Dana', page: '/', element: 'button "Book"' })).status, 200);
  const state = await api('/api/share');
  assert.equal(state.feedback.length, 1);
  assert.deepEqual({ name: state.feedback[0].name, text: state.feedback[0].text, element: state.feedback[0].element }, { name: 'Dana', text: 'The Book button is hard to find', element: 'button "Book"' });

  const done = await api('/api/share/done', { id: state.feedback[0].id });
  assert.equal(done.feedback.length, 0, 'Done hides it');

  // Turning sharing off stops the link at once, and makes the port private again.
  const off = await api('/api/share', { on: false });
  assert.equal(off.on, false);
  assert.deepEqual(visibilityCalls, ['public', 'private']);
  await assert.rejects(fetch(`${origin}/`, { headers: { cookie } }), 'nothing is listening any more');

  // Turning it on again makes a new link, and the old key no longer works.
  canMakePublic = false;
  const again = await api('/api/share', { on: true });
  assert.notEqual(again.url, on.url);
  assert.equal(again.reach, 'manual', 'if the port could not be made public, the page shows the two clicks to do it');
  assert.equal((await fetch(`${new URL(again.url).origin}/`, { headers: { cookie } })).status, 404);
});

test('a flood of comments is slowed down', async () => {
  const on = await api('/api/share', { on: true });
  const opened = await fetch(on.url, { redirect: 'manual' });
  const cookie = opened.headers.get('set-cookie').split(';')[0];
  const origin = new URL(on.url).origin;
  let last = 0;
  for (let i = 0; i < 31; i++) {
    last = (await fetch(`${origin}/__feedback/send`, { method: 'POST', headers: { cookie, 'X-Feedback': '1', 'Content-Type': 'application/json' }, body: JSON.stringify({ text: `note ${i}` }) })).status;
  }
  assert.equal(last, 429);
});
