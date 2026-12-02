// Security checks: the builder's keys stay away from your app, and password guessing is slowed.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { agentEnv } from '../server/agent.js';
import { createAuth } from '../server/auth.js';
import { hiddenSecrets } from '../server/secrets.js';

test('the app and its packages never see the builder\'s keys', () => {
  const hidden = hiddenSecrets({ GITHUB_TOKEN: 'x', STRIPE_SECRET_KEY: 'y', MY_API_KEY: 'z', PATH: '/bin', NODE_OPTIONS: '' });
  for (const name of ['GITHUB_TOKEN', 'GH_TOKEN', 'BUILDER_PASSWORD', 'SESSION_SECRET', 'DAYTONA_API_KEY', 'STRIPE_SECRET_KEY', 'MY_API_KEY']) {
    assert.equal(hidden[name], '', `${name} is blanked`);
  }
  assert.equal('PATH' in hidden, false, 'ordinary settings stay');
});

test('Claude Code\'s commands don\'t see GitHub keys, and never an API key', () => {
  const saved = process.env.GITHUB_TOKEN;
  process.env.GITHUB_TOKEN = 'secret-gh';
  try {
    const env = agentEnv({ provider: 'local', root: '/tmp', port: 4000, agentToken: 't' });
    assert.equal(env.GITHUB_TOKEN, '');
    assert.equal(env.ANTHROPIC_API_KEY, '');
    assert.equal(env.BUILDER_TOKEN, 't', 'its own record-video key still works');
  } finally { if (saved === undefined) delete process.env.GITHUB_TOKEN; else process.env.GITHUB_TOKEN = saved; }
});

test('after 10 wrong passwords, even the right one waits', () => {
  const auth = createAuth({ password: 'right-one', sessionSecret: '' });
  assert.equal(auth.checkPassword('right-one'), true);
  for (let i = 0; i < 10; i++) auth.checkPassword('guess');
  assert.equal(auth.tooManyTries(), true);
  assert.equal(auth.checkPassword('right-one'), false);
});

test('sign-in cookies are not signed with the password', () => {
  const auth = createAuth({ password: 'pw', sessionSecret: '' });
  const cookie = auth.makeCookie().split(';')[0];
  assert.equal(auth.isSignedIn({ headers: { cookie } }), true);
  const other = createAuth({ password: 'pw', sessionSecret: '' });
  assert.equal(other.isSignedIn({ headers: { cookie } }), false, 'a different random key per start');
});

test('the safety check stops keys, .env files and open database tables before they reach GitHub', async () => {
  const { scanPatch, describeProblems } = await import('../server/scan.js');
  const patch = (file, lines) => `diff --git a/${file} b/${file}\n--- a/${file}\n+++ b/${file}\n@@ -0,0 +1 @@\n${lines.map((l) => `+${l}`).join('\n')}\n`;
  const jwt = (payload) => `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.c2lnbmF0dXJlc2lnbmF0dXJl`;
  const gh = ['ghp', 'A'.repeat(36)].join('_');
  assert.equal(scanPatch(patch('app/page.jsx', ['export default () => <p>Hello</p>'])).length, 0, 'ordinary code passes');
  assert.match(scanPatch(patch('lib/x.js', [`const t = "${gh}"`]))[0].what, /GitHub key/);
  assert.match(scanPatch(patch('lib/s.js', [`const k = '${jwt({ role: 'service_role' })}'`]))[0].what, /admin key/);
  assert.equal(scanPatch(patch('lib/s.js', [`const k = '${jwt({ role: 'anon' })}'`])).length, 0, 'the public key is fine');
  assert.match(scanPatch(patch('.env.local', ['X=1']))[0].what, /\.env file/);
  assert.equal(scanPatch(patch('.env.example', ['X='])).length, 0);
  const noRls = scanPatch(patch('supabase/migrations/1_tasks.sql', ['create table public.tasks (id bigint primary key);']));
  assert.match(noRls[0].what, /"tasks" table has no row level security/);
  assert.equal(scanPatch(patch('supabase/migrations/1_tasks.sql', ['create table tasks (id int);', 'alter table tasks enable row level security;'])).length, 0);
  assert.equal(scanPatch(patch('db/schema.sql', ['create table tasks (id int);'])).length, 0, 'non-Supabase databases are left alone');
  const open = scanPatch(patch('supabase/migrations/2.sql', ['create policy "all" on tasks for delete using (true);']));
  assert.match(open[0].what, /lets anyone delete/);
  assert.match(describeProblems(noRls), /^Nothing was sent\./);
});

test('Claude Code is fenced off from sign-in files, the builder\'s code and git\'s settings', async () => {
  const { buildAgentCommand } = await import('../server/agent.js');
  const os = await import('node:os');
  const cmd = buildAgentCommand({ config: { provider: 'local', root: '/opt/builder' }, promptFile: '/p', systemFile: '/s', cwd: '/w/project' });
  assert.match(cmd, new RegExp(`'Read\\(/${os.homedir()}/\\.ssh/\\*\\*\\)'`));
  assert.match(cmd, /'Edit\(\/\/opt\/builder\/server\/\*\*\)'/);
  assert.match(cmd, /'Edit\(\/\/w\/project\/\.git\/\*\*\)'/);
  assert.doesNotMatch(cmd, /Write\(/, 'Claude Code only takes Edit(...) rules for files');
});

test('git logs in through its environment, never the command line, and never runs the app\'s hooks', async () => {
  const { gitAuthEnv, SAFE_GIT } = await import('../server/github.js');
  const env = gitAuthEnv('tok', 'https://github.com/a/b');
  assert.equal(env.GIT_CONFIG_KEY_0, 'http.extraHeader');
  assert.equal(Buffer.from(env.GIT_CONFIG_VALUE_0.split(' ').pop(), 'base64').toString(), 'x-access-token:tok');
  assert.deepEqual(gitAuthEnv('tok', '/local/folder'), {}, 'never sent anywhere but GitHub');
  assert.match(SAFE_GIT, /core\.hooksPath=\/dev\/null/);
  assert.match(SAFE_GIT, /core\.fsmonitor=false/);
});
