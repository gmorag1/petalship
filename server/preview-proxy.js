// A small go-between for the live preview, used when the app runs on this laptop.
// It passes every request through to the app unchanged, and adds one small script
// (web/picker.js) to the app's web pages. That script is what lets you point at a
// part of the preview and describe a change to it. Nothing is changed in the app's code.
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const pickerFile = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'web', 'picker.js');
const LOCAL_NAMES = ['localhost', '127.0.0.1', '::1'];

// Next.js (16 and up) refuses its own dev files to pages on another web address, so in a codespace,
// where the preview has its own address, the page would sit on a grey loading box. The page really is
// this app, seen through this proxy, so a request from the proxy's own address is passed on as if it
// came from the app's own address. Requests from any other site keep their address and stay blocked.
export function asLocalOrigin(headers, hostname, appPort) {
  const local = `http://localhost:${appPort}`;
  for (const name of ['origin', 'referer']) {
    const value = headers[name];
    if (typeof value !== 'string' || !value) continue;
    let url;
    try { url = new URL(value); } catch { continue; }
    if (url.hostname.toLowerCase() !== hostname.toLowerCase()) continue;
    headers[name] = name === 'origin' ? local : `${local}${url.pathname}${url.search}`;
  }
  return headers;
}

export function startPreviewProxy({ getAppPort, getBuilderPort, port = 0, builderOrigins = () => [], allowedHosts = () => [] }) {
  const tag = '<script src="/__builder/picker.js" defer></script>';
  const server = http.createServer((req, res) => {
    // Same protection as the builder: only answer pages that really are this computer.
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!LOCAL_NAMES.includes(hostname) && !allowedHosts().includes(hostname)) { res.writeHead(403); return res.end('Blocked.'); }

    if (req.url === '/__builder/picker.js') {
      const code = fs.readFileSync(pickerFile, 'utf8')
        .replace('__BUILDER_PORT__', String(getBuilderPort()))
        .replace('__BUILDER_ORIGINS__', JSON.stringify(builderOrigins()));
      res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(code);
    }

    // In a codespace the preview has its own private web address, which GitHub only opens after
    // a sign-in it can't show inside the builder's frame. The page checks with /ping whether this
    // browser is signed in to it, and if not, opens /connect in a small window of its own: GitHub
    // signs it in on the way, and this page closes that window. The builder's tab never leaves.
    const route = String(req.url).split('?')[0];
    if (route === '/__builder/ping') {
      const origin = String(req.headers.origin || '');
      const cors = builderOrigins().includes(origin) ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Credentials': 'true', Vary: 'Origin' } : {};
      res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...cors });
      return res.end('{"ok":true}');
    }
    if (route === '/__builder/connect') {
      const back = builderOrigins()[0];
      // Opened by the builder: close this small window. Opened any other way: go back to the builder.
      const go = back ? `else location.replace(${JSON.stringify(`${back}/`).replace(/</g, '\\u003c')});` : '';
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      return res.end(`<!doctype html><meta charset="utf-8"><title>Connected</title><body style="font:16px system-ui;text-align:center;padding:3em 1em">
<p>Your app's preview is connected. You can close this window.</p>
<script>if (window.opener) window.close(); ${go}</script></body>`);
    }

    const headers = asLocalOrigin({ ...req.headers, host: `localhost:${getAppPort()}` }, hostname, getAppPort());
    delete headers['accept-encoding']; // keep pages uncompressed so the script can be added
    const upstream = http.request({ host: '127.0.0.1', port: getAppPort(), method: req.method, path: req.url, headers }, (up) => {
      const type = String(up.headers['content-type'] || '');
      if (!type.includes('text/html')) {
        res.writeHead(up.statusCode, up.headers);
        return up.pipe(res);
      }
      const chunks = [];
      up.on('data', (c) => chunks.push(c));
      up.on('end', () => {
        let page = Buffer.concat(chunks).toString('utf8');
        page = /<\/body>/i.test(page) ? page.replace(/<\/body>/i, `${tag}</body>`) : page + tag;
        const out = { ...up.headers };
        delete out['content-length'];
        delete out['content-encoding'];
        delete out['transfer-encoding']; // the page is sent whole now, with its length; both at once breaks browsers
        // A strict content policy in the app would block the script; the preview only.
        delete out['content-security-policy'];
        res.writeHead(up.statusCode, { ...out, 'content-length': Buffer.byteLength(page) });
        res.end(page);
      });
    });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('The app is not answering right now.');
    });
    req.pipe(upstream);
  });

  // Live-reload and other two-way connections go straight through.
  server.on('upgrade', (req, socket, head) => {
    const hostname = String(req.headers.host || '').replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
    if (!LOCAL_NAMES.includes(hostname) && !allowedHosts().includes(hostname)) return socket.destroy();
    const up = net.connect(getAppPort(), '127.0.0.1', () => {
      const sent = asLocalOrigin({ ...req.headers }, hostname, getAppPort());
      up.write(`${req.method} ${req.url} HTTP/1.1\r\n${Object.entries(sent).map(([k, v]) => `${k}: ${v}`).join('\r\n')}\r\n\r\n`);
      if (head && head.length) up.write(head);
      up.pipe(socket); socket.pipe(up);
    });
    up.on('error', () => socket.destroy());
    socket.on('error', () => up.destroy());
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve({ port: server.address().port, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}
