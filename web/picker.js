// Added to the live preview by Petalship (only in the preview, never in your app's code).
// When you press Select in the builder, this outlines whatever is under the mouse; click to pick it.
(() => {
  if (window.parent === window || window.__builderPicker) return;
  window.__builderPicker = true;
  const localOrigin = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):__BUILDER_PORT__$/;
  const otherOrigins = __BUILDER_ORIGINS__; // the builder's own address in a codespace
  const builderOrigin = { test: (o) => localOrigin.test(o) || otherOrigins.includes(o) };
  let parentOrigin = null;
  let on = false;
  let box;
  let label;

  const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
  const ensure = () => {
    if (box) return;
    box = document.createElement('div');
    box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;border:2px solid #d6618d;background:rgba(242,169,194,.18);border-radius:4px;transition:all .06s;display:none';
    label = document.createElement('div');
    label.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;background:#1b1a22;color:#f4f2f8;font:12px/1.4 system-ui,sans-serif;padding:2px 8px;border-radius:6px;display:none;white-space:nowrap';
    document.documentElement.append(box, label);
  };
  const nameOf = (el) => {
    const tag = el.tagName.toLowerCase();
    const text = clip(el.innerText || el.textContent || el.value || el.getAttribute('aria-label') || el.alt || '', 30);
    return text ? `${tag} "${text}"` : tag;
  };
  const selectorOf = (el) => {
    const parts = [];
    for (let n = el; n && n.nodeType === 1 && parts.length < 5 && n !== document.body; n = n.parentElement) {
      let part = n.tagName.toLowerCase();
      if (n.id) { parts.unshift(`${part}#${n.id}`); break; }
      const cls = [...n.classList].slice(0, 2);
      if (cls.length) part += `.${cls.join('.')}`;
      const same = n.parentElement ? [...n.parentElement.children].filter((c) => c.tagName === n.tagName) : [];
      if (same.length > 1) part += `:nth-of-type(${same.indexOf(n) + 1})`;
      parts.unshift(part);
    }
    return parts.join(' > ');
  };
  const describe = (el) => {
    const attrs = {};
    for (const a of ['href', 'src', 'alt', 'aria-label', 'placeholder', 'type', 'name', 'title']) if (el.getAttribute(a)) attrs[a] = clip(el.getAttribute(a), 120);
    return {
      name: nameOf(el),
      tag: el.tagName.toLowerCase(),
      id: el.id || '',
      classes: [...el.classList].slice(0, 6),
      text: clip(el.innerText || el.textContent || el.value || '', 160),
      selector: selectorOf(el),
      attributes: attrs,
      page: location.pathname + location.hash,
    };
  };
  const show = (el) => {
    const r = el.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left - 2}px`, top: `${r.top - 2}px`, width: `${r.width + 4}px`, height: `${r.height + 4}px` });
    label.textContent = nameOf(el);
    Object.assign(label.style, { display: 'block', left: `${Math.max(4, r.left)}px`, top: `${r.top > 26 ? r.top - 24 : r.bottom + 4}px` });
  };
  const send = (msg) => { if (parentOrigin) window.parent.postMessage(msg, parentOrigin); };
  const move = (e) => { if (e.target && e.target.nodeType === 1 && e.target !== box) show(e.target); };
  const pick = (e) => {
    e.preventDefault();
    e.stopPropagation();
    stop();
    send({ type: 'builder:picked', element: describe(e.target) });
  };
  const key = (e) => { if (e.key === 'Escape') { stop(); send({ type: 'builder:pick-cancelled' }); } };
  function start() {
    ensure();
    on = true;
    document.documentElement.style.cursor = 'crosshair';
    addEventListener('mousemove', move, true);
    addEventListener('click', pick, true);
    addEventListener('keydown', key, true);
  }
  function stop() {
    on = false;
    document.documentElement.style.cursor = '';
    if (box) { box.style.display = 'none'; label.style.display = 'none'; }
    removeEventListener('mousemove', move, true);
    removeEventListener('click', pick, true);
    removeEventListener('keydown', key, true);
  }
  // ----- Edit by clicking: type over text, or pick a colour, right in the preview -----
  // Nothing here changes the app's code: the builder turns what you did into a request for Claude.
  let editing = false;
  let current = null;
  let bar = null;
  const textOnly = (el) => el && el.nodeType === 1 && !['INPUT', 'TEXTAREA', 'SELECT', 'IMG', 'SVG', 'VIDEO', 'IFRAME', 'HTML', 'BODY'].includes(el.tagName)
    && clip(el.innerText, 1) && [...el.children].every((c) => ['B', 'STRONG', 'I', 'EM', 'SPAN', 'A', 'BR', 'SMALL', 'MARK', 'CODE'].includes(c.tagName));
  const hex = (rgb) => {
    const m = String(rgb).match(/\d+(\.\d+)?/g);
    if (!m || (m[3] !== undefined && Number(m[3]) === 0)) return '#ffffff';
    return `#${m.slice(0, 3).map((n) => Number(n).toString(16).padStart(2, '0')).join('')}`;
  };
  const ensureBar = () => {
    if (bar) return;
    bar = document.createElement('div');
    bar.style.cssText = 'position:fixed;z-index:2147483647;display:none;gap:6px;align-items:center;background:#1b1a22;color:#f4f2f8;font:12px/1.4 system-ui,sans-serif;padding:6px 8px;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.25)';
    bar.innerHTML = '<span>Type to change the words.</span>'
      + '<label style="display:flex;gap:4px;align-items:center">Text <input type="color" data-prop="text" style="width:26px;height:22px;border:0;padding:0;background:none"></label>'
      + '<label style="display:flex;gap:4px;align-items:center">Background <input type="color" data-prop="background" style="width:26px;height:22px;border:0;padding:0;background:none"></label>'
      + '<button type="button" data-act="done" style="font:inherit;border:0;border-radius:6px;padding:3px 10px;background:#f2a9c2;color:#17171c;cursor:pointer">Done</button>'
      + '<button type="button" data-act="cancel" style="font:inherit;border:0;border-radius:6px;padding:3px 10px;background:#3a3946;color:#f4f2f8;cursor:pointer">Cancel</button>';
    bar.addEventListener('mousedown', (e) => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });
    bar.addEventListener('click', (e) => {
      const act = e.target.dataset && e.target.dataset.act;
      if (act === 'done') finishEdit(true);
      if (act === 'cancel') finishEdit(false);
    });
    for (const input of bar.querySelectorAll('input')) {
      input.addEventListener('input', () => {
        if (!current) return;
        if (input.dataset.prop === 'text') current.el.style.color = input.value;
        else current.el.style.backgroundColor = input.value;
        current.colors[input.dataset.prop] = input.value;
      });
    }
    document.documentElement.append(bar);
  };
  function beginEdit(el) {
    ensureBar();
    current = { el, before: el.innerText, html: el.innerHTML, style: el.getAttribute('style'), colors: {}, info: describe(el) };
    const cs = getComputedStyle(el);
    bar.querySelector('[data-prop="text"]').value = hex(cs.color);
    bar.querySelector('[data-prop="background"]').value = hex(cs.backgroundColor);
    el.contentEditable = 'true';
    el.focus();
    const r = el.getBoundingClientRect();
    Object.assign(bar.style, { display: 'flex', left: `${Math.max(4, Math.min(r.left, innerWidth - 420))}px`, top: `${r.bottom + 50 < innerHeight ? r.bottom + 8 : Math.max(4, r.top - 44)}px` });
    show(el);
  }
  function finishEdit(keep) {
    if (!current) return;
    const { el, before, html, style, colors, info } = current;
    const after = el.innerText;
    el.removeAttribute('contenteditable');
    current = null;
    bar.style.display = 'none';
    // The preview goes back to how it was; Claude makes the real change and it reloads.
    el.innerHTML = html;
    if (style === null) el.removeAttribute('style'); else el.setAttribute('style', style);
    const changedText = clip(after, 2000) !== clip(before, 2000);
    if (keep && (changedText || Object.keys(colors).length)) {
      send({ type: 'builder:edited', element: info, before: clip(before, 500), after: changedText ? String(after).trim().slice(0, 2000) : null, colors });
    }
  }
  const editMove = (e) => { if (!current && e.target && e.target.nodeType === 1 && e.target !== box && (!bar || !bar.contains(e.target))) { if (textOnly(e.target)) show(e.target); else if (box) box.style.display = 'none'; } };
  const editClick = (e) => {
    if (bar && bar.contains(e.target)) return;
    if (current && current.el.contains(e.target)) return;
    e.preventDefault();
    e.stopPropagation();
    if (current) { finishEdit(true); return; }
    if (textOnly(e.target)) beginEdit(e.target);
  };
  const editKey = (e) => {
    if (!current) { if (e.key === 'Escape') { setEditing(false); send({ type: 'builder:edit-cancelled' }); } return; }
    if (e.key === 'Escape') { e.preventDefault(); finishEdit(false); }
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); finishEdit(true); }
  };
  function setEditing(next) {
    if (next === editing) return;
    editing = next;
    if (next) {
      ensure();
      if (on) stop();
      document.documentElement.style.cursor = 'text';
      addEventListener('mousemove', editMove, true);
      addEventListener('click', editClick, true);
      addEventListener('keydown', editKey, true);
    } else {
      if (current) finishEdit(false);
      document.documentElement.style.cursor = '';
      if (box) { box.style.display = 'none'; label.style.display = 'none'; }
      removeEventListener('mousemove', editMove, true);
      removeEventListener('click', editClick, true);
      removeEventListener('keydown', editKey, true);
    }
  }

  // ----- Problems: errors the page hits while you click around go to the builder -----
  const problems = [];
  let sentProblems = 0;
  const flush = () => { if (parentOrigin) while (sentProblems < problems.length) send({ type: 'builder:problem', ...problems[sentProblems++] }); };
  const report = (message, where) => {
    const text = clip(message, 500);
    if (!text || problems.length >= 5 || problems.some((p) => p.message === text)) return;
    problems.push({ message: text, where: clip(where, 200), page: location.pathname + location.hash });
    flush();
  };
  addEventListener('error', (e) => {
    if (!e || (!e.message && !e.error)) return;
    const file = e.filename ? String(e.filename).replace(location.origin, '') : '';
    report(e.message || String(e.error), file ? `${file}:${e.lineno || 0}` : '');
  });
  addEventListener('unhandledrejection', (e) => {
    const r = e && e.reason;
    report(r && r.message ? r.message : String(r), '');
  });
  // Browser add-ons (Grammarly, password managers, dark-mode tools...) stamp their own attributes
  // on the page before React starts, so React says the page "didn't match". That is not a problem
  // with the app, so it is not shown, as long as every attribute React lists is an add-on's.
  const addOnAttribute = /^(data-new-gr-|data-gr-|data-gramm|grammarly|cz-shortcut-listen|data-lt-|data-darkreader|data-lastpass|data-1p-|data-dashlane|data-bitwarden|data-np-|data-ms-editor|data-qb-|data-wxt|data-extension|bis_|__processed_|crxlauncher)/i;
  const onlyAddOns = (text) => {
    const changed = [...String(text).matchAll(/^[+-]\s+([A-Za-z_:][\w:.-]*)=/gm)].map((m) => m[1]);
    return changed.length > 0 && changed.every((name) => addOnAttribute.test(name));
  };
  // React reports a page that drew differently on the server and in the browser only in the console.
  if (window.console && typeof console.error === 'function') {
    const original = console.error;
    console.error = function builderWatch(...args) {
      try {
        const first = args.map((a) => (a && a.message) || (typeof a === 'string' ? a : '')).join(' ');
        if (/hydrat/i.test(first) && !onlyAddOns(first)) report(first, '');
      } catch { /* never get in the page's way */ }
      return original.apply(this, args);
    };
  }

  // ----- Next.js's own error screen (the red "Build Error" box and the "N Issues" badge) -----
  // Never shown in the preview: it is hidden here, and the builder gets the error instead, so it
  // can show a calm note while Claude is still working, or a Fix it button once it is done.
  const hide = document.createElement('style');
  hide.textContent = 'nextjs-portal, script[data-nextjs-dev-overlay] { display: none !important; }';
  (document.head || document.documentElement).append(hide);
  let snag = '';
  const readSnag = () => {
    const portal = typeof document.querySelector === 'function' ? document.querySelector('nextjs-portal') : null;
    const root = portal && portal.shadowRoot;
    if (!root || !root.querySelector('[data-nextjs-dialog]')) return '';
    const part = (sel) => { const el = root.querySelector(sel); return el ? clip(el.textContent, 400) : ''; };
    const label = part('#nextjs__container_errors_label');
    const desc = part('#nextjs__container_errors_desc');
    return clip(`${label}${label && desc ? ': ' : ''}${desc}`, 500) || 'The page could not be built.';
  };
  const sendSnag = () => send(snag ? { type: 'builder:snag', message: snag, page: location.pathname + location.search } : { type: 'builder:snag-cleared' });
  const watchSnag = () => {
    const now = readSnag();
    if (now === snag) return;
    snag = now;
    sendSnag();
  };
  if (typeof setInterval === 'function') setInterval(watchSnag, 800);

  addEventListener('message', (e) => {
    if (e.source !== window.parent || !builderOrigin.test(e.origin)) return;
    parentOrigin = e.origin;
    flush();
    if (snag) sendSnag();
    if (e.data && e.data.type === 'builder:edit') { setEditing(Boolean(e.data.on)); return; }
    if (e.data && e.data.type === 'builder:where') {
      parentOrigin = e.origin;
      send({ type: 'builder:location', path: location.pathname + location.search });
      return;
    }
    if (!e.data || e.data.type !== 'builder:pick') return;
    parentOrigin = e.origin;
    if (e.data.on && !on) start();
    if (!e.data.on && on) stop();
  });
})();
