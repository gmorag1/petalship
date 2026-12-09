// Each app's own keys: its database (Supabase) and payments (Stripe, test mode only for now).
// They are kept in one file on this computer that only you can read, never in the app's code or
// on GitHub. The app's preview gets them as settings when it starts; Claude Code never sees them.
import fs from 'node:fs';
import path from 'node:path';

export const KEYS_FILE = 'app-keys.json';

// Supabase's old-style keys are tokens whose middle part says which role they are.
const tokenRole = (key) => {
  const part = String(key).split('.')[1];
  try { return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')).role || ''; } catch { return ''; }
};

// Checks what you pasted and turns it into the app's settings, with a plain-English reason when
// something is wrong. Admin and live keys are refused here on purpose.
export function checkKeys(kind, body = {}) {
  const val = (v) => String(v || '').trim();
  if (kind === 'database') {
    // People often copy the longer address Supabase shows (ending in /rest/v1/): keep just the project part.
    const url = val(body.url).replace(/^(https:\/\/[a-z0-9]{10,40}\.supabase\.co)(\/.*)?$/, '$1').replace(/\/+$/, '');
    const key = val(body.key);
    if (!/^https:\/\/[a-z0-9]{10,40}\.supabase\.co$/.test(url)) {
      throw new Error('The project address should look like https://abcdefghijklmnop.supabase.co. In Supabase it is under Project Settings, then Data API.');
    }
    if (/^sb_secret_/.test(key) || tokenRole(key) === 'service_role') {
      throw new Error('That is Supabase\'s admin (secret or service_role) key, which must never go in an app. Paste the publishable (anon) key instead.');
    }
    if (!/^sb_publishable_[A-Za-z0-9_-]{10,}$/.test(key) && tokenRole(key) !== 'anon') {
      throw new Error('Paste the publishable key (it starts with sb_publishable_) or the older anon key. In Supabase it is under Project Settings, then API Keys.');
    }
    return { NEXT_PUBLIC_SUPABASE_URL: url, NEXT_PUBLIC_SUPABASE_ANON_KEY: key };
  }
  if (kind === 'payments') {
    const publishable = val(body.publishable);
    const secret = val(body.secret);
    if (/^(sk|rk|pk)_live_/.test(secret) || /^pk_live_/.test(publishable)) {
      throw new Error('Those are live Stripe keys, which take real money. For now the builder only takes test keys: switch on Test mode in Stripe and copy the keys from there.');
    }
    if (!/^pk_test_[A-Za-z0-9]{10,}$/.test(publishable)) throw new Error('The publishable key should start with pk_test_. In Stripe, turn on Test mode, then go to Developers, then API keys.');
    if (!/^(sk|rk)_test_[A-Za-z0-9]{10,}$/.test(secret)) throw new Error('The secret key should start with sk_test_. In Stripe, turn on Test mode, then go to Developers, then API keys.');
    return { NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: publishable, STRIPE_SECRET_KEY: secret };
  }
  throw new Error('Unknown kind of key.');
}

const NAMES = {
  database: ['NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY'],
  payments: ['NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY', 'STRIPE_SECRET_KEY'],
};

export function createAppKeys(dataDir) {
  const file = path.join(dataDir, KEYS_FILE);
  const read = () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch { return {}; } };
  const write = (all) => {
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(all, null, 2), { mode: 0o600 });
    fs.renameSync(tmp, file);
    fs.chmodSync(file, 0o600);
  };
  return {
    file,
    get: (id) => ({ ...(read()[id] || {}) }),
    set(id, kind, body) {
      const values = checkKeys(kind, body);
      const all = read();
      all[id] = { ...(all[id] || {}), ...values };
      write(all);
      return values;
    },
    remove(id, kind) {
      const all = read();
      if (!all[id] || !NAMES[kind]) return;
      for (const n of NAMES[kind]) delete all[id][n];
      write(all);
    },
    forget(id) {
      const all = read();
      if (!(id in all)) return;
      delete all[id];
      write(all);
    },
    // What the page may show: whether each is connected, and nothing secret.
    summary(id) {
      const k = read()[id] || {};
      return {
        database: k.NEXT_PUBLIC_SUPABASE_URL ? { connected: true, url: k.NEXT_PUBLIC_SUPABASE_URL } : { connected: false },
        payments: k.STRIPE_SECRET_KEY ? { connected: true, mode: 'test' } : { connected: false },
      };
    },
  };
}

// What Claude is asked to build for each one-click addition.
export const ADD_REQUESTS = {
  signin: [
    'Add sign-in to this app with Supabase Auth, through lib/supabase.js.',
    'Add a /login page where people can sign up and sign in with email and password, with an "Email me a sign-in link" option too.',
    'Show who is signed in at the top of the app with a Sign out button, and add a small helper to get the current person.',
    'Keep public pages open to everyone. Anything that belongs to a person gets a user_id column and row level security rules so people only see and change their own (add a new migration for this). Check the tables already in the app too: any rule that lets anyone signed in read or change everyone\'s rows becomes own-rows only.',
    'Keep the app\'s look as it is. Finish by telling me in plain English how to try it in the preview.',
  ].join(' '),
  payments: [
    'Add payments with Stripe Checkout in test mode. Install the stripe package.',
    'Add a server route, app/api/checkout/route.js, that creates a Checkout Session with process.env.STRIPE_SECRET_KEY. That key must only ever be used on the server, never sent to the browser or written in the code.',
    'Add a success page and a cancelled page, and connect the app\'s buy or checkout buttons to the route. If the app has nothing to buy yet, add one example item with a Buy button.',
    'Show a small note on the checkout button that this is test mode and the card 4242 4242 4242 4242 with any future date works.',
    'If STRIPE_SECRET_KEY is missing, show a friendly note instead of crashing. Finish by telling me in plain English how to try a test payment in the preview.',
  ].join(' '),
};
