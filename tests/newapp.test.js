// Starting a brand-new app: the starters, the three questions, the plan request, and putting the
// starter on GitHub. A local folder stands in for GitHub, so nothing leaves this computer.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { loadConfig } from '../server/config.js';
import { createNewApp, fillTemplate, githubRepoMaker, planRequest, QUESTIONS, repoName, STARTERS } from '../server/newapp.js';
import { createBuilderServer } from '../server/server.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'builder-new-'));
after(() => fs.rmSync(tmp, { recursive: true, force: true }));
const config = loadConfig({ BUILDER_DATA_DIR: path.join(tmp, 'data'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: '' });
const template = path.join(config.root, 'templates', 'next-supabase');

// A stand-in for GitHub: each "repo" is an empty bare git folder on this computer.
const localRepos = (dir) => async ({ name }) => {
  const repo = path.join(dir, `${name}.git`);
  if (fs.existsSync(repo)) throw new Error(`You already have a repo called ${name} on GitHub. Pick another name.`);
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', repo]);
  return { repo };
};

test('names become repo names GitHub accepts', () => {
  assert.equal(repoName('Maya\'s Yoga Classes!'), 'maya-s-yoga-classes');
  assert.equal(repoName('Café  Booking'), 'cafe-booking');
  assert.throws(() => repoName('!!!'), /at least one letter/);
});

test('every starter answers all three questions, and the plan request carries them', () => {
  assert.equal(QUESTIONS.length, 3);
  for (const s of STARTERS.filter((x) => x.id !== 'idea')) {
    assert.ok(s.idea, s.id);
    for (const q of QUESTIONS) assert.ok(s.answers[q.id], `${s.id} ${q.id}`);
  }
  const text = planRequest({ idea: 'A plant watering log', answers: { who: 'Me', what: 'Log, remind, review', look: '' } });
  assert.match(text, /A plant watering log/);
  assert.match(text, /Who will use it\? Me/);
  assert.doesNotMatch(text, /how should it look/);
  assert.match(text, /one-page plan/);
});

test('the starter gets the app\'s name and idea, with nothing left to fill in', () => {
  const dest = path.join(tmp, 'filled');
  fillTemplate(template, dest, { name: 'Maya "Yoga"', slug: 'maya-yoga', idea: 'Book a class </script>' });
  const page = fs.readFileSync(path.join(dest, 'app', 'page.jsx'), 'utf8');
  assert.match(page, /const NAME = "Maya \\"Yoga\\"";/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(dest, 'package.json'), 'utf8')).name, 'maya-yoga');
  const left = fs.readdirSync(dest, { recursive: true }).filter((f) => fs.statSync(path.join(dest, f)).isFile()
    && fs.readFileSync(path.join(dest, f), 'utf8').includes('__APP_'));
  assert.deepEqual(left, []);
});

test('making a new app puts the starter in a fresh repo and asks for a plan first', async () => {
  const repos = path.join(tmp, 'repos');
  fs.mkdirSync(repos);
  const maker = createNewApp({ config, makeRepo: localRepos(repos), templateDir: template });
  const made = await maker.create({ starter: 'booking', name: 'Maya Yoga' });
  assert.equal(made.name, 'Maya Yoga');
  assert.match(made.firstRequest, /booking site/i);
  assert.match(made.firstRequest, /Who will use it\? My customers/);
  const copy = path.join(tmp, 'copy');
  execFileSync('git', ['clone', '-q', made.repo, copy]);
  assert.ok(fs.existsSync(path.join(copy, 'CLAUDE.md')));
  assert.ok(fs.existsSync(path.join(copy, '.gitignore')));
  assert.match(fs.readFileSync(path.join(copy, 'README.md'), 'utf8'), /^# Maya Yoga/);
  assert.match(execFileSync('git', ['log', '--format=%s'], { cwd: copy, encoding: 'utf8' }), /booking site starter/);

  await assert.rejects(maker.create({ starter: 'booking', name: 'Maya Yoga' }), /already have a repo/);
  await assert.rejects(maker.create({ starter: 'idea', name: 'Empty' }), /Describe your idea/);
  await assert.rejects(maker.create({ starter: 'nope', name: 'X' }), /Pick one/);
});

test('GitHub repos are made private, and a missing sign-in is explained', async () => {
  let sent = null;
  const fakeFetch = async (url, opts) => { sent = { url, body: JSON.parse(opts.body), auth: opts.headers.Authorization }; return { ok: true, status: 201, json: async () => ({ html_url: 'https://github.com/octo/maya-yoga' }) }; };
  const signedIn = Object.create(config, { githubToken: { value: 'tok' } });
  assert.deepEqual(await githubRepoMaker(signedIn, fakeFetch)({ name: 'maya-yoga', description: 'Yoga' }), { repo: 'https://github.com/octo/maya-yoga' });
  assert.equal(sent.url, 'https://api.github.com/user/repos');
  assert.equal(sent.body.private, true);
  assert.equal(sent.auth, 'Bearer tok');
  const taken = async () => ({ ok: false, status: 422, json: async () => ({ message: 'name already exists' }) });
  await assert.rejects(githubRepoMaker(signedIn, taken)({ name: 'maya-yoga' }), /already have a repo called maya-yoga/);
  const signedOut = Object.create(config, { githubToken: { value: '' } });
  await assert.rejects(githubRepoMaker(signedOut, fakeFetch)({ name: 'x' }), /Sign in to GitHub first/);
});

test('the page can list starters and start a new app, which becomes a project', async () => {
  const repos = path.join(tmp, 'repos2');
  fs.mkdirSync(repos);
  const c = loadConfig({ BUILDER_DATA_DIR: path.join(tmp, 'data2'), SANDBOX_PROVIDER: 'local', PROJECT_REPO: '' });
  c.newAppFactory = (cfg) => createNewApp({ config: cfg, makeRepo: localRepos(repos), templateDir: template });
  const built = createBuilderServer(c);
  await new Promise((r) => built.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${built.server.address().port}`;
  try {
    const list = await (await fetch(`${base}/api/projects/starters`)).json();
    assert.deepEqual(list.starters.map((s) => s.id), ['idea', 'booking', 'store', 'tracker']);
    const res = await fetch(`${base}/api/projects/new`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' },
      body: JSON.stringify({ starter: 'idea', name: 'Plant Log', idea: 'Remember when I water my plants', answers: { who: 'Me' } }),
    });
    const out = await res.json();
    assert.equal(res.status, 200, out.error);
    assert.equal(out.project.name, 'Plant Log');
    assert.equal(out.project.baseBranch, 'main');
    assert.match(out.firstRequest, /water my plants/);
    assert.ok(out.projects.some((p) => p.name === 'Plant Log' && p.repo.endsWith('plant-log.git')));
  } finally {
    built.server.closeAllConnections();
    built.server.close();
  }
});
