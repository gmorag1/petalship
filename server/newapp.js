// Starting a brand-new app: from your own idea or from a starter (booking site, store, tracker).
// The builder makes a private repo on your GitHub, puts the starter code in it, and then
// Claude plans the app with you before building it. Nothing goes live until you press Go live.
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickPlaybook, writeDesign } from './design.js';
import { gitAuthEnv, SAFE_GIT } from './github.js';

// Three quick questions, asked before the plan. Each starter suggests answers you can change.
export const QUESTIONS = [
  { id: 'who', text: 'Who will use it?', example: 'For example: my yoga students, about 50 people' },
  { id: 'what', text: 'What are the three main things they will do?', example: 'For example: see the class times, book a spot, cancel a booking' },
  { id: 'look', text: 'Should people sign in, and how should it look?', example: 'For example: no sign-in for visitors, calm and simple, green and white' },
];

export const STARTERS = [
  {
    id: 'idea', name: 'Your own idea', blurb: 'Describe it in a sentence and answer three quick questions.',
  },
  {
    id: 'booking', name: 'Booking site', blurb: 'People pick a time and book it. You see every booking.',
    idea: 'A booking site where people choose a free time slot and book it, and I see all the bookings.',
    answers: {
      who: 'My customers, who book online, and me as the owner.',
      what: 'See the free times this week, book a time with their name and email, and get a clear confirmation.',
      look: 'Customers do not sign in. Only I sign in to see the bookings. Warm and calm, like a boutique hotel site: big headline, a photo, and a pill-shaped bar to pick a day and time.',
    },
  },
  {
    id: 'store', name: 'Small store', blurb: 'A few products, a cart and a checkout page.',
    idea: 'A small online store with a handful of products, a cart and a checkout page.',
    answers: {
      who: 'Shoppers who find me online.',
      what: 'Browse the products, add them to a cart, and check out.',
      look: 'Shoppers do not need to sign in. Bold and editorial, like a fashion site: a big headline, large product photos in a grid, one bright accent colour. Checkout is a demo until payments are added.',
    },
  },
  {
    id: 'tracker', name: 'Tracker', blurb: 'Keep a list of things and see your progress.',
    idea: 'A tracker where I add items, mark their progress and see a simple summary.',
    answers: {
      who: 'Just me at first, maybe a few friends later.',
      what: 'Add an item, change its status, and see a summary of how things are going.',
      look: 'Each person signs in and sees only their own items. A calm dashboard: a slim side menu, rounded cards, and one dark card for the most important number.',
    },
  },
];

// What the builder asks Claude for first: a one-page plan, in plan mode, so nothing is built
// until you press Build.
export function planRequest({ idea, answers = {} }) {
  const lines = [`I want to build this app: ${String(idea).trim()}`];
  for (const q of QUESTIONS) {
    const a = String(answers[q.id] || '').trim();
    if (a) lines.push(`${q.text} ${a}`);
  }
  lines.push('This is a brand-new app made from a starter, so plan the first version from scratch.',
    'Make a one-page plan I can read in a minute: the pages, what each one does, and anything you need me to decide.');
  return lines.join('\n');
}

// A repo name GitHub accepts, made from the app's name.
export function repoName(name) {
  const slug = String(name || '').toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
  if (!slug) throw new Error('Give your app a name with at least one letter or number.');
  return slug;
}

const run = (cmd, args, opts) => new Promise((resolve) => {
  execFile(cmd, args, { timeout: 120000, ...opts }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || '') }));
});

// Makes a private repo on your GitHub with the token from the builder's GitHub sign-in.
export function githubRepoMaker(config, fetchImpl = fetch) {
  return async ({ name, description }) => {
    const token = config.githubToken;
    if (!token) throw new Error('Sign in to GitHub first: press Sign-ins at the top.');
    const res = await fetchImpl('https://api.github.com/user/repos', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'petalship', 'Content-Type': 'application/json',
      },
      body: JSON.stringify({ name, description: String(description || '').slice(0, 300), private: true, auto_init: false }),
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 422) throw new Error(`You already have a repo called ${name} on GitHub. Pick another name.`);
    if (res.status === 401) throw new Error('Your GitHub sign-in has expired. Press Sign-ins and sign in to GitHub again.');
    if (!res.ok) throw new Error(`GitHub could not make the repo (${res.status}${data.message ? `: ${data.message}` : ''}).`);
    return { repo: data.html_url };
  };
}

// Copies the starter into a folder, with your app's name and idea filled in.
export function fillTemplate(templateDir, dest, { name, slug, idea }) {
  fs.cpSync(templateDir, dest, { recursive: true });
  for (const keep of [path.join(dest, 'public', '.gitkeep'), path.join(dest, 'supabase', 'migrations', '.gitkeep')]) {
    if (fs.existsSync(path.dirname(keep)) && fs.readdirSync(path.dirname(keep)).length > 1) fs.rmSync(keep, { force: true });
  }
  const swap = (text) => text
    .replaceAll('__APP_NAME_JSON__', JSON.stringify(name))
    .replaceAll('__APP_IDEA_JSON__', JSON.stringify(idea))
    .replaceAll('__APP_NAME__', name.replace(/[\r\n]/g, ' '))
    .replaceAll('__APP_IDEA__', idea.replace(/[\r\n]/g, ' '));
  const walk = (dir) => {
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, ent.name);
      if (ent.isDirectory()) walk(file);
      else if (/\.(jsx?|mjs|md|json|css)$/.test(ent.name)) fs.writeFileSync(file, swap(fs.readFileSync(file, 'utf8')));
    }
  };
  walk(dest);
  const pkgFile = path.join(dest, 'package.json');
  const pkg = JSON.parse(fs.readFileSync(pkgFile, 'utf8'));
  pkg.name = slug;
  fs.writeFileSync(pkgFile, `${JSON.stringify(pkg, null, 2)}\n`);
}

export function createNewApp({ config, makeRepo = githubRepoMaker(config), identity = async () => null, templateDir = path.join(config.root, 'templates', 'next-supabase') }) {
  async function create(body = {}) {
    const starter = STARTERS.find((s) => s.id === (body.starter || 'idea'));
    if (!starter) throw new Error('Pick one of the starters.');
    const name = String(body.name || '').replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!name) throw new Error('Give your app a name.');
    const idea = String(body.idea || starter.idea || '').replace(/\s+/g, ' ').trim().slice(0, 500);
    if (!idea) throw new Error('Describe your idea in a sentence.');
    const answers = {};
    for (const q of QUESTIONS) answers[q.id] = String((body.answers || {})[q.id] ?? (starter.answers || {})[q.id] ?? '').trim().slice(0, 500);
    const slug = repoName(name);

    const { repo } = await makeRepo({ name: slug, description: idea });
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'new-app-'));
    try {
      fillTemplate(templateDir, dir, { name, slug, idea });
      // The design playbook for this kind of app (a store, a booking site...), as DESIGN.md.
      if (config.root) writeDesign(config.root, dir, pickPlaybook([name, idea, ...Object.values(answers)].join(' ')));
      const who = (await identity()) || { name: 'Petalship', email: 'petalship@users.noreply.github.com' };
      const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', ...gitAuthEnv(config.githubToken, repo) };
      const git = async (args) => {
        const r = await run('git', [...SAFE_GIT.split(' '), '-c', `user.name=${who.name}`, '-c', `user.email=${who.email}`, ...args], { cwd: dir, env });
        if (!r.ok) throw new Error(`Could not put the starter on GitHub.\n${r.err.trim().split('\n').slice(-2).join('\n')}`);
        return r;
      };
      await git(['init', '-q', '-b', 'main']);
      await git(['add', '-A']);
      await git(['commit', '-q', '-m', `Start ${name} from the ${starter.name.toLowerCase()} starter`]);
      await git(['push', '-q', repo, 'main']);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
    return { repo, name, firstRequest: planRequest({ idea, answers }) };
  }
  return { create, starters: () => ({ starters: STARTERS, questions: QUESTIONS }) };
}
