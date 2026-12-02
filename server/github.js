// Talks to GitHub: who is publishing, and opening the pull request.
import { q } from './sandbox/shell.js';

export function parseGithubRepo(url) {
  const m = String(url).match(/github\.com[/:]([^/]+)\/([^/.]+?)(?:\.git)?\/?$/);
  return m ? { owner: m[1], repo: m[2] } : null;
}

// Logs git in with the token for one command only. It goes in through the command's
// environment, never its command line (which other programs on the computer can list) and
// never to disk.
export function gitAuthEnv(token, repo) {
  if (!token || !parseGithubRepo(repo)) return {};
  const basic = Buffer.from(`x-access-token:${token}`).toString('base64');
  return { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.extraHeader', GIT_CONFIG_VALUE_0: `Authorization: Basic ${basic}` };
}

// git settings for every command the builder runs in an app's folder: the app's own git hooks
// and file-watcher programs never run, so code in the app can't run itself through git.
export const SAFE_GIT = '-c core.hooksPath=/dev/null -c core.fsmonitor=false';

async function api(config, method, path, body) {
  const res = await fetch(`https://api.github.com${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.githubToken}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'petalship',
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`GitHub said ${res.status}: ${data.message || 'unknown error'}`);
  return data;
}

export const compareUrl = (gh, base, branch) =>
  `https://github.com/${gh.owner}/${gh.repo}/compare/${encodeURIComponent(base)}...${encodeURIComponent(branch)}?expand=1`;

// Opens (or finds) the pull request for this branch.
// With a token: through GitHub's API. On a laptop without one: with the "gh" tool if it is signed in.
// Otherwise: hands back GitHub's "create pull request" page for one click.
export async function openPullRequest({ config, sandbox, cwd, branch, title, body }) {
  const gh = parseGithubRepo(config.project.repo);
  if (!gh) return { url: null, created: false, note: 'This repo is not on GitHub, so there is no pull request to open.' };
  const base = config.project.baseBranch;

  if (config.githubToken) {
    const open = await api(config, 'GET', `/repos/${gh.owner}/${gh.repo}/pulls?state=open&head=${gh.owner}:${encodeURIComponent(branch)}`);
    if (open.length) return { url: open[0].html_url, created: false };
    const pr = await api(config, 'POST', `/repos/${gh.owner}/${gh.repo}/pulls`, { title, head: branch, base, body });
    return { url: pr.html_url, created: true };
  }

  const ghCheck = await sandbox.exec('gh auth status', { cwd });
  if (ghCheck.exitCode === 0) {
    const existing = await sandbox.exec(`gh pr view ${q(branch)} --json url --jq .url`, { cwd });
    if (existing.exitCode === 0 && existing.output.trim().startsWith('https://')) {
      return { url: existing.output.trim(), created: false };
    }
    const made = await sandbox.exec(`gh pr create --base ${q(base)} --head ${q(branch)} --title ${q(title)} --body ${q(body)}`, { cwd });
    const url = (made.output.match(/https:\/\/github\.com\/\S+\/pull\/\d+/) || [])[0];
    if (made.exitCode === 0 && url) return { url, created: true };
  }
  return { url: compareUrl(gh, base, branch), created: false, needsClick: true };
}

// Name and email to sign commits with: the token's GitHub account, or the laptop's own git settings.
export async function commitIdentity({ config }) {
  if (config.gitAuthor.name && config.gitAuthor.email) return config.gitAuthor;
  if (config.githubToken) {
    try {
      const me = await api(config, 'GET', '/user');
      return { name: me.name || me.login, email: `${me.id}+${me.login}@users.noreply.github.com` };
    } catch { /* fall through */ }
  }
  return null; // use whatever git is already set up with
}
