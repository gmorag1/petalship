// The builder's page, used like a person would: the real page in a pretend browser (jsdom),
// talking to the real builder server with the stand-in for Claude Code. It clicks through
// Chat, Plan and Build and checks what shows up on screen.
// jsdom is a test-only package; without it (npm ci --omit=dev) these tests are skipped.
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { createBuilderServer } from '../server/server.js';
import { loadConfig } from '../server/config.js';

let jsdom = null;
try { jsdom = await import('jsdom'); } catch { /* test-only package not installed */ }
const skip = jsdom ? false : 'jsdom is not installed (npm install to get the test-only packages)';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-ui-'));
const sh = (cmd, cwd) => execSync(cmd, { cwd, stdio: 'pipe' }).toString();
let built;
let base;
let w;
let d;
const pageErrors = [];

const $ = (id) => d.getElementById(id);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms = 20000, what = 'the page') {
  const end = Date.now() + ms;
  for (;;) {
    let ok = false;
    try { ok = fn(); } catch { ok = false; }
    if (ok) return ok;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(40);
  }
}
const idle = () => waitFor(() => !w.__t.busy, 60000, 'the work to finish');
const msgs = () => [...d.querySelectorAll('#log .msg')];
const last = () => msgs().at(-1);
const text = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const click = (el) => el.dispatchEvent(new w.MouseEvent('click', { bubbles: true }));
const state = async () => (await fetch(`${base}/api/state`)).json();
async function send(words, mode) {
  if (mode) w.__t.setMode(mode);
  $('input').value = words;
  $('composer').requestSubmit();
  await sleep(30);
  await idle();
}

async function loadPage(pageUrl = `${base}/`, previewPing = null, opts = {}) {
  if (w) w.close();
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const vc = new jsdom.VirtualConsole();
  vc.on('jsdomError', (e) => pageErrors.push(String(e && (e.stack || e.message || e))));
  const dom = new jsdom.JSDOM(html, { url: pageUrl, runScripts: 'outside-only', pretendToBeVisual: true, virtualConsole: vc });
  w = dom.window;
  d = w.document;
  w.fetch = (u, opts) => (previewPing && String(u).endsWith('/__builder/ping') ? previewPing(u, opts) : fetch(new URL(String(u), base), opts));
  w.TextDecoder = TextDecoder;
  w.confirm = () => true;
  w.Element.prototype.scrollIntoView = () => {};
  w.addEventListener('error', (e) => pageErrors.push(e.message));
  if (!opts.home) w.sessionStorage.setItem('ps.view', 'builder');
  const js = fs.readFileSync(path.join(root, 'web/app.js'), 'utf8');
  // A small window into the page's own state, for the checks below.
  w.eval(`${js}\n;window.__t = { get busy() { return busy; }, set versions(v) { versions = v; }, setMode, dbConfirmCard, bubble };`);
  await waitFor(() => !w.__t.busy && $('status').dataset.state === 'ready', 60000, 'the preview to open');
}

before(async () => {
  if (skip) return;
  const src = path.join(tmp, 'sample');
  fs.mkdirSync(path.join(src, 'web'), { recursive: true });
  fs.writeFileSync(path.join(src, 'package.json'), JSON.stringify({ name: 'sample', private: true, scripts: { start: 'node server.js' } }));
  fs.writeFileSync(path.join(src, 'web', 'styles.css'), '.book-button { background: blue; }\n');
  fs.writeFileSync(path.join(src, 'server.js'), `
    const http = require('node:http'); const fs = require('node:fs');
    http.createServer((q, r) => {
      if (q.url === '/styles.css') return r.end(fs.readFileSync('web/styles.css'));
      r.setHeader('Content-Type', 'text/html'); r.end('<link rel="stylesheet" href="/styles.css"><h1>Sample</h1><button class="book-button">Book</button>');
    }).listen(process.env.PORT);`);
  sh('git init -q -b main && git add -A && git -c user.name=T -c user.email=t@example.com commit -qm first', src);
  sh(`git clone -q --bare ${src} ${path.join(tmp, 'remote.git')}`, tmp);
  const bin = path.join(tmp, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\necho \'{"loggedIn":true,"email":"t@example.com"}\'\n', { mode: 0o755 });
  fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/sh\necho tester\n', { mode: 0o755 });
  const config = loadConfig({
    BUILDER_DATA_DIR: path.join(tmp, 'data'),
    SANDBOX_PROVIDER: 'local',
    PROJECT_REPO: path.join(tmp, 'remote.git'),
    PROJECT_PORT: String(5400 + Math.floor(Math.random() * 300)),
    PROJECT_INSTALL: 'true',
    AGENT_COMMAND: `node ${path.join(root, 'tools', 'fake-claude.js')}`,
    VIDEO_BROWSER_MODULE: 'tools/fake-browser.js',
    GIT_AUTHOR_NAME: 'UI Test', GIT_AUTHOR_EMAIL: 'ui@example.com',
  });
  config.setupCommands = { claude: path.join(bin, 'claude'), gh: path.join(bin, 'gh') };
  built = createBuilderServer(config);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${built.server.address().port}`;
  await loadPage();
});

after(async () => {
  if (skip) return;
  if (w) w.close();
  await built.projects.close();
  built.server.closeAllConnections();
  built.server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test('setup is a slim pill in the top bar that opens a list and never covers the chat', { skip }, async () => {
  await waitFor(() => !$('checklistBtn').hidden, 5000, 'the setup pill');
  assert.ok(!d.querySelector('.chat #checklist'), 'the list is not inside the chat');
  assert.match($('checklistBadge').textContent, /^Setup \d+\/\d+$/);
  assert.match($('checklistNext').textContent, /^Next: /, 'the next step is named');
  assert.ok($('checklist').hidden, 'closed until pressed');
  click($('checklistBtn'));
  assert.ok(!$('checklist').hidden && $('checklistBtn').getAttribute('aria-expanded') === 'true');
  await waitFor(() => $('checklistItems').children.length > 0, 5000, 'the steps');
  const ticks = $('checklistDone');
  if (ticks && !ticks.hidden) assert.match(ticks.textContent, /✓ /, 'finished steps stay in view as ticks');
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.ok($('checklist').hidden, 'Esc closes it');
  click($('checklistBtn'));
  click($('log'));
  assert.ok($('checklist').hidden, 'a click elsewhere closes it');
});

test('the feedback button opens a short note that continues on GitHub', { skip }, async () => {
  const opened = [];
  w.open = (u) => { opened.push(u); return null; };
  click($('feedbackBtn'));
  assert.ok(!$('feedback').hidden);
  d.querySelector('input[name="feedbackKind"][value="An idea"]').checked = true;
  $('feedbackText').value = 'Let me pick a colour theme';
  $('feedbackForm').dispatchEvent(new w.Event('submit', { cancelable: true }));
  assert.ok($('feedback').hidden);
  assert.equal(opened.length, 1);
  assert.match(opened[0], /^https:\/\/github\.com\/gmorag1\/petalship\/issues\/new\?/);
  assert.equal(new URL(opened[0]).searchParams.get('title'), '[Feedback] An idea: Let me pick a colour theme');
});

test('the Limits button opens every limit in plain words, with tips', { skip }, async () => {
  assert.ok(!$('planMeter').hidden, 'Limits is always at the top');
  click($('planMeter'));
  assert.ok(!$('limits').hidden);
  await waitFor(() => /Supabase free/.test($('limitRows').textContent), 5000, 'the limits from the server');
  assert.match($('limitRows').textContent, /Claude plan/);
  assert.match($('limitRows').textContent, /Vercel free/);
  assert.ok($('limitTips').children.length >= 3);
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape' }));
  assert.ok($('limits').hidden, 'Esc closes it');
});

test('Plan mode shows a plan card, and "yes" builds it', { skip }, async () => {
  await send('Add a booking calendar', 'plan');
  const card = last();
  assert.ok(card.classList.contains('plan-card'), `got: ${text(card)}`);
  assert.match(text(card.querySelector('.body')), /Book button style/, 'the plan reads as normal text');
  assert.ok(card.querySelector('textarea').hidden, 'with no box inside the chat');
  assert.equal(card.querySelector('.body strong').textContent, 'Questions for you:', 'bold shows as bold');
  assert.doesNotMatch(text(card.querySelector('.body')), /\*\*|\[Mint/, 'no raw asterisks or brackets');
  const choices = [...card.querySelectorAll('.plan-choice')];
  assert.deepEqual(choices.map((b) => b.textContent), ['Mint', 'Forest'], 'questions become answers to tap');
  click(choices[0]);
  assert.equal(choices[0].getAttribute('aria-pressed'), 'true');
  click(card.querySelector('.edit-plan'));
  assert.ok(!card.querySelector('textarea').hidden, 'Edit plan opens it for editing');
  assert.match(card.querySelector('textarea').value, /\[Mint \| Forest\]/);
  click(card.querySelector('.edit-plan'));
  assert.ok(card.querySelector('textarea').hidden);
  assert.equal(card.querySelector('.plan-choice[aria-pressed="true"]').textContent, 'Mint', 'the answer is kept');
  const before = (await state()).versions.length;
  click(card.querySelector('.build-plan'));
  await sleep(30);
  await idle();
  // A brand-new app: a first version, then each part of the plan in turn, by itself.
  await waitFor(() => [...d.querySelectorAll('#log .msg.you')].some((m) => /Next part: Settings page/.test(text(m))), 30000, 'the parts of the plan');
  await idle();
  assert.equal((await state()).versions.length, before + 3);
  assert.deepEqual((await state()).parts.next, []);
  assert.ok([...d.querySelectorAll('#log .msg.claude')].some((m) => /This is your first version, so you can try it now/.test(text(m))));
  assert.ok([...d.querySelectorAll('#log .msg.you')].some((m) => /Colour: Mint/.test(text(m))), 'the answer goes with the plan');
  assert.equal($('modeLabel').textContent, 'Build');
});

test('a message sent while a build runs waits its turn and never stops the build', { skip }, async () => {
  const enter = (words) => {
    $('input').value = words;
    $('input').dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }));
  };
  const before = (await state()).versions.length;
  w.__t.setMode('build');
  enter('make the Book button green');
  assert.ok(w.__t.busy, 'the first change is running');
  enter('make the heading bigger');
  assert.equal($('input').value, '', 'the box clears');
  const waiting = d.querySelectorAll('#queue .queued');
  assert.equal(waiting.length, 1, 'it shows as queued');
  assert.match(text(waiting[0]), /Queued/);
  assert.ok(!$('stopBtn').hidden, 'Stop is its own button');
  assert.ok(!$('sendBtn').classList.contains('stop'), 'Send never turns into Stop');
  await waitFor(() => !w.__t.busy && d.querySelectorAll('#queue .queued').length === 0, 60000, 'both changes');
  await idle();
  const after = await state();
  assert.ok(after.versions.length >= before + 2, `both changes were built (${before} -> ${after.versions.length})`);
  assert.ok(!after.messages.some((m) => /^Stopped/.test(m.text || '')), 'nothing was stopped');
});

test('Stop keeps the finished part, and a queued message then waits for you', { skip }, async () => {
  w.__t.setMode('build');
  $('input').value = 'a slow change';
  $('composer').requestSubmit();
  await waitFor(() => !$('stopBtn').hidden, 5000, 'Stop');
  await sleep(1500);
  $('input').value = 'make the footer purple';
  $('composer').requestSubmit();
  $('input').value = 'make the footer blue';
  $('composer').requestSubmit();
  assert.equal(d.querySelectorAll('#queue .queued').length, 2);
  click(d.querySelectorAll('#queue .queued')[1].querySelector('button'));
  assert.equal(d.querySelectorAll('#queue .queued').length, 1, 'Remove takes it out');
  click($('stopBtn'));
  await idle();
  await waitFor(() => /kept what it had finished/.test(text(d.getElementById('log'))), 5000, 'the stop message');
  await sleep(50);
  const left = d.querySelector('#queue .queued');
  assert.ok(left, 'after Stop the queued message waits');
  assert.match(text(left), /make the footer purple/);
  const before = (await state()).versions.length;
  click([...left.querySelectorAll('button')].find((b) => b.textContent === 'Send now'));
  await sleep(30);
  await idle();
  assert.equal((await state()).versions.length, before + 1);
  assert.ok($('queue').hidden);
});

test('a Build reply shows Try next ideas, and tapping one builds it', { skip }, async () => {
  await send('make the Book button green', 'build');
  const reply = last();
  assert.match(text(reply.querySelector('.files')), /Changed: web\/styles\.css/);
  const ideas = [...reply.querySelectorAll('.ideas .idea')];
  assert.ok(ideas.length > 0, 'Try next ideas should show under the reply');
  const before = (await state()).versions.length;
  click(ideas[0]);
  await sleep(30);
  await idle();
  assert.equal((await state()).versions.length, before + 1);
  assert.equal(d.querySelectorAll('#log .ideas').length, 1, 'only the newest reply has ideas');
});

test('Before and after opens for a change made right after going back', { skip }, async () => {
  click($('undoBtn'));
  await sleep(30);
  await idle();
  await send('make the heading bigger', 'build');
  const btn = last().querySelector('.compare-btn');
  assert.ok(btn, 'the reply should offer Before and after');
  click(btn);
  await waitFor(() => !$('compare').hidden, 5000, 'Before and after to open');
  click($('compareKeep'));
  assert.ok($('compare').hidden);
  // Pressed before the history list has caught up with the reply: it catches up, then opens.
  w.__t.versions = [];
  const count = msgs().length;
  click(btn);
  await waitFor(() => !$('compare').hidden, 5000, 'Before and after to open');
  assert.equal(msgs().length, count, 'no error message');
  click($('compareKeep'));
});

test('Chat answers without changing anything, and replies survive a reload', { skip }, async () => {
  const before = (await state()).versions.length;
  await send('How do bookings work?', 'chat');
  assert.match(text(last()), /Book button is styled/);
  assert.equal((await state()).versions.length, before);
  const replies = () => msgs().filter((m) => !m.classList.contains('you')).map(text);
  const shown = replies();
  await loadPage();
  assert.deepEqual(replies().filter((t) => shown.includes(t)).length, shown.length);
  assert.deepEqual(pageErrors, []);
});

test('a short yes builds a waiting plan; a yes with a change or a question does not', { skip }, () => {
  for (const t of ['yes', 'Yes please!', 'looks good, go ahead', 'sounds great', 'ok', "let's do it", 'go ahead']) assert.ok(w.eval(`approvesPlan(${JSON.stringify(t)})`), t);
  for (const t of ['yes, but make it blue', 'yes?', 'no', 'not yet', 'ok change the title first', 'what would it cost', 'yes please make the button bigger and add a footer too']) assert.ok(!w.eval(`approvesPlan(${JSON.stringify(t)})`), t);
});

test('opening Petalship shows Home from the first paint, before any app or its preview loads', { skip }, () => {
  const html = fs.readFileSync(path.join(root, 'web/index.html'), 'utf8').replace(/<script[^>]*><\/script>/g, '');
  const fresh = new jsdom.JSDOM(html, { url: `${base}/`, runScripts: 'dangerously', pretendToBeVisual: true });
  const fw = fresh.window;
  assert.ok(fw.document.documentElement.classList.contains('start-home'), 'the head marks a fresh tab for Home before the page paints');
  assert.match(fs.readFileSync(path.join(root, 'web/styles.css'), 'utf8'), /html\.start-home #home\[hidden\] \{ display: flex !important; \}/);
  fw.fetch = () => new Promise(() => {}); // nothing has loaded yet
  fw.TextDecoder = TextDecoder;
  fw.Element.prototype.scrollIntoView = () => {};
  fw.eval(fs.readFileSync(path.join(root, 'web/app.js'), 'utf8'));
  assert.equal(fw.document.getElementById('home').hidden, false, 'Home is up while the app is still loading');
  fw.close();

  const again = new jsdom.JSDOM(html, { url: `${base}/`, runScripts: 'dangerously', beforeParse: (bw) => bw.sessionStorage.setItem('ps.view', 'builder') });
  assert.ok(!again.window.document.documentElement.classList.contains('start-home'), 'a reload inside the builder stays in the builder');
  again.window.close();
});

test('Home: opens first, types out ideas, starts a new app in two steps, and lists your apps', { skip }, async () => {
  await loadPage(`${base}/`, null, { home: true });
  assert.equal($('home').hidden, false, 'a fresh tab opens on Home');
  await waitFor(() => $('homeIdea').placeholder.length > 3, 3000, 'the hint to start typing');
  const first = $('homeIdea').placeholder;
  await sleep(400);
  assert.notEqual($('homeIdea').placeholder, first, 'the hint keeps typing');
  await waitFor(() => $('homeGrid').children.length > 0, 5000, 'the apps to show');
  const card = $('homeGrid').querySelector('.home-card');
  assert.match(text(card), /Open now/);
  assert.equal($('homeBack'), null, 'no back pill: the app cards cover it');
  assert.ok(card.querySelector('.home-avatar'), 'each card shows its owner');
  assert.match(text(card), /Edited|GitHub|Not changed/, 'and when it was last edited');

  // Tabs sort the apps, the pin keeps one in Pinned, and search filters by name.
  const tab = (name) => $('homeGrid').ownerDocument.querySelector(`.home-tab[data-tab="${name}"]`);
  click(tab('pinned'));
  assert.equal(tab('pinned').getAttribute('aria-selected'), 'true');
  assert.equal($('homeGrid').children.length, 0, 'nothing pinned yet');
  assert.equal($('homeEmpty').hidden, false, 'so it says how to pin one');
  click(tab('all'));
  const pin = $('homeGrid').querySelector('.home-pin');
  assert.match(pin.getAttribute('aria-label'), /^Pin /, 'the pin button says what it does');
  click(pin);
  await waitFor(() => $('homeGrid').querySelector('.home-pin.on'), 3000, 'the pin to stick');
  click(tab('pinned'));
  assert.equal($('homeGrid').children.length, 1, 'the pinned app shows under Pinned');
  click($('homeGrid').querySelector('.home-pin'));
  await waitFor(() => $('homeGrid').children.length === 0, 3000, 'the pin to come off');
  click(tab('all'));
  $('homeSearch').value = 'zzz no such app';
  $('homeSearch').dispatchEvent(new w.Event('input'));
  assert.equal($('homeGrid').children.length, 0, 'search hides apps that do not match');
  assert.match($('homeEmpty').textContent, /No app has that name/);
  $('homeSearch').value = '';
  $('homeSearch').dispatchEvent(new w.Event('input'));
  const cardNow = () => $('homeGrid').querySelector('.home-card');

  click($('homeChips').querySelector('button'));
  assert.match($('homeIdea').value, /booking site/i, 'an idea chip fills the box');
  $('homeIdea').value = 'A shop for my handmade candles with a simple checkout';
  $('homeForm').requestSubmit();
  assert.equal($('homeNameStep').hidden, false, 'then it asks for a name');
  assert.equal($('homeName').value, 'Handmade Candles', 'with a name already suggested');
  assert.match($('homeIdeaEcho').textContent, /handmade candles/);
  click($('homeEdit'));
  assert.equal($('homeIdeaStep').hidden, false, 'and you can go back to the idea');

  click(cardNow());
  assert.equal($('home').hidden, true, 'pressing the open app goes to the builder');
  assert.equal(w.sessionStorage.getItem('ps.view'), 'builder', 'and a reload stays there');
  click($('homeBtn'));
  assert.equal($('home').hidden, false, 'the logo goes back Home');
  w.document.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.equal($('home').hidden, true, 'Esc goes back to the open app');
  assert.deepEqual(pageErrors, []);
});

test('the chat edge can be dragged or moved with the arrow keys, and remembers its width', { skip }, async () => {
  const handle = $('chatResizer');
  const split = d.querySelector('.split');
  handle.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Home', bubbles: true }));
  assert.equal(split.style.getPropertyValue('--chat-w'), '300px', 'no narrower than 300');
  handle.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'End', bubbles: true }));
  const widest = parseInt(split.style.getPropertyValue('--chat-w'), 10);
  assert.ok(widest > 300 && widest <= 900);
  assert.equal(w.localStorage.getItem('ps.chatWidth'), String(widest), 'the width is remembered');
  handle.dispatchEvent(new w.MouseEvent('dblclick', { bubbles: true }));
  assert.equal(split.style.getPropertyValue('--chat-w'), '420px', 'double-click resets it');
});

test('Esc closes the open panel: setup, share and history', { skip }, async () => {
  const esc = () => d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  click($('setupBtn'));
  esc();
  assert.ok($('setup').hidden, 'setup');
  click($('shareBtn'));
  await sleep(20);
  esc();
  assert.ok($('share').hidden, 'share');
  click($('historyBtn'));
  esc();
  assert.ok($('history').hidden, 'history');
});

test("This app's settings: one page with each part of the app, a button to change it, and Esc to leave", { skip }, async () => {
  click($('appSettingsBtn'));
  assert.equal($('appSettings').hidden, false, 'the page opens');
  await waitFor(() => $('appSetNav').children.length > 0, 5000, 'the sections to show');
  const links = [...$('appSetNav').querySelectorAll('.appset-link')].map((b) => text(b).trim());
  assert.deepEqual(links, ['App details', 'Database', 'Payments', 'Hosting', 'Domain', 'Security', 'Versions', 'Files', 'Code', 'Limits']);
  assert.ok($('appSetName').textContent.length > 0, 'it names the app');
  const db = $('appSet-database');
  assert.match(text(db), /Supabase account/);
  assert.ok(db.querySelector('button'), 'with a button to connect or change it');
  assert.match(text($('appSet-code')), /Export code/, 'with a way to take the code anywhere');
  for (const a of $('appSetSections').querySelectorAll('a')) assert.match(a.href, /^https:\/\//, 'links only to https pages');
  d.dispatchEvent(new w.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  assert.ok($('appSettings').hidden, 'Esc goes back to the app');
});

test('in a codespace, the preview signs in through a small window and the builder tab never leaves', { skip }, async () => {
  // The page at its codespace address; the preview at another one, not signed in yet.
  let signedIn = false;
  const ping = async (u, opts) => {
    assert.equal(opts.credentials, 'include');
    if (!signedIn) throw new TypeError('Failed to fetch'); // GitHub's sign-in redirect
    return new Response('{"ok":true}', { status: 200 });
  };
  const errorsBefore = pageErrors.length;
  await loadPage('https://demo-4000.app.github.dev/', ping);
  // Not signed in: one button, no broken frame, and the tab stays put.
  await waitFor(() => !$('previewConnect').hidden, 5000, 'the Show my app button');
  assert.equal($('frame').getAttribute('src'), null, 'no broken frame meanwhile');
  // The button opens GitHub's check in its own window.
  const opened = [];
  const popup = { closed: false, close() { this.closed = true; } };
  w.open = (url, name) => { opened.push({ url, name }); return popup; };
  click($('previewConnectBtn'));
  assert.equal(opened.length, 1);
  assert.match(opened[0].url, /\/__builder\/connect$/);
  // GitHub lets this browser in (its own page may still be spinning): the builder notices,
  // closes that window and shows the app.
  signedIn = true;
  await waitFor(() => $('frame').getAttribute('src'), 8000, 'the preview');
  assert.ok($('previewConnect').hidden);
  assert.ok(popup.closed, 'the small window is closed for you');
  assert.ok(!pageErrors.slice(errorsBefore).some((e) => /navigation/i.test(e)), 'the builder tab never navigated away');
});

test('a database change that would lose data shows Go ahead and Cancel, and a saved copy gets Restore data', { skip }, async () => {
  const real = w.fetch;
  const sent = [];
  w.fetch = (u, opts) => {
    if (!String(u).startsWith('/api/database/')) return real(u, opts);
    sent.push({ path: String(u), body: JSON.parse(opts.body) });
    return Promise.resolve(new Response('{"type":"database","ok":true,"text":"Done."}\n', { headers: { 'Content-Type': 'application/x-ndjson' } }));
  };
  try {
    w.__t.dbConfirmCard({ hash: 'abc123', changes: ['deletes the "phone" field from all 50 rows in bookings'], tables: ['bookings'] });
    const card = d.querySelector('.db-card');
    assert.match(text(card), /This change touches your data/);
    assert.match(text(card), /It deletes the "phone" field from all 50 rows in bookings\./);
    assert.match(text(card), /I'll save a copy of bookings first, so Restore data can put it back\. Cancel leaves your data as it is\./);
    const [go, no] = card.querySelectorAll('button');
    assert.deepEqual([go.textContent, no.textContent], ['Go ahead', 'Cancel']);
    click(go);
    await idle();
    assert.deepEqual(sent.at(-1), { path: '/api/database/confirm', body: { hash: 'abc123' } });
    assert.equal(d.querySelector('.db-card'), null, 'the card goes once answered');

    w.__t.dbConfirmCard({ hash: 'def456', changes: ['empties logs (all 5 rows)', 'deletes the bookings table and the 50 rows in it'], tables: ['logs', 'bookings'] });
    assert.equal(d.querySelectorAll('.db-card li').length, 2);
    click([...d.querySelectorAll('.db-card button')].find((b) => b.textContent === 'Cancel'));
    await idle();
    assert.equal(sent.at(-1).path, '/api/database/cancel');

    w.__t.bubble('builder', 'Done. I saved a copy of bookings first.', { kind: 'restored', backups: [{ id: 4, table: 'bookings', rows: 50 }] });
    const restore = [...last().querySelectorAll('button')].find((b) => b.textContent === 'Restore data');
    assert.ok(restore);
    click(restore);
    await idle();
    assert.deepEqual(sent.at(-1), { path: '/api/database/restore', body: { id: 4 } });
  } finally {
    w.fetch = real;
  }
});

test('a Publish stopped over who can see data gets fixed by Claude and tried again; still open, it stops', { skip }, async () => {
  const real = w.fetch;
  const sent = [];
  const leak = { level: 'fix', area: 'people', file: 'database: bookings', title: 'Any signed-in person can read other people\'s rows in "bookings"', why: 'It let them read 2 rows.', fix: 'Change the rules on "bookings".' };
  const blocked = { at: new Date().toISOString(), counts: { fix: 1, warn: 0 }, checks: [{ id: 'people', name: 'Each person can only reach their own data', fix: 1, warn: 0, skipped: '' }], findings: [leak] };
  let publishes = 0;
  let fixed = true;
  const stream = (lines) => Promise.resolve(new Response(`${lines.map((l) => JSON.stringify(l)).join('\n')}\n`, { headers: { 'Content-Type': 'application/x-ndjson' } }));
  w.fetch = (u, opts) => {
    const p = String(u);
    if (p === '/api/publish') {
      publishes += 1;
      sent.push(p);
      if (publishes === 1 || !fixed) return stream([{ type: 'security', result: blocked, blocked: true }, { type: 'error', text: 'Nothing was sent. The security check found one thing to fix first.' }]);
      return stream([{ type: 'published', text: 'Sent for review.', url: 'https://github.com/x/y/pull/1' }]);
    }
    if (p === '/api/chat') { sent.push(`${p}: ${JSON.parse(opts.body).text}`); return stream([{ type: 'done', text: 'Each person now only sees their own bookings.' }]); }
    return real(u, opts);
  };
  try {
    click($('publishBtn'));
    await waitFor(() => sent.length >= 3 && !w.__t.busy, 30000, 'the fix and the second try');
    await idle();
    assert.equal(sent[0], '/api/publish');
    assert.match(sent[1], /^\/api\/chat: Fix these problems.*Any signed-in person can read other people's rows in "bookings"/s);
    assert.match(sent[1], /Each person should only see and change their own data/);
    assert.equal(sent[2], '/api/publish');
    const words = msgs().map(text).join(' | ');
    assert.match(words, /I'm asking Claude to fix it now, so each person only reaches their own data/);
    assert.match(words, /Sent for review\./);
    assert.doesNotMatch(words, /Nothing was sent/, 'the first stop is not shown as an error');
    assert.equal($('security').hidden, true);

    // If the fix doesn't hold, the second stop is shown, and Claude isn't asked again.
    sent.length = 0;
    publishes = 0;
    fixed = false;
    click($('publishBtn'));
    await waitFor(() => sent.length >= 3 && !w.__t.busy, 30000, 'the second stop');
    await idle();
    assert.equal(sent.filter((s) => s.startsWith('/api/chat')).length, 1);
    assert.equal($('security').hidden, false, 'the list opens so you can see what is still open');
    assert.match(text(last()), /Nothing was sent/);
  } finally {
    w.fetch = real;
    $('security').hidden = true;
  }
});
