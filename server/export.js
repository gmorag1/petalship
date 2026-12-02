// "Export code": the app's own files in a .zip, plus a plain-English guide to putting it online
// somewhere else and a list of the settings to fill in. Real keys and tokens never go in.
import { makeZip } from './zip.js';

const GUIDE = 'HOW-TO-PUT-IT-ONLINE.md';
const SKIP = /(^|\/)(\.env(\.(?!example$)[^/]*)?|node_modules\/.*|\.next\/.*|\.vercel\/.*)$/;
const ENV_USE = /process\.env\.([A-Z][A-Z0-9_]*)|import\.meta\.env\.([A-Z][A-Z0-9_]*)/g;
const BUILT_IN = new Set(['NODE_ENV', 'PORT', 'VERCEL', 'VERCEL_URL', 'VERCEL_ENV', 'CI', 'HOSTNAME']);

const ENV_HELP = {
  NEXT_PUBLIC_SUPABASE_URL: 'Your Supabase project address. Supabase: Project Settings > Data API.',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'Your Supabase publishable key (safe for the browser). Supabase: Project Settings > API Keys.',
  NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: 'Your Stripe publishable key. Stripe: Developers > API keys.',
  STRIPE_SECRET_KEY: 'Your Stripe secret key. Keep it secret: only paste it into your host\'s settings, never into the code.',
};

export const slugName = (name) => String(name || 'my-app').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'my-app';

// Which settings the app reads: the ones its code mentions plus the ones Petalship gave it.
export function settingsUsed(files, given = []) {
  const names = new Set(given);
  for (const { file, data } of files) {
    if (!/\.(m?[jt]sx?|cjs|mjs)$/.test(file) || data.length > 2_000_000) continue;
    for (const m of String(data).matchAll(ENV_USE)) { const n = m[1] || m[2]; if (!BUILT_IN.has(n)) names.add(n); }
  }
  return [...names].sort();
}

function readJson(files, name) {
  const f = files.find((x) => x.file === name);
  try { return f ? JSON.parse(String(f.data)) : null; } catch { return null; }
}

export function guideFor({ name, repo, start, files, settings }) {
  const pkg = readJson(files, 'package.json') || {};
  const deps = { ...(pkg.dependencies || {}), ...(pkg.devDependencies || {}) };
  const isNext = Boolean(deps.next);
  const migrations = files.map((f) => f.file).filter((f) => /^supabase\/migrations\/[^/]+\.sql$/.test(f)).sort();
  const build = pkg.scripts && pkg.scripts.build ? 'npm install && npm run build' : 'npm install';
  const run = pkg.scripts && pkg.scripts.start ? 'npm start' : (start || 'npm start');
  const lines = [];
  const add = (...l) => lines.push(...l);
  add(`# How to put ${name} online somewhere else`, '',
    `This folder is the complete code of **${name}**, exported from Petalship. It is yours: you can host it anywhere, with or without Petalship.`, '',
    'You do not need to write any code. It takes about 15 minutes, and every service below has a free plan.', '',
    '## What is inside', '',
    '- **All the app\'s code**, exactly as it is now.',
    migrations.length ? `- **supabase/migrations**: ${migrations.length} file${migrations.length === 1 ? '' : 's'} that set up the database tables.` : '- No database setup files (this app does not keep data in Supabase yet).',
    settings.length ? '- **.env.example**: the names of the settings the app needs. Your real keys are **not** included, on purpose.' : '- The app needs no secret settings.',
    '- **This guide.**', '');
  add('## Step 1: Put the code on GitHub', '',
    repo ? `This app already lives on GitHub at ${repo}. If you can open that page, skip to Step 2 and use it. Otherwise:` : 'Most hosts read your code from GitHub, so start there:', '',
    '1. Unzip this file.',
    '2. Go to github.com/new, give the repository a name, and press **Create repository**.',
    '3. On the next page, click **uploading an existing file**.',
    '4. Open the unzipped folder, select everything inside it, and drag it onto the page. Then press **Commit changes**.',
    '   - On a Mac, files that start with a dot (like `.env.example`) are hidden. Press **Cmd + Shift + .** in Finder to show them first.', '');
  if (migrations.length) {
    add('## Step 2: Make the database', '',
      '1. Go to supabase.com, sign in, and press **New project**. Pick any name and a strong database password (you will not need it again).',
      '2. When the project is ready, open **SQL Editor** in the left menu.',
      '3. Open each file in the `supabase/migrations` folder **in name order**, copy all its text, paste it into the SQL Editor, and press **Run**:', '',
      ...migrations.map((m, i) => `   ${i + 1}. \`${m.split('/').pop()}\``), '',
      '4. Copy two things for Step 3: the **Project URL** (Project Settings > Data API) and the **publishable key** (Project Settings > API Keys).', '');
  } else {
    add('## Step 2: Database', '', 'Nothing to do: this app has no database setup files.', '');
  }
  add('## Step 3: Put it online (pick one)', '');
  const envNote = settings.length
    ? `add each setting below with your own value (see "The settings" at the end)`
    : 'nothing to add here';
  if (isNext) {
    add('### Vercel (easiest for this app)', '',
      '1. Go to vercel.com and sign in with GitHub.',
      '2. Press **Add New… > Project** and pick the repository from Step 1. Vercel sees that it is a Next.js app by itself.',
      `3. Open **Environment Variables** and ${envNote}.`,
      '4. Press **Deploy**. A minute later you get a web address like `your-app.vercel.app`.', '');
    add('### Netlify', '',
      '1. Go to netlify.com, sign in with GitHub, and choose **Add new site > Import an existing project**.',
      '2. Pick the repository. Netlify fills in the build settings for Next.js by itself.',
      `3. Under **Environment variables**, ${envNote}.`,
      '4. Press **Deploy**.', '');
  }
  add('### Render', '',
    '1. Go to render.com, sign in with GitHub, and choose **New > Web Service**.',
    '2. Pick the repository.',
    `3. Build command: \`${build}\``,
    `4. Start command: \`${run}\``,
    `5. Under **Environment**, ${envNote}.`,
    '6. Press **Create Web Service**. The free plan sleeps when nobody visits, so the first visit after a while is slow.', '');
  if (!isNext) add('### Other hosts', '', `Any host that runs Node.js works. Install with \`${build}\` and start with \`${run}\`.`, '');
  if (settings.length) {
    add('## The settings', '',
      'Each host has a place for these ("Environment Variables"). Paste the name on the left and your own value on the right. Never put real keys into the code or share them in chat.', '',
      ...settings.map((s) => `- \`${s}\`: ${ENV_HELP[s] || 'A setting your app reads. Use the same value you used before.'}`), '');
  }
  add('## Running it on your own computer (optional)', '',
    'If you have Node.js installed: copy `.env.example` to a new file named `.env.local`, fill in your values, then run `npm install` and `npm run dev`.', '',
    '---', '', 'Exported from Petalship, the free open-source app builder.', '');
  return lines.join('\n');
}

export function envExample(settings) {
  return ['# The settings this app needs. Fill in your own values in your host\'s settings,', '# or copy this file to .env.local to run the app on your computer.', '# Never put real keys in this file if you share the code.', '',
    ...settings.map((s) => `${s}=`), ''].join('\n');
}

// files: the app's tracked files [{file, data}]. Returns { filename, zip }.
export function exportZip({ name, repo, start, files, given = [] }) {
  const keep = files.filter((f) => !SKIP.test(f.file) && f.file !== GUIDE);
  const settings = settingsUsed(keep, given);
  const out = [...keep];
  out.push({ file: GUIDE, data: guideFor({ name, repo, start, files: keep, settings }) });
  if (settings.length && !keep.some((f) => f.file === '.env.example')) out.push({ file: '.env.example', data: envExample(settings) });
  const slug = slugName(name);
  return { filename: `${slug}.zip`, zip: makeZip(out.map((f) => ({ file: `${slug}/${f.file}`, data: f.data }))) };
}
