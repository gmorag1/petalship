// Stand-in for Chrome, used only by the tests (VIDEO_BROWSER_MODULE=tools/fake-browser.js).
// It "loads" the page by fetching it, then sends two coloured pictures in turn, like Chrome's
// screencast does when a page animates. The real ffmpeg turns them into the MP4.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

function pictures() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-browser-'));
  return ['red', 'blue'].map((c) => {
    const file = path.join(dir, `${c}.jpg`);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', `color=c=${c}:s=640x360`, '-frames:v', '1', file]);
    return fs.readFileSync(file).toString('base64');
  });
}

export default async function launch() {
  let pics = null;
  let timer = null;
  let loaded = '';
  return {
    async newPage() {
      const handlers = {};
      const cdp = {
        on: (name, fn) => { handlers[name] = fn; },
        async send(method) {
          if (method === 'Page.startScreencast') {
            pics = pics || pictures();
            let i = 0;
            timer = setInterval(() => {
              const fn = handlers['Page.screencastFrame'];
              if (fn) fn({ data: pics[i % 2], metadata: { timestamp: Date.now() / 1000 }, sessionId: i });
              i += 1;
            }, 250);
          }
          if (method === 'Page.stopScreencast') clearInterval(timer);
          return {};
        },
      };
      return {
        context: () => ({ newCDPSession: async () => cdp }),
        async goto(url) {
          const res = await fetch(url);
          loaded = await res.text();
          // Like a real browser, the look includes the page's stylesheets, so a colour change shows.
          for (const m of loaded.matchAll(/<link[^>]+href="([^"]+\.css)"/g)) {
            try { loaded += await (await fetch(new URL(m[1], url))).text(); } catch { /* missing stylesheet */ }
          }
          return { status: () => res.status };
        },
        // A "picture" of the page: JPEG's first bytes, then the page's text, so tests can tell versions apart.
        async screenshot({ path: file }) {
          fs.writeFileSync(file, Buffer.concat([Buffer.from('ffd8ffe0', 'hex'), Buffer.from(loaded)]));
        },
      };
    },
    async close() { clearInterval(timer); },
  };
}
