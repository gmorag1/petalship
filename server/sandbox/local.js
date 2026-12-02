// "Local" sandbox: runs everything in a folder on this computer.
// Petalship runs your app's code here: in your codespace or on your computer.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { lineSplitter } from './shell.js';

export async function openLocalSandbox({ dataDir, id }) {
  const sandboxId = id || `local-${Date.now()}`;
  const home = path.join(dataDir, 'sandboxes', sandboxId);
  fs.mkdirSync(home, { recursive: true });
  const background = new Map();

  const run = (command, { cwd = home, env = {}, onLine } = {}) => new Promise((resolve) => {
    const child = spawn('bash', ['-c', command], {
      cwd, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const split = lineSplitter((line) => onLine && onLine(line));
    const take = (d) => { const s = d.toString(); output += s; split.push(s); };
    child.stdout.on('data', take);
    child.stderr.on('data', take);
    child.on('close', (code) => { split.flush(); resolve({ exitCode: code ?? 1, output }); });
  });

  const stopBackground = async (name) => {
    const child = background.get(name);
    if (!child) return;
    background.delete(name);
    try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
    await new Promise((r) => setTimeout(r, 300));
  };

  return {
    id: sandboxId,
    kind: 'local',
    home,
    exec: (command, opts) => run(command, opts),
    stream: (command, opts) => run(command, opts),
    async startBackground(name, command, { cwd = home, env = {} } = {}) {
      await stopBackground(name);
      const log = fs.openSync(path.join(home, `${name}.log`), 'w');
      const child = spawn('bash', ['-c', command], {
        cwd, env: { ...process.env, ...env }, stdio: ['ignore', log, log], detached: true,
      });
      child.exited = false;
      child.on('exit', () => { child.exited = true; });
      child.unref();
      fs.closeSync(log);
      background.set(name, child);
    },
    stopBackground,
    // false once the background command has quit (for example, port already taken).
    isRunning(name) { const c = background.get(name); return !!c && !c.exited; },
    async readLog(name) {
      try { return fs.readFileSync(path.join(home, `${name}.log`), 'utf8').slice(-4000); } catch { return ''; }
    },
    async writeFile(filePath, content) {
      const full = path.isAbsolute(filePath) ? filePath : path.join(home, filePath);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    },
    async previewUrl(port) { return `http://localhost:${port}`; },
    async close() { for (const name of [...background.keys()]) await stopBackground(name); },
  };
}
