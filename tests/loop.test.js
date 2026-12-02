// End-to-end test of the core loop with a tiny sample app, a local git "remote"
// and a stand-in for Claude Code. Nothing leaves this computer.
import assert from 'node:assert/strict';
import { execFileSync, execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../server/config.js';
import { createBuilderServer } from '../server/server.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-test-'));
const sh = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'pipe' }).toString();
const APP_PORT = 4790 + Math.floor(Math.random() * 100);
let server;
let built;
let base;
let preview;
let blocker; // another program already sitting on the usual preview port, like on a busy laptop

function makeSampleRepo(name = 'sample', title = 'Sample app') {
  const src = path.join(tmp, name);
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'sample', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), '.book-button { background: blue; }\n');
  fs.writeFileSync(path.join(src, 'server.js'), `
    const http = require('node:http'); const fs = require('node:fs');
    if (process.env.DATABASE_URL) { console.error('preview must not get DATABASE_URL'); process.exit(3); }
    http.createServer((q, r) => {
      if (q.url === '/styles.css') return r.end(fs.readFileSync('web/styles.css'));
      r.setHeader('Content-Type', 'text/html'); r.end('<html><head><link rel="stylesheet" href="/styles.css"></head><body><h1>${title}</h1><button class="book-button">Book</button></body></html>');
    }).listen(process.env.PORT);`);
  const g = '-c user.name=Test -c user.email=test@example.com';
  sh('git init -q -b main && git add -A && git ' + g + ' commit -qm "first"', src);
  const bare = path.join(tmp, name === 'sample' ? 'remote.git' : `${name}.git`);
  sh(`git clone -q --bare ${src} ${bare}`, tmp);
  return bare;
}

async function action(p, body) {
  const res = await fetch(`${base}${p}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}),
  });
  return (await res.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

before(async () => {
  const http = await import('node:http');
  blocker = http.createServer((q, r) => { r.statusCode = 403; r.end(); });
  await new Promise((r) => blocker.listen(APP_PORT, '127.0.0.1', r));
  const remote = makeSampleRepo();
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'),
    SANDBOX_PROVIDER: 'local',
    PROJECT_REPO: remote,
    PROJECT_PORT: String(APP_PORT),
    PROJECT_INSTALL: 'true',
    PROJECT_ENV: 'DEMO_DATA=on DATABASE_URL=postgres://should-be-removed',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
    VIDEO_BROWSER_MODULE: 'tools/fake-browser.js',
    GIT_AUTHOR_NAME: 'Builder Test', GIT_AUTHOR_EMAIL: 'builder@example.com',
  });
  built = createBuilderServer(config);
  ({ server } = built);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(async () => {
  await built.projects.close();
  server.closeAllConnections();
  server.close();
  blocker.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('opens the project and shows a working preview', async () => {
  const events = await action('/api/open');
  const ready = events.find((e) => e.type === 'ready');
  assert.ok(ready, JSON.stringify(events));
  assert.notEqual(ready.preview, `http://localhost:${APP_PORT}`, 'should skip the port another program holds');
  preview = ready.preview;
  assert.match(await (await fetch(preview)).text(), /Sample app/);
});

test('a chat request edits the code and the preview shows it', async () => {
  const events = await action('/api/chat', { text: 'make the Book button green' });
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(events));
  assert.deepEqual(done.files, ['web/styles.css']);
  assert.ok(events.some((e) => e.type === 'activity' && e.text === 'Changing the colors and styles' && e.detail === 'styles.css' && e.phase === 'change'));
  assert.match(await (await fetch(`${preview}/styles.css`)).text(), /background: green/);
});

test('publish sends a branch with the change and never touches main', async () => {
  const events = await action('/api/publish');
  const pub = events.find((e) => e.type === 'published');
  assert.ok(pub, JSON.stringify(events));
  assert.match(pub.branch, /^builder\/make-the-book-button-green-/);
  const remote = path.join(tmp, 'remote.git');
  const css = sh(`git show ${pub.branch}:web/styles.css`, remote);
  assert.match(css, /background: green/);
  assert.match(sh('git show main:web/styles.css', remote), /background: blue/);
  assert.match(sh(`git log -1 --format=%an ${pub.branch}`, remote), /Builder Test/);
});

test('a second change goes onto the same branch', async () => {
  await action('/api/chat', { text: 'make it a bit darker' });
  const events = await action('/api/publish');
  const pub = events.find((e) => e.type === 'published');
  assert.ok(pub, JSON.stringify(events));
  const count = sh(`git rev-list --count main..${pub.branch}`, path.join(tmp, 'remote.git')).trim();
  assert.equal(count, '2');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.filter((m) => m.role === 'you').length, 2);
});

test('when a change breaks the preview, Claude fixes it before you see it', async () => {
  const events = await action('/api/chat', { text: 'break the app with a new section' });
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(events));
  assert.ok(events.some((e) => e.type === 'activity' && e.text === 'Hit a snag, fixing it'));
  assert.match(done.text, /broke after this change, so I fixed it before showing you: A typo/);
  assert.equal(done.cost, 0.09);
  assert.match(await (await fetch(preview)).text(), /Sample app/);
});

test('if the fix does not work, the app is put back as it was', async () => {
  const before = (await (await fetch(`${base}/api/state`)).json()).versions.length;
  const events = await action('/api/chat', { text: 'break it for good' });
  const err = events.find((e) => e.type === 'error');
  assert.ok(err, JSON.stringify(events));
  assert.match(err.text, /couldn't fix it after 2 tries, so I put your app back as it was/);
  assert.equal(events.filter((e) => e.type === 'activity' && /fix/.test(e.text)).length, 2);
  assert.ok(!events.some((e) => e.type === 'done'));
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.versions.length, before);
  assert.equal(state.status, 'ready');
  assert.match(await (await fetch(state.preview)).text(), /Sample app/);
});

test('start fresh goes back to the live code', async () => {
  const events = await action('/api/fresh');
  assert.ok(events.find((e) => e.type === 'ready'), JSON.stringify(events));
  assert.match(await (await fetch(`${preview}/styles.css`)).text(), /background: blue/);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.branch, null);
});

test('API calls without the page header are refused', async () => {
  const res = await fetch(`${base}/api/publish`, { method: 'POST' });
  assert.equal(res.status, 403);
});

test('requests that claim another website name are refused', async () => {
  const http = await import('node:http');
  const { port } = new URL(base);
  const status = await new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port, path: '/api/state', headers: { Host: `evil.example:${port}` } }, (r) => { r.resume(); resolve(r.statusCode); });
  });
  assert.equal(status, 403);
  assert.equal((await fetch(`${base}/api/state`)).status, 200);
});

test('the preview only listens on this computer, not the network', async () => {
  const os = await import('node:os');
  const net = await import('node:net');
  const lan = Object.values(os.networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal);
  if (!lan) return; // no network address to test against
  const { port } = new URL(preview);
  const reached = await new Promise((resolve) => {
    const sock = net.connect({ host: lan.address, port: Number(port) });
    sock.setTimeout(1000);
    sock.once('connect', () => { sock.destroy(); resolve(true); });
    sock.once('timeout', () => { sock.destroy(); resolve(false); });
    sock.once('error', () => resolve(false));
  });
  assert.equal(reached, false, `preview answered on ${lan.address}`);
  assert.match(await (await fetch(preview)).text(), /Sample app/);
});

test('chat mode answers without changing any file', async () => {
  const before = await (await fetch(`${preview}/styles.css`)).text();
  const events = await action('/api/chat', { text: 'where is the Book button styled?', mode: 'chat' });
  const answer = events.find((e) => e.type === 'answer');
  assert.ok(answer, JSON.stringify(events));
  assert.match(answer.text, /styles\.css/);
  assert.equal(answer.kind, undefined);
  assert.equal(await (await fetch(`${preview}/styles.css`)).text(), before);
});

test('plan mode returns a plan and changes nothing, then build carries it out', async () => {
  const before = await (await fetch(`${preview}/styles.css`)).text();
  const events = await action('/api/chat', { text: 'make the footer purple', mode: 'plan' });
  const plan = events.find((e) => e.type === 'answer');
  assert.ok(plan && plan.kind === 'plan', JSON.stringify(events));
  assert.match(plan.text, /1\./);
  assert.equal(await (await fetch(`${preview}/styles.css`)).text(), before);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.at(-1).kind, 'plan');
  const built = await action('/api/chat', { text: `Build this plan:\n\n${plan.text}`, mode: 'build' });
  assert.ok(built.find((e) => e.type === 'done'), JSON.stringify(built));
  assert.notEqual(await (await fetch(`${preview}/styles.css`)).text(), before);
});

test('chat and plan mode only allow reading the code', async () => {
  const { buildAgentCommand, allowedTools } = await import('../server/agent.js');
  for (const mode of ['chat', 'plan']) {
    assert.deepEqual(allowedTools({ provider: 'local' }, mode), ['Read', 'Glob', 'Grep']);
    const cmd = buildAgentCommand({ config: { provider: 'local' }, promptFile: '/p', systemFile: '/s', mode });
    assert.match(cmd, /--permission-mode dontAsk/);
    assert.match(cmd, /--disallowedTools 'Edit' 'MultiEdit' 'Write'/);
  }
  assert.match(buildAgentCommand({ config: { provider: 'local' }, promptFile: '/p', systemFile: '/s' }), /--permission-mode acceptEdits/);
});

test('version history: undo and going back to an earlier version', async () => {
  const sandboxes = path.join(tmp, 'data', 'sandboxes');
  const workFolder = path.join(sandboxes, fs.readdirSync(sandboxes)[0], 'project');
  const css = async () => (await fetch(`${preview}/styles.css`)).text();
  const state = async () => (await fetch(`${base}/api/state`)).json();

  const start = await state();
  assert.ok(start.versions.length >= 1, 'opening the project saves a starting point');
  const beforeCss = await css();

  const built = await action('/api/chat', { text: 'add a new page' });
  const done = built.find((e) => e.type === 'done');
  assert.ok(done && done.version === start.versions.length + 1, JSON.stringify(built));
  assert.ok(fs.existsSync(path.join(workFolder, 'web', 'about.html')));

  // Each version gets a picture of the app, so the history shows thumbnails and the change can be
  // compared with the one before.
  const withShots = await state();
  const [prevV, newV] = withShots.versions.slice(-2);
  assert.deepEqual(done.compare, { before: prevV.id, after: newV.id }, JSON.stringify(withShots.versions));
  assert.ok(prevV.shot && newV.shot);
  const shot = await fetch(`${base}/api/shots/${newV.id}?k=${newV.shot}`);
  assert.equal(shot.status, 200);
  assert.equal(shot.headers.get('content-type'), 'image/jpeg');
  const bytes = Buffer.from(await shot.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xff, 0xd8, 0xff]);
  assert.match(bytes.toString('utf8'), /Sample app/, 'it is a picture of the running app');
  assert.equal((await fetch(`${base}/api/shots/99999`)).status, 404);
  assert.equal((await fetch(`${base}/api/shots/..%2Fstate.json`)).status, 404);
  assert.equal(withShots.messages.filter((m) => m.role === 'claude').at(-1).compare.after, newV.id, 'the button comes back after a reload');

  const undone = await action('/api/undo');
  assert.ok(undone.find((e) => e.type === 'restored'), JSON.stringify(undone));
  assert.equal(await css(), beforeCss, 'undo puts the styles back');
  assert.ok(!fs.existsSync(path.join(workFolder, 'web', 'about.html')), 'undo removes the new page');
  assert.equal((await state()).versions.length, start.versions.length + 2, 'the undo is saved as a version too');

  const redo = await action('/api/undo');
  assert.ok(redo.find((e) => e.type === 'restored'), JSON.stringify(redo));
  assert.ok(fs.existsSync(path.join(workFolder, 'web', 'about.html')), 'undoing the undo brings the page back');

  const first = (await state()).versions[0];
  const back = await action('/api/restore', { id: first.id });
  assert.ok(back.find((e) => e.type === 'restored'), JSON.stringify(back));
  assert.equal(await css(), ".book-button { background: blue; }\n");
  assert.ok(!fs.existsSync(path.join(workFolder, 'web', 'about.html')));

  // Claude is told the code was rolled back, once.
  const asked = await action('/api/chat', { text: 'what changed?', mode: 'chat' });
  assert.match(asked.find((e) => e.type === 'answer').text, /rolled the code back/);
  const again = await action('/api/chat', { text: 'and now?', mode: 'chat' });
  assert.doesNotMatch(again.find((e) => e.type === 'answer').text, /rolled the code back/);

  // Snapshots stay private: nothing under refs/builder is published.
  const pub = await action('/api/publish');
  assert.ok(pub.find((e) => e.type === 'published') || pub.find((e) => e.type === 'error'), JSON.stringify(pub));
  assert.doesNotMatch(sh('git for-each-ref', path.join(tmp, 'remote.git')), /refs\/builder/);
});

test('Before and after shows for changes you can see, of the page you are on, and on request', async () => {
  const state = async () => (await fetch(`${base}/api/state`)).json();
  const seen = await action('/api/chat', { text: 'make the button teal', page: '/' });
  const shown = seen.find((e) => e.type === 'done').compare;
  assert.ok(shown && shown.before && shown.after, JSON.stringify(seen));

  const hidden = await action('/api/chat', { text: 'a hidden change' });
  const doneHidden = hidden.find((e) => e.type === 'done');
  assert.ok(doneHidden.version, 'it is still saved as a version');
  assert.equal(doneHidden.compare, undefined, 'the page looks the same, so no Before and after');

  const asked = await action('/api/chat', { text: 'show me the before and after' });
  const answer = asked.find((e) => e.type === 'done');
  assert.equal(answer.version, null, 'nothing changed');
  assert.deepEqual(answer.files, [], 'no list of files when nothing changed');
  assert.deepEqual(answer.compare, shown, 'asking for it brings back the latest Before and after');
  const chatAsk = await action('/api/chat', { text: 'can I compare the old look?', mode: 'chat' });
  assert.deepEqual(chatAsk.find((e) => e.type === 'answer').compare, shown);

  // Looking at another page: the before and after are both of that page.
  const other = await action('/api/chat', { text: 'make the button teal again', page: '/styles.css' });
  const c = other.find((e) => e.type === 'done').compare;
  assert.ok(c, JSON.stringify(other));
  const vs = (await state()).versions;
  const shot = async (id) => Buffer.from(await (await fetch(`${base}/api/shots/${id}`)).arrayBuffer()).toString('utf8');
  assert.doesNotMatch(await shot(c.before), /Sample app/, 'the before is of the page you were on');
  assert.doesNotMatch(await shot(c.after), /Sample app/);
  assert.ok(vs.find((v) => v.id === c.before).shot);
});

test('the preview adds the point-and-select script, and a picked element reaches Claude', async () => {
  const page = await (await fetch(preview)).text();
  assert.match(page, /Sample app/);
  assert.match(page, /<script src="\/__builder\/picker\.js" defer><\/script><\/body>/);
  const picker = await (await fetch(`${preview}/__builder/picker.js`)).text();
  const { port } = new URL(base);
  assert.ok(picker.includes(`):${port}$/`), 'picker only listens to this builder');
  assert.doesNotMatch(await (await fetch(`${preview}/styles.css`)).text(), /__builder/);
  const selection = { name: 'button "Book"', tag: 'button', classes: ['book-button'], text: 'Book', selector: 'button.book-button', page: '/' };
  const events = await action('/api/chat', { text: 'make this rounder', mode: 'build', selection });
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(events));
  assert.match(done.text, /pointed at this element/);
  assert.match(done.text, /CSS path: button\.book-button/);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.filter((m) => m.role === 'you').at(-1).picked, 'button "Book"');
  assert.equal(state.canPick, true);
});

test('Stop ends a change partway and keeps what it finished as a version, so Undo can take it back', async () => {
  const css = async () => (await fetch(`${preview}/styles.css`)).text();
  const before = await css();
  const versionsBefore = (await (await fetch(`${base}/api/state`)).json()).versions.length;
  const running = action('/api/chat', { text: 'a slow change', mode: 'build' });
  await new Promise((r) => setTimeout(r, 1500));
  const res = await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'X-Builder': '1' } });
  assert.deepEqual(await res.json(), { stopping: true });
  const events = await running;
  const stopped = events.find((e) => e.type === 'stopped');
  assert.ok(stopped, JSON.stringify(events));
  assert.match(stopped.text, /kept what it had finished as version \d+/);
  assert.ok(!events.find((e) => e.type === 'done'));
  const after = await (await fetch(`${base}/api/state`)).json();
  assert.equal(after.versions.length, versionsBefore + 1, 'the half-made work is saved, not thrown away');
  assert.match(after.versions.at(-1).label, /^Partly done: a slow change/);
  assert.notEqual(await css(), before, 'the finished part is still in the app');
  const undo = await action('/api/undo');
  assert.ok(undo.find((e) => e.type === 'restored'), JSON.stringify(undo));
  assert.equal(await css(), before, 'Undo takes it back');
  const again = await (await fetch(`${base}/api/stop`, { method: 'POST', headers: { 'X-Builder': '1' } })).json();
  assert.deepEqual(again, { stopping: false }, 'nothing to stop when idle');
});

test('attached pictures reach Claude without becoming part of the app', async () => {
  const sandboxes = path.join(tmp, 'data', 'sandboxes');
  const workFolder = path.join(sandboxes, fs.readdirSync(sandboxes)[0], 'project');
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  const events = await action('/api/chat', { text: 'what is in this screenshot?', mode: 'chat', images: [{ name: 'shot.png', type: 'image/png', data: `data:image/png;base64,${png.toString('base64')}` }] });
  const answer = events.find((e) => e.type === 'answer');
  assert.ok(answer, JSON.stringify(events));
  const file = (answer.text.match(/- (\S+\.png)/) || [])[1];
  assert.ok(file && file.startsWith(path.join(workFolder, '.git', 'builder-attachments')), answer.text);
  assert.deepEqual(fs.readFileSync(file), png);
  assert.doesNotMatch(sh('git status --porcelain --untracked-files=all', workFolder), /builder-attachments|\.png/, 'pictures never show up as changes');
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.filter((m) => m.role === 'you').at(-1).images, 1);
  const bad = await action('/api/chat', { text: 'x', mode: 'chat', images: [{ type: 'image/png', data: Buffer.from('not a picture').toString('base64') }] });
  assert.match(bad.find((e) => e.type === 'error').text, /not really a PNG/);

  // A spreadsheet saved as CSV, and a PDF, go along too; a broken JSON file or a Word file does not.
  const csv = 'name,price\nTea,3\nCake,5\n';
  const pdf = Buffer.from('%PDF-1.4\n%%EOF\n');
  const more = await action('/api/chat', { text: 'use these', mode: 'chat', images: [
    { name: 'menu.csv', type: 'text/csv', data: `data:text/csv;base64,${Buffer.from(csv).toString('base64')}` },
    { name: 'Price list.pdf', type: 'application/pdf', data: `data:application/pdf;base64,${pdf.toString('base64')}` },
  ] });
  const said = more.find((e) => e.type === 'answer').text;
  const csvFile = (said.match(/- (\S+-menu\.csv)/) || [])[1];
  assert.ok(csvFile, said);
  assert.equal(fs.readFileSync(csvFile, 'utf8'), csv);
  assert.match(said, /\S+-Price-list\.pdf \(they called it "Price list\.pdf"\)/);
  assert.doesNotMatch(said, /use-file/, 'outside Build, Claude is not told to copy files in');
  assert.deepEqual((await (await fetch(`${base}/api/state`)).json()).messages.filter((m) => m.role === 'you').at(-1).files, ['menu.csv', 'Price list.pdf']);
  const broken = await action('/api/chat', { text: 'x', mode: 'chat', images: [{ name: 'a.json', type: 'application/json', data: Buffer.from('{oops').toString('base64') }] });
  assert.match(broken.find((e) => e.type === 'error').text, /not really a JSON/);
  const word = await action('/api/chat', { text: 'x', mode: 'chat', images: [{ name: 'a.docx', type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', data: 'UEsDBA==' }] });
  assert.match(word.find((e) => e.type === 'error').text, /spreadsheet saved as CSV/);
});

test('use-file copies only an attached file, only into the app, and only as the same kind of file', () => {
  const app = fs.mkdtempSync(path.join(tmp, 'usefile-'));
  sh('git init -q', app);
  const att = path.join(app, '.git', 'builder-attachments');
  fs.mkdirSync(att, { recursive: true });
  fs.writeFileSync(path.join(att, '1-1-logo.png'), 'png bytes');
  fs.writeFileSync(path.join(app, 'secret.png'), 'not attached');
  const tool = path.join(root, 'tools', 'bin', 'use-file');
  const run = (...args) => { try { return { ok: true, out: execFileSync(process.execPath, [tool, ...args], { cwd: app, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e) { return { ok: false, out: String(e.stderr) }; } };
  const good = run('.git/builder-attachments/1-1-logo.png', 'public/logo.png');
  assert.ok(good.ok, good.out);
  assert.equal(fs.readFileSync(path.join(app, 'public', 'logo.png'), 'utf8'), 'png bytes');
  assert.match(run('secret.png', 'public/x.png').out, /only files the owner attached/);
  assert.match(run('.git/builder-attachments/1-1-logo.png', '../outside.png').out, /inside the app/);
  assert.match(run('.git/builder-attachments/1-1-logo.png', '.env.png').out, /hidden/);
  assert.match(run('.git/builder-attachments/1-1-logo.png', 'public/logo.js').out, /same kind of file/);
  assert.match(run('.git/builder-attachments/1-1-logo.png', 'node_modules/x/logo.png').out, /node_modules/);
  fs.symlinkSync(os.tmpdir(), path.join(app, 'out'));
  assert.match(run('.git/builder-attachments/1-1-logo.png', 'out/logo.png').out, /inside the app/);
  assert.ok(!fs.existsSync(path.join(os.tmpdir(), 'logo.png')) || fs.readFileSync(path.join(os.tmpdir(), 'logo.png'), 'utf8') !== 'png bytes');
});

test('progress reads as plain steps, and each reply shows only that change\'s cost', async () => {
  const first = await action('/api/chat', { text: 'make the button a little rounder' });
  const steps = first.filter((e) => e.type === 'activity' || e.type === 'thinking').map((e) => e.text);
  assert.ok(steps.includes('I will look at the button styles first.'), JSON.stringify(steps));
  assert.ok(steps.includes('Reading the colors and styles') && steps.includes('Changing the colors and styles'), JSON.stringify(steps));
  assert.equal(steps[0], 'Claude is reading your request', 'something shows before Claude Code has started');
  const done1 = first.find((e) => e.type === 'done');
  assert.ok(done1 && typeof done1.cost === 'number', JSON.stringify(first));

  // The conversation carries on, so Claude Code's running total grows; each reply shows only its own part.
  const second = await action('/api/chat', { text: 'and a little bigger' });
  assert.equal(second.find((e) => e.type === 'done').cost, 0.07);
  const asked = await action('/api/chat', { text: 'which file has the button styles?', mode: 'chat' });
  assert.equal(asked.find((e) => e.type === 'answer').cost, 0.03);

  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.costLabel, 'Estimated value');
  assert.equal(state.messages.at(-1).cost, 0.03, 'the cost is kept with the message');
});

test('the plan meter shows what Claude Code says about the plan\'s limit', async () => {
  const events = await action('/api/chat', { text: 'check the plan meter' });
  const plan = events.find((e) => e.type === 'plan');
  assert.ok(plan, JSON.stringify(events));
  assert.equal(plan.plan.status, 'allowed_warning');
  assert.equal(plan.plan.window, '5-hour');
  assert.equal(plan.plan.used, null, 'no made-up percentage when Claude Code gives none');
  assert.ok(plan.plan.resetsAt > Date.now());
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.plan.status, 'allowed_warning');
});

test('step wording is plain English', async () => {
  const { describeTool, firstSentence } = await import('../server/agent.js');
  const d = (name, input) => describeTool({ name, input }, '/w');
  assert.equal(d('Bash', { command: 'npm test' }), 'Running the app\'s tests');
  assert.equal(d('Bash', { command: 'rm -rf node_modules && npm i' }), 'Installing packages');
  assert.equal(d('Read', { file_path: '/w/.git/builder-attachments/1-1.png' }), 'Looking at your picture');
  assert.equal(d('Write', { file_path: '/w/web/about.html' }), 'Adding the about page');
  assert.equal(d('Edit', { file_path: '/w/app/globals.css' }), 'Changing the colors and styles');
  assert.equal(d('Read', { file_path: '/w/app/book/page.jsx' }), 'Reading the book page');
  assert.equal(d('Edit', { file_path: '/w/components/HeroBanner.jsx' }), 'Changing the hero banner part');
  assert.equal(firstSentence('Let me check the sign-up form. It lives in web/signup.html and posts to /api.'), 'Let me check the sign-up form.');
  assert.ok(firstSentence('x'.repeat(300)).length <= 90);
});

const probe = (file) => JSON.parse(sh(`ffprobe -v error -show_entries format=duration:stream=codec_name,width,height -of json ${file}`));

test('Record: a screen recording from the browser becomes an MP4 that plays, downloads and shows in Files', async () => {
  // What Chrome sends when you press Stop: a WebM recording of the preview.
  const webm = path.join(tmp, 'screen.webm');
  sh(`ffmpeg -hide_banner -loglevel error -y -f lavfi -i testsrc=size=1281x721:rate=30 -t 2 -c:v libvpx -b:v 1M ${webm}`);
  const up = await fetch(`${base}/api/recording?seconds=2&page=${encodeURIComponent('/helpers?x=1')}`, {
    method: 'POST', headers: { 'Content-Type': 'video/webm;codecs=vp8', 'X-Builder': '1' }, body: fs.readFileSync(webm),
  });
  const out = await up.json();
  assert.equal(up.status, 200, JSON.stringify(out));
  const v = out.video;
  assert.match(v.name, /^helpers-x-1-recording-\d{14}\.mp4$/);
  assert.match(out.text, /2-second recording/);

  const res = await fetch(`${base}/api/videos/${v.name}`);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'video/mp4');
  const file = path.join(tmp, 'check.mp4');
  fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  const info = probe(file);
  assert.equal(info.streams[0].codec_name, 'h264');
  assert.equal(info.streams[0].width % 2, 0);
  assert.ok(Math.abs(Number(info.format.duration) - 2) < 0.2, info.format.duration);

  const part = await fetch(`${base}/api/videos/${v.name}`, { headers: { Range: 'bytes=0-99' } });
  assert.equal(part.status, 206);
  assert.equal((await part.arrayBuffer()).byteLength, 100);
  const dl = await fetch(`${base}/api/videos/${v.name}?download`);
  assert.match(dl.headers.get('content-disposition'), /attachment/);
  await dl.arrayBuffer();

  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.canRecord, true);
  assert.ok(state.files.some((f) => f.name === v.name && f.kind === 'video'));
  assert.ok(state.messages.some((m) => m.videos && m.videos[0].name === v.name), 'the chat keeps the recording');
  // Kept outside the app's code, so Publish never sends it, and nothing half-saved is left behind.
  const kept = fs.readdirSync(path.join(tmp, 'data', 'files'));
  assert.ok(kept.includes(v.name));
  assert.ok(!kept.some((f) => f.startsWith('.incoming')));
});

test('Claude Code can make a video with record-video, and it shows in its reply', async () => {
  const events = await action('/api/chat', { text: 'make a video of the home page', mode: 'build' });
  const done = events.find((e) => e.type === 'done');
  assert.ok(done, JSON.stringify(events));
  assert.equal(done.videos.length, 1, JSON.stringify(done));
  assert.ok(events.some((e) => e.type === 'activity' && e.text === 'Making the video'));
  const res = await fetch(`${base}/api/videos/${done.videos[0].name}`);
  assert.equal(res.status, 200);
  await res.arrayBuffer();
});

test('only Claude Code\'s own run can ask for a video, and bad requests are refused', async () => {
  const before = (await (await fetch(`${base}/api/state`)).json()).files.length;
  const noToken = await fetch(`${base}/api/record-video`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1', 'X-Builder-Token': 'guess' }, body: JSON.stringify({ path: '/', seconds: 1 }) });
  assert.notEqual(noToken.status, 200);
  const notVideo = await fetch(`${base}/api/recording?seconds=2`, { method: 'POST', headers: { 'Content-Type': 'text/plain', 'X-Builder': '1' }, body: 'hello' });
  assert.equal(notVideo.status, 400);
  const broken = await fetch(`${base}/api/recording?seconds=2`, { method: 'POST', headers: { 'Content-Type': 'video/webm', 'X-Builder': '1' }, body: 'not really a video' });
  assert.equal(broken.status, 400);
  const empty = await fetch(`${base}/api/recording?seconds=2`, { method: 'POST', headers: { 'Content-Type': 'video/webm', 'X-Builder': '1' }, body: '' });
  assert.equal(empty.status, 400);
  assert.ok(!fs.readdirSync(path.join(tmp, 'data', 'files')).some((f) => f.startsWith('.incoming')));
  assert.equal((await fetch(`${base}/api/videos/..%2Fstate.json`)).status, 404);
  assert.equal((await (await fetch(`${base}/api/state`)).json()).files.length, before);
});

test('a file can be deleted from Files', async () => {
  const { files } = await (await fetch(`${base}/api/state`)).json();
  const name = files[0].name;
  const res = await fetch(`${base}/api/files/delete`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ name }) });
  assert.equal(res.status, 200);
  const after = await (await fetch(`${base}/api/state`)).json();
  assert.ok(!after.files.some((f) => f.name === name));
  assert.equal((await fetch(`${base}/api/videos/${name}`)).status, 404);
});

// Someone else changes main on GitHub (here: a commit straight onto the test "remote").
function commitToRemoteMain(file, text, name) {
  const dir = path.join(tmp, `other-${name}`);
  sh(`git clone -q ${path.join(tmp, 'remote.git')} ${dir}`, tmp);
  fs.writeFileSync(path.join(dir, file), text);
  sh(`git add -A && git -c user.name=Other -c user.email=o@example.com commit -qm "${name}" && git push -q origin main`, dir);
}
const remoteMain = (file) => sh(`git --git-dir=${path.join(tmp, 'remote.git')} show main:${file}`);

test('Go live puts the change on main, joining in newer changes from main first', async () => {
  commitToRemoteMain('NOTES.md', 'Someone else changed main.\n', 'newer');
  const chat = await action('/api/chat', { text: 'make the go live button test change', mode: 'build' });
  assert.ok(chat.find((e) => e.type === 'done'), JSON.stringify(chat));
  const events = await action('/api/golive');
  const live = events.find((e) => e.type === 'live');
  assert.ok(live, JSON.stringify(events));
  assert.match(live.text, /on main/);
  assert.match(remoteMain('web/styles.css'), /go live button test change/);
  assert.match(remoteMain('NOTES.md'), /Someone else changed main/);
  const state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.branch, null, 'the next change starts a new branch');
});

test('Go live stops, and nothing goes live, when the change clashes with main', async () => {
  const before = remoteMain('web/styles.css');
  commitToRemoteMain('web/styles.css', `${before}\n/* clash */ .book-button { background: purple; }\n`, 'clash');
  const after = remoteMain('web/styles.css');
  await action('/api/chat', { text: 'make a clashing change', mode: 'build' });
  const events = await action('/api/golive');
  const err = events.find((e) => e.type === 'error');
  assert.ok(err && /Nothing went live/.test(err.text), JSON.stringify(events));
  assert.equal(remoteMain('web/styles.css'), after, 'main is untouched');
});

test('Projects: add a second app, switch to it, and each app keeps its own chat', async () => {
  const before = await (await fetch(`${base}/api/state`)).json();
  const firstMessages = before.messages.length;
  const list = await (await fetch(`${base}/api/projects`)).json();
  assert.equal(list.projects.length, 1);
  assert.ok(list.projects[0].main && list.projects[0].current);
  assert.equal(before.projectId, list.activeId);

  const post = async (p, body) => {
    const res = await fetch(`${base}${p}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body) });
    return { status: res.status, body: await res.json() };
  };
  // Bad links, empty repos and duplicates are refused with a plain reason.
  assert.match((await post('/api/projects/add', { repo: 'not a link' })).body.error, /GitHub link/);
  assert.match((await post('/api/projects/add', { repo: path.join(tmp, 'remote.git') })).body.error, /already in your projects/);
  const empty = path.join(tmp, 'empty.git');
  sh(`git init -q --bare ${empty}`, tmp);
  assert.match((await post('/api/projects/add', { repo: empty })).body.error, /empty/);

  const second = makeSampleRepo('second', 'Second app');
  assert.match((await post('/api/projects/add', { repo: second, port: '80' })).body.error, /port/);
  const added = await post('/api/projects/add', { repo: second, name: 'Second app', liveUrl: 'second.example.com', port: String(APP_PORT + 300) });
  assert.equal(added.status, 200, JSON.stringify(added.body));
  assert.equal(added.body.project.baseBranch, 'main');
  assert.equal(added.body.project.liveUrl, 'https://second.example.com');
  assert.equal(added.body.activeId, list.activeId, 'adding does not switch by itself');

  const switched = await post('/api/projects/switch', { id: added.body.project.id });
  assert.equal(switched.status, 200, JSON.stringify(switched.body));
  let state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.projectName, 'Second app');
  assert.equal(state.messages.length, 0, 'the new app starts with its own empty chat');
  assert.equal(state.status, 'closed');
  const opened = await action('/api/open');
  const ready = opened.find((e) => e.type === 'ready');
  assert.ok(ready, JSON.stringify(opened));
  assert.match(await (await fetch(ready.preview)).text(), /Second app/);
  const changed = await action('/api/chat', { text: 'make the Book button green' });
  assert.ok(changed.find((e) => e.type === 'done'), JSON.stringify(changed));
  state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.filter((m) => m.role === 'you').length, 1);
  assert.equal(state.liveUrl, 'https://second.example.com');

  // The main app cannot be removed, nor the one that is open.
  assert.match((await post('/api/projects/remove', { id: list.activeId })).body.error, /stays in the list/);
  assert.match((await post('/api/projects/remove', { id: added.body.project.id })).body.error, /Switch to another project first/);

  // Back to the first app: its chat is all still there.
  assert.equal((await post('/api/projects/switch', { id: list.activeId })).status, 200);
  state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.projectId, list.activeId);
  assert.equal(state.messages.length, firstMessages);
  const back = await action('/api/open');
  const backReady = back.find((e) => e.type === 'ready');
  assert.ok(backReady, JSON.stringify(back));
  assert.match(await (await fetch(backReady.preview)).text(), /Sample app/);

  // Removing the second app takes it off the list; adding it again brings its chat back.
  assert.equal((await post('/api/projects/remove', { id: added.body.project.id })).status, 200);
  assert.equal((await (await fetch(`${base}/api/projects`)).json()).projects.length, 1);
  const again = await post('/api/projects/add', { repo: second, name: 'Second app' });
  assert.equal(again.body.project.id, added.body.project.id);
  assert.equal((await post('/api/projects/switch', { id: again.body.project.id })).status, 200);
  state = await (await fetch(`${base}/api/state`)).json();
  assert.equal(state.messages.filter((m) => m.role === 'you').length, 1);
  assert.equal((await post('/api/projects/switch', { id: list.activeId })).status, 200);
});
