// Small helpers for building shell commands safely.
export const q = (s) => `'${String(s).replace(/'/g, `'\\''`)}'`;

export const envPrefix = (env = {}) =>
  Object.entries(env).map(([k, v]) => {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(k)) throw new Error(`Bad setting name: ${k}`);
    return `${k}=${q(v)} `;
  }).join('');

// Splits a stream of text chunks into whole lines.
export function lineSplitter(onLine) {
  let buf = '';
  return {
    push(chunk) {
      buf += chunk;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).replace(/\r$/, '');
        buf = buf.slice(i + 1);
        onLine(line);
      }
    },
    flush() { if (buf) { onLine(buf); buf = ''; } },
  };
}
