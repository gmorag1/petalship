// Your limits: how much of each plan is used, in plain words, and tips on when to do what.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { planShare } from '../server/plan.js';
import { limitsInfo, sessionSeconds } from '../server/limits.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const app = fs.readFileSync(path.join(root, 'web', 'app.js'), 'utf8');

test('one change\'s share of the Claude limit is the reading after minus the reading before', () => {
  const resetsAt = Date.now() + 3600e3;
  const before = { window: '5-hour', used: 0.03, resetsAt };
  assert.deepEqual(planShare(before, { window: '5-hour', used: 0.05, resetsAt }), { used: 0.02, window: '5-hour' });
  assert.equal(planShare(before, { window: '5-hour', used: 0.01, resetsAt: resetsAt + 5 * 3600e3 }), null, 'a reset in between says nothing');
  assert.equal(planShare(null, { window: '5-hour', used: 0.05, resetsAt }), null);
  assert.equal(planShare({ window: '5-hour', used: null }, { window: '5-hour', used: 0.05 }), null);
});

test('codespace hours follow GitHub\'s free 120 a month, divided by the machine\'s cores', () => {
  assert.equal(limitsInfo({ codespace: true, cores: 2 }).codespace.hoursPerMonth, 60);
  assert.equal(limitsInfo({ codespace: true, cores: 4 }).codespace.hoursPerMonth, 30);
  assert.equal(limitsInfo({ codespace: true, cores: 2, uptimeSec: 2520 }).codespace.onForMinutes, 42);
  assert.equal(limitsInfo({ codespace: false }).codespace, null, 'outside a codespace there is no codespace line');
});

test('under each reply: share of the limit in words, or a size, never a bare dollar figure', () => {
  const { document } = new JSDOM('').window;
  const src = app.slice(app.indexOf('function costLine'), app.indexOf('// Chat / Plan / Build'));
  const costLine = new Function('document', `const costLabel = 'Estimated value'; ${src}; return costLine;`)(document);
  assert.equal(costLine(0.52, { used: 0.02, window: '5-hour' }).textContent, 'Used about 2% of your 5-hour Claude limit');
  assert.equal(costLine(0.01, { used: 0.002, window: '5-hour' }).textContent, 'Used under 1% of your 5-hour Claude limit');
  assert.equal(costLine(0.52).textContent, 'Medium job · covered by your Claude plan');
  assert.equal(costLine(0.05).textContent, 'Small job · covered by your Claude plan');
  assert.equal(costLine(2.4).textContent, 'Big job · covered by your Claude plan');
  assert.match(costLine(0.52).title, /aren't charged.*about \$0\.52/);
  assert.equal(costLine(undefined), null);
});

test('the tips change with how much of the limit is left', () => {
  const src = app.slice(app.indexOf('const resetTime'), app.indexOf('function drawPlan'))
    + app.slice(app.indexOf('function limitTips'), app.indexOf('function limitRow'));
  const limitTips = new Function(`${src}; return limitTips;`)();
  const soon = Date.now() + 3600e3;
  assert.match(limitTips({ claude: { status: 'allowed', used: 0.82, resetsAt: soon } })[0], /used most of this 5-hour window/);
  assert.match(limitTips({ claude: { status: 'allowed', used: 0.1, resetsAt: soon } })[0], /good time for a big change/);
  assert.match(limitTips({ claude: { status: 'rejected', resetsAt: soon } })[0], /reached your Claude limit/);
  const general = limitTips({ claude: null, codespace: { idleMinutes: 30 } });
  assert.ok(general.some((t) => /several small changes in one message/.test(t)));
  assert.ok(general.some((t) => /start in Plan/.test(t)));
  assert.ok(general.some((t) => /switches off after 30 minutes/.test(t)));
});

test('codespace time on counts from when the codespace started, not when the machine did', () => {
  // Fields after the name: state is field 3, start time is field 22 (index 19 here).
  const stat = `1 (bash) S ${Array(18).fill('0').join(' ')} 260000 0 0`;
  assert.equal(Math.round(sessionSeconds(stat, 4400)), 1800, 'machine up 4400 s, container started at 2600 s');
  assert.equal(sessionSeconds('garbage', 50), 50, 'falls back to the machine uptime');
});
