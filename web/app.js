// The builder page: chat on the left, live preview on the right.
const $ = (id) => document.getElementById(id);
const log = $('log');
let busy = false;
let versions = [];
let selection = null;
let images = []; // pictures waiting to be sent: { name, type, data }
let chatRunning = false;
let queued = []; // messages sent while something runs
let queueId = 0;
let stoppedByYou = false;
// A brand-new app is built in parts: the first version, then the plan's other parts one at a time.
// They run by themselves after your own queued messages. After a Stop, a problem or a page reload
// they wait until you press Carry on.
const PART_PREFIX = 'Next part of the plan: ';
let parts = { next: [], paused: false };
let partsRolling = false; // true once a part finished in this tab, so the next one may start by itself
let buildingPart = ''; // the part being built right now
let snag = null; // a preview page that won't build (see showSnag)
let picking = false;
let canPick = false;
let costLabel = 'Estimated value';
let madeFiles = [];
let canRecord = false;
let previewPath = '/';

// A video the builder made: plays right in the chat, with a download link.
function videoCard(v) {
  const box = document.createElement('div');
  box.className = 'video-card';
  const player = document.createElement('video');
  player.controls = true;
  player.preload = 'metadata';
  player.playsInline = true;
  player.src = `/api/videos/${encodeURIComponent(v.name)}`;
  const row = document.createElement('div');
  row.className = 'video-meta';
  const info = document.createElement('span');
  info.textContent = `${v.seconds}s video of ${v.page}${v.mb ? ` · ${v.mb} MB` : ''}`;
  const dl = document.createElement('a');
  dl.href = `/api/videos/${encodeURIComponent(v.name)}?download`;
  dl.textContent = 'Download';
  dl.setAttribute('download', v.name);
  row.append(info, dl);
  box.append(player, row);
  return box;
}

// Under each reply: how much of your Claude plan that change used, in words anyone can read.
// Measured when Claude Code reports the plan before and after; otherwise a size from its own estimate.
function costLine(cost, share) {
  const hasCost = typeof cost === 'number' && Number.isFinite(cost);
  const hasShare = Boolean(share) && Number.isFinite(share.used);
  if (!hasCost && !hasShare) return null;
  const el = document.createElement('div');
  el.className = 'cost';
  if (hasShare) {
    const pct = Math.round(share.used * 100);
    el.textContent = `Used ${pct < 1 ? 'under 1%' : `about ${pct}%`} of your ${share.window || '5-hour'} Claude limit`;
  } else {
    el.textContent = `${cost < 0.2 ? 'Small' : cost < 1 ? 'Medium' : 'Big'} job · covered by your Claude plan`;
  }
  const dollars = !hasCost ? '' : cost < 0.01 ? 'under $0.01' : `about $${cost.toFixed(2)}`;
  el.title = costLabel === 'Estimated value'
    ? `Your Claude plan covers this, so you aren't charged.${dollars ? ` At Claude's pay-as-you-go prices it would be ${dollars}.` : ''} Press Limits at the top to see what's left.`
    : `Claude Code's estimate of what this cost: ${dollars}.`;
  return el;
}

// Chat / Plan / Build, like the mode picker next to the chat box in Lovable.
const MODES = {
  chat: { hint: 'Ask anything. Nothing changes.', placeholder: 'Ask about your app' },
  plan: { hint: 'Get a plan to review first.', placeholder: 'Describe a bigger change' },
  build: { hint: 'Changes the preview.', placeholder: 'Describe a change' },
};
let mode = 'build';
try { if (MODES[localStorage.getItem('builder.mode')]) mode = localStorage.getItem('builder.mode'); } catch { /* private window */ }

const LABELS = { chat: 'Chat', plan: 'Plan', build: 'Build' };
function setMode(next) {
  mode = next;
  $('modeLabel').textContent = LABELS[mode];
  for (const li of document.querySelectorAll('#modeMenu li')) li.setAttribute('aria-selected', String(li.dataset.mode === mode));
  $('modeHint').textContent = MODES[mode].hint;
  $('input').placeholder = MODES[mode].placeholder;
  document.body.dataset.mode = mode;
  try { localStorage.setItem('builder.mode', mode); } catch { /* ignore */ }
}

const STATUS_TEXT = { closed: 'Closed', opening: 'Opening', ready: 'Ready', working: 'Working', error: 'Needs attention' };

function setStatus(status) {
  $('status').textContent = STATUS_TEXT[status] || status;
  $('status').dataset.state = status;
}

function setBusy(on) {
  busy = on;
  for (const id of ['publishBtn', 'goLiveBtn', 'freshBtn', 'openBtn', 'attachBtn']) $(id).disabled = on;
  // While Claude is working on a message, the send button turns into Stop.
  // Send always sends: while something runs, a new message waits its turn. Only Stop stops.
  $('sendBtn').disabled = false;
  $('sendBtn').setAttribute('aria-label', on ? 'Add to the queue' : 'Send');
  $('sendBtn').dataset.tip = on ? 'Add to the queue: runs when this one finishes' : 'Send';
  $('stopBtn').hidden = !(on && chatRunning);
  $('stopBtn').disabled = false;
  drawQueue();
  $('selectBtn').disabled = on || !canPick;
  $('problemFix').disabled = on;
  if (snag) showSnag(snag);
  if (on && picking) setPicking(false);
  for (const b of document.querySelectorAll('.plan-card button')) if (on) b.disabled = true;
  for (const b of document.querySelectorAll('#versionList button')) b.disabled = on;
  $('undoBtn').disabled = on || versions.length < 2;
  if (on) setStatus('working');
}

// ----- Mode dropdown in the chat bar -----
function openModeMenu(open) {
  $('modeMenu').hidden = !open;
  $('modeBtn').setAttribute('aria-expanded', String(open));
  if (open) document.querySelector(`#modeMenu li[data-mode="${mode}"]`).focus();
}
function pickMode(next) {
  setMode(next);
  openModeMenu(false);
  $('input').focus();
}

// ----- Files: attach, paste or drop a screenshot, a logo, a photo, a spreadsheet or a PDF -----
const MAX_IMAGES = 4;
const MAX_BYTES = 5 * 1024 * 1024;
const FILE_TYPES = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml',
  pdf: 'application/pdf', csv: 'text/csv', tsv: 'text/tab-separated-values', txt: 'text/plain', md: 'text/markdown', json: 'application/json',
};
const SAVE_AS = {
  xlsx: 'Save the spreadsheet as CSV first (in Excel: File, Save As, CSV; in Google Sheets: File, Download, CSV), then drop that in.',
  xls: 'Save the spreadsheet as CSV first (in Excel: File, Save As, CSV), then drop that in.',
  numbers: 'Export the spreadsheet as CSV first (in Numbers: File, Export To, CSV), then drop that in.',
  docx: 'Save the document as a PDF first, then drop that in.',
  doc: 'Save the document as a PDF first, then drop that in.',
  pages: 'Export the document as a PDF first, then drop that in.',
  heic: 'iPhone HEIC photos can\'t be read here. Take a screenshot of it, or export it as JPG, then drop that in.',
};
const isPicture = (type) => type.startsWith('image/');
let sendWhenLoaded = false;
function renderAttachments() {
  const box = $('attachments');
  box.replaceChildren();
  box.hidden = !images.length;
  images.forEach((img, i) => {
    const item = document.createElement('div');
    item.className = 'thumb';
    item.title = img.name;
    if (isPicture(img.type) && img.data) {
      const pic = document.createElement('img');
      pic.src = img.data;
      pic.alt = img.name;
      item.append(pic);
    } else {
      const tile = document.createElement('span');
      tile.className = 'file-tile';
      tile.textContent = (img.name.split('.').pop() || 'file').slice(0, 4).toUpperCase();
      item.append(tile);
    }
    const x = document.createElement('button');
    x.type = 'button';
    x.textContent = '×';
    x.setAttribute('aria-label', `Remove ${img.name}`);
    x.addEventListener('click', () => { images.splice(i, 1); renderAttachments(); });
    item.append(x);
    box.append(item);
  });
}
function addFiles(list) {
  for (const f of [...list]) {
    const ext = String(f.name || '').toLowerCase().split('.').pop();
    const type = FILE_TYPES[ext] || (Object.values(FILE_TYPES).includes(f.type) ? f.type : '');
    if (!type) {
      bubble('builder', SAVE_AS[ext] ? `${f.name}: ${SAVE_AS[ext]}` : `${f.name || 'That file'} can't be attached. Attach a picture (PNG, JPG, GIF, WebP, SVG), a PDF, or a spreadsheet saved as CSV.`, { kind: 'error' });
      continue;
    }
    if (f.size > MAX_BYTES) { bubble('builder', `${f.name || 'That file'} is over 5 MB.`, { kind: 'error' }); continue; }
    if (images.length >= MAX_IMAGES) { bubble('builder', `You can attach up to ${MAX_IMAGES} files at a time.`, { kind: 'error' }); break; }
    const reader = new FileReader();
    const entry = { name: f.name || 'pasted picture.png', type, data: '' };
    images.push(entry);
    reader.onload = () => {
      entry.data = reader.result;
      renderAttachments();
      if (sendWhenLoaded && images.every((img) => img.data)) { sendWhenLoaded = false; $('composer').requestSubmit(); }
    };
    reader.onerror = () => {
      images.splice(images.indexOf(entry), 1);
      renderAttachments();
      bubble('builder', `${entry.name} couldn't be read. Try attaching it again.`, { kind: 'error' });
    };
    reader.readAsDataURL(f);
  }
  renderAttachments();
}

// ----- Phone, tablet and desktop sizes for the preview -----
function setDevice(device) {
  document.querySelector('.frame-wrap').dataset.device = device;
  for (const b of document.querySelectorAll('#devices button')) b.setAttribute('aria-pressed', String(b.dataset.device === device));
  try { localStorage.setItem('builder.device', device); } catch { /* ignore */ }
}

// ----- Point at something in the preview (works on this laptop only) -----
function previewOrigin() {
  try { return new URL($('frame').dataset.src).origin; } catch { return null; }
}
function setPicking(on) {
  picking = on;
  $('selectBtn').setAttribute('aria-pressed', String(on));
  $('pickHint').hidden = !on;
  const origin = previewOrigin();
  if (origin && $('frame').contentWindow) $('frame').contentWindow.postMessage({ type: 'builder:pick', on }, origin);
}
function setSelection(el) {
  selection = el;
  $('picked').hidden = !el;
  $('pickedName').textContent = el ? el.name : '';
}
// Edit by clicking: what you type or recolour in the preview becomes a request for Claude.
let editingPreview = false;
function setEditingPreview(on) {
  editingPreview = on;
  $('editBtn').setAttribute('aria-pressed', String(on));
  if (on && picking) setPicking(false);
  const origin = previewOrigin();
  if (origin && $('frame').contentWindow) $('frame').contentWindow.postMessage({ type: 'builder:edit', on }, origin);
}
$('editBtn').addEventListener('click', () => setEditingPreview(!editingPreview));
function editRequest({ element, before, after, colors }) {
  const where = element.page && element.page !== '/' ? ` on the ${element.page} page` : '';
  const parts = [];
  if (after !== null && after !== undefined) parts.push(`change its words from "${before}" to "${after}"`);
  if (colors && colors.text) parts.push(`make its text colour ${colors.text}`);
  if (colors && colors.background) parts.push(`make its background colour ${colors.background}`);
  return `In the ${element.name} I clicked${where}, ${parts.join(', and ')}. Change only that, and keep everything else as it is.`;
}
window.addEventListener('message', (e) => {
  if (e.source !== $('frame').contentWindow || e.origin !== previewOrigin() || !e.data) return;
  if (e.data.type === 'builder:edited' && e.data.element) {
    setEditingPreview(false);
    if (busy) { bubble('builder', 'Wait for the current change to finish, then edit again.', { kind: 'error' }); return; }
    const text = editRequest(e.data);
    setMode('build');
    bubble('you', text, { picked: e.data.element.name });
    runAction('/api/chat', { text, mode: 'build', selection: e.data.element, page: previewPath });
    return;
  }
  if (e.data.type === 'builder:edit-cancelled') setEditingPreview(false);
  if (e.data.type === 'builder:picked' && e.data.element) {
    setPicking(false);
    setSelection(e.data.element);
    $('input').focus();
  }
  if (e.data.type === 'builder:pick-cancelled') setPicking(false);
});

// ----- Hide the chat: a small floating chat box over the preview, like Lovable -----
function setCollapsed(on) {
  document.body.classList.toggle('chat-collapsed', on);
  $('chatToggle').setAttribute('aria-pressed', String(on));
  $('chatToggle').dataset.tip = on ? 'Show chat' : 'Hide chat';
  $('chatToggle').setAttribute('aria-label', $('chatToggle').dataset.tip);
  try { localStorage.setItem('builder.collapsed', on ? '1' : ''); } catch { /* ignore */ }
  if (!on) log.scrollTop = log.scrollHeight;
}

// ----- Version history -----
function timeAgo(iso) {
  const mins = Math.round((Date.now() - new Date(iso)) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hr ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
function renderHistory() {
  const list = $('versionList');
  list.replaceChildren();
  [...versions].reverse().forEach((v, i) => {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = `Version ${v.number}`;
    const label = document.createElement('span');
    label.textContent = v.label;
    const when = document.createElement('small');
    when.textContent = timeAgo(v.at);
    text.append(title, label, when);
    if (v.shot) {
      const pic = document.createElement('img');
      pic.className = 'version-shot';
      pic.loading = 'lazy';
      pic.alt = `How version ${v.number} looked`;
      pic.src = `/api/shots/${v.id}?k=${encodeURIComponent(v.shot)}`;
      li.append(pic);
    }
    li.append(text);
    if (i === 0) {
      const now = document.createElement('span');
      now.className = 'now';
      now.textContent = 'Current';
      li.append(now);
    } else {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'ghost small';
      b.textContent = 'Restore';
      b.disabled = busy;
      b.addEventListener('click', () => {
        bubble('you', `Go back to version ${v.number}`);
        runAction('/api/restore', { id: v.id });
      });
      li.append(b);
    }
    list.append(li);
  });
  $('undoBtn').disabled = busy || versions.length < 2;
}
// ----- Limits: one button at the top shows how much of your Claude plan is used; pressing it shows
// every limit Petalship relies on, in plain words, with tips on when to do what -----
const resetTime = (p) => {
  if (!p || !p.resetsAt) return '';
  const d = new Date(p.resetsAt);
  const day = d.toDateString() !== new Date().toDateString() ? `${d.toLocaleDateString([], { weekday: 'short' })} ` : '';
  return day + d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
};
let lastPlan = null;
function drawPlan(p) {
  lastPlan = p || null;
  const meter = $('planMeter');
  meter.hidden = false;
  if (!p || (p.resetsAt && p.resetsAt < Date.now())) {
    delete meter.dataset.state;
    $('planText').textContent = 'Limits';
    $('planBar').hidden = true;
    return;
  }
  const when = resetTime(p);
  const used = Number.isFinite(p.used) ? Math.min(1, p.used) : null;
  let text;
  if (p.status === 'rejected') text = `Limit reached${when ? ` · back at ${when}` : ''}`;
  else if (used !== null) text = `${Math.round(used * 100)}% used${when ? ` · resets ${when}` : ''}`;
  else if (p.status === 'allowed_warning') text = `Getting close${when ? ` · resets ${when}` : ''}`;
  else text = 'Limits: fine';
  meter.dataset.state = p.status;
  // Short on the bar; the whole line shows on hover.
  $('planText').textContent = p.status === 'rejected' ? 'Limit reached' : used !== null ? `${Math.round(used * 100)}%` : p.status === 'allowed_warning' ? 'Getting close' : 'Limits';
  meter.dataset.tip = `Your limits: ${text}`;
  meter.setAttribute('aria-label', meter.dataset.tip);
  $('planBar').hidden = used === null;
  if (used !== null) $('planFill').style.width = `${Math.max(8, Math.round(used * 100))}%`;
}

// What to do now, and when, so the limits go further. The first tip depends on how much is left.
function limitTips(l) {
  const tips = [];
  const p = l && l.claude;
  const used = p && Number.isFinite(p.used) ? p.used : null;
  const when = resetTime(p);
  if (p && p.status === 'rejected') {
    tips.push(`You've reached your Claude limit. It comes back ${when ? `at ${when}` : 'soon'}. Until then, try your app in the preview and note what to change next.`);
  } else if ((used !== null && used >= 0.7) || (p && p.status === 'allowed_warning')) {
    tips.push(`You've used most of this 5-hour window. Save big changes for ${when ? `after ${when}` : 'after it resets'}, and keep to quick questions until then.`);
  } else if (used !== null && used < 0.3) {
    tips.push(`Plenty left${when ? ` until ${when}` : ''}, so now is a good time for a big change.`);
  }
  tips.push('Put several small changes in one message. One request uses less than several.');
  tips.push('For a big feature, start in Plan. Claude then builds it once, instead of in several tries.');
  tips.push('Start your biggest change right after your limit resets, with the full 5 hours ahead.');
  if (l && l.codespace) tips.push(`Close this tab when you're done. The codespace switches off after ${l.codespace.idleMinutes} minutes without use, which saves your free hours.`);
  return tips;
}

function limitRow({ name, value, used = null, note, state }) {
  const row = document.createElement('section');
  row.className = 'limit-row';
  if (state) row.dataset.state = state;
  const top = document.createElement('div');
  top.className = 'limit-top';
  const b = document.createElement('b');
  b.textContent = name;
  const v = document.createElement('span');
  v.textContent = value;
  top.append(b, v);
  row.append(top);
  if (used !== null) {
    const bar = document.createElement('div');
    bar.className = 'limit-bar';
    const fill = document.createElement('i');
    fill.style.width = `${Math.max(2, Math.round(Math.min(1, used) * 100))}%`;
    bar.append(fill);
    row.append(bar);
  }
  if (note) {
    const n = document.createElement('p');
    n.textContent = note;
    row.append(n);
  }
  return row;
}

function drawLimits(l) {
  const rows = $('limitRows');
  rows.textContent = '';
  const p = l && l.claude;
  const used = p && Number.isFinite(p.used) ? Math.min(1, p.used) : null;
  const when = resetTime(p);
  rows.append(limitRow({
    name: `Claude plan · ${p ? p.window : '5-hour'} limit`,
    value: !p ? 'No reading yet' : p.status === 'rejected' ? 'Used up' : used !== null ? `${Math.round(used * 100)}% used` : p.status === 'allowed_warning' ? 'Getting close' : 'Fine for now',
    used: p && p.status === 'rejected' ? 1 : used,
    state: p ? p.status : undefined,
    note: p
      ? `${when ? `Starts again at ${when}. ` : ''}It's shared with Claude on the web and in the app. Anthropic may also set weekly caps.`
      : 'It shows after your first request. Your Claude plan gives a set amount of work every 5 hours, shared with Claude on the web and in the app.',
  }));
  if (l && l.codespace) {
    const c = l.codespace;
    const on = c.onForMinutes < 60 ? `${c.onForMinutes} minutes` : `${Math.floor(c.onForMinutes / 60)} h ${c.onForMinutes % 60} min`;
    rows.append(limitRow({
      name: 'Codespace time · this month',
      value: `About ${c.hoursPerMonth} free hours`,
      note: `On this ${c.cores}-core machine. This session has been on for ${on}. GitHub's billing page shows your exact total.`,
    }));
  }
  if (l && l.supabase) {
    rows.append(limitRow({
      name: 'Database · Supabase free',
      value: `${l.supabase.activeProjects} apps, ${l.supabase.databaseMb} MB each`,
      note: 'A free database pauses after a week with little use. Supabase emails you first, and you can wake it up.',
    }));
  }
  if (l && l.vercel) {
    rows.append(limitRow({
      name: 'Hosting · Vercel free',
      value: `${l.vercel.dataTransferGb} GB a month`,
      note: 'Of data sent to your visitors. Plenty for a small app.',
    }));
  }
  const tips = $('limitTips');
  tips.textContent = '';
  for (const t of limitTips(l)) {
    const li = document.createElement('li');
    li.textContent = t;
    tips.append(li);
  }
}

$('planMeter').addEventListener('click', async () => {
  drawLimits({ claude: lastPlan });
  $('limits').hidden = false;
  const l = await getJson('/api/limits');
  if (l && !$('limits').hidden) drawLimits(l);
});
$('limitsClose').addEventListener('click', () => { $('limits').hidden = true; });

// ----- Security check: before every Publish and Go live, on request, and once a month -----
// The shield in the top bar shows how the last check went. The panel lists each check and what
// to fix; "Fix them with Claude" asks Claude to fix the list, then checks again.
let security = null;        // the last full result
let securityBrief = null;   // what the state says: { at, counts, due, never, wentPublic }
let securityRetry = null;   // after a blocked Publish or Go live: the same action, risks accepted
let securityAutoRan = false;
const SEC_LABEL = { keys: 'Keys', browser: 'Browser', database: 'Database', probe: 'Stranger', people: 'Other people\'s data', addons: 'Add-ons' };
// Problems with who can see or change data are fixed by Claude straight away, before a Publish or
// Go live goes on; the check then runs again, and only stops you if something is still open.
const AUTO_FIX = new Set(['database', 'people', 'probe']);
let autoFixAllowed = false;  // true during the first try of a Publish or Go live
let pendingAutoFix = null;   // findings to hand Claude once that try ends
function agoText(at) {
  const mins = Math.round((Date.now() - new Date(at).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} minute${mins === 1 ? '' : 's'} ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} day${days === 1 ? '' : 's'} ago`;
}
function drawSecurityButton() {
  const btn = $('securityBtn');
  const s = security || securityBrief;
  btn.hidden = !s;
  if (!s) return;
  const counts = s.counts || null;
  const due = securityBrief ? securityBrief.due && !security : false;
  let state = 'none';
  let text = 'Security';
  if (counts && counts.fix) { state = 'fix'; text = `${counts.fix} to fix`; }
  else if (s.at && !due) { state = 'ok'; text = counts && counts.warn ? 'Secure · notes' : 'Secure'; }
  else if (s.at && due) { state = 'due'; text = 'Check due'; }
  btn.dataset.state = state;
  $('securityText').textContent = text;
  btn.dataset.tip = s.at ? `Security: ${text.toLowerCase()}, checked ${agoText(s.at)}` : 'Security check: not run yet';
  btn.setAttribute('aria-label', btn.dataset.tip);
}
function drawSecurity() {
  const s = security;
  $('secWhen').textContent = s && s.at ? `Last checked ${agoText(s.at)}${s.counts ? `: ${s.counts.fix ? `${s.counts.fix} to fix` : 'nothing to fix'}${s.counts.warn ? `, ${s.counts.warn} worth a look` : ''}` : ''}.` : 'Not checked yet. Press Check now: it takes under a minute and changes nothing.';
  const list = $('secChecks');
  list.textContent = '';
  for (const c of (s && s.checks) || []) {
    const li = document.createElement('li');
    li.dataset.state = c.fix ? 'fix' : c.warn ? 'warn' : c.skipped ? 'skip' : 'ok';
    const mark = document.createElement('span');
    mark.className = 'sec-mark';
    mark.textContent = c.fix ? String(c.fix) : c.warn ? '!' : c.skipped ? '–' : '✓';
    const body = document.createElement('div');
    const name = document.createElement('strong');
    name.textContent = c.name;
    body.append(name);
    if (c.skipped && !c.fix && !c.warn) { const n = document.createElement('p'); n.textContent = c.skipped; body.append(n); }
    li.append(mark, body);
    list.append(li);
  }
  const found = (s && s.findings) || [];
  const fl = $('secFindings');
  fl.textContent = '';
  $('secFindingsHead').hidden = !found.length;
  $('secFindingsHead').textContent = found.some((f) => f.level === 'fix') ? 'What to fix' : 'Worth a look';
  for (const f of found) {
    const li = document.createElement('li');
    li.dataset.level = f.level;
    const tag = document.createElement('span');
    tag.className = 'sec-tag';
    tag.textContent = f.level === 'fix' ? 'Fix' : 'Worth a look';
    const title = document.createElement('strong');
    title.textContent = f.title;
    const why = document.createElement('p');
    why.textContent = f.why;
    li.append(tag, title, why);
    if (f.file) { const where = document.createElement('small'); where.textContent = `${SEC_LABEL[f.area] || ''}${f.file ? ` · ${f.file}` : ''}`; li.append(where); }
    fl.append(li);
  }
  $('secFix').hidden = !found.length;
  $('secFix').textContent = found.some((f) => f.level === 'fix') ? 'Fix them with Claude' : 'Tidy these up with Claude';
  $('secBlocked').hidden = !securityRetry;
  $('secAnyway').hidden = !securityRetry;
  $('secRun').disabled = busy;
  $('secFix').disabled = busy;
}
function showSecurity(open = true) {
  if (open) { drawSecurity(); $('security').hidden = false; } else { $('security').hidden = true; securityRetry = null; }
}
// A short note in the chat after each check, with a way into the list.
function securityNote(result, blocked) {
  const div = document.createElement('div');
  div.className = 'msg builder sec-note';
  const fix = result.counts.fix;
  const warn = result.counts.warn;
  const p = document.createElement('p');
  p.textContent = fix
    ? `Security check: ${fix === 1 ? 'one thing' : `${fix} things`} to fix${warn ? ` and ${warn} worth a look` : ''}.${blocked ? ' Nothing was sent yet.' : ''}`
    : `Security check: nothing to fix${warn ? `, ${warn === 1 ? 'one thing' : `${warn} things`} worth a look` : ''}. All ${result.checks.length} checks ran.`;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'ghost small';
  btn.textContent = fix ? 'See what to fix' : 'See the checks';
  btn.addEventListener('click', () => showSecurity(true));
  div.dataset.state = fix ? 'fix' : 'ok';
  div.append(p, btn);
  log.append(div);
  log.scrollTop = log.scrollHeight;
}
function onSecurity(ev) {
  security = ev.result;
  securityBrief = { ...(securityBrief || {}), at: ev.result.at, counts: ev.result.counts, due: false, never: false };
  drawSecurityButton();
  const autoFix = ev.blocked && autoFixAllowed ? ev.result.findings.filter((f) => f.level === 'fix' && AUTO_FIX.has(f.area)) : [];
  if (autoFix.length) { pendingAutoFix = autoFix; return; }
  securityNote(ev.result, ev.blocked);
  if (ev.blocked) { securityRetry = lastPublishAction; showSecurity(true); }
  else if (!$('security').hidden) drawSecurity();
}
function securityFixText(findings) {
  const list = findings.slice(0, 12).map((f, i) => `${i + 1}. ${f.title}${f.file ? ` (${f.file})` : ''}. ${f.fix}`);
  return ['Fix these problems from the security check. Keep the app looking and working the same for the people who should use it.', ...list].join('\n');
}
let lastPublishAction = null;
// Runs a Publish or Go live. If the security check stops it over who can see or change data,
// Claude fixes that, and the same action runs once more (and stops for real if it's still open).
async function publishWithFixes(run) {
  autoFixAllowed = true;
  pendingAutoFix = null;
  try { await run(); } finally { autoFixAllowed = false; }
  const fix = pendingAutoFix;
  pendingAutoFix = null;
  if (!fix) return;
  const n = fix.length;
  bubble('builder', `Before sending, the security check found ${n === 1 ? 'a problem' : `${n} problems`} with who can see or change data, for example: ${fix[0].title}. I'm asking Claude to fix ${n === 1 ? 'it' : 'them'} now, so each person only reaches their own data. Then I'll check again.`);
  await runAction('/api/chat', { text: autoFixText(fix), mode: 'build', page: previewPath });
  await run();
}
function autoFixText(findings) {
  return [
    securityFixText(findings),
    'Each person should only see and change their own data, unless the app is clearly meant to share it (like a public menu or price list, which stays readable by everyone). Fix the rules with a new migration in supabase/migrations. Keep the app working the same for the people who should use it, and tell me in one or two plain sentences what you changed.',
  ].join('\n');
}
$('securityBtn').addEventListener('click', async () => {
  if (!security) { const full = await getJson('/api/security'); if (full && full.at) security = full; }
  showSecurity(true);
});
$('secClose').addEventListener('click', () => showSecurity(false));
$('secRun').addEventListener('click', () => { showSecurity(false); runAction('/api/security'); });
$('secFix').addEventListener('click', async () => {
  const findings = (security && security.findings) || [];
  if (!findings.length) return;
  showSecurity(false);
  const text = securityFixText(findings);
  bubble('you', `Fix the ${findings.length === 1 ? 'problem' : `${findings.length} problems`} the security check found`);
  await runAction('/api/chat', { text, mode: 'build', page: previewPath });
  await runAction('/api/security');
});
$('secAnyway').addEventListener('click', () => {
  const retry = securityRetry;
  showSecurity(false);
  if (retry) retry();
});
// Once a month, by itself: when you open an app that's been published and its last check is old.
function maybeMonthlyCheck(s) {
  securityBrief = s.security || null;
  drawSecurityButton();
  if (securityAutoRan || !securityBrief || !securityBrief.due || !securityBrief.wentPublic) return;
  if (busy || s.status !== 'ready') return;
  securityAutoRan = true;
  bubble('builder', 'It has been a month since the last security check, so I\'m running it now. It only reads; nothing changes.');
  runAction('/api/security');
}

// ----- Before and after: drag across to compare a change with the version before it -----
async function showCompare({ before, after }) {
  const find = () => [versions.find((v) => v.id === before), versions.find((v) => v.id === after)];
  let [vb, va] = find();
  // Pressed right after the reply: the history list may not have caught up yet.
  if (!vb || !va || !vb.shot || !va.shot) { await refresh(); [vb, va] = find(); }
  if (!vb || !va || !vb.shot || !va.shot) { bubble('builder', 'The pictures for that change are no longer in the history.', { kind: 'error' }); return; }
  $('compareBefore').src = `/api/shots/${vb.id}?k=${encodeURIComponent(vb.shot)}`;
  $('compareAfter').src = `/api/shots/${va.id}?k=${encodeURIComponent(va.shot)}`;
  $('compareRange').value = '50';
  setCompare(50);
  $('compareTitle').textContent = `Version ${vb.number} and version ${va.number}`;
  // Undo only makes sense for the latest change.
  $('compareUndo').hidden = versions.at(-1) !== va;
  $('compareUndo').disabled = busy;
  $('compare').hidden = false;
  $('compareRange').focus();
}
function setCompare(pct) {
  $('compareBeforeWrap').style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
  $('compareLine').style.left = `${pct}%`;
}
$('compareRange').addEventListener('input', () => setCompare(Number($('compareRange').value)));
$('compareStage').addEventListener('pointerdown', (e) => {
  const stage = $('compareStage');
  const move = (ev) => {
    const r = stage.getBoundingClientRect();
    const pct = Math.max(0, Math.min(100, ((ev.clientX - r.left) / r.width) * 100));
    $('compareRange').value = String(Math.round(pct));
    setCompare(pct);
  };
  move(e);
  stage.setPointerCapture(e.pointerId);
  stage.onpointermove = move;
  stage.onpointerup = () => { stage.onpointermove = null; };
});
$('compareKeep').addEventListener('click', () => { $('compare').hidden = true; });
$('compareUndo').addEventListener('click', () => { $('compare').hidden = true; $('undoBtn').click(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('compare').hidden) { e.preventDefault(); $('compare').hidden = true; } });

// ----- Files: everything the builder made, like Lovable's files area -----
function renderFiles() {
  const list = $('fileList');
  list.replaceChildren();
  $('filesEmpty').hidden = madeFiles.length > 0;
  for (const f of madeFiles) {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const title = document.createElement('b');
    title.textContent = f.name;
    const label = document.createElement('span');
    label.textContent = `Video · ${f.seconds}s of ${f.page}${f.mb ? ` · ${f.mb} MB` : ''}`;
    const when = document.createElement('small');
    when.textContent = timeAgo(f.at);
    text.append(title, label, when);
    const play = document.createElement('button');
    play.type = 'button'; play.className = 'ghost small'; play.textContent = 'Play';
    play.addEventListener('click', () => {
      const open = li.querySelector('video');
      if (open) { open.remove(); play.textContent = 'Play'; return; }
      const v = document.createElement('video');
      v.controls = true; v.autoplay = true; v.playsInline = true;
      v.src = `/api/videos/${encodeURIComponent(f.name)}`;
      li.append(v);
      play.textContent = 'Hide';
    });
    const dl = document.createElement('a');
    dl.className = 'ghost small button-link'; dl.textContent = 'Download';
    dl.href = `/api/videos/${encodeURIComponent(f.name)}?download`;
    dl.setAttribute('download', f.name);
    const del = document.createElement('button');
    del.type = 'button'; del.className = 'ghost small'; del.textContent = 'Delete';
    del.addEventListener('click', async () => {
      if (!window.confirm(`Delete ${f.name}? This can't be undone.`)) return;
      del.disabled = true;
      const res = await fetch('/api/files/delete', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ name: f.name }) });
      if (!res.ok) { del.disabled = false; bubble('builder', (await res.json().catch(() => ({}))).error || 'Could not delete it.', { kind: 'error' }); return; }
      await refresh();
    });
    li.append(text, play, dl, del);
    list.append(li);
  }
}
function showFiles(open) {
  if (open && document.body.classList.contains('chat-collapsed')) setCollapsed(false);
  if (open) { showHistory(false); showProjects(false); }
  $('files').hidden = !open;
  $('filesBtn').setAttribute('aria-expanded', String(open));
  if (open) renderFiles();
}

function showHistory(open) {
  if (open && document.body.classList.contains('chat-collapsed')) setCollapsed(false);
  if (open && !$('files').hidden) showFiles(false);
  if (open) showProjects(false);
  $('history').hidden = !open;
  $('historyBtn').setAttribute('aria-expanded', String(open));
  if (open) renderHistory();
}

function setPreview(url) {
  if (!url) return;
  const frame = $('frame');
  $('openTab').href = url;
  $('empty').hidden = true;
  if (frame.dataset.src === url) return;
  frame.dataset.src = url;
  checkPreview(url);
}

// In a codespace the preview has its own private web address. GitHub signs this browser in to it
// only in a whole window, never inside the builder's frame (there it shows "github.com refused to
// connect"). So check first, and if needed show one button that opens GitHub's check in a small
// window of its own. GitHub's sign-in lasts a few hours, so the check runs again now and then.
const isLocalPage = () => ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
let previewCheck = 0;
async function previewSignedIn(origin) {
  try {
    const res = await fetch(`${origin}/__builder/ping`, { credentials: 'include', cache: 'no-store' });
    return res.ok && (await res.json()).ok === true;
  } catch { return false; }
}
// Opens GitHub's check in a small window of its own (never this tab), watches for it to finish,
// then closes that window and shows the app. GitHub's page can sit on "getting your codespace
// ready" after it has already let this browser in, so the builder checks for itself.
let connectWindow = null;
let connectWatch = null;
function connectPreview() {
  const origin = previewOrigin();
  if (!origin) return;
  clearInterval(connectWatch);
  connectWindow = window.open(`${origin}/__builder/connect`, 'petalship-preview', 'popup,width=520,height=640');
  if (!connectWindow) { connectWindow = null; window.open(`${origin}/__builder/connect`, '_blank'); }
  const started = Date.now();
  connectWatch = setInterval(async () => {
    const closed = !connectWindow || connectWindow.closed;
    const ok = await previewSignedIn(origin);
    if (ok) {
      clearInterval(connectWatch);
      try { if (connectWindow && !connectWindow.closed) connectWindow.close(); } catch { /* already gone */ }
      connectWindow = null;
      if ($('frame').dataset.src) checkPreview($('frame').dataset.src, true);
    } else if ((closed && Date.now() - started > 5000) || Date.now() - started > 3 * 60000) {
      clearInterval(connectWatch);
    }
  }, 1500);
}
async function checkPreview(url, reload = false) {
  const frame = $('frame');
  const origin = previewOrigin();
  const check = ++previewCheck;
  if (isLocalPage() || !origin || origin === location.origin) { $('previewConnect').hidden = true; frame.src = url; return; }
  const ok = await previewSignedIn(origin);
  if (check !== previewCheck) return; // a newer preview took over
  if (ok) {
    $('previewConnect').hidden = true;
    if (reload || frame.getAttribute('src') !== url) frame.src = url;
    return;
  }
  // Not signed in to the preview yet: one button, which opens GitHub's check in its own window.
  frame.removeAttribute('src');
  $('previewConnect').hidden = false;
}
setInterval(() => { if (!document.hidden && $('frame').dataset.src) checkPreview($('frame').dataset.src); }, 10 * 60000);

// A question in a plan may end with its choices in brackets: "Which style? [Warm | Minimal]".
// Those become buttons to tap; the rest of the plan reads like any other message.
const CHOICES = /\s*\[([^\[\]]*\|[^\[\]]*)\]\s*$/;
function planParts(text) {
  const questions = [];
  const lines = String(text || '').replace(/\r/g, '').split('\n').map((line) => {
    if (!/^\s*(?:[-*•]|\d+[.)])\s+/.test(line)) return line;
    const m = line.match(CHOICES);
    const choices = m ? m[1].split('|').map((c) => c.trim()).filter(Boolean).slice(0, 4) : [];
    questions.push(choices.length >= 2 ? { choices, topic: (line.match(/\*\*([^*]+?):?\*\*/) || [])[1] || '' } : null);
    return m && choices.length >= 2 ? line.replace(CHOICES, '') : line;
  });
  return { text: lines.join('\n'), questions };
}
function planCard(text, cost, share) {
  for (const old of document.querySelectorAll('.plan-card .plan-actions button, .plan-card .plan-choice')) old.disabled = true; // only the newest plan can be built
  const div = document.createElement('div');
  div.className = 'msg claude plan-card';
  const head = document.createElement('div');
  head.className = 'who';
  head.textContent = 'Plan';
  let current = text;
  const answers = new Map();
  const body = document.createElement('div');
  body.className = 'body rich';
  const draw = () => {
    const { text: shown, questions } = planParts(current);
    body.textContent = '';
    body.append(richText(shown));
    // List items come out in the same order as the plan's bullet and numbered lines.
    const items = body.querySelectorAll('li');
    questions.forEach((q, i) => {
      if (!q || !items[i]) return;
      const label = q.topic || items[i].textContent.replace(/\?.*$/s, '').slice(0, 40);
      const row = document.createElement('div');
      row.className = 'plan-choices';
      row.setAttribute('role', 'group');
      row.setAttribute('aria-label', label);
      for (const choice of q.choices) {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'plan-choice';
        b.textContent = choice;
        b.setAttribute('aria-pressed', String(answers.get(label) === choice));
        b.addEventListener('click', () => {
          if (answers.get(label) === choice) answers.delete(label); else answers.set(label, choice);
          for (const other of row.querySelectorAll('button')) other.setAttribute('aria-pressed', String(answers.get(label) === other.textContent));
        });
        row.append(b);
      }
      items[i].append(row);
    });
  };
  draw();
  // Editing is still there, one tap away, instead of a box inside the chat.
  const box = document.createElement('textarea');
  box.setAttribute('aria-label', 'The plan');
  box.className = 'plan-edit';
  box.hidden = true;
  const fit = () => { box.style.height = 'auto'; box.style.height = `${box.scrollHeight + 2}px`; };
  box.addEventListener('input', fit);
  const ask = document.createElement('p');
  ask.className = 'ask';
  ask.textContent = 'Would you like me to build this plan?';
  const row = document.createElement('div');
  row.className = 'plan-actions';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'primary build-plan';
  go.textContent = 'Yes, build it';
  const edit = document.createElement('button');
  edit.type = 'button';
  edit.className = 'ghost edit-plan';
  edit.textContent = 'Edit plan';
  edit.setAttribute('aria-pressed', 'false');
  const stopEditing = () => {
    if (box.hidden) return;
    current = box.value;
    box.hidden = true;
    body.hidden = false;
    edit.textContent = 'Edit plan';
    edit.setAttribute('aria-pressed', 'false');
    draw();
  };
  edit.addEventListener('click', () => {
    if (!box.hidden) return stopEditing();
    box.value = current;
    box.hidden = false;
    body.hidden = true;
    edit.textContent = 'Done editing';
    edit.setAttribute('aria-pressed', 'true');
    fit();
    box.focus();
  });
  go.addEventListener('click', () => {
    if (busy) return;
    stopEditing();
    if (!current.trim()) {
      bubble('builder', 'The plan is empty. Write what to build in it, or press Keep planning.', { kind: 'error' });
      return;
    }
    for (const b of div.querySelectorAll('.plan-actions button, .plan-choice')) b.disabled = true;
    setMode('build');
    const picked = [...answers].map(([q, a]) => `- ${q}: ${a}`).join('\n');
    bubble('you', picked ? `Build this plan, with my answers:\n${picked}` : 'Build this plan');
    const plan = planParts(current).text.trim();
    const note = picked ? `\n\nMy answers to your questions:\n${picked}\nFor anything I didn't answer, pick a sensible default.` : '\n\nFor any question I didn\'t answer, pick a sensible default.';
    runAction('/api/chat', { text: `Build this plan:\n\n${plan}${note}`, mode: 'build', page: previewPath });
  });
  const more = document.createElement('button');
  more.type = 'button';
  more.className = 'ghost';
  more.textContent = 'Keep planning';
  more.addEventListener('click', () => {
    setMode('plan');
    $('input').placeholder = 'What should change in the plan?';
    $('input').focus();
  });
  row.append(go, edit, more);
  div.append(head, body, box, ask, row);
  const c = costLine(cost, share);
  if (c) div.append(c);
  log.append(div);
  // Keep the whole card, buttons included, in view above the message box.
  requestAnimationFrame(() => { log.scrollTop = log.scrollHeight; });
  log.scrollTop = log.scrollHeight;
  return div;
}

// Claude writes light Markdown (**bold**, lists, `code`). Show it as formatted text, never as raw
// asterisks, and build it from DOM nodes only, so nothing in a reply can run as HTML.
function richText(text) {
  const frag = document.createDocumentFragment();
  let list = null;
  let para = [];
  const flush = () => {
    if (!para.length) return;
    const p = document.createElement('p');
    inlineText(p, para.join('\n'));
    frag.append(p);
    para = [];
  };
  for (const raw of String(text || '').replace(/\r/g, '').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const bullet = line.match(/^\s*[-*•]\s+(.*)$/);
    const num = line.match(/^\s*(\d+)[.)]\s+(.*)$/);
    const head = line.match(/^#{1,6}\s+(.*)$/);
    if (!line.trim()) { flush(); list = null; continue; }
    if (bullet || num) {
      flush();
      const tag = bullet ? 'ul' : 'ol';
      if (!list || list.tagName.toLowerCase() !== tag) {
        list = document.createElement(tag);
        if (num && Number(num[1]) !== 1) list.start = Number(num[1]);
        frag.append(list);
      }
      const li = document.createElement('li');
      inlineText(li, bullet ? bullet[1] : num[2]);
      list.append(li);
      continue;
    }
    list = null;
    if (head) {
      flush();
      const h = document.createElement('p');
      h.className = 'md-head';
      inlineText(h, head[1]);
      frag.append(h);
      continue;
    }
    para.push(line);
  }
  flush();
  return frag;
}
function inlineText(el, text) {
  const re = /(\*\*|__)(.+?)\1|`([^`\n]+)`|(?<![\w*])\*(?![\s*])([^*\n]+?)\*(?![\w*])/g;
  let last = 0;
  let m;
  while ((m = re.exec(text))) {
    if (m.index > last) el.append(text.slice(last, m.index));
    let node;
    if (m[2] !== undefined) { node = document.createElement('strong'); inlineText(node, m[2]); }
    else if (m[3] !== undefined) { node = document.createElement('code'); node.textContent = m[3]; }
    else { node = document.createElement('em'); node.textContent = m[4]; }
    el.append(node);
    last = re.lastIndex;
  }
  if (last < text.length) el.append(text.slice(last));
}

function bubble(role, text, extra = {}) {
  if (role === 'claude' && extra.kind === 'plan') return planCard(text, extra.cost, extra.share);
  const div = document.createElement('div');
  div.className = `msg ${role}${extra.kind ? ` ${extra.kind}` : ''}`;
  const who = document.createElement('div');
  who.className = 'who';
  who.textContent = role === 'you' ? 'You' : role === 'claude' ? 'Claude' : 'Builder';
  const body = document.createElement('div');
  body.className = 'body';
  if (role === 'you') body.textContent = text;
  else { body.classList.add('rich'); body.append(richText(text)); }
  div.append(who);
  if (extra.pictures && extra.pictures.length) {
    const row = document.createElement('div');
    row.className = 'msg-pics';
    for (const src of extra.pictures) { const im = document.createElement('img'); im.src = src; im.alt = 'Attached picture'; row.append(im); }
    div.append(row);
  }
  const names = role === 'you' && Array.isArray(extra.files) ? extra.files : [];
  if (names.length) {
    for (const n of names) { const tag = document.createElement('div'); tag.className = 'picked-tag'; tag.textContent = `📎 ${n}`; div.append(tag); }
  } else if (extra.images && !(extra.pictures && extra.pictures.length)) {
    const tag = document.createElement('div');
    tag.className = 'picked-tag';
    tag.textContent = `${extra.images} file${extra.images === 1 ? '' : 's'} attached`;
    div.append(tag);
  }
  if (extra.picked) {
    const tag = document.createElement('div');
    tag.className = 'picked-tag';
    tag.textContent = `⌖ ${extra.picked}`;
    div.append(tag);
  }
  div.append(body);
  if (role !== 'you' && extra.files && extra.files.length) {
    const files = document.createElement('div');
    files.className = 'files';
    files.textContent = `${extra.version ? `Version ${extra.version} · ` : ''}Changed: ${extra.files.join(', ')}`;
    files.title = extra.files.join('\n');
    div.append(files);
  }
  for (const v of extra.videos || []) div.append(videoCard(v));
  if (extra.compare && extra.compare.before && extra.compare.after) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'ghost small compare-btn';
    b.textContent = '⇆ Before and after';
    b.addEventListener('click', () => showCompare(extra.compare));
    div.append(b);
  }
  const c = costLine(extra.cost, extra.share);
  if (c) div.append(c);
  // Restore data: puts a table back the way it was before a change Petalship saved a copy for.
  const saved = Array.isArray(extra.backups) ? extra.backups : [];
  for (const b of saved) {
    const r = document.createElement('button');
    r.type = 'button';
    r.className = 'ghost small guide-link';
    r.textContent = saved.length === 1 ? 'Restore data' : `Restore ${b.table}`;
    r.addEventListener('click', () => {
      if (busy) return;
      if (!window.confirm(`Put ${b.table} back the way it was before this change?\n\nFields and rows the change deleted come back, and changed values go back to what they were. Anything added since stays.`)) return;
      runAction('/api/database/restore', { id: b.id });
    });
    div.append(r);
  }
  if (extra.url && /^https?:\/\//i.test(extra.url)) {
    const a = document.createElement('a');
    a.href = extra.url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = extra.url.includes('/compare/') ? 'Finish on GitHub' : 'View pull request';
    div.append(a);
  }
  // Tap-to-try ideas, only under the newest reply.
  for (const old of log.querySelectorAll('.ideas')) old.remove();
  if (extra.ideas && extra.ideas.length) {
    const row = document.createElement('div');
    row.className = 'ideas';
    const label = document.createElement('span');
    label.textContent = 'Try next';
    row.append(label);
    for (const idea of extra.ideas) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'idea';
      b.textContent = idea;
      b.addEventListener('click', () => {
        if (busy) return;
        row.remove();
        setMode('build');
        bubble('you', idea);
        runAction('/api/chat', { text: idea, mode: 'build', page: previewPath });
      });
      row.append(b);
    }
    div.append(row);
  }
  log.append(div);
  log.scrollTop = log.scrollHeight;
  return div;
}

// Progress you can follow without knowing how apps are made. A change goes through four stages
// (understand, change, check, save) shown as a row that fills in; under it, what Claude is thinking
// right now and each step in plain words, with the file's own name small beside it. A clock counts
// up so a long step never looks stuck. It appears the moment you press Send, and when the work ends
// it folds into one line ("Done in 34s · 9 steps") that opens to show every step.
const STAGES = [
  ['understand', 'Understand'],
  ['change', 'Make the change'],
  ['check', 'Check it works'],
  ['save', 'Save a version'],
];
const stepClock = (secs) => (secs < 60 ? `${secs}s` : `${Math.floor(secs / 60)}m ${String(secs % 60).padStart(2, '0')}s`);

function activityBox({ first = 'Starting', stages = false } = {}) {
  const box = document.createElement('details');
  box.className = 'activity';
  box.open = true;
  const head = document.createElement('summary');
  const now = document.createElement('span');
  now.className = 'now';
  const time = document.createElement('span');
  time.className = 'time';
  head.append(now, time);
  box.append(head);

  let row = null;
  const stageEls = new Map();
  if (stages) {
    row = document.createElement('ol');
    row.className = 'stages';
    row.setAttribute('aria-label', 'Stages');
    STAGES.forEach(([id, label], i) => {
      const li = document.createElement('li');
      li.dataset.stage = id;
      const dot = document.createElement('span');
      dot.className = 'dot';
      dot.textContent = String(i + 1);
      const name = document.createElement('span');
      name.textContent = label;
      li.append(dot, name);
      row.append(li);
      stageEls.set(id, li);
    });
    box.append(row);
  }

  const thought = document.createElement('p');
  thought.className = 'thought';
  thought.hidden = true;
  const hint = document.createElement('p');
  hint.className = 'hint';
  hint.hidden = true;
  const list = document.createElement('ol');
  list.className = 'steps';
  box.append(thought, list, hint);
  log.append(box);

  const started = Date.now();
  let lastStep = Date.now();
  let steps = 0;
  let stage = -1;
  let current = null;
  let finished = false;
  const order = STAGES.map(([id]) => id);
  const setStage = (id) => {
    const i = order.indexOf(id);
    if (!stages || i < 0 || i < stage) return; // stages only move forward (a fix after a check stays in Check)
    stage = i;
    order.forEach((sid, j) => {
      const li = stageEls.get(sid);
      li.classList.toggle('done', j < i);
      li.classList.toggle('on', j === i);
      if (j === i) li.setAttribute('aria-current', 'step'); else li.removeAttribute('aria-current');
    });
  };
  const slowHint = (text) => {
    if (/add-ons/.test(text)) return 'Adding add-ons can take a minute or two. Nothing is stuck.';
    if (/preview/i.test(text)) return 'The preview takes a few seconds to wake up after a change.';
    return 'Still on it. Bigger changes can take a minute or two.';
  };
  // Keep the newest progress in view while it runs, unless you've scrolled up to read something.
  let follow = true;
  log.addEventListener('scroll', () => { if (!finished) follow = log.scrollHeight - log.scrollTop - log.clientHeight < 120; }, { passive: true });
  const keepInView = () => { if (follow && !finished) log.scrollTop = log.scrollHeight; };
  const tick = () => {
    keepInView();
    const secs = Math.floor((Date.now() - started) / 1000);
    time.textContent = stepClock(secs);
    const quiet = (Date.now() - lastStep) / 1000;
    hint.hidden = quiet < 20;
    if (!hint.hidden) hint.textContent = slowHint(now.textContent);
  };
  tick();
  const timer = setInterval(() => { if (!box.isConnected || finished) clearInterval(timer); else tick(); }, 1000);

  const add = (text, { detail = '', phase = '' } = {}) => {
    if (!text || finished) return;
    if (current && current.dataset.text === text && current.dataset.detail === (detail || '')) return;
    if (current) current.classList.add('done');
    steps += 1;
    lastStep = Date.now();
    now.textContent = text;
    const li = document.createElement('li');
    li.className = 'step';
    li.dataset.text = text;
    li.dataset.detail = detail || '';
    const t = document.createElement('span');
    t.textContent = text;
    li.append(t);
    if (detail && !text.includes(detail)) {
      const d = document.createElement('small');
      d.textContent = detail;
      li.append(d);
    }
    list.append(li);
    current = li;
    if (phase) setStage(phase);
    tick();
    keepInView();
    requestAnimationFrame(keepInView);
  };
  add(first, { phase: stages ? 'understand' : '' });

  return {
    add(text, extra) { add(text, extra || {}); },
    // Claude's own commentary: shown as what it's thinking now, not as a step.
    think(text) {
      if (!text || finished) return;
      thought.hidden = false;
      thought.textContent = text;
      lastStep = Date.now();
      tick();
      requestAnimationFrame(keepInView);
    },
    remove() { finished = true; clearInterval(timer); box.remove(); },
    done(ok = true) {
      if (finished) return;
      finished = true;
      clearInterval(timer);
      if (current) current.classList.add('done');
      if (stages && ok) { for (const li of stageEls.values()) { li.classList.add('done'); li.classList.remove('on'); li.removeAttribute('aria-current'); } }
      box.classList.add('finished');
      if (!ok) box.classList.add('failed');
      box.open = false;
      thought.hidden = true;
      hint.hidden = true;
      const secs = Math.max(1, Math.round((Date.now() - started) / 1000));
      now.textContent = ok ? `Done in ${stepClock(secs)}` : `Ended after ${stepClock(secs)}`;
      time.textContent = `${steps} step${steps === 1 ? '' : 's'}`;
    },
  };
}

async function runAction(path, body, { onRefused } = {}) {
  if (busy) return;
  chatRunning = path === '/api/chat' || path === '/api/add';
  setBusy(true);
  // Something shows the instant you press Send, before the builder has even answered.
  const building = path === '/api/chat' && (!body || !body.mode || body.mode === 'build');
  const talking = path === '/api/chat' && !building;
  const activity = activityBox({
    first: building ? 'Sending your request to Claude' : talking ? 'Sending your question to Claude' : path === '/api/security' ? 'Starting the security check' : 'Getting started',
    stages: building,
  });
  let ok = true;
  try {
    const res = await fetch(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Builder': '1' },
      body: JSON.stringify(body || {}),
    });
    if (!res.ok) {
      const out = await res.json().catch(() => ({}));
      // Some refusals are handled by the caller, like asking for a missing key.
      if (onRefused && onRefused(out)) { activity.remove(); return; }
      throw Object.assign(new Error(out.error || `Request failed (${res.status})`), { steps: out.steps, link: out.link, needs: out.needs });
    }
    // A change always ends with its answer. A stream that just stops means the connection dropped.
    const ends = ['/api/chat', '/api/add', '/api/resume', '/api/resume/drop'].includes(path);
    let ended = false;
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 1);
        if (line.trim()) {
          const ev = JSON.parse(line);
          if (['done', 'answer', 'error', 'stopped', 'restored'].includes(ev.type)) ended = true;
          if (ev.type === 'error' || ev.type === 'stopped') ok = false;
          handle(ev, activity);
        }
      }
    }
    if (ends && !ended) throw new TypeError('The connection dropped');
  } catch (err) {
    ok = false;
    const lost = err instanceof TypeError || /Failed to fetch|NetworkError|Load failed|network|aborted|terminated/i.test(String(err.message));
    if (lost && await reconnect(activity)) { reloadQuietly(); return; }
    if (lost) bubble('builder', 'I can\'t reach Petalship right now. Check your internet, and that your codespace is still on, then reload this page. Your app\'s files are kept.', { kind: 'error' });
    else guideBubble({ text: err.message, steps: err.steps, link: err.link, needs: err.needs });
  } finally {
    activity.done(ok);
    chatRunning = false;
    // Read the new state before saying it's finished, so the status never says Working once it's done.
    let s = null;
    try { s = await refresh(); } catch { /* the builder may be restarting */ }
    setBusy(false);
    if (s) setStatus(s.status);
    else if ($('status').dataset.state === 'working') setStatus('ready');
    setTimeout(runQueued, 0);
  }
}

// The connection dropped mid-change: a laptop going to sleep, a wifi blip, or Petalship restarting.
// Wait for Petalship to answer again (a few minutes at most), then show where things stand:
// the finished change, a change still running, or one that was cut off with a choice to finish it.
async function reconnect(activity) {
  activity.add('Reconnecting to Petalship', { phase: 'understand' });
  const until = Date.now() + 4 * 60000;
  while (Date.now() < until) {
    await new Promise((r) => setTimeout(r, 2500));
    let s = null;
    try {
      const res = await fetch('/api/state', { cache: 'no-store' });
      if (res.ok) s = await res.json();
    } catch { /* still away */ }
    if (!s) continue;
    // Back, and the change is still going (the laptop slept, but the codespace kept working).
    if (s.status === 'working') { activity.add('Reconnected. Claude is still working on it', { phase: 'change' }); continue; }
    return true;
  }
  return false;
}
// Redraw the chat from what Petalship saved, staying in the builder.
function reloadQuietly() {
  try { sessionStorage.setItem('ps.view', 'builder'); } catch { /* fine */ }
  location.reload();
}

// A change that stopped partway because Petalship restarted: offer to finish it or put it back.
function interruptedCard(cut) {
  const old = document.querySelector('.cut-card');
  if (old) old.remove();
  const div = document.createElement('div');
  div.className = 'msg builder plan-card cut-card';
  const head = document.createElement('div');
  head.className = 'who';
  head.textContent = 'This change stopped partway';
  const what = String(cut.text || '').startsWith('Build this plan:') ? 'Building your plan' : `"${String(cut.text || '').slice(0, 140)}${String(cut.text || '').length > 140 ? '…' : ''}"`;
  const p = document.createElement('p');
  p.textContent = `${what} was cut off because Petalship restarted. The files it had already written are kept.`;
  const row = document.createElement('div');
  row.className = 'plan-actions';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'primary';
  go.textContent = 'Finish it';
  const back = document.createElement('button');
  back.type = 'button';
  back.className = 'ghost';
  back.textContent = 'Put it back';
  const act = (path) => {
    if (busy) return;
    div.remove();
    setMode('build');
    runAction(path, {});
  };
  go.addEventListener('click', () => act('/api/resume'));
  back.addEventListener('click', () => act('/api/resume/drop'));
  row.append(go, back);
  div.append(head, p, row);
  log.append(div);
  log.scrollTop = log.scrollHeight;
}

// A database change that would delete, rename or reshape data the app already holds waits here
// for your OK. Go ahead saves a copy of those tables first, then makes the change; Cancel leaves
// the database as it is.
function dbConfirmCard(confirm) {
  for (const old of document.querySelectorAll('.db-card')) old.remove();
  if (!confirm || !confirm.hash) return;
  const div = document.createElement('div');
  div.className = 'msg builder plan-card db-card';
  const head = document.createElement('div');
  head.className = 'who';
  head.textContent = 'This change touches your data';
  div.append(head);
  const changes = Array.isArray(confirm.changes) ? confirm.changes : [];
  if (changes.length === 1) {
    const p = document.createElement('p');
    p.textContent = `It ${changes[0]}.`;
    div.append(p);
  } else {
    const p = document.createElement('p');
    p.textContent = 'It:';
    const ul = document.createElement('ul');
    for (const c of changes) { const li = document.createElement('li'); li.textContent = c; ul.append(li); }
    div.append(p, ul);
  }
  const tables = Array.isArray(confirm.tables) ? confirm.tables : [];
  const names = tables.length < 2 ? tables.join('') : `${tables.slice(0, -1).join(', ')} and ${tables.at(-1)}`;
  const safe = document.createElement('p');
  safe.textContent = `If you go ahead, I'll save a copy of ${names} first, so Restore data can put ${tables.length === 1 ? 'it' : 'them'} back. Cancel leaves your data as it is.`;
  div.append(safe);
  const row = document.createElement('div');
  row.className = 'plan-actions';
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'primary';
  go.textContent = 'Go ahead';
  const no = document.createElement('button');
  no.type = 'button';
  no.className = 'ghost';
  no.textContent = 'Cancel';
  const act = (path, body) => {
    if (busy) return;
    div.remove();
    runAction(path, body);
  };
  go.addEventListener('click', () => act('/api/database/confirm', { hash: confirm.hash }));
  no.addEventListener('click', () => act('/api/database/cancel', {}));
  row.append(go, no);
  div.append(row);
  log.append(div);
  log.scrollTop = log.scrollHeight;
}

// An error that needs the person: the reason, numbered steps, and a button to the right page.
function guideBubble(ev) {
  const steps = Array.isArray(ev.steps) ? ev.steps : [];
  const text = steps.length ? `${ev.text}\n\n${steps.map((st, i) => `${i + 1}. ${st}`).join('\n')}` : ev.text;
  const div = bubble('builder', text, { kind: 'error' });
  if (div && ev.link && /^https:\/\/supabase\.com\//.test(ev.link.url)) {
    const a = document.createElement('a');
    a.className = 'ghost small btn-link guide-link';
    a.href = ev.link.url; a.target = '_blank'; a.rel = 'noopener';
    a.textContent = ev.link.label;
    div.append(a);
  }
  if (ev.needs === 'supabase') {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'primary small guide-link';
    b.textContent = 'Connect Supabase';
    b.addEventListener('click', () => showKeys('supabase', refreshChecklist));
    if (div) div.append(b);
  }
}
function handle(ev, activity) {
  switch (ev.type) {
    case 'activity': activity.add(ev.text, { detail: ev.detail, phase: ev.phase }); break;
    case 'thinking': activity.think(ev.text); break;
    case 'ready': setPreview(ev.preview); break;
    case 'done':
      bubble('claude', ev.text, { files: ev.files, version: ev.version, cost: ev.cost, share: ev.share, videos: ev.videos, ideas: ev.ideas, compare: ev.compare });
      if (ev.parts) { partsRolling = !ev.parts.paused; setParts(ev.parts); }
      reloadPreview();
      break;
    case 'video': bubble('builder', ev.text, { videos: ev.videos }); break;
    case 'plan': drawPlan(ev.plan); break;
    case 'restored': bubble('builder', ev.text, { kind: 'restored' }); reloadPreview(); break;
    case 'stopped': bubble('builder', ev.text, { kind: 'restored' }); if (ev.parts) { partsRolling = false; setParts(ev.parts); } reloadPreview(); break;
    case 'answer': bubble('claude', ev.text, { kind: ev.kind, cost: ev.cost, share: ev.share, videos: ev.videos, compare: ev.compare }); break;
    case 'published': bubble('builder', ev.text, { url: ev.url }); break;
    case 'live':
      bubble('builder', ev.text, { url: ev.url, kind: 'live' });
      if (ev.vercel) { liveUrl = ev.url; hosting.wentLive = true; $('domainBtn').hidden = false; }
      break;
    case 'security': onSecurity(ev); break;
    case 'error':
      if (pendingAutoFix) break; // the "stopped by the security check" note: Claude fixes it next
      if (ev.confirm) dbConfirmCard(ev.confirm); else guideBubble(ev);
      if (ev.parts) { partsRolling = false; setParts(ev.parts); }
      break;
    case 'database-confirm': dbConfirmCard(ev.confirm); break;
    case 'database':
      if (ev.ok && ev.text) { bubble('builder', ev.text, { kind: 'restored', backups: ev.backups }); reloadPreview(); }
      else if (ev.ok && ev.ran && ev.ran.length) bubble('builder', `Your database is set up (${ev.ran.length === 1 ? '1 change' : `${ev.ran.length} changes`}).`, { kind: 'restored' });
      else if (ev.ok && ev.skipped === 'no setup files') bubble('builder', 'Your database is connected. It has no tables yet; they get made as Claude builds the parts that need them.', { kind: 'restored' });
      else if (ev.ok) bubble('builder', 'Your database is up to date.', { kind: 'restored' });
      else guideBubble({ text: ev.text, steps: ev.steps, link: ev.link });
      break;
    default: break;
  }
}

function reloadPreview() {
  const frame = $('frame');
  if (frame.dataset.src) checkPreview(frame.dataset.src, true);
}

async function refresh() {
  const res = await fetch('/api/state');
  if (!res.ok) return;
  const s = await res.json();
  lastState = s;
  drawPlan(s.plan);
  if (s.parts) setParts(s.parts);
  queueChecklist();
  if (s.noProject) {
    $('projectName').textContent = 'No app yet';
    $('repo').textContent = '';
    $('openBtn').hidden = true;
    $('empty').querySelector('p').textContent = 'Start a new app, or open one you already have: press "No app yet" at the top left.';
    for (const id of ['undoBtn', 'historyBtn', 'freshBtn', 'publishBtn', 'goLiveBtn', 'sendBtn']) $(id).disabled = true;
    setStatus('closed');
    return null;
  }
  $('repo').textContent = s.repo.replace(/^https?:\/\/(www\.)?github\.com\//, '');
  if (s.projectName) { $('projectName').textContent = s.projectName; document.title = `${s.projectName} · Petalship`; }
  if (!busy) setStatus(s.status);
  if (s.preview) setPreview(s.preview);
  $('prLink').hidden = !s.prUrl;
  if (s.prUrl) $('prLink').href = s.prUrl;
  versions = s.versions || [];
  canPick = !!s.canPick;
  if (s.costLabel) costLabel = s.costLabel;
  madeFiles = s.files || [];
  if (s.liveUrl !== undefined) liveUrl = s.liveUrl;
  if (s.host !== undefined) hosting = { host: s.host, domain: s.domain || '', wentLive: !!s.wentLive };
  $('domainBtn').hidden = !(hosting.host === 'vercel' && hosting.wentLive);
  if (s.baseBranch) baseBranch = s.baseBranch;
  canRecord = !!s.canRecord;
  $('recordBtn').hidden = !rec && (!canRecord || !s.preview);
  if (!$('files').hidden) renderFiles();
  $('selectBtn').hidden = !canPick;
  $('editBtn').hidden = !canPick;
  $('selectBtn').disabled = busy || !canPick;
  renderHistory();
  $('previewLabel').textContent = `${s.preview ? s.preview.replace(/^https?:\/\//, '') : 'Preview'} · ${s.branch || s.base}`;
  maybeMonthlyCheck(s);
  return s;
}

// A short yes to a waiting plan builds it: "yes", "yes please", "looks good, go ahead", "sounds good".
// Anything with a question or a change in it ("yes, but make it blue") is sent as a message instead.
function approvesPlan(text) {
  const t = String(text).toLowerCase().replace(/[.!,]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t || t.length > 40 || /\?|\b(but|except|change|instead|not|don'?t|no|without|first)\b/.test(t)) return false;
  return /^(yes|yep|yeah|yup|sure|ok|okay|go|go ahead|build|build it|do it|let'?s (do it|go|build it)|looks (good|great)|sounds (good|great)|perfect|great|lgtm|approved?)\b/.test(t);
}
$('composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const typed = $('input').value.trim();
  if (!typed && !images.length) return;
  if (images.some((img) => !img.data)) { sendWhenLoaded = true; return; } // sent as soon as the files are read
  const text = typed || (mode === 'build' ? 'Use what I attached.' : 'What can you tell me about what I attached?');
  // Something is still running: this message waits its turn and never stops what is running.
  if (busy) {
    queued.push({ id: ++queueId, text, mode, selection, images: images.map(({ name, type, data }) => ({ name, type, data })), page: previewPath });
    $('input').value = '';
    fitInput();
    setSelection(null);
    images = [];
    renderAttachments();
    drawQueue();
    return;
  }
  // A plain "yes" right after a plan builds it, like answering the plan's question.
  const pending = [...document.querySelectorAll('.plan-card .build-plan')].at(-1);
  if (pending && !pending.disabled && log.lastElementChild === pending.closest('.plan-card')
      && approvesPlan(text)) {
    $('input').value = '';
    fitInput();
    pending.click();
    return;
  }
  const sending = images.map(({ name, type, data }) => ({ name, type, data }));
  $('input').value = '';
  fitInput();
  sendNow({ text, mode, selection, images: sending, page: previewPath });
  setSelection(null);
  images = [];
  renderAttachments();
});
function sendNow({ text, mode: m, selection: sel, images: sending, page }) {
  if (m !== mode) setMode(m);
  const you = bubble('you', text, { picked: sel && sel.name, pictures: sending.filter((p) => isPicture(p.type)).map((p) => p.data), files: sending.filter((p) => !isPicture(p.type)).map((p) => p.name) });
  runAction('/api/chat', { text, mode: m, selection: sel, images: sending, page });
  if (you && document.body.classList.contains('chat-collapsed')) you.scrollIntoView({ block: 'end' });
}
// Messages sent while something runs wait here, shown in the chat with a way to take each one out.
// When the run finishes they go one at a time. After Stop they wait for you to send them.
function drawQueue() {
  const box = $('queue');
  if (!box) return;
  box.textContent = '';
  for (const item of queued) {
    const row = document.createElement('div');
    row.className = 'msg you queued';
    const who = document.createElement('div');
    who.className = 'who';
    who.textContent = busy ? 'Queued · runs next' : 'Waiting';
    const body = document.createElement('div');
    body.className = 'body';
    body.textContent = item.text;
    const actions = document.createElement('div');
    actions.className = 'queued-actions';
    if (!busy) {
      const now = document.createElement('button');
      now.type = 'button';
      now.className = 'ghost small';
      now.textContent = 'Send now';
      now.addEventListener('click', () => { queued = queued.filter((q) => q !== item); drawQueue(); sendNow(item); });
      actions.append(now);
    }
    const drop = document.createElement('button');
    drop.type = 'button';
    drop.className = 'ghost small';
    drop.textContent = 'Remove';
    drop.setAttribute('aria-label', `Remove from the queue: ${item.text.slice(0, 60)}`);
    drop.addEventListener('click', () => { queued = queued.filter((q) => q !== item); drawQueue(); });
    actions.append(drop);
    row.append(who, body, actions);
    box.append(row);
  }
  // The plan's parts still to come, after your own messages.
  const waiting = !busy && (parts.paused || !partsRolling);
  if (parts.next.length && waiting) {
    const row = document.createElement('div');
    row.className = 'parts-paused';
    const say = document.createElement('span');
    say.textContent = parts.next.length === 1 ? '1 part of your plan is still to build.' : `${parts.next.length} parts of your plan are still to build.`;
    const go = document.createElement('button');
    go.type = 'button';
    go.className = 'primary small';
    go.textContent = 'Carry on';
    go.addEventListener('click', async () => {
      go.disabled = true;
      try { setParts(await (await fetch('/api/parts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ carryOn: true }) })).json()); } catch { /* try the part anyway */ }
      partsRolling = true;
      stoppedByYou = false;
      runQueued();
    });
    row.append(say, go);
    box.append(row);
  }
  parts.next.filter((x) => !(busy && x === buildingPart)).forEach((part, i) => {
    const row = document.createElement('div');
    row.className = 'msg you queued part';
    const who = document.createElement('div');
    who.className = 'who';
    who.textContent = i === 0 && !queued.length && !waiting ? 'Next part of your plan · runs next' : 'Later in your plan';
    const body = document.createElement('div');
    body.className = 'body';
    body.textContent = part;
    const actions = document.createElement('div');
    actions.className = 'queued-actions';
    const skip = document.createElement('button');
    skip.type = 'button';
    skip.className = 'ghost small';
    skip.textContent = 'Skip';
    skip.setAttribute('aria-label', `Skip this part of the plan: ${part.slice(0, 60)}`);
    skip.addEventListener('click', async () => {
      parts = { ...parts, next: parts.next.filter((x) => x !== part) };
      drawQueue();
      try { setParts(await (await fetch('/api/parts', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ skip: part }) })).json()); } catch { /* shown as skipped */ }
    });
    actions.append(skip);
    row.append(who, body, actions);
    box.append(row);
  });
  box.hidden = !box.children.length;
  if (queued.length || parts.next.length) log.scrollTop = log.scrollHeight;
}
function setParts(p) {
  parts = { next: Array.isArray(p && p.next) ? p.next.filter((x) => typeof x === 'string').slice(0, 6) : [], paused: Boolean(p && p.paused) };
  drawQueue();
}
function runQueued() {
  if (busy) return;
  if (stoppedByYou) { stoppedByYou = false; partsRolling = false; drawQueue(); return; } // after Stop, they wait for you
  if (queued.length) {
    const next = queued.shift();
    drawQueue();
    sendNow(next);
    return;
  }
  if (parts.next.length && partsRolling && !parts.paused) {
    const part = parts.next[0];
    buildingPart = part;
    setMode('build');
    bubble('you', `Next part: ${part}`);
    runAction('/api/chat', { text: `${PART_PREFIX}${part}`, mode: 'build', page: previewPath });
  }
}
$('stopBtn').addEventListener('click', () => {
  if (!busy || !chatRunning) return;
  stoppedByYou = true;
  $('stopBtn').disabled = true;
  fetch('/api/stop', { method: 'POST', headers: { 'X-Builder': '1' } }).catch(() => {});
});
// The message box starts one line tall and grows with what is typed, up to about eight lines.
function fitInput() {
  const box = $('input');
  box.style.height = 'auto';
  box.style.height = `${Math.min(box.scrollHeight, 200)}px`;
}
$('input').addEventListener('input', fitInput);
$('input').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('composer').requestSubmit(); }
});
$('openBtn').addEventListener('click', () => runAction('/api/open'));
$('previewConnectBtn').addEventListener('click', connectPreview);
$('modeBtn').addEventListener('click', () => openModeMenu($('modeMenu').hidden));
for (const li of document.querySelectorAll('#modeMenu li')) {
  li.addEventListener('click', () => pickMode(li.dataset.mode));
  li.addEventListener('keydown', (e) => {
    const items = [...document.querySelectorAll('#modeMenu li')];
    const i = items.indexOf(li);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pickMode(li.dataset.mode); }
    if (e.key === 'Escape') { e.preventDefault(); openModeMenu(false); $('modeBtn').focus(); }
  });
}
document.addEventListener('click', (e) => { if (!e.target.closest('.mode-picker')) openModeMenu(false); });
$('attachBtn').addEventListener('click', () => $('fileInput').click());
$('fileInput').addEventListener('change', () => { addFiles($('fileInput').files); $('fileInput').value = ''; });
$('input').addEventListener('paste', (e) => {
  const files = [...(e.clipboardData ? e.clipboardData.files : [])];
  if (files.length) { e.preventDefault(); addFiles(files); }
});
// Talk instead of type: the browser's own speech-to-text fills the message box. You still press Send.
const Speech = window.SpeechRecognition || window.webkitSpeechRecognition;
let listening = null;
function stopTalking() { if (listening) listening.stop(); }
const TALK_TIP = 'Talk instead of typing. Chrome turns your voice into words on Google\'s servers.';
if (Speech) {
  $('micBtn').hidden = false;
  $('micBtn').addEventListener('click', () => {
    if (listening) { stopTalking(); return; }
    const rec = new Speech();
    rec.lang = navigator.language || 'en-US';
    rec.continuous = true;
    rec.interimResults = true;
    const before = $('input').value.replace(/\s+$/, '');
    let said = '';
    rec.onresult = (e) => {
      if (listening !== rec) return;
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i += 1) {
        if (e.results[i].isFinal) said += e.results[i][0].transcript;
        else interim += e.results[i][0].transcript;
      }
      $('input').value = `${before}${before ? ' ' : ''}${(said + interim).trim()}`;
      $('input').dispatchEvent(new Event('input'));
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') bubble('builder', 'Your browser didn\'t allow the microphone. Allow it in the address bar\'s site settings, then press Talk again.', { kind: 'error' });
      else if (e.error === 'network') bubble('builder', 'Talking needs an internet connection, because your browser turns speech into words online.', { kind: 'error' });
      else if (e.error === 'audio-capture') bubble('builder', 'No microphone was found.', { kind: 'error' });
    };
    rec.onend = () => { if (listening === rec) listening = null; $('micBtn').setAttribute('aria-pressed', 'false'); $('micBtn').setAttribute('aria-label', 'Talk'); $('micBtn').setAttribute('data-tip', TALK_TIP); $('input').focus(); };
    try { rec.start(); } catch { return; }
    listening = rec;
    $('micBtn').setAttribute('aria-pressed', 'true');
    $('micBtn').setAttribute('aria-label', 'Stop talking');
    $('micBtn').setAttribute('data-tip', 'Stop talking');
  });
}
// Sending ends listening and drops any words still on their way, so they don't refill the box.
$('composer').addEventListener('submit', () => { if (listening) { const rec = listening; listening = null; rec.abort(); } }, true);

// Drop files anywhere on the chat side, not just on the message box.
const chatSide = document.querySelector('.chat');
const hasFiles = (e) => e.dataTransfer && [...(e.dataTransfer.types || [])].includes('Files');
let dragDepth = 0;
chatSide.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; dragDepth += 1; chatSide.classList.add('dropping'); });
chatSide.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
chatSide.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) chatSide.classList.remove('dropping'); });
chatSide.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  chatSide.classList.remove('dropping');
  addFiles(e.dataTransfer.files);
  $('input').focus();
});
for (const b of document.querySelectorAll('#devices button')) b.addEventListener('click', () => setDevice(b.dataset.device));
try { setDevice(localStorage.getItem('builder.device') || 'desktop'); } catch { setDevice('desktop'); }
$('selectBtn').addEventListener('click', () => setPicking(!picking));
$('pickedClear').addEventListener('click', () => setSelection(null));
$('frame').addEventListener('load', () => { if (picking) setPicking(false); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && picking) { e.preventDefault(); setPicking(false); } });
$('chatToggle').addEventListener('click', () => setCollapsed(!document.body.classList.contains('chat-collapsed')));
$('expandBtn').addEventListener('click', () => setCollapsed(false));
try { if (localStorage.getItem('builder.collapsed')) setCollapsed(true); } catch { /* ignore */ }
$('undoBtn').addEventListener('click', () => { bubble('you', 'Undo the last change'); runAction('/api/undo'); });
$('historyBtn').addEventListener('click', () => showHistory($('history').hidden));
$('historyClose').addEventListener('click', () => showHistory(false));
$('filesBtn').addEventListener('click', () => showFiles($('files').hidden));

// ----- Projects: pick which app to work on, or add another one from GitHub -----
let projectList = [];
function showProjects(open) {
  if (open && document.body.classList.contains('chat-collapsed')) setCollapsed(false);
  if (open) { if (!$('history').hidden) showHistory(false); if (!$('files').hidden) showFiles(false); }
  $('projects').hidden = !open;
  $('projectBtn').setAttribute('aria-expanded', String(open));
  if (open) { loadProjects(); loadStarters(); }
}
async function loadProjects() {
  const res = await fetch('/api/projects');
  if (!res.ok) return;
  projectList = (await res.json()).projects || [];
  renderProjects();
}
function projectError(text) {
  $('addError').textContent = text || '';
  $('addError').hidden = !text;
}
function renderProjects() {
  const ul = $('projectList');
  ul.textContent = '';
  for (const p of projectList) {
    const li = document.createElement('li');
    const info = document.createElement('div');
    const name = document.createElement('b');
    name.textContent = p.name;
    const repo = document.createElement('span');
    repo.textContent = p.repo.replace(/^https?:\/\/(www\.)?github\.com\//, '');
    info.append(name, repo);
    if (p.liveUrl) {
      const live = document.createElement('small');
      live.textContent = `Live at ${p.liveUrl.replace(/^https?:\/\//, '')}`;
      info.append(live);
    }
    li.append(info);
    if (p.current) {
      const now = document.createElement('span');
      now.className = 'now';
      now.textContent = 'Open now';
      li.append(now);
    } else {
      const open = document.createElement('button');
      open.className = 'ghost small';
      open.type = 'button';
      open.textContent = 'Open';
      open.addEventListener('click', () => switchProject(p.id));
      li.append(open);
      if (!p.main) {
        const remove = document.createElement('button');
        remove.className = 'ghost small';
        remove.type = 'button';
        remove.textContent = 'Remove';
        remove.title = 'Take it off this list. Nothing on GitHub changes.';
        remove.addEventListener('click', () => removeProject(p));
        li.append(remove);
      }
    }
    ul.append(li);
  }
}
const postJson = async (url, body) => {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(out.error || 'That did not work.');
  return out;
};
async function switchProject(id) {
  if (busy || rec) { projectError('Wait for the current change (or recording) to finish, then switch.'); return; }
  projectError('');
  for (const b of document.querySelectorAll('#projects button')) b.disabled = true;
  try {
    await postJson('/api/projects/switch', { id });
    try { sessionStorage.setItem('ps.view', 'builder'); } catch { /* fine */ }
    location.reload(); // shows the other app's chat and opens its preview
  } catch (err) {
    projectError(err.message);
    for (const b of document.querySelectorAll('#projects button')) b.disabled = false;
  }
}
async function removeProject(p) {
  if (!confirm(`Remove ${p.name} from your projects?\n\nNothing on GitHub changes. Its chat and files stay on this laptop, and come back if you add it again.`)) return;
  try { await postJson('/api/projects/remove', { id: p.id }); projectError(''); } catch (err) { projectError(err.message); }
  loadProjects();
}
$('projectBtn').addEventListener('click', () => showProjects($('projects').hidden));
$('projectsClose').addEventListener('click', () => showProjects(false));
$('addProject').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy || rec) { projectError('Wait for the current change (or recording) to finish, then add a project.'); return; }
  const form = new FormData($('addProject'));
  const body = Object.fromEntries([...form.entries()].map(([k, v]) => [k, String(v).trim()]));
  projectError('');
  const btn = $('addProjectBtn');
  btn.disabled = true;
  btn.textContent = 'Checking GitHub…';
  try {
    const out = await postJson('/api/projects/add', body);
    btn.textContent = 'Opening…';
    await postJson('/api/projects/switch', { id: out.project.id });
    location.reload();
  } catch (err) {
    projectError(err.message);
    btn.disabled = false;
    btn.textContent = 'Add and open';
    loadProjects();
  }
});

// ----- Add: sign-in, payments and a database in one click -----
// Keys you paste stay on this computer (never in the code or on GitHub). Sign-in needs a
// database, and payments need Stripe test keys, so the box for them opens first when missing.
const SUPABASE_STEPS = [
  'Press the button below to open Access Tokens in Supabase. Sign up or sign in with GitHub if it asks (the free plan is fine).',
  'Press Generate new token, call it Petalship, and pick no expiry if Supabase offers it.',
  'Copy the token. It starts with sbp_ and Supabase shows it only once.',
  'Paste it in the box below and press Save.',
];
const KEY_FORMS = {
  supabase: {
    title: 'Connect Supabase (once)',
    note: 'Supabase keeps your apps\' data, free. Connect your account once and Petalship makes each app\'s database and sets up its tables for you, for every app from now on.',
    steps: SUPABASE_STEPS,
    link: { label: 'Open Access Tokens', url: 'https://supabase.com/dashboard/account/tokens' },
    fields: [['token', 'Supabase access token', 'sbp_…']],
    endpoint: '/api/supabase',
    alt: { label: 'I already made a Supabase project for this app', go: () => showKeys('database', refreshChecklist) },
  },
  database: {
    title: 'Connect a database',
    note: 'Your app keeps its data in your own free Supabase database. Make a project at supabase.com, then copy two things from its Project Settings. The admin (secret) key is never needed.',
    fields: [['url', 'Project address', 'https://abcdefghijklmnop.supabase.co'], ['key', 'Publishable key', 'sb_publishable_…']],
  },
  vercel: {
    title: 'Connect Vercel',
    note: 'Vercel puts your app online for free. Sign up at vercel.com (signing up with GitHub is easiest), then open Account Settings, then Tokens, make a token with no expiry, and paste it here. It stays on this computer.',
    fields: [['token', 'Vercel token', 'Paste the token']],
    endpoint: '/api/vercel',
  },
  payments: {
    title: 'Add Stripe test keys',
    note: 'Test mode means no real money moves. At stripe.com, turn on Test mode, then open Developers, then API keys. The keys stay on this computer, never in your code.',
    fields: [['publishable', 'Publishable key', 'pk_test_…'], ['secret', 'Secret key', 'sk_test_…']],
  },
};
let keysKind = null;
let afterKeys = null;
function fillSteps(el, steps) {
  el.textContent = '';
  for (const step of steps || []) { const li = document.createElement('li'); li.textContent = step; el.append(li); }
  el.hidden = !(steps && steps.length);
}
function keysError(text, steps) {
  $('keysError').textContent = text || '';
  $('keysError').hidden = !text;
  fillSteps($('keysErrorSteps'), text ? steps : null);
}
async function showKeys(kind, then) {
  keysKind = kind;
  afterKeys = then || null;
  const form = KEY_FORMS[kind];
  $('keysTitle').textContent = form.title;
  $('keysNote').textContent = form.note;
  fillSteps($('keysSteps'), form.steps);
  $('keysLinkRow').hidden = !form.link;
  if (form.link) { $('keysLink').textContent = form.link.label; $('keysLink').href = form.link.url; }
  $('keysAltRow').hidden = !form.alt;
  if (form.alt) $('keysAlt').textContent = form.alt.label;
  const box = $('keysFields');
  box.textContent = '';
  for (const [name, label, placeholder] of form.fields) {
    const l = document.createElement('label');
    l.append(label);
    const input = document.createElement('input');
    input.name = name;
    input.placeholder = placeholder;
    input.required = true;
    input.spellcheck = false;
    l.append(input);
    box.append(l);
  }
  keysError('');
  let have = null;
  try { const res = await fetch(form.endpoint || '/api/keys'); if (res.ok) have = await res.json(); } catch { /* fine */ }
  if (form.endpoint && have) have = { [kind]: have };
  $('keysRemove').hidden = !(have && have[kind] && have[kind].connected);
  $('keys').hidden = false;
  box.querySelector('input').focus();
}
function hideKeys() { $('keys').hidden = true; keysKind = null; afterKeys = null; }
$('keysCancel').addEventListener('click', hideKeys);
$('keysAlt').addEventListener('click', () => { const form = KEY_FORMS[keysKind]; if (form && form.alt) form.alt.go(); });
$('keysForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (busy) { keysError('Wait for the current change to finish.'); return; }
  const body = { kind: keysKind };
  for (const input of $('keysFields').querySelectorAll('input')) body[input.name] = input.value.trim();
  const then = afterKeys;
  keysError('');
  $('keysSave').disabled = true;
  const endpoint = KEY_FORMS[keysKind].endpoint;
  if (endpoint) {
    // A builder-wide sign-in, like Vercel: saved at once, nothing restarts.
    try {
      const res = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body) });
      const out = await res.json();
      if (!res.ok) throw Object.assign(new Error(out.error || 'That did not work.'), { steps: out.steps });
      const which = keysKind;
      hideKeys();
      bubble('builder', which === 'supabase' ? 'Supabase connected. Petalship can now make and set up databases for all your apps.' : `Vercel connected${out.account ? ` (${out.account})` : ''}.`, { kind: 'restored' });
      queueChecklist();
      if (then) then();
    } catch (err) { keysError(err.message, err.steps); }
    $('keysSave').disabled = false;
    return;
  }
  let refused = false;
  await runAction('/api/keys', body, { onRefused: (out) => { refused = true; keysError(out.error); return true; } });
  $('keysSave').disabled = false;
  if (refused) return;
  hideKeys();
  bubble('builder', keysKind === 'payments' ? 'Stripe test keys saved. The preview restarted with them.' : 'Database connected. The preview restarted with it.', { kind: 'restored' });
  if (then) then();
});
$('keysRemove').addEventListener('click', async () => {
  const kind = keysKind;
  if (kind === 'vercel' || kind === 'supabase') {
    if (!confirm(kind === 'vercel' ? 'Disconnect Vercel from the builder? Your live sites stay online.' : 'Disconnect your Supabase account from the builder? Your databases and their data stay as they are.')) return;
    hideKeys();
    await fetch(`/api/${kind}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ remove: true }) });
    queueChecklist();
    return;
  }
  if (!confirm(kind === 'payments' ? 'Remove the Stripe keys from this app?' : 'Disconnect the database from this app? Nothing in the database is deleted.')) return;
  hideKeys();
  await runAction('/api/keys', { kind, remove: true });
});
// One click: with the Supabase account connected, Petalship makes this app's database, connects
// it and sets up its tables. Without it, the connect box opens first and this carries on after.
async function addDatabase() {
  const [keys, supa] = await Promise.all([getJson('/api/keys'), getJson('/api/supabase')]);
  if (!(supa && supa.connected)) { showKeys('supabase', addDatabase); return; }
  if (keys && keys.database.connected) {
    // Already connected by hand: just set up its tables.
    await runAction('/api/database/setup', {});
  } else {
    bubble('you', 'Add a database');
    await runAction('/api/database/create', {}, { onRefused: (out) => { if (out.needs !== 'supabase') return false; showKeys('supabase', addDatabase); return true; } });
  }
  queueChecklist();
}
function addToApp(what) {
  openAddMenu(false);
  if (what === 'database') { addDatabase(); return; }
  const run = () => {
    bubble('you', what === 'signin' ? 'Add sign-in' : 'Accept payments (Stripe test mode)');
    runAction('/api/add', { what }, { onRefused: (out) => { if (!out.needs) return false; showKeys(out.needs, run); return true; } });
  };
  run();
}
function openAddMenu(open) {
  $('addMenu').hidden = !open;
  $('addBtn').setAttribute('aria-expanded', String(open));
  if (open) $('addMenu').querySelector('li').focus();
}
$('addBtn').addEventListener('click', () => openAddMenu($('addMenu').hidden));
for (const li of document.querySelectorAll('#addMenu li')) {
  li.addEventListener('click', () => addToApp(li.dataset.add));
  li.addEventListener('keydown', (e) => {
    const items = [...document.querySelectorAll('#addMenu li')];
    const i = items.indexOf(li);
    if (e.key === 'ArrowDown') { e.preventDefault(); items[(i + 1) % items.length].focus(); }
    if (e.key === 'ArrowUp') { e.preventDefault(); items[(i + items.length - 1) % items.length].focus(); }
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); addToApp(li.dataset.add); }
    if (e.key === 'Escape') { e.preventDefault(); openAddMenu(false); $('addBtn').focus(); }
  });
}
document.addEventListener('click', (e) => { if (!e.target.closest('.add-picker')) openAddMenu(false); });

// ----- Feedback on the builder itself: opens a filled-in GitHub issue the person checks and submits -----
// Every note lands in one place, the Issues tab of Petalship's own repo, titled "[Feedback] ...".
// Nothing is sent from here: the person reads it over on GitHub and presses Submit themselves.
const FEEDBACK_REPO = 'gmorag1/petalship';
function feedbackUrl(kind, text, repo = FEEDBACK_REPO) {
  const details = String(text || '').trim().slice(0, 2000);
  const firstLine = details.split('\n')[0].replace(/\s+/g, ' ').slice(0, 60);
  const q = new URLSearchParams({
    template: 'feedback.yml',
    title: `[Feedback] ${kind}${firstLine ? `: ${firstLine}` : ''}`,
    kind,
    details,
    // Used only if GitHub can't find the form yet, so the note is never lost.
    body: `Kind: ${kind}\n\n${details}`,
  });
  return `https://github.com/${repo}/issues/new?${q}`;
}
$('feedbackBtn').addEventListener('click', () => {
  $('feedback').hidden = false;
  $('feedbackText').focus();
});
$('feedbackCancel').addEventListener('click', () => { $('feedback').hidden = true; });
$('feedbackForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const kind = new FormData($('feedbackForm')).get('feedbackKind') || 'An idea';
  window.open(feedbackUrl(kind, $('feedbackText').value), '_blank', 'noopener');
  $('feedback').hidden = true;
  $('feedbackText').value = '';
});

// ----- Setup checklist: everything an app needs, each with one button, green when done -----
let lastState = null;
let checklistTimer = null;
const getJson = async (p) => { try { const r = await fetch(p); return r.ok ? await r.json() : null; } catch { return null; } };
async function refreshChecklist() {
  const s = lastState;
  const hasApp = Boolean(s && !s.noProject);
  const [setup, keys, vercel, supabase] = await Promise.all([
    setupState && setupState.claude.signedIn && setupState.github.signedIn ? setupState : getJson('/api/setup'),
    hasApp ? getJson('/api/keys') : null,
    getJson('/api/vercel'),
    getJson('/api/supabase'),
  ]);
  if (!globalThis.document) return; // the page was closed while it waited
  const dbKeys = Boolean(keys && keys.database.connected);
  const supa = Boolean(supabase && supabase.connected);
  if (setup) setupState = setup;
  const onVercel = hasApp && s.host === 'vercel';
  const items = [
    { id: 'claude', title: 'Claude', detail: 'So Claude Code can build your app.', done: Boolean(setup && setup.claude.signedIn), label: 'Sign in', go: () => showSetup(true) },
    { id: 'github', title: 'GitHub', detail: 'Where your app\'s code is kept, in your own account.', done: Boolean(setup && setup.github.signedIn), label: 'Sign in', go: () => showSetup(true) },
    { id: 'app', title: 'Your app', detail: hasApp ? s.projectName : 'Start from an idea or a starter, or open one you have.', done: hasApp, label: 'Start one', go: () => showProjects(true) },
    // Done once the app has its database and Petalship can set up its tables (the Supabase account).
    { id: 'database', title: 'Database', detail: dbKeys && !supa ? 'Connect your Supabase account once, so Petalship can set up this app\'s tables.' : 'Your own free Supabase database, made for you in one click.', done: dbKeys && supa, label: dbKeys ? 'Finish' : 'Add', go: addDatabase, off: !hasApp },
    onVercel
      ? { id: 'hosting', title: 'Hosting', detail: 'Your own free Vercel account, which puts the app online.', done: Boolean(vercel && vercel.connected), label: 'Connect', go: () => showKeys('vercel', refreshChecklist) }
      : { id: 'hosting', title: 'Hosting', detail: hasApp ? 'This app keeps the hosting it already has.' : 'Set up with your app.', done: hasApp, label: 'Connect', go: () => {}, off: true },
    { id: 'live', title: 'Online', detail: s && s.liveUrl ? s.liveUrl.replace(/^https?:\/\//, '') : 'Press Go live when you like what you see.', done: Boolean(s && (s.wentLive || (!onVercel && s.liveUrl))), label: 'Go live', go: () => $('goLiveBtn').click(), off: !hasApp },
  ];
  const doneCount = items.filter((i) => i.done).length;
  const list = $('checklistItems');
  list.textContent = '';
  for (const item of items) {
    const li = document.createElement('li');
    li.className = item.done ? 'done' : '';
    const mark = document.createElement('span');
    mark.className = 'mark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = item.done ? '✓' : '';
    const text = document.createElement('div');
    const b = document.createElement('b');
    b.textContent = item.title;
    const d = document.createElement('span');
    d.textContent = item.detail;
    text.append(b, d);
    li.append(mark, text);
    if (!item.done) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ghost small';
      btn.textContent = item.label;
      btn.disabled = Boolean(item.off) || busy;
      btn.addEventListener('click', item.go);
      li.append(btn);
    }
    list.append(li);
  }
  // The finished steps stay in view as one short row of ticks, so progress is always visible.
  let doneRow = $('checklistDone');
  if (!doneRow) {
    doneRow = document.createElement('p');
    doneRow.id = 'checklistDone';
    doneRow.className = 'checklist-done';
    list.before(doneRow);
  }
  doneRow.textContent = items.filter((i) => i.done).map((i) => `✓ ${i.title}`).join('   ');
  doneRow.hidden = doneCount === 0;
  $('checklistCount').textContent = `${doneCount} of ${items.length} done`;
  // A slim pill in the top bar: progress at a glance and the next step, never covering the chat.
  const next = items.find((i) => !i.done && !i.off) || items.find((i) => !i.done);
  const allDone = doneCount === items.length;
  $('checklistBtn').hidden = allDone;
  if (allDone) showChecklist(false);
  $('checklistBadge').textContent = `Setup ${doneCount}/${items.length}`;
  $('checklistNext').textContent = next ? `Next: ${next.title}` : '';
  $('checklistRing').style.setProperty('--p', String(Math.round((doneCount / items.length) * 100)));
  $('checklistBtn').setAttribute('aria-label', `Setup: ${doneCount} of ${items.length} done${next ? `. Next: ${next.title}` : ''}`);
}
// Many things change the list, so it is redrawn shortly after each refresh.
function queueChecklist() { clearTimeout(checklistTimer); checklistTimer = setTimeout(refreshChecklist, 300); }
// Something may be connected in another tab or window: look again whenever this tab comes back
// into view, and every 20 seconds while it is in view.
document.addEventListener('visibilitychange', () => { if (!document.hidden) queueChecklist(); });
window.addEventListener('focus', queueChecklist);
setInterval(() => { if (!document.hidden) queueChecklist(); }, 20000);
// The list opens under the pill on a click and closes on a step, a click elsewhere or Esc.
function showChecklist(open) {
  $('checklist').hidden = !open;
  $('checklistBtn').setAttribute('aria-expanded', String(open));
  if (open) queueChecklist();
}
$('checklistBtn').addEventListener('click', (e) => { e.stopPropagation(); showChecklist($('checklist').hidden); });
$('checklist').addEventListener('click', (e) => { if (e.target.closest('button')) showChecklist(false); });
document.addEventListener('click', (e) => { if (!$('checklist').hidden && !e.target.closest('.setup-wrap')) showChecklist(false); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && !$('checklist').hidden) { showChecklist(false); $('checklistBtn').focus(); }
});

// ----- Your own web address (apps on Vercel) -----
let hosting = { host: '', domain: '', wentLive: false };
function domainError(text) { $('domainError').textContent = text || ''; $('domainError').hidden = !text; }
function drawDomain(result) {
  const table = $('domainRecords');
  table.textContent = '';
  $('domainSteps').hidden = !result || result.working;
  $('domainCheck').hidden = !result;
  if (!result) { $('domainStatus').hidden = true; return; }
  $('domainStatus').hidden = false;
  $('domainStatus').textContent = result.working
    ? `${result.domain} is working. Your app is live there.`
    : `Not working yet. At the company you bought ${result.domain} from, open its DNS settings and add these records, then press Check again. Changes can take from a few minutes to a few hours.`;
  if (result.working) return;
  for (const r of result.records || []) {
    const tr = document.createElement('tr');
    for (const v of [r.type, r.name, r.value]) { const td = document.createElement('td'); td.textContent = v; tr.append(td); }
    table.append(tr);
  }
}
async function domainCall(path, body) {
  domainError('');
  const res = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify(body || {}) });
  const out = await res.json();
  if (!res.ok) {
    if (out.needs === 'vercel') { $('domain').hidden = true; showKeys('vercel'); return null; }
    throw new Error(out.error || 'That did not work.');
  }
  return out;
}
$('domainBtn').addEventListener('click', async () => {
  $('domain').hidden = false;
  $('domainInput').value = hosting.domain || '';
  drawDomain(null);
  domainError('');
  if (hosting.domain) { try { drawDomain(await domainCall('/api/domain/check')); } catch (err) { domainError(err.message); } }
  $('domainInput').focus();
});
$('domainClose').addEventListener('click', () => { $('domain').hidden = true; });
$('domainForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('domainSave').disabled = true;
  try {
    const out = await domainCall('/api/domain', { domain: $('domainInput').value });
    if (out) { hosting.domain = out.domain; drawDomain(out); }
  } catch (err) { domainError(err.message); }
  $('domainSave').disabled = false;
});
$('domainCheck').addEventListener('click', async () => {
  $('domainCheck').disabled = true;
  try { const out = await domainCall('/api/domain/check'); if (out) drawDomain(out); } catch (err) { domainError(err.message); }
  $('domainCheck').disabled = false;
});

// ----- Share for feedback: a link friends can open, with their comments listed here -----
let shareState = null;
function shareError(text) { $('shareError').textContent = text || ''; $('shareError').hidden = !text; }
function drawShare() {
  const st = shareState || { on: false, feedback: [] };
  const count = st.feedback.length;
  $('shareCount').textContent = String(count);
  $('shareCount').hidden = !count;
  $('shareToggle').textContent = st.on ? 'Turn off sharing' : 'Turn on sharing';
  $('shareToggle').className = st.on ? 'ghost' : 'primary';
  $('shareLinkRow').hidden = !st.on;
  $('shareLink').value = st.url || '';
  const reach = {
    public: 'Anyone with this link can open the app and leave a comment. Send it only to people you want to try it.',
    manual: `One more step so friends can open it: in your codespace's Ports tab, right-click port ${st.port} (Share link), choose Port Visibility, then Public. Until then only you can open the link.`,
    local: 'This link only works on this computer, because the builder is not running in a codespace. Open the builder in a codespace to share with friends.',
  }[st.reach] || '';
  $('shareReach').textContent = reach;
  $('shareReach').hidden = !reach;
  $('shareFeedbackHead').hidden = !count;
  const list = $('shareFeedback');
  list.textContent = '';
  for (const f of st.feedback) {
    const li = document.createElement('li');
    const who = document.createElement('div');
    who.className = 'who';
    who.textContent = [f.name, f.element ? `about ${f.element}` : '', f.page && f.page !== '/' ? `on ${f.page}` : '', new Date(f.at).toLocaleString()].filter(Boolean).join(' · ');
    const text = document.createElement('div');
    text.className = 'text';
    text.textContent = f.text;
    const row = document.createElement('div');
    row.className = 'row';
    const done = document.createElement('button');
    done.type = 'button';
    done.className = 'ghost';
    done.textContent = 'Done';
    done.addEventListener('click', async () => {
      const res = await fetch('/api/share/done', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ id: f.id }) });
      if (res.ok) { shareState = await res.json(); drawShare(); }
    });
    const fix = document.createElement('button');
    fix.type = 'button';
    fix.className = 'primary';
    fix.textContent = 'Fix this';
    fix.addEventListener('click', () => {
      // Puts the comment in the message box for you to check and send; nothing runs by itself.
      const about = [f.element ? `about ${f.element}` : '', f.page && f.page !== '/' ? `on the ${f.page} page` : ''].filter(Boolean).join(' ');
      $('input').value = `${f.name} left this feedback${about ? ` ${about}` : ''}: "${f.text}"\nPlease fix this.`;
      fitInput();
      $('share').hidden = true;
      $('input').focus();
      $('input').dispatchEvent(new Event('input'));
    });
    row.append(done, fix);
    li.append(who, text, row);
    list.append(li);
  }
}
async function loadShare() {
  try {
    const res = await fetch('/api/share');
    if (!res.ok) return;
    shareState = await res.json();
    drawShare();
  } catch { /* the builder may be restarting */ }
}
$('shareBtn').addEventListener('click', async () => {
  shareError('');
  $('share').hidden = false;
  await loadShare();
  $('shareToggle').focus();
});
$('shareClose').addEventListener('click', () => { $('share').hidden = true; });
$('shareToggle').addEventListener('click', async () => {
  const on = !(shareState && shareState.on);
  shareError('');
  $('shareToggle').disabled = true;
  try {
    const res = await fetch('/api/share', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Builder': '1' }, body: JSON.stringify({ on }) });
    const out = await res.json();
    if (!res.ok) throw new Error(out.error || 'That did not work.');
    shareState = out;
    drawShare();
  } catch (err) { shareError(err.message); }
  $('shareToggle').disabled = false;
});
$('shareCopy').addEventListener('click', async () => {
  try { await navigator.clipboard.writeText($('shareLink').value); $('shareCopy').textContent = 'Copied'; } catch { $('shareLink').select(); }
  setTimeout(() => { $('shareCopy').textContent = 'Copy'; }, 1500);
});
// New comments show as a number on the Share button.
setInterval(() => { if (!document.hidden) loadShare(); }, 30000);

// ----- Start a new app: from your own idea or a starter, then a plan before anything is built -----
let starterInfo = null;
let chosenStarter = null;
function newError(text) { $('newError').textContent = text || ''; $('newError').hidden = !text; }
async function loadStarters() {
  if (starterInfo) return;
  try { const res = await fetch('/api/projects/starters'); if (res.ok) starterInfo = await res.json(); } catch { /* try again next time */ }
  if (!starterInfo) return;
  const box = $('starters');
  box.textContent = '';
  for (const s of starterInfo.starters) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'starter';
    b.setAttribute('role', 'listitem');
    b.setAttribute('aria-pressed', 'false');
    b.dataset.starter = s.id;
    const name = document.createElement('b');
    name.textContent = s.name;
    const blurb = document.createElement('span');
    blurb.textContent = s.blurb;
    b.append(name, blurb);
    b.addEventListener('click', () => chooseStarter(s));
    box.append(b);
  }
}
function chooseStarter(s) {
  chosenStarter = s;
  for (const b of document.querySelectorAll('#starters .starter')) b.setAttribute('aria-pressed', String(b.dataset.starter === s.id));
  const form = $('newAppForm');
  form.hidden = false;
  newError('');
  $('newAppTitle').textContent = s.id === 'idea' ? 'Your own idea' : `${s.name}: change anything you like`;
  form.elements.idea.value = s.idea || '';
  form.elements.idea.required = s.id === 'idea';
  const qs = $('questions');
  qs.textContent = '';
  for (const q of starterInfo.questions) {
    const label = document.createElement('label');
    label.append(q.text);
    const input = document.createElement('textarea');
    input.rows = 2;
    input.maxLength = 500;
    input.name = `answer-${q.id}`;
    input.placeholder = q.example;
    input.value = (s.answers || {})[q.id] || '';
    label.append(input);
    qs.append(label);
  }
  form.elements.name.focus();
}
$('newAppBack').addEventListener('click', () => {
  $('newAppForm').hidden = true;
  chosenStarter = null;
  for (const b of document.querySelectorAll('#starters .starter')) b.setAttribute('aria-pressed', 'false');
});
$('newAppForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!chosenStarter) return;
  if (busy || rec) { newError('Wait for the current change (or recording) to finish, then start a new app.'); return; }
  const form = $('newAppForm');
  const answers = {};
  for (const q of starterInfo.questions) answers[q.id] = form.elements[`answer-${q.id}`].value.trim();
  const body = { starter: chosenStarter.id, name: form.elements.name.value.trim(), idea: form.elements.idea.value.trim(), answers };
  newError('');
  const btn = $('newAppBtn');
  btn.disabled = true;
  btn.textContent = 'Making it on GitHub…';
  try {
    const out = await postJson('/api/projects/new', body);
    btn.textContent = 'Opening…';
    // The plan is asked for once the new app's preview is open (see the start of the page below).
    try { sessionStorage.setItem('builder.firstRequest', JSON.stringify({ id: out.project.id, text: out.firstRequest })); } catch { /* the chat still works */ }
    await postJson('/api/projects/switch', { id: out.project.id });
    location.reload();
  } catch (err) {
    newError(err.message);
    btn.disabled = false;
    btn.textContent = 'Create and plan it';
    loadProjects();
  }
});
$('filesClose').addEventListener('click', () => showFiles(false));

// ----- Record: films the preview while you click around, like a screen recorder -----
// The browser asks once each time whether it may share this tab. Chrome then crops the
// recording to the preview, so the chat is not in the video. Press again (Stop) to finish.
const MAX_RECORD_SECONDS = 10 * 60;
let rec = null;
const clock = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

async function startRecording() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.getDisplayMedia || !window.MediaRecorder) {
    bubble('builder', 'This browser cannot film the screen. Open the builder in Google Chrome to record.', { kind: 'error' });
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { frameRate: 30, displaySurface: 'browser' }, audio: false,
      preferCurrentTab: true, selfBrowserSurface: 'include', surfaceSwitching: 'exclude',
    });
  } catch {
    bubble('builder', 'Recording did not start, because sharing this tab was not allowed.');
    return;
  }
  const [track] = stream.getVideoTracks();
  if (window.CropTarget && track && track.cropTo) {
    try { await track.cropTo(await window.CropTarget.fromElement($('frameWrap'))); } catch { /* films the whole tab */ }
  }
  const type = ['video/mp4;codecs=avc1', 'video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm']
    .find((t) => MediaRecorder.isTypeSupported(t));
  const recorder = new MediaRecorder(stream, { ...(type ? { mimeType: type } : {}), videoBitsPerSecond: 6000000 });
  const chunks = [];
  recorder.addEventListener('dataavailable', (e) => { if (e.data && e.data.size) chunks.push(e.data); });
  recorder.addEventListener('stop', () => finishRecording());
  if (track) track.addEventListener('ended', () => stopRecording()); // Chrome's own "Stop sharing" button
  rec = { recorder, stream, chunks, started: Date.now(), page: previewPath, type: recorder.mimeType || type || 'video/webm' };
  recorder.start(1000);
  const btn = $('recordBtn');
  btn.classList.add('recording');
  const tick = () => {
    const s = Math.floor((Date.now() - rec.started) / 1000);
    btn.querySelector('.rec-label').textContent = `Stop ${clock(s)}`;
    btn.setAttribute('aria-label', `Stop recording, ${clock(s)}`);
    if (s >= MAX_RECORD_SECONDS) stopRecording();
  };
  tick();
  rec.timer = setInterval(tick, 500);
}

function stopRecording() {
  if (!rec || rec.stopping) return;
  rec.stopping = true;
  clearInterval(rec.timer);
  if (rec.recorder.state !== 'inactive') rec.recorder.stop(); else finishRecording();
}

async function finishRecording() {
  if (!rec || rec.finished) return;
  rec.finished = true;
  const { chunks, stream, started, page, type } = rec;
  for (const t of stream.getTracks()) t.stop();
  const btn = $('recordBtn');
  btn.classList.remove('recording');
  btn.querySelector('.rec-label').textContent = '';
  btn.setAttribute('aria-label', 'Record a video');
  btn.disabled = true;
  const seconds = Math.max(1, Math.round((Date.now() - started) / 1000));
  const blob = new Blob(chunks, { type: type.split(';')[0] });
  const note = bubble('builder', `Saving your ${seconds}-second recording as an MP4…`);
  try {
    if (!blob.size) throw new Error('Nothing was recorded.');
    const res = await fetch(`/api/recording?seconds=${seconds}&page=${encodeURIComponent(page)}`, {
      method: 'POST', headers: { 'Content-Type': blob.type || 'video/webm', 'X-Builder': '1' }, body: blob,
    });
    const out = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(out.error || 'Saving the video failed.');
    if (note) note.remove();
    bubble('builder', out.text, { videos: [out.video] });
  } catch (err) {
    if (note) note.remove();
    bubble('builder', err.message, { kind: 'error' });
  } finally {
    rec = null;
    btn.disabled = false;
    refresh();
  }
}

$('recordBtn').addEventListener('click', () => { if (rec) stopRecording(); else startRecording(); });

// Problems the page hits while you use it, in plain English, with a Fix it button.
function plainProblem(message) {
  const m = String(message || '');
  if (/hydrat/i.test(m)) return 'The page looks different when the server draws it and when your browser does, so parts of it may flicker or not respond.';
  if (/Cannot read propert(y|ies) of (undefined|null)|is (undefined|null)|undefined is not an object|null is not an object/i.test(m)) return 'The page tried to use some information before it was there.';
  if (/is not defined|Can't find variable/i.test(m)) return 'The page uses a name that doesn\'t exist, probably a typo or something missing.';
  if (/is not a function/i.test(m)) return 'The page tried to run something that isn\'t an action.';
  if (/Failed to fetch|NetworkError|Load failed|ERR_CONNECTION/i.test(m)) return 'The page couldn\'t reach the server it needs.';
  if (/JSON|Unexpected token/i.test(m)) return 'The page expected data but got something else.';
  if (/Maximum update depth|Too many re-renders/i.test(m)) return 'The page keeps redrawing itself in a loop.';
  return 'Something on this page stopped working.';
}
let problem = null;
function showProblem(p) {
  problem = p;
  $('problem').hidden = !p;
  if (!p) return;
  $('problemPlain').textContent = plainProblem(p.message);
  $('problemDetails').textContent = `${p.message}${p.where ? ` (${p.where})` : ''}`;
  $('problemFix').disabled = busy;
}
$('problemClose').addEventListener('click', () => showProblem(null));
// A page that won't build. While Claude is working that is usually a half-finished change, so the
// preview says so calmly; once it is done, one Fix it button. Next.js's own error screen never shows.
function showSnag(sn) {
  snag = sn;
  $('snag').hidden = !sn;
  if (!sn) return;
  $('snagTitle').textContent = busy ? 'Still putting this together' : 'This page hit a snag';
  $('snagText').textContent = busy
    ? 'It shows here as soon as it works.'
    : 'Claude can find the cause and fix it, keeping everything else as it is.';
  $('snagFix').hidden = busy;
  $('snag').classList.toggle('working', busy);
}
$('snagFix').addEventListener('click', () => {
  if (!snag || busy) return;
  const where = snag.page && snag.page !== '/' ? ` on the ${snag.page} page` : '';
  const text = `The preview can't build this page${where}. Next.js says: "${snag.message}". Find the cause and fix it, and keep everything else as it is.`;
  showSnag(null);
  setMode('build');
  bubble('you', 'Fix the snag on this page');
  runAction('/api/chat', { text, mode: 'build', page: previewPath });
});
$('problemFix').addEventListener('click', () => {
  if (!problem || busy) return;
  const where = problem.page && problem.page !== '/' ? ` on the ${problem.page} page` : '';
  const text = `The preview hit this error${where}: "${problem.message}"${problem.where ? ` (at ${problem.where})` : ''}. Find the cause and fix it, and keep everything else as it is.`;
  showProblem(null);
  setMode('build');
  bubble('you', text);
  runAction('/api/chat', { text, mode: 'build', page: previewPath });
});
// The page in the preview says which address it is on, so the recording is named after it.
$('frame').addEventListener('load', () => {
  previewPath = '/';
  showProblem(null);
  showSnag(null);
  if (editingPreview) setEditingPreview(false);
  try { $('frame').contentWindow.postMessage({ type: 'builder:where' }, previewOrigin()); } catch { /* preview not ready */ }
});
window.addEventListener('message', (e) => {
  if (e.source !== $('frame').contentWindow || e.origin !== previewOrigin() || !e.data) return;
  if (e.data.type === 'builder:location' && typeof e.data.path === 'string' && e.data.path.startsWith('/')) previewPath = e.data.path.slice(0, 300);
  if (e.data.type === 'builder:snag' && typeof e.data.message === 'string') showSnag({ message: e.data.message.slice(0, 500), page: String(e.data.page || '/').slice(0, 200) });
  if (e.data.type === 'builder:snag-cleared') showSnag(null);
  if (e.data.type === 'builder:problem' && typeof e.data.message === 'string' && !problem) {
    showProblem({ message: e.data.message.slice(0, 500), where: String(e.data.where || '').slice(0, 200), page: String(e.data.page || '/').slice(0, 200) });
  }
});
document.addEventListener('keydown', (e) => {
  // Option+P (Alt+P) moves to the next mode.
  if (e.altKey && e.code === 'KeyP') {
    e.preventDefault();
    const order = Object.keys(MODES);
    setMode(order[(order.indexOf(mode) + 1) % order.length]);
  }
});
setMode(mode);
$('publishBtn').addEventListener('click', () => {
  lastPublishAction = () => { bubble('you', 'Publish anyway'); runAction('/api/publish', { acceptRisks: true }); };
  publishWithFixes(() => runAction('/api/publish'));
});
let liveUrl = '';
let baseBranch = 'main';
$('goLiveBtn').addEventListener('click', () => {
  const where = liveUrl ? liveUrl.replace(/^https?:\/\//, '') : 'your live site';
  if (!confirm(`Go live?\n\nYour changes go to GitHub and onto ${baseBranch}, and ${where} updates for everyone within a few minutes.`)) return;
  bubble('you', 'Go live');
  const go = (extra = {}) => runAction('/api/golive', extra, { onRefused: (out) => { if (out.needs !== 'vercel') return false; showKeys('vercel', () => go(extra)); return true; } });
  lastPublishAction = () => { bubble('you', 'Go live anyway'); go({ acceptRisks: true }); };
  publishWithFixes(() => go());
});
$('reloadBtn').addEventListener('click', reloadPreview);
$('freshBtn').addEventListener('click', () => {
  if (confirm('Start fresh from the live code? Changes you have not published will be thrown away.')) runAction('/api/fresh');
});

// ----- Sign-ins: Claude (for Claude Code) and GitHub, started from this page -----
let setupState = null;
let githubPoll = null;
function setupError(text) { $('setupError').textContent = text || ''; $('setupError').hidden = !text; }
function renderSetup() {
  const st = setupState;
  if (!st) return;
  const c = st.claude;
  $('claudeStep').classList.toggle('done', c.signedIn);
  $('claudeStatus').textContent = c.signedIn ? `Signed in${c.email ? ` as ${c.email}` : ''}` : (c.installed === false ? 'Claude Code is not installed here.' : 'Not signed in yet');
  $('claudeStart').hidden = c.signedIn || c.installed === false;
  if (c.signedIn) { $('claudeCode').hidden = true; stopClaudePoll(); }
  const g = st.github;
  $('githubStep').classList.toggle('done', g.signedIn);
  $('githubStatus').textContent = g.signedIn ? `Signed in as ${g.login}` : (g.waiting ? 'Waiting for you to enter the code on GitHub' : 'Not signed in yet');
  $('githubStart').hidden = g.signedIn || Boolean(g.waiting);
  $('githubCode').hidden = g.signedIn || !g.waiting;
  if (g.waiting) { $('githubCodeText').textContent = g.waiting.code; $('githubLink').href = g.waiting.url; }
  if (g.error && !g.signedIn && !g.waiting) setupError(g.error);
  $('setupBtn').hidden = !st.codespace && c.signedIn && g.signedIn;
  const ready = c.signedIn && g.signedIn;
  $('setupTitle').textContent = ready ? 'You\'re signed in' : 'Two sign-ins and you\'re ready';
  $('setupDone').textContent = ready ? 'Done' : 'Close';
}
async function loadSetup() {
  try {
    const res = await fetch('/api/setup');
    if (res.ok) setupState = await res.json();
  } catch { /* builder restarting */ }
  renderSetup();
  return setupState;
}
function showSetup(open) {
  $('setup').hidden = !open;
  if (open) loadSetup();
  else { setupState = null; queueChecklist(); }
}
$('setupBtn').addEventListener('click', () => showSetup(true));
$('setupDone').addEventListener('click', () => {
  showSetup(false);
  if (setupState && setupState.claude.signedIn && $('projectName').textContent === 'No app yet') showProjects(true);
});
// Claude Code's own sign-in, shown as it is in a small terminal panel. The page only displays
// what Claude Code prints and passes your keystrokes (and pastes) to it.
let claudeTerm = null;
let claudeFit = null;
let claudePoll = null;
let claudeSince = 0;
window.addEventListener('resize', () => { if (claudeFit && claudeTerm) { try { claudeFit.fit(); } catch { /* hidden */ } } });
function openClaudeTerm() {
  const box = $('claudeTerm');
  if (!window.Terminal) { box.textContent = 'The sign-in box did not load. Reload this page and try again.'; return; }
  if (claudeTerm) claudeTerm.dispose();
  box.textContent = '';
  claudeTerm = new window.Terminal({
    rows: 7, cursorBlink: true, convertEol: false, scrollback: 200,
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', fontSize: 13,
    theme: { background: '#12202a', foreground: '#e8f1f2', cursor: '#ff1f7a' },
  });
  if (window.FitAddon) { claudeFit = new window.FitAddon.FitAddon(); claudeTerm.loadAddon(claudeFit); }
  claudeTerm.open(box);
  // Fit once the box is laid out, and again whenever the window changes size.
  const fitClaude = () => { if (claudeFit && claudeTerm) { try { claudeFit.fit(); } catch { /* not visible yet */ } } };
  fitClaude();
  requestAnimationFrame(fitClaude);
  claudeTerm.onData((data) => {
    postJson('/api/setup/claude/keys', { data }).catch((err) => setupError(err.message));
  });
  claudeTerm.focus();
}
function stopClaudePoll() { clearInterval(claudePoll); claudePoll = null; }
async function pollClaude() {
  try {
    const res = await fetch(`/api/setup/claude/screen?since=${claudeSince}`);
    if (!res.ok) return;
    const out = await res.json();
    if (out.text && claudeTerm) claudeTerm.write(out.text);
    claudeSince = out.next;
    if (!out.running) {
      stopClaudePoll();
      const st = await loadSetup();
      if (st && !st.claude.signedIn) setupError('Claude did not accept that. Press "Sign in to Claude" to get a fresh link and try again.');
    }
  } catch { /* builder restarting: try again on the next tick */ }
}
$('claudeStart').addEventListener('click', async () => {
  setupError('');
  // Opened now, while the click still counts, so the browser does not block the new tab.
  const tab = window.open('', '_blank');
  $('claudeStart').disabled = true;
  stopClaudePoll();
  try {
    const { url } = await postJson('/api/setup/claude/start');
    if (tab) { try { tab.opener = null; tab.location.href = url; } catch { /* the link below still works */ } }
    $('claudeLink').href = url;
    $('claudeCode').hidden = false;
    claudeSince = 0;
    openClaudeTerm();
    await pollClaude();
    claudePoll = setInterval(pollClaude, 400);
  } catch (err) {
    if (tab) tab.close();
    setupError(err.message);
  }
  $('claudeStart').disabled = false;
});
$('githubStart').addEventListener('click', async () => {
  setupError('');
  const tab = window.open('https://github.com/login/device', '_blank', 'noopener');
  $('githubStart').disabled = true;
  try {
    const out = await postJson('/api/setup/github/start');
    setupState.github.waiting = out;
    renderSetup();
    clearInterval(githubPoll);
    githubPoll = setInterval(async () => {
      const st = await loadSetup();
      if (!st || st.github.signedIn || !st.github.waiting) clearInterval(githubPoll);
    }, 3000);
  } catch (err) { setupError(err.message); if (tab) tab.close(); }
  $('githubStart').disabled = false;
});

// ----- Home: where Petalship opens -----
// A big box to describe a new app, with a hint that types out ideas one after another, quick idea
// chips, and every app you have below it. Pressing an app opens the builder on it. Within one tab,
// reloads stay in the builder (a switch reloads the page), so Home shows when you open Petalship
// or press the logo.
const HOME_IDEAS = [
  'A booking site where my yoga students reserve a spot in class',
  'A shop for my handmade candles with a simple checkout',
  'A chore chart where my kids earn stars for each job',
  'A menu and pre-order page for my food truck',
  'A portfolio that shows my photos by season',
  'A sign-up page for our neighborhood clean-up day',
  'A tool that turns my recipes into a weekly shopping list',
  'A page where my plumbing customers see when I will arrive',
];
// Each starter idea has its own small line icon (drawn here, so nothing loads from elsewhere).
const CHIP_ICONS = {
  calendar: '<rect x="3.5" y="5" width="17" height="15" rx="3"/><path d="M3.5 10h17M8 3v4M16 3v4"/><circle cx="12" cy="15" r="1.4" fill="currentColor" stroke="none"/>',
  bag: '<path d="M5 8h14l-1.2 11.2a2 2 0 0 1-2 1.8H8.2a2 2 0 0 1-2-1.8z"/><path d="M9 10V7a3 3 0 0 1 6 0v3"/>',
  check: '<circle cx="12" cy="12" r="8.5"/><path d="M8.2 12.3l2.6 2.6 5-5.4"/>',
  frame: '<rect x="3.5" y="4.5" width="17" height="15" rx="2.5"/><circle cx="9" cy="9.5" r="1.6"/><path d="M4 17l5-4.5 3.5 3 2.5-2 5 4"/>',
  ticket: '<path d="M4 7.5A1.5 1.5 0 0 1 5.5 6h13A1.5 1.5 0 0 1 20 7.5V10a2 2 0 0 0 0 4v2.5a1.5 1.5 0 0 1-1.5 1.5h-13A1.5 1.5 0 0 1 4 16.5V14a2 2 0 0 0 0-4z"/><path d="M14 6.5v11" stroke-dasharray="1.6 1.8"/>',
};
const HOME_CHIPS = [
  ['Booking site', 'A booking site where people pick a time, leave their name and email, and get a confirmation', 'calendar'],
  ['Online store', 'A small online store with a few products, a cart and a checkout page', 'bag'],
  ['Habit tracker', 'A tracker where I add habits, tick them off each day and see my streaks', 'check'],
  ['Portfolio', 'A portfolio site that shows my work, a short story about me and a contact form', 'frame'],
  ['Event sign-up', 'An event page where people sign up, and I see who is coming', 'ticket'],
];
let homeTyping = null;
const reduceMotion = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
function typeIdeas() {
  clearTimeout(homeTyping);
  const box = $('homeIdea');
  let idea = 0;
  let shown = 0;
  let deleting = false;
  const step = () => {
    if ($('home').hidden) return;
    const full = HOME_IDEAS[idea % HOME_IDEAS.length];
    if (reduceMotion()) {
      box.placeholder = full;
      idea += 1;
      homeTyping = setTimeout(step, 3500);
      return;
    }
    if (!deleting) {
      shown += 1;
      box.placeholder = `${full.slice(0, shown)}|`;
      if (shown >= full.length) { deleting = true; box.placeholder = full; homeTyping = setTimeout(step, 1900); return; }
      homeTyping = setTimeout(step, 34 + Math.random() * 40);
    } else {
      shown = Math.max(0, shown - 3);
      box.placeholder = shown ? `${full.slice(0, shown)}|` : '';
      if (!shown) { deleting = false; idea += 1; homeTyping = setTimeout(step, 350); return; }
      homeTyping = setTimeout(step, 18);
    }
  };
  step();
}
const ago = (iso) => {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(mins)) return '';
  if (mins < 1) return 'Edited just now';
  if (mins < 60) return `Edited ${mins} min ago`;
  const h = Math.round(mins / 60);
  if (h < 24) return `Edited ${h} hour${h === 1 ? '' : 's'} ago`;
  const days = Math.round(h / 24);
  return `Edited ${days} day${days === 1 ? '' : 's'} ago`;
};
const TILE_GLOWS = [
  '#FF1F7A', '#0E7C78', '#C2005F', '#0B5F5C',
];
// The home screen's tabs: which apps show, and in what order. Pinned apps lead every tab.
let homeTab = 'all';
try { homeTab = localStorage.getItem('ps.homeTab') || 'all'; } catch { /* fine */ }
const HOME_EMPTY = {
  all: 'No apps yet. Describe one above and it will show up here.',
  recent: 'Apps you open show up here.',
  pinned: 'Press the pin on an app to keep it here.',
  live: 'Apps you take live show up here.',
  search: 'No app has that name.',
};
const timeOf = (iso) => (iso ? new Date(iso).getTime() || 0 : 0);
function homeApps() {
  const words = $('homeSearch').value.trim().toLowerCase();
  let apps = projectList.slice();
  if (homeTab === 'recent') apps = apps.filter((p) => p.openedAt).sort((x, y) => timeOf(y.openedAt) - timeOf(x.openedAt));
  else apps.sort((x, y) => timeOf(y.changed) - timeOf(x.changed));
  if (homeTab === 'pinned') apps = apps.filter((p) => p.pinned);
  if (homeTab === 'live') apps = apps.filter((p) => p.liveUrl);
  if (homeTab !== 'recent') apps.sort((x, y) => Number(!!y.pinned) - Number(!!x.pinned));
  if (words) apps = apps.filter((p) => p.name.toLowerCase().includes(words));
  return { apps, empty: words ? HOME_EMPTY.search : (projectList.length ? HOME_EMPTY[homeTab] : HOME_EMPTY.all) };
}
const ownerOf = (repo) => (String(repo).match(/github\.com\/([^/]+)/i) || [])[1] || '';
const PIN_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M15 3.5 20.5 9l-2.1.7-3.6 3.6.4 4.2-1.6 1.6-3.7-3.7L5.6 19.7l-1.3-1.3 4.3-4.3-3.7-3.7 1.6-1.6 4.2.4 3.6-3.6z"/></svg>';
async function setPin(p, pinned) {
  try { await postJson('/api/projects/pin', { id: p.id, pinned }); } catch { return; }
  if (!globalThis.document) return; // the page closed meanwhile
  p.pinned = pinned;
  renderHomeProjects();
}
function renderHomeProjects() {
  const grid = $('homeGrid');
  grid.textContent = '';
  for (const t of document.querySelectorAll('.home-tab')) t.setAttribute('aria-selected', String(t.dataset.tab === homeTab));
  const { apps, empty } = homeApps();
  $('homeEmpty').textContent = empty;
  $('homeEmpty').hidden = apps.length > 0;
  apps.forEach((p) => {
    const li = document.createElement('li');
    li.className = 'home-item';
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'home-card';
    card.setAttribute('aria-label', `Open ${p.name}`);
    const thumb = document.createElement('div');
    thumb.className = 'home-thumb';
    let hash = 0;
    for (const ch of p.id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
    thumb.style.background = TILE_GLOWS[hash % TILE_GLOWS.length];
    const initial = document.createElement('span');
    initial.className = 'initial';
    initial.textContent = (p.name.match(/[A-Za-z0-9]/) || ['A'])[0].toUpperCase();
    thumb.append(initial);
    if (p.cover) {
      const img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      img.src = `/api/projects/cover/${encodeURIComponent(p.id)}?k=${encodeURIComponent(p.cover)}`;
      img.addEventListener('error', () => img.remove());
      thumb.append(img);
    }
    const badges = document.createElement('div');
    badges.className = 'home-badges';
    const badge = (text, cls) => { const b = document.createElement('i'); b.textContent = text; if (cls) b.className = cls; badges.append(b); };
    if (p.liveUrl) badge('Live', 'live');
    if (p.current) badge('Open now', 'open');
    if (badges.childElementCount) thumb.append(badges);
    const meta = document.createElement('div');
    meta.className = 'home-meta';
    const owner = ownerOf(p.repo);
    const avatar = document.createElement('span');
    avatar.className = 'home-avatar';
    avatar.setAttribute('aria-hidden', 'true');
    avatar.textContent = (owner.match(/[A-Za-z0-9]/) || [initial.textContent])[0].toUpperCase();
    const words = document.createElement('div');
    words.className = 'home-words';
    const name = document.createElement('b');
    name.textContent = p.name;
    const sub = document.createElement('span');
    sub.textContent = p.changed ? ago(p.changed) : (owner ? `On ${owner}'s GitHub` : 'Not changed yet');
    words.append(name, sub);
    meta.append(avatar, words);
    card.append(thumb, meta);
    card.addEventListener('click', () => {
      if (p.current) { showHome(false); return; }
      try { sessionStorage.setItem('ps.view', 'builder'); } catch { /* fine */ }
      switchProject(p.id);
    });
    const pinBtn = document.createElement('button');
    pinBtn.type = 'button';
    pinBtn.className = `home-pin${p.pinned ? ' on' : ''}`;
    pinBtn.innerHTML = PIN_ICON;
    const pinText = p.pinned ? `Unpin ${p.name}` : `Pin ${p.name}`;
    pinBtn.setAttribute('aria-label', pinText);
    pinBtn.setAttribute('aria-pressed', String(!!p.pinned));
    pinBtn.dataset.tip = p.pinned ? 'Unpin' : 'Pin to the top';
    pinBtn.addEventListener('click', () => setPin(p, !p.pinned));
    li.append(card, pinBtn);
    grid.append(li);
  });
}
for (const t of document.querySelectorAll('.home-tab')) {
  t.addEventListener('click', () => {
    homeTab = t.dataset.tab;
    try { localStorage.setItem('ps.homeTab', homeTab); } catch { /* fine */ }
    renderHomeProjects();
  });
}
$('homeSearch').addEventListener('input', () => renderHomeProjects());
async function showHome(open) {
  $('home').hidden = !open;
  try { sessionStorage.setItem('ps.view', open ? 'home' : 'builder'); } catch { /* fine */ }
  if (!open) { clearTimeout(homeTyping); return; }
  homeStep('idea');
  typeIdeas();
  try { await loadProjects(); } catch { /* the list stays as it was */ }
  if (!globalThis.document) return; // the page closed meanwhile
  renderHomeProjects();
  if (!$('home').hidden) $('homeIdea').focus();
}
function homeError(text) { $('homeError').textContent = text || ''; $('homeError').hidden = !text; }
function homeStep(which) {
  $('homeIdeaStep').hidden = which !== 'idea';
  $('homeNameStep').hidden = which !== 'name';
  homeError('');
}
// A first guess at a name from the idea: "A shop for my handmade candles" -> "Handmade Candles".
function suggestName(idea) {
  const skip = new Set('a an the my our your for of to and with that where which who people can app apps site website page web tool simple small little new build make create i we me us it on in at by from where when some each every their them they get see let lets online about'.split(' '));
  const all = String(idea).replace(/[^A-Za-z0-9' ]+/g, ' ').split(/\s+/).filter(Boolean);
  const keep = (w) => w.length > 1 && !skip.has(w.toLowerCase());
  // The words right after "my" or "our" usually name the thing ("my handmade candles"), else the first ones.
  const at = all.findIndex((w) => /^(my|our)$/i.test(w));
  let pick = [];
  if (at >= 0) for (const w of all.slice(at + 1)) { if (!keep(w) || pick.length === 2) break; pick.push(w); }
  if (!pick.length) pick = all.filter(keep).slice(0, 2);
  if (!pick.length) pick = ['My', 'App'];
  return pick.map((w) => w[0].toUpperCase() + w.slice(1)).join(' ').slice(0, 40);
}
for (const [label, idea, icon] of HOME_CHIPS) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'ghost small';
  b.dataset.icon = icon;
  b.innerHTML = `<svg class="chip-icon" viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CHIP_ICONS[icon]}</svg>`;
  b.append(label);
  b.addEventListener('click', () => { $('homeIdea').value = idea; $('homeIdea').focus(); });
  $('homeChips').append(b);
}
$('homeIdea').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('homeForm').requestSubmit(); }
});
$('homeEdit').addEventListener('click', () => { homeStep('idea'); $('homeIdea').focus(); });
$('homeForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const idea = $('homeIdea').value.trim();
  if (!$('homeIdeaStep').hidden) {
    if (!idea) { $('homeIdea').focus(); return; }
    $('homeIdeaEcho').textContent = idea;
    if (!$('homeName').value.trim()) $('homeName').value = suggestName(idea);
    homeStep('name');
    $('homeName').focus();
    $('homeName').select();
    return;
  }
  const name = $('homeName').value.trim();
  if (!name) { homeError('Give your app a name.'); $('homeName').focus(); return; }
  if (busy || rec) { homeError('Wait for the current change to finish, then start a new app.'); return; }
  homeError('');
  const btn = $('homeCreate');
  btn.disabled = true;
  btn.textContent = 'Making it on GitHub…';
  try {
    const out = await postJson('/api/projects/new', { starter: 'idea', name, idea, answers: {} });
    btn.textContent = 'Opening…';
    try {
      sessionStorage.setItem('builder.firstRequest', JSON.stringify({ id: out.project.id, text: out.firstRequest }));
      sessionStorage.setItem('ps.view', 'builder');
    } catch { /* the chat still works */ }
    await postJson('/api/projects/switch', { id: out.project.id });
    location.reload();
  } catch (err) {
    homeError(err.message);
    btn.disabled = false;
    btn.textContent = 'Create and plan it';
  }
});
$('homeBtn').addEventListener('click', () => showHome(true));
$('homeBrand').addEventListener('click', (e) => { e.preventDefault(); });
$('homeImport').addEventListener('click', () => { showHome(false); showProjects(true); $('addProject').elements.repo.focus(); });

// ----- The chat's edge: drag it to make the chat wider or narrower; the preview takes the rest -----
const CHAT_MIN = 300;
const chatMax = () => Math.max(CHAT_MIN, Math.min(900, Math.round(window.innerWidth * 0.6)));
function setChatWidth(px, save = true) {
  const w = Math.round(Math.max(CHAT_MIN, Math.min(chatMax(), px)));
  document.querySelector('.split').style.setProperty('--chat-w', `${w}px`);
  $('chatResizer').setAttribute('aria-valuenow', String(w));
  $('chatResizer').setAttribute('aria-valuemin', String(CHAT_MIN));
  $('chatResizer').setAttribute('aria-valuemax', String(chatMax()));
  if (save) { try { localStorage.setItem('ps.chatWidth', String(w)); } catch { /* fine */ } }
  return w;
}
{
  let saved = null;
  try { saved = Number(localStorage.getItem('ps.chatWidth')); } catch { /* fine */ }
  if (saved) setChatWidth(saved, false);
  const handle = $('chatResizer');
  handle.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    const left = document.querySelector('.chat').getBoundingClientRect().left;
    document.body.classList.add('resizing');
    if (handle.setPointerCapture) handle.setPointerCapture(e.pointerId);
    const move = (ev) => setChatWidth(ev.clientX - left);
    const up = () => {
      document.body.classList.remove('resizing');
      handle.removeEventListener('pointermove', move);
      handle.removeEventListener('pointerup', up);
      handle.removeEventListener('pointercancel', up);
    };
    handle.addEventListener('pointermove', move);
    handle.addEventListener('pointerup', up);
    handle.addEventListener('pointercancel', up);
  });
  handle.addEventListener('dblclick', () => { setChatWidth(420); });
  handle.addEventListener('keydown', (e) => {
    const now = document.querySelector('.chat').getBoundingClientRect().width || 420;
    if (e.key === 'ArrowLeft') { e.preventDefault(); setChatWidth(now - 24); }
    if (e.key === 'ArrowRight') { e.preventDefault(); setChatWidth(now + 24); }
    if (e.key === 'Home') { e.preventDefault(); setChatWidth(CHAT_MIN); }
    if (e.key === 'End') { e.preventDefault(); setChatWidth(chatMax()); }
  });
  window.addEventListener('resize', () => {
    const cur = parseInt(getComputedStyle(document.querySelector('.split')).getPropertyValue('--chat-w'), 10);
    if (cur && cur > chatMax()) setChatWidth(chatMax(), false);
  });
}

(async () => {
  // Petalship opens on Home, unless this tab was already in the builder (a reload, or a switch).
  // Home goes up straight away, before anything loads, so an app never flashes up first.
  let view = null;
  try { view = sessionStorage.getItem('ps.view'); } catch { /* fine */ }
  if (view !== 'builder') showHome(true);
  document.documentElement.classList.remove('start-home');
  const st = await loadSetup();
  if (st && (!st.claude.signedIn || (st.codespace && !st.github.signedIn))) showSetup(true);
  const s = await refresh();
  if (view === 'builder' && !s) showHome(true);
  if (s) for (const m of s.messages) bubble(m.role, m.role === 'you' && m.text.startsWith('Build this plan:') ? 'Build this plan' : m.text, m);
  // A plan can only be built while it is the latest thing in the conversation.
  if (s && s.messages.length && s.messages.at(-1).kind !== 'plan') for (const b of document.querySelectorAll('.plan-card button')) b.disabled = true;
  if (s) for (const b of [...document.querySelectorAll('.plan-card')].slice(0, -1).flatMap((c) => [...c.querySelectorAll('button')])) b.disabled = true;
  if (s) loadShare();
  if (s && s.status === 'closed') await runAction('/api/open');
  if (s && s.interrupted && !busy) interruptedCard(s.interrupted);
  if (s && s.dbConfirm && !busy) dbConfirmCard(s.dbConfirm);
  // A brand-new app: ask Claude for its one-page plan as soon as its preview is open.
  let first = null;
  try { first = JSON.parse(sessionStorage.getItem('builder.firstRequest') || 'null'); sessionStorage.removeItem('builder.firstRequest'); } catch { /* none */ }
  if (s && first && first.id === s.projectId && first.text && !s.messages.length) {
    setMode('plan');
    bubble('you', 'Plan my new app');
    runAction('/api/chat', { text: first.text, mode: 'plan' });
  }
})();

// Esc closes whichever note or panel is open (one at a time, the one on top first). Added last, so
// Before and after, pointing and the menus close first and the panel behind them stays open.
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.defaultPrevented) return;
  if (!$('modeMenu').hidden || !$('addMenu').hidden) return; // the menus close themselves
  if (!$('home').hidden && $('setup').hidden) { if (!$('homeNameStep').hidden) homeStep('idea'); else if (projectList.some((p) => p.current)) showHome(false); return; }
  const close = {
    keys: () => hideKeys(),
    domain: () => { $('domain').hidden = true; },
    share: () => { $('share').hidden = true; },
    limits: () => { $('limits').hidden = true; },
    security: () => showSecurity(false),
    feedback: () => { $('feedback').hidden = true; },
    setup: () => showSetup(false),
    projects: () => showProjects(false),
    history: () => showHistory(false),
    files: () => showFiles(false),
  };
  const open = Object.keys(close).find((id) => !$(id).hidden);
  if (open) close[open]();
});

// ----- This app's settings: one page with everything Petalship keeps for the open app -----
// Each row says where things stand and has one button to the place that changes it.
const SET_ICONS = {
  overview: '<path d="M4 5.5h16v13H4z"/><path d="M4 9.5h16"/>',
  database: '<ellipse cx="12" cy="6" rx="7" ry="2.5"/><path d="M5 6v12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5V6"/><path d="M5 12c0 1.4 3.1 2.5 7 2.5s7-1.1 7-2.5"/>',
  payments: '<rect x="3.5" y="6" width="17" height="12" rx="2"/><path d="M3.5 10h17M7 14.5h3"/>',
  hosting: '<path d="M7 18a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9.5z"/>',
  domain: '<circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.4 2.3 3.5 5.2 3.5 8.5S14.4 18.2 12 20.5C9.6 18.2 8.5 15.3 8.5 12S9.6 5.8 12 3.5z"/>',
  security: '<path d="M12 3.5 19 6v5.5c0 4.3-2.9 7.6-7 9-4.1-1.4-7-4.7-7-9V6z"/>',
  versions: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  files: '<path d="M4 7a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  code: '<path d="m9 8-4 4 4 4M15 8l4 4-4 4"/>',
  limits: '<path d="M4 18a8 8 0 1 1 16 0"/><path d="m12 18 4-5"/>',
};
const setIcon = (name) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${SET_ICONS[name]}</svg>`;
const longDate = (iso) => { const d = new Date(iso); return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : ''; };
// Leaves settings, then opens the place that changes the thing.
const fromSettings = (go) => () => { showAppSettings(false); go(); };

async function appSettingsSections() {
  const s = lastState || {};
  const [keys, vercel, supabase, list] = await Promise.all([getJson('/api/keys'), getJson('/api/vercel'), getJson('/api/supabase'), getJson('/api/projects')]);
  const me = ((list && list.projects) || []).find((p) => p.current) || {};
  const repo = s.repo || me.repo || '';
  const repoPath = repo.replace(/^https?:\/\/(www\.)?github\.com\//, '').replace(/\.git$/, '');
  const owner = ownerOf(repo);
  const versions = s.versions || [];
  const lastEdit = versions.length ? versions.at(-1).at : null;
  const onVercel = (s.host || hosting.host) === 'vercel';
  const live = s.liveUrl || '';
  const sec = s.security || {};
  const db = keys && keys.database;
  const pay = keys && keys.payments;
  const secText = !sec.at ? 'Not checked yet' : sec.counts && sec.counts.fix ? `${sec.counts.fix} to fix, checked ${agoText(sec.at)}` : `Nothing to fix, checked ${agoText(sec.at)}`;
  return {
    name: s.projectName || me.name || 'Your app',
    sub: [owner && `Owned by ${owner}`, me.addedAt && `Added ${longDate(me.addedAt)}`].filter(Boolean).join(' · '),
    sections: [
      { id: 'overview', title: 'App details', rows: [
        { label: 'App name', value: s.projectName || me.name || '' },
        { label: 'Owner', value: owner || 'Unknown', note: 'The GitHub account that keeps the code.' },
        { label: 'Edits', value: versions.length ? `${versions.length} saved version${versions.length === 1 ? '' : 's'}` : 'None yet', note: lastEdit ? ago(lastEdit) : '' },
        { label: 'Messages', value: String((s.messages || []).length), note: 'Your chat with Claude about this app.' },
      ] },
      { id: 'database', title: 'Database', rows: [
        { label: 'Supabase account', note: 'Lets Petalship make databases and set up their tables for you.', state: supabase && supabase.connected ? 'Connected' : 'Not connected', ok: Boolean(supabase && supabase.connected),
          action: { label: supabase && supabase.connected ? 'Change' : 'Connect', go: fromSettings(() => showKeys('supabase', queueChecklist)) } },
        { label: 'This app\'s database', note: db && db.connected ? db.url.replace(/^https?:\/\//, '').replace(/\/.*$/, '') : 'Your own free Supabase database, made in one click.', state: db && db.connected ? 'Connected' : 'None yet', ok: Boolean(db && db.connected),
          action: { label: db && db.connected ? 'Set up tables' : 'Add a database', go: fromSettings(addDatabase) } },
      ] },
      { id: 'payments', title: 'Payments', rows: [
        { label: 'Stripe', note: 'Take payments in your app. Test keys only until you choose otherwise.', state: pay && pay.connected ? 'Test mode' : 'Not connected', ok: Boolean(pay && pay.connected),
          action: { label: pay && pay.connected ? 'Change' : 'Connect', go: fromSettings(() => showKeys('payments')) } },
      ] },
      { id: 'hosting', title: 'Hosting', rows: [
        onVercel
          ? { label: 'Vercel account', note: 'Your own free account, which puts the app online.', state: vercel && vercel.connected ? 'Connected' : 'Not connected', ok: Boolean(vercel && vercel.connected),
            action: { label: vercel && vercel.connected ? 'Change' : 'Connect', go: fromSettings(() => showKeys('vercel', queueChecklist)) } }
          : { label: 'Where it runs', value: s.host ? s.host[0].toUpperCase() + s.host.slice(1) : 'Its own hosting', note: 'This app keeps the hosting it already has.' },
        { label: 'Live address', link: live, note: live ? '' : 'Press Go live when you like what you see.', state: live ? '' : 'Not live yet',
          action: { label: live ? 'Update the live app' : 'Go live', go: fromSettings(() => $('goLiveBtn').click()), primary: !live } },
      ] },
      { id: 'domain', title: 'Domain', rows: [
        { label: 'Your own web address', value: s.domain || hosting.domain || '', state: s.domain || hosting.domain ? '' : 'None yet',
          note: onVercel && s.wentLive ? 'Use a name you own, like yourbusiness.com.' : 'Available once the app is live on Vercel.',
          action: onVercel && s.wentLive ? { label: s.domain || hosting.domain ? 'Check' : 'Add', go: fromSettings(() => $('domainBtn').click()) } : null },
      ] },
      { id: 'security', title: 'Security', rows: [
        { label: 'Security check', note: 'Runs before every Publish and Go live, and once a month.', state: secText, ok: Boolean(sec.at && !(sec.counts && sec.counts.fix)), bad: Boolean(sec.counts && sec.counts.fix),
          action: { label: 'Open', go: fromSettings(() => showSecurity()) } },
      ] },
      { id: 'versions', title: 'Versions', rows: [
        { label: 'Saved versions', value: String(versions.length), note: 'Go back to any earlier version.', action: { label: 'Open history', go: fromSettings(() => showHistory(true)) } },
      ] },
      { id: 'files', title: 'Files', rows: [
        { label: 'Files Claude made', value: String((s.files || []).length), note: 'Pictures, documents and exports from this app\'s chat.', action: { label: 'Open', go: fromSettings(() => showFiles(true)) } },
      ] },
      { id: 'code', title: 'Code', rows: [
        { label: 'GitHub', value: repoPath, link: repo && /^https:\/\/github\.com\//.test(repo) ? repo.replace(/\.git$/, '') : '', linkText: 'Open on GitHub' },
        { label: 'Main branch', value: s.baseBranch || s.base || 'main' },
        { label: 'Changes waiting', value: s.prUrl ? 'A pull request is open' : 'None', link: s.prUrl || '', linkText: 'Open the pull request' },
        { label: 'Export code', note: 'Download all of this app\'s code as a .zip, with a step-by-step guide to putting it online on Vercel, Netlify or Render. Your keys stay out.',
          action: { label: 'Download .zip', primary: true, go: downloadCode, busyLabel: 'Packing…' } },
      ] },
      { id: 'limits', title: 'Limits', rows: [
        { label: 'Your plans', note: 'How close you are to the free limits of Claude, GitHub, Supabase and Vercel.', action: { label: 'Open', go: fromSettings(() => $('planMeter').click()) } },
      ] },
    ],
  };
}
function drawAppSettings(data) {
  $('appSetName').textContent = data.name;
  $('appSetSub').textContent = data.sub;
  $('appSetTile').textContent = (data.name.match(/[A-Za-z0-9]/) || ['A'])[0].toUpperCase();
  const nav = $('appSetNav');
  const box = $('appSetSections');
  nav.textContent = '';
  box.textContent = '';
  for (const sec of data.sections) {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'appset-link';
    b.dataset.section = sec.id;
    b.innerHTML = setIcon(sec.id);
    b.append(sec.title);
    b.addEventListener('click', () => {
      for (const x of nav.querySelectorAll('.appset-link')) x.removeAttribute('aria-current');
      b.setAttribute('aria-current', 'true');
      $(`appSet-${sec.id}`).scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
    li.append(b);
    nav.append(li);
    const part = document.createElement('section');
    part.className = 'appset-section';
    part.id = `appSet-${sec.id}`;
    const h = document.createElement('h3');
    h.textContent = sec.title;
    const card = document.createElement('div');
    card.className = 'appset-card';
    for (const r of sec.rows) {
      const row = document.createElement('div');
      row.className = 'appset-row';
      const left = document.createElement('div');
      left.className = 'appset-label';
      const name = document.createElement('b');
      name.textContent = r.label;
      left.append(name);
      if (r.note) { const n = document.createElement('span'); n.textContent = r.note; left.append(n); }
      const right = document.createElement('div');
      right.className = 'appset-value';
      if (r.value) { const v = document.createElement('span'); v.textContent = r.value; right.append(v); }
      if (r.state) {
        const st = document.createElement('i');
        st.className = `appset-state${r.ok ? ' ok' : ''}${r.bad ? ' bad' : ''}`;
        st.textContent = r.state;
        right.append(st);
      }
      if (r.link && /^https:\/\//.test(r.link)) {
        const a = document.createElement('a');
        a.href = r.link;
        a.target = '_blank';
        a.rel = 'noopener';
        a.textContent = r.linkText || r.link.replace(/^https:\/\//, '');
        right.append(a);
      }
      if (r.action) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = r.action.primary ? 'primary small' : 'ghost small';
        btn.textContent = r.action.label;
        btn.addEventListener('click', async () => {
          if (!r.action.busyLabel) { r.action.go(); return; }
          btn.disabled = true;
          btn.textContent = r.action.busyLabel;
          const err = row.querySelector('.appset-error');
          if (err) err.remove();
          try { await r.action.go(); } catch (e) {
            const p = document.createElement('span');
            p.className = 'appset-error';
            p.setAttribute('role', 'alert');
            p.textContent = e.message;
            left.append(p);
          }
          btn.disabled = false;
          btn.textContent = r.action.label;
        });
        right.append(btn);
      }
      row.append(left, right);
      card.append(row);
    }
    part.append(h, card);
    box.append(part);
  }
  const first = nav.querySelector('.appset-link');
  if (first) first.setAttribute('aria-current', 'true');
}
// "Export code": fetches the .zip and saves it, so an error shows here instead of as a broken file.
async function downloadCode() {
  const res = await fetch('/api/export');
  if (!res.ok) { let msg = 'The export did not work. Try again in a moment.'; try { msg = (await res.json()).error || msg; } catch { /* keep the plain note */ } throw new Error(msg); }
  const name = ((res.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/) || [])[1] || 'my-app.zip';
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}
async function showAppSettings(open) {
  $('appSettings').hidden = !open;
  $('appSettingsBtn').setAttribute('aria-expanded', String(open));
  if (!open) { $('appSettingsBtn').focus(); return; }
  const data = await appSettingsSections();
  if (!globalThis.document || $('appSettings').hidden) return; // closed meanwhile
  drawAppSettings(data);
  $('appSetClose').focus();
}
$('appSettingsBtn').addEventListener('click', () => showAppSettings(true));
$('appSetClose').addEventListener('click', () => showAppSettings(false));
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('appSettings').hidden) { e.preventDefault(); showAppSettings(false); } });
