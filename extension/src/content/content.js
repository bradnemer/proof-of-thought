// Runs only on sites the writer has allowed. Two jobs:
//  1. In a document being recorded, turn each change to the text box into an
//     edit event { pos, del, ins, kind } and send batches to the service worker.
//  2. On AI chat sites, ask the writer, then record prompts, replies and copies.
// Nothing leaves the browser: events go to the extension's own storage.

(() => {
  if (window.__proofOfThought) return;
  window.__proofOfThought = true;

  const send = (msg) => {
    try {
      return chrome.runtime.sendMessage(msg).catch(() => null);
    } catch {
      return Promise.resolve(null); // extension was reloaded; this page is orphaned
    }
  };

  const { diff } = globalThis.potDiff;

  // ---------- editable elements ----------

  function editableRoot(node) {
    let n = node && (node.nodeType === 1 ? node : node.parentElement);
    if (!n) return null;
    if (n.tagName === 'TEXTAREA') return n.readOnly || n.disabled ? null : n;
    if (n.tagName === 'INPUT') return /^(text|search)$/i.test(n.type) && !n.readOnly && !n.disabled ? n : null;
    if (!n.isContentEditable) return null;
    while (n.parentElement && n.parentElement.isContentEditable) n = n.parentElement;
    return n;
  }

  function allEditables() {
    const out = new Set();
    for (const el of document.querySelectorAll('textarea, input, [contenteditable]')) {
      const root = editableRoot(el);
      if (root) out.add(root);
    }
    return [...out];
  }

  function getText(el) {
    return el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.value : el.innerText;
  }

  function caretOf(el) {
    return el.tagName === 'TEXTAREA' || el.tagName === 'INPUT' ? el.selectionEnd : undefined;
  }

  function keyOf(el) {
    if (el.id) return '#' + el.id;
    const tag = el.tagName.toLowerCase();
    if (el.name) return `${tag}[name="${el.name}"]`;
    return `${tag}@${allEditables().filter((x) => x.tagName === el.tagName).indexOf(el)}`;
  }

  function findByKey(key) {
    if (!key) return null;
    try {
      if (key.startsWith('#')) return editableRoot(document.getElementById(key.slice(1)));
      const at = key.match(/^([a-z0-9-]+)@(\d+)$/);
      if (at) return allEditables().filter((x) => x.tagName.toLowerCase() === at[1])[+at[2]] || null;
      return editableRoot(document.querySelector(key));
    } catch {
      return null;
    }
  }

  let lastFocused = null;
  window.addEventListener('focusin', (e) => {
    const el = editableRoot(e.target);
    if (el) lastFocused = el;
    if (el && waiting && findByKey(waiting.editorKey) === el) resume();
  }, true);

  // ---------- recorder ----------

  const KIND = {
    insertText: 'typed', insertCompositionText: 'typed', insertLineBreak: 'typed', insertParagraph: 'typed',
    insertFromPaste: 'paste', insertFromPasteAsQuotation: 'paste', insertFromDrop: 'drop',
    insertReplacementText: 'replace', insertFromYank: 'paste',
    historyUndo: 'undo', historyRedo: 'undo',
  };
  const kindFor = (inputType) => KIND[inputType] || (/^delete/.test(inputType) ? 'delete' : 'other');

  let rec = null; // { proofId, el, last, batch, kind, kindT, observer }
  let waiting = null; // { proofId, editorKey, lastText } until the editor shows up
  let picked = null;

  function push(ev) {
    rec.batch.push(ev);
  }

  // Compare the box with the last recorded text and record the difference.
  function sync(source) {
    if (!rec || !rec.el.isConnected) return;
    const now = getText(rec.el);
    if (now === rec.last) return;
    let kind = rec.kind && Date.now() - rec.kindT < 1000 ? rec.kind : 'unobserved';
    if (source === 'poll') kind = 'unobserved';
    const d = diff(rec.last, now, caretOf(rec.el));
    if (kind === 'delete' && d.ins) kind = 'other';
    if (kind === 'typed' && !d.ins) kind = 'delete';
    push({ type: 'edit', t: Date.now(), pos: d.pos, del: d.del, ins: d.ins, kind });
    rec.last = now;
  }

  function flush() {
    if (!rec || !rec.batch.length) return Promise.resolve();
    const events = rec.batch;
    rec.batch = [];
    const { proofId } = rec;
    return send({ type: 'events', proofId, events }).then((r) => {
      // Refused: the recording was stopped, or access to this site was removed.
      if (r?.ok === false && rec?.proofId === proofId) detach(false);
    });
  }

  async function check() {
    if (!rec || !crypto.subtle) return;
    sync('check');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(rec.last));
    const hash = [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
    push({ type: 'check', t: Date.now(), hash, len: rec.last.length });
  }

  const inside = (target) => rec && (target === rec.el || rec.el.contains(target));

  window.addEventListener('beforeinput', (e) => {
    if (!inside(e.target)) return;
    rec.kind = kindFor(e.inputType);
    rec.kindT = Date.now();
  }, true);
  window.addEventListener('input', (e) => {
    if (inside(e.target)) sync('input');
  }, true);
  window.addEventListener('pagehide', () => {
    sync('input');
    flush();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });

  async function attach(proofId, el, lastText) {
    detach(false);
    rec = { proofId, el, last: lastText || '', batch: [], kind: null, kindT: 0, timers: [] };
    waiting = null;
    await send({ type: 'attach', proofId });
    // Text that changed while nothing was recording is marked unobserved.
    sync('poll');
    if (el.isContentEditable) {
      // Rich editors may apply an edit themselves after cancelling the native
      // one, so watch the DOM as well as input events.
      rec.observer = new MutationObserver(() => queueMicrotask(() => sync('mutation')));
      rec.observer.observe(el, { subtree: true, childList: true, characterData: true });
    }
    rec.timers.push(setInterval(() => sync('poll'), 2000));
    rec.timers.push(setInterval(flush, 1000));
    rec.timers.push(setInterval(check, 30000));
    check();
    flush();
  }

  function detach(doFlush = true) {
    if (!rec) return Promise.resolve();
    sync('input');
    const done = doFlush ? flush() : Promise.resolve();
    rec.timers.forEach(clearInterval);
    rec.observer?.disconnect();
    rec = null;
    return done;
  }

  function resume() {
    if (!waiting) return;
    const el = findByKey(waiting.editorKey);
    if (el) attach(waiting.proofId, el, waiting.lastText);
  }

  function pick() {
    if (location.hostname === 'docs.google.com') {
      return { ok: false, reason: 'Google Docs draws its text on a canvas, which Proof of Thought cannot read yet.' };
    }
    const candidates = allEditables();
    let el = editableRoot(document.activeElement) || (lastFocused?.isConnected ? lastFocused : null);
    if (!el && candidates.length) {
      el = candidates.reduce((a, b) => (a.offsetWidth * a.offsetHeight >= b.offsetWidth * b.offsetHeight ? a : b));
    }
    if (!el) return { ok: false, reason: 'No text box found. Click into the text you want to record, then press Start.' };
    picked = el;
    return { ok: true, editorKey: keyOf(el) };
  }

  chrome.runtime.onMessage.addListener((msg, sender, reply) => {
    if (msg?.type === 'pot-pick') {
      reply(pick());
      return false;
    }
    if (msg?.type === 'pot-start') {
      const el = picked?.isConnected ? picked : findByKey(msg.editorKey);
      if (!el) {
        reply({ ok: false });
        return false;
      }
      attach(msg.proofId, el, msg.lastText).then(() => reply({ ok: true }));
      return true;
    }
    if (msg?.type === 'pot-stop') {
      waiting = null;
      detach().then(() => reply({ ok: true }));
      return true;
    }
    return false;
  });

  // On load, carry on recording if this page is being recorded.
  send({ type: 'hello' }).then((r) => {
    if (!r?.proofId) return;
    waiting = { proofId: r.proofId, editorKey: r.editorKey, lastText: r.lastText };
    resume();
    let tries = 0;
    const retry = setInterval(() => {
      if (!waiting || ++tries > 15) return clearInterval(retry);
      resume();
    }, 2000);
  });

  // ---------- AI chat capture ----------

  // Same list as guard.js, which content scripts cannot import directly.
  const AI_SITES = ['chatgpt.com', 'chat.openai.com', 'claude.ai', 'gemini.google.com', 'copilot.microsoft.com', 'www.perplexity.ai', 'perplexity.ai', 'chat.deepseek.com'];
  if (location.protocol !== 'https:' || !AI_SITES.includes(location.hostname)) return;

  const site = location.hostname;
  let aiOn = false; // nothing below is captured until the writer says yes
  const quietMs = 4000;
  let composer = null;
  let lastPrompt = { text: '', t: 0 };
  let watching = null;

  const aiSend = async (event) => {
    const r = await send({ type: 'ai', event });
    if (!r?.ok) refresh();
  };
  const newChatId = () => 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function capturePrompt(el) {
    if (!el || !aiOn) return;
    const text = getText(el).trim();
    const now = Date.now();
    if (!text || (text === lastPrompt.text && now - lastPrompt.t < 3000)) return;
    lastPrompt = { text, t: now };
    const id = newChatId();
    aiSend({ type: 'ai_prompt', t: now, id, site, text });
    watchReply(id, text);
  }

  // The reply is whatever text appears on the page after the prompt, once the
  // page has been quiet for a few seconds.
  function watchReply(id, prompt) {
    watching?.done();
    const root = document.querySelector('main') || document.body;
    const before = root.innerText;
    let quiet = null;
    const done = async () => {
      if (watching !== w) return;
      watching = null;
      clearTimeout(quiet);
      clearTimeout(cap);
      obs.disconnect();
      if (!aiOn) return;
      let reply = diff(before, root.innerText).ins;
      const echo = reply.indexOf(prompt);
      if (echo >= 0) reply = reply.slice(0, echo) + reply.slice(echo + prompt.length);
      reply = reply.trim();
      if (reply) aiSend({ type: 'ai_reply', t: Date.now(), id, text: reply });
    };
    const obs = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
    });
    obs.observe(root, { subtree: true, childList: true, characterData: true });
    const cap = setTimeout(done, 120000);
    const w = { done };
    watching = w;
  }

  window.addEventListener('focusin', (e) => {
    const el = editableRoot(e.target);
    if (el) composer = el;
  }, true);

  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
    capturePrompt(editableRoot(e.target));
  }, true);

  window.addEventListener('click', (e) => {
    const btn = e.target.closest?.('button, [role="button"]');
    if (!btn) return;
    const hint = [btn.getAttribute('aria-label'), btn.getAttribute('data-testid'), btn.title, btn.type === 'submit' ? 'submit' : '', btn.textContent.length < 20 ? btn.textContent : ''].join(' ');
    if (!/send|submit/i.test(hint)) return;
    capturePrompt(composer?.isConnected ? composer : allEditables()[0]);
  }, true);

  document.addEventListener('copy', () => {
    if (!aiOn) return;
    const text = String(getSelection()).trim();
    if (text.length >= 20) aiSend({ type: 'ai_copy', t: Date.now(), site, text });
  }, true);

  // ---------- asking first ----------

  // A small panel in a closed shadow root, so the page's scripts cannot read
  // it, and only real clicks count, so they cannot answer it.
  const host = document.createElement('div');
  const shadow = host.attachShadow({ mode: 'closed' });
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(`
    :host{all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647}
    div{font:14px/1.45 system-ui,sans-serif;color:#0f1730;background:#fff;border:1px solid #dde3f0;border-radius:12px;box-shadow:0 8px 28px rgba(11,31,75,.22);padding:14px;width:300px;max-width:calc(100vw - 32px);box-sizing:border-box}
    div.on{display:flex;align-items:center;gap:8px;width:auto;padding:6px 6px 6px 12px;border-radius:20px;font-size:13px}
    b{display:block;margin-bottom:4px}
    p{margin:0 0 10px;color:#4a5576}
    i{width:9px;height:9px;border-radius:50%;background:#e0115f;flex:none}
    button{font:600 13px system-ui,sans-serif;min-height:32px;padding:0 14px;border-radius:16px;border:1.5px solid #dde3f0;background:#fff;color:#0f1730;cursor:pointer;margin-right:8px}
    button.yes{background:#2f55d4;border-color:#2f55d4;color:#fff}
    .on button{min-height:28px;margin:0;padding:0 10px}
    button:focus-visible{outline:3px solid #2f55d4;outline-offset:2px}`);
  shadow.adoptedStyleSheets = [sheet];

  const node = (tag, className, text) => {
    const n = document.createElement(tag);
    if (className) n.className = className;
    if (text) n.textContent = text;
    return n;
  };
  const button = (text, on, className) => {
    const b = node('button', className, text);
    b.addEventListener('click', async (e) => {
      if (!e.isTrusted) return;
      if (!on) aiOn = false; // stop at once, not when the answer comes back
      await send({ type: 'aiChoose', on });
      refresh();
    });
    return b;
  };

  function show(state) {
    if (state !== 'ask' && state !== 'paused' && state !== 'on') return host.remove();
    const box = node('div', state);
    box.setAttribute('role', state === 'on' ? 'status' : 'region');
    box.setAttribute('aria-label', 'Proof of Thought');
    if (state === 'on') box.append(node('i'), node('span', '', 'Recording AI chats in this tab'), button('Stop', false));
    else {
      box.append(
        node('b', '', state === 'paused' ? 'AI chat recording paused' : 'Record AI chats in this tab?'),
        node('p', '', state === 'paused'
          ? 'You haven\u2019t written for 30 minutes. Start again if this chat is for your document.'
          : 'Proof of Thought can add them to the document you\u2019re writing. They stay on this computer.'),
        button(state === 'paused' ? 'Start again' : 'Record', true, 'yes'),
        button('Not now', false));
    }
    shadow.replaceChildren(box);
    if (!host.isConnected) document.documentElement.append(host);
  }

  let shown = null;
  let lapse = null;
  async function refresh() {
    const r = await send({ type: 'aiState' });
    const state = r?.state || 'none';
    aiOn = state === 'on';
    clearTimeout(lapse);
    if (aiOn) lapse = setTimeout(refresh, Math.min(r.left, 3600000) + 500);
    if (state !== shown || (state !== 'none' && state !== 'off' && !host.isConnected)) show(state);
    shown = state;
  }

  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'pot-ai') refresh();
    return false;
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') refresh();
  });
  refresh();
})();
