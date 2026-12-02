#!/usr/bin/env node
// Stand-in for Claude Code, used only by the tests. It prints progress in the same
// format as "claude -p --output-format stream-json" and makes a small, real edit.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const args = process.argv.slice(2);
const prompt = args[args.indexOf('-p') + 1] || '';
const resume = args.includes('--resume') ? args[args.indexOf('--resume') + 1] : null;
const sessionId = resume || 'fake-session-1';
const out = (o) => process.stdout.write(`${JSON.stringify(o)}\n`);

// Like the real one, total_cost_usd is a running total for the conversation that carries on
// when it is resumed. Each pretend run "costs" 3 cents (read-only) or 7 cents (a change).
const costFile = `${process.cwd()}/.git/fake-claude-cost-${sessionId}`;
const totalCost = (add) => {
  const before = resume && fs.existsSync(costFile) ? Number(fs.readFileSync(costFile, 'utf8')) : 0;
  const total = Math.round((before + add) * 100) / 100;
  try { fs.writeFileSync(costFile, String(total)); } catch { /* not a git folder */ }
  return total;
};

out({ type: 'system', subtype: 'init', session_id: sessionId });
const file = `${process.cwd()}/web/styles.css`;
const permission = args[args.indexOf('--permission-mode') + 1];
const system = args.includes('--append-system-prompt') ? args[args.indexOf('--append-system-prompt') + 1] : '';

// Chat and plan mode: only reads, then answers. Refuses to edit, like the real one.
if (permission === 'dontAsk') {
  if (args.includes('Edit') && !args.includes('--disallowedTools')) throw new Error('read-only mode must block editing');
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: file } }] } });
  const result = /plan mode/.test(system)
    ? `Goal: ${prompt}\n1. Find the Book button style.\n2. Change its color to green.\n\n**Questions for you:**\n- **Colour:** Which green? [Mint | Forest]`
    : `The Book button is styled in web/styles.css (you asked: ${prompt}).`;
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result, total_cost_usd: totalCost(0.03) });
  process.exit(0);
}

// A change nobody can see on the page (a note in the code), and a Build request that changes nothing.
if (/hidden change/.test(prompt)) {
  fs.appendFileSync(`${process.cwd()}/web/notes-for-later.txt`, `${prompt}\n`);
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'Added a note for later.', total_cost_usd: totalCost(0.01) });
  process.exit(0);
}
if (/before and after|just answer/.test(prompt)) {
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'Here is how it compares.', total_cost_usd: totalCost(0.01) });
  process.exit(0);
}

// Self-fixing: a change that breaks the app, and the builder asking for a fix.
const cwd = process.cwd();
if (/broke the preview/.test(prompt)) {
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: `${cwd}/server.js` } }] } });
  fs.rmSync(`${cwd}/web/BROKEN`, { force: true });
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'A typo stopped the app from starting, and I fixed it.', total_cost_usd: totalCost(0.02) });
  process.exit(0);
}
if (/break the app|break it for good/.test(prompt)) {
  const srv = `${cwd}/server.js`;
  const guard = "if (['web/BROKEN', 'web/STUCK'].some((f) => require('node:fs').existsSync(f))) { console.error('SyntaxError: Unexpected token in web/page.js'); process.exit(1); }\n";
  const code = fs.readFileSync(srv, 'utf8');
  if (!code.startsWith(guard)) fs.writeFileSync(srv, guard + code);
  fs.writeFileSync(`${cwd}/web/${/for good/.test(prompt) ? 'STUCK' : 'BROKEN'}`, 'oops');
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'Added the new section.', total_cost_usd: totalCost(0.07) });
  process.exit(0);
}

out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'text', text: 'I will look at the button styles first. Then I will change the colour.' }] } });
out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: file } }] } });
out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: file } }] } });
if (/slow change/.test(prompt) && !/cut off partway/.test(prompt)) {
  // Starts editing, then takes a long time, so the tests can press Stop partway.
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Edit', input: { file_path: file } }] } });
  fs.appendFileSync(file, '\n.half-done { color: red; }\n');
  setTimeout(() => {
    out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'Finished the slow change.' });
  }, 20000);
} else {
if (/check the look/.test(prompt)) {
  // Like the real one: asks the builder for pictures of the page on a computer and a phone, then reads them.
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'look-at-page /' } }] } });
  const listed = execFileSync('look-at-page', ['/'], { stdio: 'pipe' }).toString();
  const pics = listed.split('\n').filter((l) => l.startsWith('- ')).map((l) => l.slice(2));
  for (const pic of pics) out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: pic } }] } });
  fs.writeFileSync(`${process.cwd()}/.git/fake-claude-looked`, pics.join('\n'));
}
if (/make a video/.test(prompt)) {
  // Like the real one would: runs the builder's record-video command.
  out({ type: 'assistant', session_id: sessionId, message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'record-video /index.html 2' } }] } });
  try {
    execFileSync('record-video', ['/index.html', '2'], { stdio: 'pipe' });
  } catch (err) {
    out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: `The video failed: ${String(err.stderr || err.message)}`, total_cost_usd: totalCost(0.07) });
    process.exit(0);
  }
}
const usage = prompt.match(/use (\d+)% of the plan/);
if (usage) {
  // A reading with how much of the 5-hour window is used, like newer Claude Code versions print.
  const resetsAt = (Math.floor(Date.now() / 3600000) + 4) * 3600;
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed', resetsAt, rateLimitType: 'five_hour', utilization: Number(usage[1]) / 100 } });
}
if (/plan meter/.test(prompt)) {
  // What Claude Code 2.1 prints about the plan's limit (see server/plan.js).
  out({ type: 'rate_limit_event', rate_limit_info: { status: 'allowed_warning', resetsAt: Math.floor(Date.now() / 1000) + 3600, rateLimitType: 'five_hour', overageStatus: 'allowed', isUsingOverage: false } });
}
if (/Build this in parts/.test(prompt)) {
  fs.appendFileSync(file, '\n/* first version */\n');
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: 'Built the first version: the home screen where you log a feed.\nNext parts: History page | Settings page\nIdeas: Add a night mode | Add a reminder | Show today\'s total', total_cost_usd: totalCost(0.07) });
  process.exit(0);
}
if (/^Next part of the plan: /.test(prompt)) {
  fs.appendFileSync(file, `\n/* ${prompt.split('\n')[0].replace(/\*\//g, '')} */\n`);
  out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: `Added it (${prompt.split('\n')[0]}).`, total_cost_usd: totalCost(0.07) });
  process.exit(0);
}
if (/new page/.test(prompt)) fs.writeFileSync(`${process.cwd()}/web/about.html`, '<h1>About</h1>');
fs.appendFileSync(file, `\n/* builder test: ${prompt.replace(/\*\//g, '')} */\n.book-button { background: green; }\n`);
out({ type: 'result', subtype: 'success', is_error: false, session_id: sessionId, result: `Made the Book button green (request: ${prompt}).`, total_cost_usd: totalCost(0.07) });
}
