// A brand-new app's plan is built in parts: a first version to try in a few minutes, then the
// plan's other parts one at a time. Uses the same stand-in for Claude Code as loop.test.js.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';
import { firstVersionRequest, partRequest, PART_PREFIX, takeParts } from '../server/project.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-parts-'));
const sh = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'pipe' }).toString();
let built;
let base;

async function action(p, body) {
  const res = await fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}),
  });
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

before(async () => {
  const src = path.join(tmp, 'app');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'app', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), 'body { color: black; }\n');
  fs.writeFileSync(path.join(src, 'server.js'), `require('node:http').createServer((q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<h1>Milk and Moon</h1>'); }).listen(process.env.PORT);`);
  sh('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', src);
  const remote = path.join(tmp, 'remote.git');
  sh(`git clone -q --bare ${src} ${remote}`, tmp);
  built = createBuilderServer(loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: remote,
    PROJECT_PORT: String(5290 + Math.floor(Math.random() * 100)), PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
  }));
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
  await action('/api/open');
});

after(async () => {
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('the "Next parts:" line becomes the list of parts still to build, and leaves the reply', () => {
  const { text, parts } = takeParts('Built the feed log.\n**Next parts:** History page | Insights page | History page\nIdeas: A | B');
  assert.equal(text, 'Built the feed log.\nIdeas: A | B');
  assert.deepEqual(parts, ['History page', 'Insights page']);
  assert.deepEqual(takeParts('Done.\nNext parts: none').parts, []);
  assert.deepEqual(takeParts('Done.').parts, []);
});

test('the first run asks for only the frame and the core screen, and the rule behind client-only code', () => {
  const ask = firstVersionRequest('Build this plan:\n\n1. Log a feed\n2. History');
  assert.match(ask, /only the app's frame .* and the one core screen/);
  assert.match(ask, /"use client"/);
  assert.match(ask, /Next parts:/);
  const part = partRequest('History page', 'Build this plan:\n\n1. Log a feed\n2. History');
  assert.ok(part.startsWith(`${PART_PREFIX}History page.`));
  assert.match(part, /The plan, for reference:\n\n1\. Log a feed/);
});

test('a new app gets a first version, then each part in turn, and the list empties', async () => {
  const first = await action('/api/chat', { text: 'Build this plan:\n\n1. Log a feed\n2. History\n3. Settings', mode: 'build' });
  const done = first.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(first));
  assert.deepEqual(done.parts, { next: ['History page', 'Settings page'], paused: false });
  assert.match(done.text, /This is your first version, so you can try it now\. Next I'll add history page and settings page, one at a time/);
  assert.doesNotMatch(done.text, /Next parts:/);
  assert.deepEqual(done.ideas, ['Add a night mode', 'Add a reminder', "Show today's total"]);

  const second = await action('/api/chat', { text: `${PART_PREFIX}History page`, mode: 'build' });
  const d2 = second.find((e) => e.type === 'done');
  assert.ok(d2, JSON.stringify(second));
  assert.deepEqual(d2.parts.next, ['Settings page']);
  let state = await (await fetch(`${base}/api/state`)).json();
  assert.ok(state.messages.some((m) => m.role === 'you' && m.text === 'Next part: History page'));
  assert.deepEqual(state.parts, { next: ['Settings page'], paused: false });

  // A second plan later on is built in one go, like any other change.
  const later = await action('/api/chat', { text: 'Build this plan:\n\n1. Add a footer', mode: 'build' });
  assert.deepEqual(later.find((e) => e.type === 'done').parts.next, ['Settings page']);

  const skipped = await (await fetch(`${base}/api/parts`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ skip: 'Settings page' }) })).json();
  assert.deepEqual(skipped, { next: [], paused: false });
  state = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(state.parts.next, []);
});
