// One-person sign-in.
// - With BUILDER_PASSWORD set (a builder on a server): a password and a signed cookie.
// - In a codespace: the first browser that opens the builder becomes its owner's browser and gets
//   a long-lasting cookie. Anyone else is turned away, even if the address is ever made public.
//   Another browser of yours can join with the link the builder prints in the codespace's
//   Terminal tab, which only you can see.
// - On a laptop: no sign-in, because only the laptop itself can reach the builder.
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const COOKIE = 'builder_session';
const WEEK = 7 * 24 * 3600 * 1000;

const sign = (secret, value) => crypto.createHmac('sha256', secret).update(value).digest('hex');

export function createAuth(config) {
  const enabled = Boolean(config.password);
  // Without SESSION_SECRET, sign-ins are signed with a fresh random key each start (you sign in
  // again after a restart), never with the password itself.
  const secret = config.sessionSecret || crypto.randomBytes(32).toString('hex');
  // Slows down password guessing: after 10 wrong tries, wait 15 minutes.
  let wrong = [];
  const tooManyTries = () => { wrong = wrong.filter((t) => Date.now() - t < 15 * 60000); return wrong.length >= 10; };
  const sameText = (a, b) => {
    const x = Buffer.from(sign('cmp', String(a)));
    const y = Buffer.from(sign('cmp', String(b)));
    return crypto.timingSafeEqual(x, y);
  };
  const makeCookie = () => {
    const expires = String(Date.now() + WEEK);
    const value = `${expires}.${sign(secret, expires)}`;
    const secure = config.production ? '; Secure' : '';
    return `${COOKIE}=${value}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${WEEK / 1000}${secure}`;
  };
  const isSignedIn = (req) => {
    if (!enabled) return true;
    const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${COOKIE}=`));
    if (!raw) return false;
    const [expires, mac] = raw.slice(COOKIE.length + 1).split('.');
    if (!expires || !mac || Number(expires) < Date.now()) return false;
    return sameText(mac, sign(secret, expires));
  };
  const device = !enabled && config.codespace ? createDeviceLock(config) : null;
  return {
    enabled,
    device,
    isSignedIn: (req) => (device ? device.isOwner(req) : isSignedIn(req)),
    tooManyTries,
    checkPassword: (pw) => {
      if (!enabled || tooManyTries()) return false;
      const ok = sameText(pw, config.password);
      if (!ok) wrong.push(Date.now());
      return ok;
    },
    makeCookie,
    clearCookie: () => `${COOKIE}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`,
  };
}

const DEVICE_COOKIE = 'builder_device';
const YEAR = 365 * 24 * 3600;

function createDeviceLock(config) {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const keyFile = path.join(config.dataDir, '.builder-key');
  const claimedFile = path.join(config.dataDir, '.builder-claimed');
  let key = '';
  try { key = fs.readFileSync(keyFile, 'utf8').trim(); } catch { /* first start */ }
  if (!/^[a-f0-9]{64}$/.test(key)) {
    key = crypto.randomBytes(32).toString('hex');
    fs.writeFileSync(keyFile, key, { mode: 0o600 });
  }
  const value = crypto.createHmac('sha256', key).update('owner-browser').digest('hex');
  const same = (a, b) => {
    const x = crypto.createHash('sha256').update(String(a || '')).digest();
    const y = crypto.createHash('sha256').update(String(b || '')).digest();
    return crypto.timingSafeEqual(x, y);
  };
  const cookie = () => `${DEVICE_COOKIE}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${YEAR}`;
  return {
    isOwner(req) {
      const raw = (req.headers.cookie || '').split(/;\s*/).find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
      return Boolean(raw) && same(raw.slice(DEVICE_COOKIE.length + 1), value);
    },
    // Opening the page in a browser: the very first one is yours; later ones need your link.
    // Returns the cookie to set, or null.
    claim(url) {
      const given = url.searchParams.get('key');
      if (given) return same(given, key) ? cookie() : null;
      try {
        fs.writeFileSync(claimedFile, new Date().toISOString(), { flag: 'wx' });
        return cookie();
      } catch { return null; }
    },
    joinLink: (base) => `${base}/?key=${key}`,
  };
}
