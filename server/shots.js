// A picture of the app after each saved version, for the history list and the before/after slider.
// It uses the same Chrome as videos, without a window, and never holds up or breaks a change: if
// Chrome is missing or the page is slow, there is simply no picture.
import fs from 'node:fs';
import path from 'node:path';
import { defaultLaunch } from './video.js';

export const SHOT_SIZE = { width: 1280, height: 800 };

export function createShots({ dir, launch = defaultLaunch, timeoutMs = 8000 }) {
  let unavailable = false;
  const file = (id) => path.join(dir, `v${Math.floor(Number(id))}.jpg`);
  const has = (id) => Number.isFinite(Number(id)) && fs.existsSync(file(id));

  async function take(id, url) {
    if (unavailable || !url) return false;
    let browser = null;
    const work = (async () => {
      try { browser = await launch(); } catch { unavailable = true; return false; }
      const page = await browser.newPage({ viewport: SHOT_SIZE });
      await page.goto(url, { waitUntil: 'load', timeout: timeoutMs });
      if (page.waitForTimeout) await page.waitForTimeout(500); // let fonts and pictures settle
      fs.mkdirSync(dir, { recursive: true });
      const tmp = `${file(id)}.tmp.jpg`;
      await page.screenshot({ path: tmp, type: 'jpeg', quality: 70 });
      fs.renameSync(tmp, file(id));
      return true;
    })().catch(() => false);
    work.finally(() => browser && browser.close().catch(() => {}));
    let timer;
    const late = new Promise((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs + 2000); });
    const done = await Promise.race([work, late]);
    clearTimeout(timer);
    return done;
  }

  // Drops pictures of versions that are no longer in the history.
  function prune(keepIds) {
    const keep = new Set(keepIds.map((id) => path.basename(file(id))));
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const n of names) if (/^v\d+\.jpg$/.test(n) && !keep.has(n)) fs.rmSync(path.join(dir, n), { force: true });
  }

  // True when two pictures are exactly alike, so a change you can't see gets no before-and-after.
  function same(a, b) {
    try { return fs.readFileSync(file(a)).equals(fs.readFileSync(file(b))); } catch { return false; }
  }

  // Changes when a version's picture is retaken (of another page), so the browser shows the new one.
  const stamp = (id) => { try { return Math.round(fs.statSync(file(id)).mtimeMs).toString(36); } catch { return '0'; } };

  return { take, has, file, prune, same, stamp };
}
