// The safety check before Publish and Go live. It reads only what you're about to send to GitHub
// and stops the send if it finds:
//   - a secret key written into the code (GitHub, Claude, Stripe, AWS, Supabase's admin key...)
//   - a .env file, where keys usually live
//   - a Supabase table with no row level security, so anyone could read or change all of it
//   - a Supabase rule that lets anyone change or delete data
// Each problem comes with the file and a plain-English fix.

export const KEYS = [
  [/sk-ant-[A-Za-z0-9_-]{20,}/, 'a Claude key'],
  [/\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}/, 'a GitHub key'],
  [/github_pat_[A-Za-z0-9_]{30,}/, 'a GitHub key'],
  [/\bsk_live_[A-Za-z0-9]{16,}/, 'a Stripe secret key'],
  [/\brk_live_[A-Za-z0-9]{16,}/, 'a Stripe secret key'],
  [/\b(?:sk|rk)_test_[A-Za-z0-9]{16,}/, 'a Stripe test secret key'],
  [/\bwhsec_[A-Za-z0-9]{16,}/, 'a Stripe webhook secret'],
  [/\bAKIA[0-9A-Z]{16}\b/, 'an Amazon (AWS) key'],
  [/-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/, 'a private key'],
  [/\bxox[abposr]-[A-Za-z0-9-]{10,}/, 'a Slack key'],
  [/\bsb_secret_[A-Za-z0-9_-]{16,}/, "Supabase's admin key"],
  [/\bAIza[0-9A-Za-z_-]{35}\b/, 'a Google key'],
  [/\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}/, 'an OpenAI key'],
];

// Supabase's old-style admin key is a token whose middle part says "service_role".
export const isServiceRoleToken = (line) => {
  for (const m of line.matchAll(/eyJ[A-Za-z0-9_-]{10,}\.(eyJ[A-Za-z0-9_-]{10,})\.[A-Za-z0-9_-]{10,}/g)) {
    try { if (/service_role/.test(Buffer.from(m[1], 'base64url').toString('utf8'))) return true; } catch { /* not a token */ }
  }
  return false;
};

const ENV_FILE = /(^|\/)\.env(\.[\w-]+)?$/;
const ENV_OK = /(^|\/)\.env\.(example|sample|template)$/;
// Only Supabase's own database files: other databases work differently.
const SQL_FILE = /(^|\/)supabase\/.*\.sql$/i;
const name = (raw) => raw.replace(/["`]/g, '').split('.').pop().toLowerCase();

// patch: the output of "git diff --unified=0" for what is about to be sent.
export function scanPatch(patch) {
  const problems = [];
  const added = new Map(); // file -> its added lines
  let file = null;
  for (const line of String(patch || '').split('\n')) {
    const header = line.match(/^\+\+\+ (?:b\/)?(.+)$/);
    if (header) { file = header[1] === '/dev/null' ? null : header[1]; if (file && !added.has(file)) added.set(file, []); continue; }
    if (file && line.startsWith('+') && !line.startsWith('+++')) added.get(file).push(line.slice(1));
  }

  const created = new Map(); // table -> file
  const protectedTables = new Set();
  for (const [f, lines] of added) {
    if (ENV_FILE.test(f) && !ENV_OK.test(f)) {
      problems.push({ file: f, what: 'a .env file, where secret keys usually live', fix: `Ask Claude to remove ${f} from the app and add .env to .gitignore.` });
      continue;
    }
    lines.forEach((text, i) => {
      for (const [pattern, label] of KEYS) {
        if (pattern.test(text)) problems.push({ file: f, what: `${label} written into the code`, fix: `Ask Claude to move it out of ${f} into a setting on your host, then make a new key, since this one may have been seen.` });
      }
      if (isServiceRoleToken(text)) problems.push({ file: f, what: "Supabase's admin key, which skips every database rule", fix: `Ask Claude to take it out of ${f}. Apps should only use Supabase's public key.` });
      if (/NEXT_PUBLIC_[A-Z0-9_]*(SERVICE_ROLE|SECRET)/i.test(text)) problems.push({ file: f, what: 'a secret setting marked public, which sends it to every visitor', fix: `Ask Claude to stop exposing it in ${f}.` });
      if (!SQL_FILE.test(f)) return;
      const t = text.replace(/--.*$/, '');
      for (const m of t.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?([\w."`]+)/gi)) created.set(name(m[1]), f);
      for (const m of t.matchAll(/alter\s+table\s+(?:only\s+)?(?:if\s+exists\s+)?([\w."`]+)\s+enable\s+row\s+level\s+security/gi)) protectedTables.add(name(m[1]));
      const open = t.match(/create\s+policy[\s\S]*?\bfor\s+(insert|update|delete|all)\b[\s\S]*?(?:using|with\s+check)\s*\(\s*true\s*\)/i);
      if (open) problems.push({ file: f, what: `a database rule that lets anyone ${open[1].toLowerCase() === 'all' ? 'change or delete' : open[1].toLowerCase()} data (line ${i + 1} of the new lines)`, fix: 'Ask Claude to limit it to signed-in users and their own rows.' });
    });
  }
  for (const [table, f] of created) {
    if (!protectedTables.has(table)) problems.push({ file: f, what: `the "${table}" table has no row level security, so anyone could read or change all of it`, fix: `Ask Claude to turn on row level security for "${table}" and add rules for who can see what.` });
  }
  return problems;
}

export function describeProblems(problems) {
  const lines = problems.slice(0, 6).map((p) => `- ${p.file}: ${p.what}. ${p.fix}`);
  if (problems.length > 6) lines.push(`- and ${problems.length - 6} more.`);
  return `Nothing was sent. The safety check found ${problems.length === 1 ? 'a problem' : `${problems.length} problems`}:\n${lines.join('\n')}`;
}
