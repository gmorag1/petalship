// Ease of use: the "Try next" ideas after each change, and editing words and colours by clicking
// the preview. The preview's script runs here against a tiny stand-in for a web page, so the test
// needs no browser.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { takeIdeas } from '../server/project.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('Claude\'s last "Ideas:" line becomes up to three tap-to-try ideas and leaves the summary', () => {
  const r = takeIdeas('Made the header blue.\n\nIdeas: Add a footer | **Make the logo bigger** | 1. Add a contact form | A fourth one');
  assert.equal(r.text, 'Made the header blue.');
  assert.deepEqual(r.ideas, ['Add a footer', 'Make the logo bigger', 'Add a contact form']);
});

test('ideas that are too long are dropped, and with none the standard ones fill in, skipping ones already asked', () => {
  const r = takeIdeas(`Done.\nIdeas: ${'x'.repeat(80)}`);
  assert.equal(r.text, 'Done.');
  assert.ok(r.ideas.length > 0 && r.ideas.length <= 3);
  const none = takeIdeas('Done.');
  const again = takeIdeas('Done.', [none.ideas[0]]);
  assert.ok(!again.ideas.includes(none.ideas[0]), 'an idea already tried is not offered again');
});

// ----- A tiny stand-in for a page, enough for the preview script's edit mode -----
function makePage() {
  const listeners = {};
  const posted = [];
  class El {
    constructor(tag) { this.tagName = tag.toUpperCase(); this.nodeType = 1; this.children = []; this.attrs = {}; this.style = {}; this.dataset = {}; this.classList = []; this.parentElement = null; this._text = ''; this.id = ''; this.listeners = {}; }
    get innerText() { return this._text + this.children.map((c) => c.innerText).join(''); }
    set innerText(v) { this._text = String(v); this.children = []; }
    get textContent() { return this.innerText; }
    set textContent(v) { this.innerText = v; }
    get innerHTML() { return this._text; }
    set innerHTML(html) {
      this.children = [];
      if (!/</.test(html)) { this._text = html; return; }
      for (const m of html.matchAll(/<(input|button)([^>]*)>/g)) {
        const el = new El(m[1]);
        for (const a of m[2].matchAll(/data-(\w+)="([^"]+)"/g)) el.dataset[a[1]] = a[2];
        el.parentElement = this;
        this.children.push(el);
      }
    }
    append(...els) { for (const e of els) { e.parentElement = this; this.children.push(e); } }
    contains(other) { for (let n = other; n; n = n.parentElement) if (n === this) return true; return false; }
    all() { return this.children.flatMap((c) => [c, ...c.all()]); }
    querySelectorAll(sel) { const want = sel.match(/^(\w+)$/); return this.all().filter((e) => (want ? e.tagName === want[1].toUpperCase() : false)); }
    querySelector(sel) { const m = sel.match(/^\[data-(\w+)="([^"]+)"\]$/); return this.all().find((e) => m && e.dataset[m[1]] === m[2]) || null; }
    getAttribute(n) { return n in this.attrs ? this.attrs[n] : null; }
    setAttribute(n, v) { this.attrs[n] = String(v); }
    removeAttribute(n) { delete this.attrs[n]; if (n === 'contenteditable') delete this.contentEditable; if (n === 'style') this.style = {}; }
    addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
    getBoundingClientRect() { return { left: 10, top: 10, right: 110, bottom: 30, width: 100, height: 20 }; }
    focus() {}
  }
  const body = new El('body');
  const html = new El('html');
  html.append(body);
  const h1 = new El('h1'); h1.innerText = 'Welcome to Tidy'; body.append(h1);
  const img = new El('img'); body.append(img);
  const parent = { postMessage: (msg, origin) => posted.push({ msg, origin }) };
  const window = {
    parent, innerWidth: 1200, innerHeight: 800, location: { pathname: '/', hash: '', search: '', origin: 'http://localhost:4001' },
    addEventListener: (t, fn) => (listeners[t] ||= []).push(fn),
    removeEventListener: (t, fn) => { listeners[t] = (listeners[t] || []).filter((f) => f !== fn); },
    getComputedStyle: () => ({ color: 'rgb(17, 34, 51)', backgroundColor: 'rgba(0, 0, 0, 0)' }),
  };
  window.window = window;
  window.document = { documentElement: html, body, createElement: (t) => new El(t) };
  const fire = (type, ev) => { for (const fn of [...(listeners[type] || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...ev }); };
  return { window, fire, posted, h1, img, html };
}

test('edit by clicking: type over words or pick a colour, and the builder gets a request while the preview stays as it was', () => {
  const page = makePage();
  const code = fs.readFileSync(path.join(root, 'web', 'picker.js'), 'utf8').replace('__BUILDER_PORT__', '4000').replace('__BUILDER_ORIGINS__', '[]');
  vm.runInNewContext(code, page.window);
  const fromBuilder = { source: page.window.parent, origin: 'http://localhost:4000' };

  // A message from anywhere else is ignored.
  page.fire('message', { source: page.window.parent, origin: 'http://evil.example.com', data: { type: 'builder:edit', on: true } });
  page.fire('click', { target: page.h1 });
  assert.equal(page.h1.contentEditable, undefined, 'only the builder can turn editing on');

  page.fire('message', { ...fromBuilder, data: { type: 'builder:edit', on: true } });
  page.fire('click', { target: page.img });
  assert.equal(page.img.contentEditable, undefined, 'pictures are not typed over');
  page.fire('click', { target: page.h1 });
  assert.equal(page.h1.contentEditable, 'true');

  // Typing, then Enter.
  page.h1.innerText = 'Welcome to Maya Yoga';
  page.fire('keydown', { key: 'Enter', shiftKey: false });
  const sent = page.posted.map((p) => p.msg).find((m) => m.type === 'builder:edited');
  assert.ok(sent, 'the change goes to the builder');
  assert.equal(sent.before, 'Welcome to Tidy');
  assert.equal(sent.after, 'Welcome to Maya Yoga');
  assert.equal(sent.element.tag, 'h1');
  assert.equal(page.posted.find((p) => p.msg.type === 'builder:edited').origin, 'http://localhost:4000');
  assert.equal(page.h1.innerText, 'Welcome to Tidy', 'the preview goes back until Claude makes the real change');
  assert.equal(page.h1.contentEditable, undefined);

  // A colour only.
  page.posted.length = 0;
  page.fire('click', { target: page.h1 });
  const bar = page.html.children.find((c) => c.querySelector && c.querySelector('[data-prop="text"]'));
  const colour = bar.querySelector('[data-prop="text"]');
  assert.equal(colour.value, '#112233', 'the colour box starts at the current colour');
  colour.value = '#ff0000';
  for (const fn of colour.listeners.input) fn();
  assert.equal(page.h1.style.color, '#ff0000', 'the new colour shows at once');
  page.fire('keydown', { key: 'Enter', shiftKey: false });
  const recolour = page.posted.map((p) => p.msg).find((m) => m.type === 'builder:edited');
  assert.equal(recolour.after, null, 'words unchanged');
  assert.deepEqual({ ...recolour.colors }, { text: '#ff0000' });

  // Escape while typing throws the change away and sends nothing.
  page.posted.length = 0;
  page.fire('click', { target: page.h1 });
  page.h1.innerText = 'Oops';
  page.fire('keydown', { key: 'Escape' });
  assert.equal(page.h1.innerText, 'Welcome to Tidy');
  assert.equal(page.posted.filter((p) => p.msg.type === 'builder:edited').length, 0);

  // Escape again leaves edit mode and tells the builder.
  page.fire('keydown', { key: 'Escape' });
  assert.ok(page.posted.some((p) => p.msg.type === 'builder:edit-cancelled'));
  page.fire('click', { target: page.h1 });
  assert.equal(page.h1.contentEditable, undefined, 'clicks are normal again');
});

test('a problem the page hits is sent to the builder, even one from before the builder said hello', () => {
  const page = makePage();
  const code = fs.readFileSync(path.join(root, 'web', 'picker.js'), 'utf8').replace('__BUILDER_PORT__', '4000').replace('__BUILDER_ORIGINS__', '[]');
  page.window.console = { error: () => {} };
  vm.runInNewContext(code, page.window);
  page.fire('error', { message: "Uncaught TypeError: Cannot read properties of undefined (reading 'name')", filename: 'http://localhost:4001/_next/static/chunks/app/page.js', lineno: 12 });
  page.fire('error', { message: "Uncaught TypeError: Cannot read properties of undefined (reading 'name')" });
  page.window.console.error('Warning: Hydration failed because the server rendered HTML didn\'t match the client.');
  assert.equal(page.posted.length, 0, 'nothing goes anywhere until the builder says who it is');
  page.fire('message', { source: page.window.parent, origin: 'http://evil.example.com', data: { type: 'builder:where' } });
  assert.equal(page.posted.length, 0, 'another site never gets them');
  page.fire('message', { source: page.window.parent, origin: 'http://localhost:4000', data: { type: 'builder:where' } });
  const sent = page.posted.map((p) => p.msg).filter((m) => m.type === 'builder:problem');
  assert.equal(sent.length, 2, 'the same problem twice is sent once');
  assert.match(sent[0].message, /Cannot read properties/);
  assert.equal(sent[0].where, '/_next/static/chunks/app/page.js:12', 'only the file inside the app, not the full address');
  assert.match(sent[1].message, /Hydration failed/);
});

test("Next.js's red error screen is hidden in the preview, and the builder gets the error in its place", () => {
  const page = makePage();
  const code = fs.readFileSync(path.join(root, 'web', 'picker.js'), 'utf8').replace('__BUILDER_PORT__', '4000').replace('__BUILDER_ORIGINS__', '[]');
  page.window.console = { error: () => {} };
  let tick = null;
  page.window.setInterval = (fn) => { tick = fn; };
  let dialog = true;
  const node = (t) => ({ textContent: t });
  const shadowRoot = {
    querySelector: (sel) => {
      if (!dialog) return null;
      if (sel === '[data-nextjs-dialog]') return node('');
      if (sel === '#nextjs__container_errors_label') return node('Build Error');
      if (sel === '#nextjs__container_errors_desc') return node("You're importing a module that depends on `useSyncExternalStore` into a React Server Component module.");
      return null;
    },
  };
  page.window.document.querySelector = (sel) => (sel === 'nextjs-portal' ? { shadowRoot } : null);
  vm.runInNewContext(code, page.window);
  const style = page.html.children.find((c) => c.tagName === 'STYLE');
  assert.match(style.innerText, /nextjs-portal[^{]*\{ display: none !important; \}/, 'the overlay and its badge never show');
  page.fire('message', { source: page.window.parent, origin: 'http://localhost:4000', data: { type: 'builder:where' } });
  tick();
  const snag = page.posted.map((p) => p.msg).find((m) => m.type === 'builder:snag');
  assert.ok(snag, 'the builder hears about it');
  assert.match(snag.message, /^Build Error: You're importing a module that depends on `useSyncExternalStore`/);
  assert.equal(snag.page, '/');
  const before = page.posted.length;
  tick();
  assert.equal(page.posted.length, before, 'the same error is sent once');
  dialog = false;
  tick();
  assert.equal(page.posted.at(-1).msg.type, 'builder:snag-cleared', 'and it hears when the page works again');
});

test('a mismatch caused only by a browser add-on (like Grammarly) is not reported, a real one still is', () => {
  const page = makePage();
  const code = fs.readFileSync(path.join(root, 'web', 'picker.js'), 'utf8').replace('__BUILDER_PORT__', '4000').replace('__BUILDER_ORIGINS__', '[]');
  page.window.console = { error: () => {} };
  vm.runInNewContext(code, page.window);
  const head = "A tree hydrated but some attributes of the server rendered HTML didn't match the client properties. This won't be patched up.";
  page.window.console.error(`${head}\n\n  <html lang="en">\n    <body\n      className="min-h-screen"\n-     data-new-gr-c-s-check-loaded="14.1351.0"\n-     data-gr-ext-installed=""\n    >`);
  page.window.console.error(`${head}\n\n  <div\n+   className="a"\n-   className="b"\n  >`);
  page.fire('message', { source: page.window.parent, origin: 'http://localhost:4000', data: { type: 'builder:where' } });
  const sent = page.posted.map((p) => p.msg).filter((m) => m.type === 'builder:problem');
  assert.equal(sent.length, 1, 'only the real mismatch is reported');
  assert.match(sent[0].message, /className="a"/);
});

test("Claude's replies show bold, lists and code instead of raw asterisks, and never run HTML", async () => {
  const { JSDOM } = await import('jsdom');
  const { document } = new JSDOM('').window;
  const s = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  const src = s.slice(s.indexOf('function richText'), s.indexOf('function bubble('));
  const richText = new Function('document', `${src}; return richText;`)(document);
  const box = document.createElement('div');
  box.append(richText('**What I think is happening:** a *browser add-on* adds `data-gr` tags.\n\n- First thing\n- Second **thing**\n\n1. One\n2. Two\n\n<img src=x onerror=alert(1)> 2 * 3 * 4'));
  assert.equal(box.querySelector('p strong').textContent, 'What I think is happening:');
  assert.equal(box.querySelector('em').textContent, 'browser add-on');
  assert.equal(box.querySelector('code').textContent, 'data-gr');
  assert.deepEqual([...box.querySelectorAll('ul li')].map((li) => li.textContent), ['First thing', 'Second thing']);
  assert.equal(box.querySelectorAll('ol li').length, 2);
  assert.equal(box.querySelector('img'), null, 'HTML in a reply stays text');
  assert.match(box.textContent, /<img src=x onerror=alert\(1\)> 2 \* 3 \* 4/);
  assert.ok(!box.textContent.includes('**'));
});

test('the builder puts common problems in plain English', () => {
  const s = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  const src = s.slice(s.indexOf('function plainProblem'), s.indexOf('let problem = null'));
  const plainProblem = new Function(`${src}; return plainProblem;`)();
  assert.match(plainProblem("Cannot read properties of undefined (reading 'x')"), /before it was there/);
  assert.match(plainProblem('ReferenceError: Buton is not defined'), /name that doesn't exist/);
  assert.match(plainProblem('TypeError: Failed to fetch'), /couldn't reach the server/);
  assert.match(plainProblem('Hydration failed because'), /server draws it/);
  assert.match(plainProblem('Something odd'), /stopped working/);
});

test('Talk fills the message box with what you say, and sending drops words still on their way', () => {
  const s = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  const src = s.slice(s.indexOf('const Speech = window.SpeechRecognition'), s.indexOf('// Drop files anywhere on the chat side'));
  const els = {};
  const el = (id) => (els[id] ||= { id, hidden: true, value: '', textContent: '', attrs: {}, on: {}, setAttribute(k, v) { this.attrs[k] = v; }, addEventListener(t, fn) { (this.on[t] ||= []).push(fn); }, dispatchEvent() {}, focus() {} });
  let made = null;
  class FakeSpeech { constructor() { made = this; } start() { this.started = true; } stop() { this.onend(); } abort() { this.aborted = true; this.onend(); } }
  const bubbles = [];
  const run = new Function('window', 'navigator', '$', 'bubble', 'Event', src);
  run({ webkitSpeechRecognition: FakeSpeech }, { language: 'en-GB' }, el, (...a) => bubbles.push(a), class { constructor(t) { this.type = t; } });
  assert.equal(el('micBtn').hidden, false, 'the button shows where the browser can do it');
  el('input').value = 'Make the header';
  el('micBtn').on.click[0]();
  assert.equal(made.lang, 'en-GB');
  assert.equal(el('micBtn').attrs['aria-pressed'], 'true');
  const said = (words, isFinal) => made.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: words }], { isFinal })] });
  said('blue and', false);
  assert.equal(el('input').value, 'Make the header blue and');
  said('blue and bigger', true);
  assert.equal(el('input').value, 'Make the header blue and bigger');
  el('composer').on.submit[0]();
  assert.ok(made.aborted);
  el('input').value = '';
  said('late words', true);
  assert.equal(el('input').value, '', 'nothing comes back after Send');
  assert.equal(el('micBtn').attrs['aria-pressed'], 'false');
  el('micBtn').on.click[0]();
  made.onerror({ error: 'not-allowed' });
  assert.match(bubbles[0][1], /didn't allow the microphone/);
});

test('version pictures: no Chrome means no pictures and no waiting, and old pictures are cleared', async () => {
  const { createShots } = await import('../server/shots.js');
  const dir = fs.mkdtempSync(path.join((await import('node:os')).tmpdir(), 'shots-'));
  let launches = 0;
  const none = createShots({ dir, launch: async () => { launches += 1; throw new Error('Chrome is not installed'); } });
  assert.equal(await none.take(1, 'http://127.0.0.1:1/'), false);
  assert.equal(await none.take(2, 'http://127.0.0.1:1/'), false);
  assert.equal(launches, 1, 'it stops trying once Chrome is missing');

  let closed = 0;
  const hang = createShots({ dir, timeoutMs: 50, launch: async () => ({ newPage: async () => ({ goto: () => new Promise(() => {}), screenshot: async () => {} }), close: async () => { closed += 1; } }) });
  const t = Date.now();
  assert.equal(await hang.take(3, 'http://127.0.0.1:1/'), false);
  assert.ok(Date.now() - t < 3000, 'a page that never loads does not hold the change up');

  const ok = createShots({ dir, launch: async () => ({ newPage: async () => ({ goto: async () => {}, screenshot: async ({ path: f }) => fs.writeFileSync(f, 'jpg') }), close: async () => { closed += 1; } }) });
  assert.equal(await ok.take(4, 'http://127.0.0.1:1/'), true);
  assert.equal(await ok.take(5, 'http://127.0.0.1:1/'), true);
  assert.ok(ok.has(4) && ok.has(5));
  ok.prune([5]);
  assert.ok(!ok.has(4) && ok.has(5));
  assert.ok(closed >= 2, 'Chrome is closed after each picture');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('plan readings: only what Claude Code reported, and dropped once the limit resets', async () => {
  const { normalizePlan } = await import('../server/plan.js');
  const now = Date.parse('2026-11-28T12:00:00Z');
  assert.equal(normalizePlan({ status: 'something new' }), null);
  const warn = normalizePlan({ status: 'allowed_warning', resetsAt: now / 1000 + 600, rateLimitType: 'seven_day' }, now);
  assert.deepEqual({ ...warn, at: 0 }, { status: 'allowed_warning', window: 'weekly', resetsAt: now + 600000, used: null, extra: false, at: 0 });
  const withUse = normalizePlan({ status: 'allowed', rateLimitType: 'five_hour', unifiedWindows: { five_hour: { utilization: 0.4213 } }, isUsingOverage: true }, now);
  assert.equal(withUse.used, 0.421);
  assert.equal(withUse.extra, true);
  assert.equal(normalizePlan({ status: 'rejected', utilization: 1.2 }).used, 1.2, 'over the limit with extra usage stays visible');
});

test('feedback on the builder opens a filled-in GitHub issue in Petalship\'s own repo, sending nothing itself', () => {
  const s = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');
  const src = s.slice(s.indexOf('const FEEDBACK_REPO'), s.indexOf("$('feedbackBtn')"));
  const feedbackUrl = new Function(`${src}; return feedbackUrl;`)();
  const u = new URL(feedbackUrl('Something broke', '  The preview stayed blank\nafter I pressed Go live  '));
  assert.equal(u.origin + u.pathname, 'https://github.com/gmorag1/petalship/issues/new');
  assert.equal(u.searchParams.get('template'), 'feedback.yml');
  assert.equal(u.searchParams.get('title'), '[Feedback] Something broke: The preview stayed blank');
  assert.equal(u.searchParams.get('kind'), 'Something broke');
  assert.equal(u.searchParams.get('details'), 'The preview stayed blank\nafter I pressed Go live');
  assert.ok(feedbackUrl('An idea', 'x'.repeat(9000)).length < 4600, 'very long notes are cut so the link still opens');
  const form = fs.readFileSync(path.join(root, '.github', 'ISSUE_TEMPLATE', 'feedback.yml'), 'utf8');
  for (const id of ['kind', 'details']) assert.match(form, new RegExp(`id: ${id}\\b`), `the GitHub form has the ${id} field the link fills`);
  for (const k of ['Something broke', 'An idea', 'Something confusing', 'I love it']) {
    assert.ok(form.includes(`- ${k}`) && s.length && fs.readFileSync(path.join(root, 'web', 'index.html'), 'utf8').includes(`value="${k}"`), `"${k}" matches in the builder and on GitHub`);
  }
});
