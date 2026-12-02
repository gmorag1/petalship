// Loaded into the preview app by the builder on a laptop (through NODE_OPTIONS).
// If the app starts a server without saying where, it listens on this computer only (127.0.0.1),
// so other people on the same Wi-Fi can't open the preview. The app's own code is unchanged,
// so it still behaves normally when deployed (for example on Render).
const net = require('node:net');
const original = net.Server.prototype.listen;
net.Server.prototype.listen = function listen(...args) {
  const first = args[0];
  if (typeof first === 'number' || (typeof first === 'string' && /^\d+$/.test(first))) {
    if (typeof args[1] !== 'string') args.splice(1, 0, '127.0.0.1');
  } else if (first && typeof first === 'object' && !Array.isArray(first) && first.port !== undefined && !first.host && !first.path) {
    args[0] = { ...first, host: '127.0.0.1' };
  }
  return original.apply(this, args);
};
