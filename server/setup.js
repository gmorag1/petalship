// First-time setup from inside the builder's page, with no Terminal: signing in to Claude
// (for Claude Code) and to GitHub (to copy and publish your apps). Each sign-in runs the
// official tool's own sign-in (claude, gh), shows you its link, and finishes in your browser.
import { execFile, execFileSync, spawn } from 'node:child_process';

const run = (cmd, args, env) => new Promise((resolve) => {
  execFile(cmd, args, { env, timeout: 20000 }, (err, stdout, stderr) => resolve({ ok: !err, out: String(stdout || ''), err: String(stderr || '') }));
});

// GitHub's own GITHUB_TOKEN in a codespace only reaches the builder's repo, so the
// GitHub tool is always asked about the sign-in you made here instead.
const ghEnv = () => {
  const env = { ...process.env, GH_PROMPT_DISABLED: '1', BROWSER: 'false' };
  delete env.GITHUB_TOKEN;
  delete env.GH_TOKEN;
  return env;
};
const claudeEnv = () => {
  const env = { ...process.env, BROWSER: 'false' };
  delete env.ANTHROPIC_API_KEY; // the builder always uses your Claude plan, never an API key
  return env;
};

export const firstUrl = (text, host) => {
  const m = String(text).match(new RegExp(`https://${host.replace(/\./g, '\\.')}/\\S+`));
  return m ? m[0].replace(/[).,]+$/, '') : null;
};
// Terminal output without colours and link markers, to find the sign-in link in it.
export const plainText = (text) => String(text)
  .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
  .replace(/\x1b\[[0-9;?]*[ -\/]*[@-~]/g, '')
  .replace(/\r/g, '');
const hasScript = () => { try { return execFileSync('script', ['--version'], { stdio: 'ignore', timeout: 3000 }) !== undefined; } catch { return false; } };
export const deviceCode = (text) => (String(text).match(/\b([A-Z0-9]{4}-[A-Z0-9]{4})\b/) || [])[1] || null;

export function createSetup({ config, commands = {} }) {
  const claudeCmd = commands.claude || 'claude';
  const ghCmd = commands.gh || 'gh';
  let claudeLogin = null; // the sign-in waiting for the code from claude.ai
  let githubLogin = null; // the sign-in waiting for you to enter the code on GitHub

  async function claudeStatus() {
    const r = await run(claudeCmd, ['auth', 'status', '--json'], claudeEnv());
    try {
      const data = JSON.parse(r.out);
      return { signedIn: Boolean(data.loggedIn), email: data.email || '' };
    } catch {
      return { signedIn: false, installed: !/ENOENT/.test(r.err), email: '' };
    }
  }

  async function githubStatus() {
    const r = await run(ghCmd, ['api', 'user', '--jq', '.login'], ghEnv());
    return { signedIn: r.ok && Boolean(r.out.trim()), login: r.ok ? r.out.trim() : '' };
  }

  async function status() {
    const [claude, github] = await Promise.all([claudeStatus(), githubStatus()]);
    return {
      claude: { ...claude, waitingForCode: Boolean(claudeLogin) },
      github: { ...github, waiting: githubLogin ? { code: githubLogin.code, url: githubLogin.url } : null, error: githubError },
      codespace: Boolean(config.codespace),
    };
  }

  // Claude's sign-in is Claude Code's own: "claude auth login" runs in a small terminal, and the
  // page shows exactly what it prints (its link and its "Paste code here" prompt). What you type
  // in that panel goes straight to Claude Code as keystrokes; the builder doesn't read, check or
  // keep it. Claude Code itself finishes the sign-in, the same as in a terminal.
  const shq = (v) => `'${String(v).replace(/'/g, `'\\''`)}'`;
  const usePty = commands.pty !== undefined ? commands.pty : hasScript();
  const SCREEN_MAX = 64000;
  let lastLogin = null; // the finished sign-in, so the page can still show how it ended

  function startClaude() {
    if (claudeLogin) claudeLogin.child.kill();
    const cmd = `${shq(claudeCmd)} auth login --claudeai`;
    const child = usePty
      ? spawn('script', ['-qfec', `stty cols 100 rows 12 2>/dev/null; exec ${cmd}`, '/dev/null'], { env: { ...claudeEnv(), TERM: 'xterm-256color' }, stdio: ['pipe', 'pipe', 'pipe'] })
      : spawn(claudeCmd, ['auth', 'login', '--claudeai'], { env: claudeEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    const login = { child, screen: '', base: 0, running: true, done: null };
    claudeLogin = login;
    lastLogin = null;
    login.done = new Promise((resolve) => child.on('close', (code) => {
      login.running = false;
      if (claudeLogin === login) { claudeLogin = null; lastLogin = login; }
      resolve(code);
    }));
    child.on('error', () => {});
    child.stdin.on('error', () => {});
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Claude Code did not show a sign-in link. Is it installed?')), 20000);
      let sent = false;
      const take = (d) => {
        login.screen += d.toString();
        if (login.screen.length > SCREEN_MAX) { const cut = login.screen.length - SCREEN_MAX; login.screen = login.screen.slice(cut); login.base += cut; }
        const url = !sent && (firstUrl(plainText(login.screen), 'claude.ai') || firstUrl(plainText(login.screen), 'claude.com'));
        if (url) { sent = true; clearTimeout(timer); resolve({ url }); }
      };
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      login.done.then(() => { clearTimeout(timer); if (!sent) reject(new Error('Claude Code stopped before showing a sign-in link.')); });
    });
  }

  // What Claude Code's sign-in has printed since "since" (a count of characters), and whether it
  // is still waiting.
  function claudeScreen(since) {
    const login = claudeLogin || lastLogin;
    if (!login) return { text: '', next: 0, running: false };
    const from = Math.max(0, (Number(since) || 0) - login.base);
    return { text: login.screen.slice(from), next: login.base + login.screen.length, running: login.running };
  }

  // Keystrokes from the panel, passed on to Claude Code unchanged.
  function claudeKeys(data) {
    if (typeof data !== 'string' || !data || data.length > 4096) throw new Error('Nothing to send.');
    if (!claudeLogin) throw new Error('Press "Sign in to Claude" first.');
    claudeLogin.child.stdin.write(data);
    return { ok: true };
  }

  // Starts GitHub's sign-in for devices: it gives a short code to type at github.com/login/device.
  // The gh tool waits in the background until you have, then the builder can use your repos.
  let githubError = '';
  function startGithub() {
    if (githubLogin) return Promise.resolve({ code: githubLogin.code, url: githubLogin.url });
    githubError = '';
    const child = spawn(ghCmd, ['auth', 'login', '--web', '--hostname', 'github.com', '--git-protocol', 'https', '--skip-ssh-key', '--scopes', 'repo'],
      { env: ghEnv(), stdio: ['pipe', 'pipe', 'pipe'] });
    const login = { child, output: '', code: null, url: null };
    githubLogin = login;
    child.on('error', () => {});
    const done = new Promise((resolve) => child.on('close', (code) => {
      if (githubLogin === login) githubLogin = null;
      if (code !== 0 && !/Logged in/i.test(login.output)) githubError = 'GitHub sign-in did not finish. Press "Sign in to GitHub" to try again.';
      if (config.forgetGithubToken) config.forgetGithubToken();
      resolve(code);
    }));
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('GitHub did not give a sign-in code. Try again in a moment.')), 20000);
      const take = (d) => {
        login.output += d.toString();
        // gh waits for Enter before it carries on; the page opens the link instead.
        if (!login.code && deviceCode(login.output)) {
          login.code = deviceCode(login.output);
          login.url = firstUrl(login.output, 'github.com') || 'https://github.com/login/device';
          try { child.stdin.write('\n'); } catch { /* fine */ }
          clearTimeout(timer);
          resolve({ code: login.code, url: login.url });
        }
      };
      child.stdout.on('data', take);
      child.stderr.on('data', take);
      done.then(() => { clearTimeout(timer); reject(new Error(githubError || 'GitHub sign-in stopped early.')); });
    });
  }

  return { status, startClaude, claudeScreen, claudeKeys, startGithub, close() { if (claudeLogin) claudeLogin.child.kill(); if (githubLogin) githubLogin.child.kill(); } };
}
