// The "Leave feedback" button friends see on a shared app. It sits in its own sealed box (shadow
// DOM) so the app's styles can't change it, and it sends comments back to the builder.
(() => {
  if (window.__builderFeedback) return;
  window.__builderFeedback = true;
  const host = document.createElement('div');
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647';
  const root = host.attachShadow({ mode: 'closed' });
  root.innerHTML = `
    <style>
      :host { all: initial; }
      * { box-sizing: border-box; font: 14px/1.4 system-ui, -apple-system, "Segoe UI", sans-serif; }
      .open { border: 0; border-radius: 999px; padding: 10px 16px; background: #1b1a22; color: #f4f2f8; cursor: pointer; box-shadow: 0 6px 20px rgba(0,0,0,.2); }
      .card { width: min(320px, calc(100vw - 32px)); background: #ffffff; color: #17171c; border: 1px solid #dcdce4; border-radius: 16px; padding: 14px; box-shadow: 0 12px 32px rgba(0,0,0,.18); display: grid; gap: 8px; }
      h2 { margin: 0; font-weight: 600; font-size: 15px; }
      p { margin: 0; color: #5b5b68; font-size: 13px; }
      textarea, input { width: 100%; border: 1px solid #dcdce4; border-radius: 10px; padding: 8px 10px; background: #fff; color: #17171c; }
      textarea { min-height: 84px; resize: vertical; }
      .row { display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }
      button { border-radius: 999px; padding: 8px 14px; cursor: pointer; border: 1px solid #dcdce4; background: #fff; color: #17171c; }
      .send { background: #256a4c; border-color: #256a4c; color: #fff; }
      .picked { color: #256a4c; }
      [hidden] { display: none !important; }
    </style>
    <button class="open" type="button">Leave feedback</button>
    <form class="card" hidden>
      <h2>What do you think?</h2>
      <p>Your comment goes to the person who made this app.</p>
      <button type="button" class="point">Point at something on the page</button>
      <p class="picked" hidden></p>
      <textarea name="text" maxlength="1000" placeholder="What would you change, or what confused you?" required></textarea>
      <input name="name" maxlength="60" placeholder="Your name (optional)" autocomplete="name">
      <p class="note" hidden></p>
      <div class="row"><button type="button" class="close">Close</button><button type="submit" class="send">Send</button></div>
    </form>`;
  document.documentElement.append(host);
  const q = (s) => root.querySelector(s);
  const form = q('form');
  let element = '';
  const show = (open) => { form.hidden = !open; q('.open').hidden = open; if (open) q('textarea').focus(); };
  q('.open').addEventListener('click', () => show(true));
  q('.close').addEventListener('click', () => show(false));
  q('.point').addEventListener('click', () => {
    form.hidden = true;
    document.body.style.cursor = 'crosshair';
    const pick = (e) => {
      if (host.contains(e.target)) return;
      e.preventDefault();
      e.stopPropagation();
      document.removeEventListener('click', pick, true);
      document.body.style.cursor = '';
      const el = e.target;
      const text = (el.innerText || el.getAttribute('alt') || el.getAttribute('aria-label') || '').replace(/\s+/g, ' ').trim().slice(0, 80);
      element = `${el.tagName.toLowerCase()}${text ? ` "${text}"` : ''}`;
      q('.picked').textContent = `About: ${element}`;
      q('.picked').hidden = false;
      show(true);
    };
    document.addEventListener('click', pick, true);
  });
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const note = q('.note');
    note.hidden = true;
    q('.send').disabled = true;
    try {
      const res = await fetch('/__feedback/send', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Feedback': '1' },
        body: JSON.stringify({ text: form.text.value, name: form.name.value, page: location.pathname, element }),
      });
      if (!res.ok) throw new Error(await res.text());
      form.text.value = '';
      element = '';
      q('.picked').hidden = true;
      note.textContent = 'Thanks, sent. You can send more.';
    } catch (err) {
      note.textContent = err.message || 'That did not send. Try again.';
    }
    note.hidden = false;
    q('.send').disabled = false;
  });
})();
