// Turns a page of the running app into an MP4 video file, like a screen recording.
//
// How it works, in plain words:
//   1. Opens the page in Google Chrome, hidden (no window), at 1920 x 1080.
//   2. Chrome sends a picture each time the page changes (its "screencast"), for as long as
//      the recording runs.
//   3. ffmpeg, a free video tool, stitches those pictures into an MP4 at 30 frames a second.
// Nothing here touches your own Chrome profile: Chrome starts with a blank, temporary one.
import { spawn } from 'node:child_process';
import fs from 'node:fs';

export const MAX_SECONDS = 120;
const FPS = 30;

// Where ffmpeg is: the copy that "npm install" downloads, or one already installed on the computer.
async function ffmpegPath() {
  try {
    const mod = await import('ffmpeg-static');
    if (mod.default && fs.existsSync(mod.default)) return mod.default;
  } catch { /* not installed */ }
  return 'ffmpeg';
}

const run = (cmd, args, input) => new Promise((resolve) => {
  let out = '';
  let child;
  try { child = spawn(cmd, args, { stdio: [input ? 'pipe' : 'ignore', 'pipe', 'pipe'] }); } catch (err) { resolve({ code: -1, out: err.message }); return; }
  child.stdout.on('data', (d) => { out += d; });
  child.stderr.on('data', (d) => { out += d; if (out.length > 200000) out = out.slice(-100000); });
  child.on('error', (err) => resolve({ code: -1, out: err.message }));
  child.on('close', (code) => resolve({ code, out }));
  if (input) input(child.stdin);
});

// The best H.264 encoder this ffmpeg has. H.264 MP4 plays everywhere: Mac, iPhone, Windows, web.
async function pickEncoder(ffmpeg) {
  const { code, out } = await run(ffmpeg, ['-hide_banner', '-encoders']);
  if (code !== 0) {
    throw new Error('ffmpeg is not installed. In Terminal, go to the petalship folder and run "npm install", then start the builder again.');
  }
  if (/\blibx264\b/.test(out)) return ['-c:v', 'libx264', '-preset', 'medium', '-crf', '20'];
  if (/\bh264_videotoolbox\b/.test(out)) return ['-c:v', 'h264_videotoolbox', '-b:v', '8M'];
  return ['-c:v', 'mpeg4', '-q:v', '3'];
}

// Opens Chrome without a window. Tests pass their own stand-in.
export async function defaultLaunch() {
  let chromium;
  try { ({ chromium } = await import('playwright-core')); } catch {
    throw new Error('The video tools are not installed. In Terminal, go to the petalship folder and run "npm install", then start the builder again.');
  }
  try {
    return await chromium.launch({ channel: 'chrome', headless: true });
  } catch (first) {
    try { return await chromium.launch({ headless: true }); } catch {
      throw new Error(`Making a video needs Google Chrome on this computer (get it from google.com/chrome), and Chrome could not start: ${String(first.message).split('\n')[0]}`);
    }
  }
}

// The Record button films the preview in your own browser, which saves WebM (or MP4) video.
// This turns it into a standard H.264 MP4 that plays everywhere.
export async function convertToMp4({ inFile, outFile }) {
  const ffmpeg = await ffmpegPath();
  const encoder = await pickEncoder(ffmpeg);
  const result = await run(ffmpeg, [
    '-y', '-hide_banner', '-loglevel', 'error', '-i', inFile, '-an',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...encoder,
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-r', String(FPS), outFile,
  ]);
  if (result.code !== 0 || !fs.existsSync(outFile)) {
    throw new Error(`Saving the video failed: ${result.out.trim().split('\n').slice(-3).join(' ')}`);
  }
  return { file: outFile, bytes: fs.statSync(outFile).size };
}

// Records `url` for `seconds` and writes an MP4 to `outFile`.
export async function recordVideo({ url, seconds, outFile, launch = defaultLaunch, emit = () => {} }) {
  const secs = Math.round(Number(seconds));
  if (!Number.isFinite(secs) || secs < 1 || secs > MAX_SECONDS) throw new Error(`A video can be 1 to ${MAX_SECONDS} seconds long.`);
  const ffmpeg = await ffmpegPath();
  const encoder = await pickEncoder(ffmpeg);

  emit({ type: 'activity', text: 'Opening the page in a hidden browser' });
  const browser = await launch();
  const frames = []; // { t: seconds, buf: JPEG picture }
  let start;
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1.5 });
    const cdp = await page.context().newCDPSession(page);
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      frames.push({ t: metadata.timestamp || Date.now() / 1000, buf: Buffer.from(data, 'base64') });
      cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {});
    });
    await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: 1920, maxHeight: 1080, everyNthFrame: 1 });
    const res = await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    if (res && res.status() >= 400) throw new Error(`The page ${new URL(url).pathname} answered "${res.status()}". Check the address.`);
    start = Date.now() / 1000;
    emit({ type: 'activity', text: `Recording ${secs} seconds` });
    await new Promise((r) => setTimeout(r, secs * 1000 + 300));
    await cdp.send('Page.stopScreencast').catch(() => {});
  } finally {
    await browser.close().catch(() => {});
  }
  if (!frames.length) throw new Error('The browser did not send any pictures of the page, so no video was made.');

  // Chrome only sends a picture when something changes, so each moment of the video shows the
  // newest picture from that moment. The video starts when the page finished loading.
  frames.sort((a, b) => a.t - b.t);
  const total = secs * FPS;
  const timeline = [];
  let k = 0;
  for (let i = 0; i < total; i += 1) {
    const at = start + i / FPS;
    while (k + 1 < frames.length && frames[k + 1].t <= at) k += 1;
    timeline.push(frames[k].buf);
  }

  emit({ type: 'activity', text: 'Making the MP4 file' });
  const args = [
    '-y', '-hide_banner', '-loglevel', 'error',
    '-f', 'image2pipe', '-framerate', String(FPS), '-c:v', 'mjpeg', '-i', '-',
    '-vf', 'scale=trunc(iw/2)*2:trunc(ih/2)*2', ...encoder,
    '-pix_fmt', 'yuv420p', '-movflags', '+faststart', '-r', String(FPS), outFile,
  ];
  const result = await run(ffmpeg, args, async (stdin) => {
    stdin.on('error', () => {});
    for (const buf of timeline) {
      if (!stdin.write(buf)) await new Promise((r) => stdin.once('drain', r));
    }
    stdin.end();
  });
  if (result.code !== 0 || !fs.existsSync(outFile)) {
    throw new Error(`Making the video file failed: ${result.out.trim().split('\n').slice(-3).join(' ')}`);
  }
  return { file: outFile, seconds: secs, bytes: fs.statSync(outFile).size };
}
